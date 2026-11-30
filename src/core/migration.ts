// 发布版本迁移引擎：两种互相独立、不得互相伪装的迁移合同。
//
//  直接转换（direct）：按作者声明的场景/标记/物品映射（含有界数量转换）直接改写旧状态，
//    保进度、不重放；转换后按新稿核对范围与条件。拆分/删除对象若没有完整约定，直接报冲突。
//  选择重放（replay）：按作者的选择映射，在新稿初态上逐步重放玩家的真实选择历史，
//    少写状态公式；任一步在新版条件不成立或效果无法合法应用（耗尽物品/越界）即停在具体冲突。
//
// 一切映射都按稳定 id；标题/名字相同但 id 不同不会被当作同一对象。

import { conditionToText, isConditionMet } from './condition';
import {
  applyChoice,
  availableChoices,
  buildContext,
  ChoiceApplicationError,
  getScene,
  initialState,
  itemName,
  flagName,
} from './engine';
import { contentHash, uid } from './hash';
import type {
  ItemMapEntry,
  MigrationChange,
  MigrationConflict,
  MigrationContract,
  MigrationPreview,
  MigrationReplayStep,
  SaveSlot,
  StoryProject,
  StorySnapshot,
  StoryState,
} from './types';

export class MigrationContractError extends Error {}

/** 幂等键：同一旧档 + 同一合同 + 同一方式，重复确认只允许产生一个迁移档 */
export function buildIdempotencyKey(sourceSaveId: string, contractId: string, method: 'direct' | 'replay'): string {
  return contentHash({ sourceSaveId, contractId, method });
}

function names(project: StoryProject) {
  return {
    scene: (id: string) => getScene(project, id)?.title ?? id,
    item: (id: string) => itemName(project, id),
    flag: (id: string) => flagName(project, id),
  };
}

/** 合同与两端快照是否仍严格一致；任一端再发稿改了内容哈希即失效 */
export function contractStillValid(
  contract: MigrationContract,
  source: StorySnapshot,
  target: StorySnapshot,
): boolean {
  return (
    contract.projectId === source.projectId &&
    contract.projectId === target.projectId &&
    contract.sourceSnapshotId === source.snapshotId &&
    contract.targetSnapshotId === target.snapshotId &&
    contract.sourceContentHash === source.contentHash &&
    contract.targetContentHash === target.contentHash
  );
}

/**
 * 静态体检合同本身的引用合法性（不依赖某个存档）。
 * 返回错误文案列表；为空表示合同结构可用于预览。
 */
export function validateContract(
  contract: MigrationContract,
  source: StorySnapshot,
  target: StorySnapshot,
): string[] {
  const errors: string[] = [];
  if (!contractStillValid(contract, source, target)) {
    errors.push('合同绑定的快照 id 或内容哈希与当前发布不一致（作者可能已再次发稿），请重新声明映射');
    return errors;
  }
  const oldP = source.project;
  const newP = target.project;
  const oldSceneIds = new Set(oldP.scenes.map((s) => s.id));
  const newSceneIds = new Set(newP.scenes.map((s) => s.id));
  const oldItems = new Set(oldP.items.map((i) => i.id));
  const newItems = new Map(newP.items.map((i) => [i.id, i]));
  const oldFlags = new Set(oldP.flags.map((f) => f.id));
  const newFlags = new Set(newP.flags.map((f) => f.id));

  Object.entries(contract.sceneMap).forEach(([from, to]) => {
    if (!oldSceneIds.has(from)) errors.push(`场景映射引用了旧版不存在的场景：${from}`);
    if (!newSceneIds.has(to)) errors.push(`场景映射指向新版不存在的场景：${to}`);
  });
  Object.entries(contract.flagMap).forEach(([from, to]) => {
    if (!oldFlags.has(from)) errors.push(`标记映射引用了旧版不存在的标记：${from}`);
    if (!newFlags.has(to)) errors.push(`标记映射指向新版不存在的标记：${to}`);
  });
  for (const entry of contract.itemMaps) {
    if (!oldItems.has(entry.oldItem)) errors.push(`物品映射引用了旧版不存在的物品：${entry.oldItem}`);
    const def = newItems.get(entry.newItem);
    if (!def) {
      errors.push(`物品映射指向新版不存在的物品：${entry.newItem}`);
      continue;
    }
    if (entry.convert.kind === 'fixed') {
      const amount = entry.convert.amount;
      if (!Number.isInteger(amount) || amount < 0) {
        errors.push(`物品映射 ${entry.oldItem} → ${entry.newItem} 的固定数量必须是非负整数`);
      } else if (amount > def.max) {
        errors.push(`物品映射 ${entry.oldItem} → ${entry.newItem} 固定给 ${amount}，超过新版上限 ${def.max}`);
      }
    }
  }
  for (const entry of contract.choiceMaps) {
    const oldScene = oldP.scenes.find((s) => s.id === entry.oldScene);
    if (!oldScene) {
      errors.push(`选择映射引用了旧版不存在的场景：${entry.oldScene}`);
      continue;
    }
    if (!oldScene.choices.some((c) => c.id === entry.oldChoice)) {
      errors.push(`选择映射引用了旧版场景 ${entry.oldScene} 上不存在的选择：${entry.oldChoice}`);
    }
    const newScene = newP.scenes.find((s) => s.id === entry.newScene);
    if (!newScene) {
      errors.push(`选择映射指向新版不存在的场景：${entry.newScene}`);
      continue;
    }
    if (!newScene.choices.some((c) => c.id === entry.newChoice)) {
      errors.push(`选择映射指向新版场景 ${entry.newScene} 上不存在的选择：${entry.newChoice}`);
    }
  }
  return errors;
}

/**
 * 依据两端快照预填一份合同：id 在两版都存在的对象自动建立恒等/搬运映射。
 * “旧钥匙只是改名”时 id 不变，因此默认合同就能保住钥匙；作者再按需补拆分、固定数量与选择映射。
 */
export function emptyContractFromDiff(
  source: StorySnapshot,
  target: StorySnapshot,
  nowIso: string,
): MigrationContract {
  const sceneMap: Record<string, string> = {};
  const newSceneIds = new Set(target.project.scenes.map((s) => s.id));
  for (const s of source.project.scenes) {
    if (newSceneIds.has(s.id)) sceneMap[s.id] = s.id;
  }
  const flagMap: Record<string, string> = {};
  const newFlagIds = new Set(target.project.flags.map((f) => f.id));
  for (const f of source.project.flags) {
    if (newFlagIds.has(f.id)) flagMap[f.id] = f.id;
  }
  const itemMaps: ItemMapEntry[] = [];
  const newItemIds = new Set(target.project.items.map((i) => i.id));
  for (const item of source.project.items) {
    if (newItemIds.has(item.id)) {
      itemMaps.push({ oldItem: item.id, newItem: item.id, convert: { kind: 'carry' } });
    }
  }
  const choiceMaps: MigrationContract['choiceMaps'] = [];
  for (const oldScene of source.project.scenes) {
    const newScene = target.project.scenes.find((s) => s.id === oldScene.id);
    if (!newScene) continue;
    const newChoiceIds = new Set(newScene.choices.map((c) => c.id));
    for (const choice of oldScene.choices) {
      if (newChoiceIds.has(choice.id)) {
        choiceMaps.push({
          oldScene: oldScene.id,
          oldChoice: choice.id,
          newScene: newScene.id,
          newChoice: choice.id,
        });
      }
    }
  }
  return {
    format: 'branchwork-migration-contract/v1',
    contractId: uid('mcontract'),
    projectId: source.projectId,
    sourceSnapshotId: source.snapshotId,
    sourceVersion: source.version,
    sourceContentHash: source.contentHash,
    targetSnapshotId: target.snapshotId,
    targetVersion: target.version,
    targetContentHash: target.contentHash,
    createdAt: nowIso,
    sceneMap,
    flagMap,
    itemMaps,
    choiceMaps,
  };
}

function hashConflict(contract: MigrationContract, save: SaveSlot, source: StorySnapshot, target: StorySnapshot) {
  if (
    save.contentHash !== source.contentHash ||
    !contractStillValid(contract, source, target)
  ) {
    return {
      stepIndex: 0,
      code: 'BAD_CONTRACT_HASH' as const,
      message: '旧档、新发布或映射版本与合同绑定不一致（作者可能已再次发稿），拒绝迁移，请重新生成预览',
    };
  }
  return null;
}

// ---------------------------------------------------------------------------
// 合同一：直接转换
// ---------------------------------------------------------------------------

export function previewDirect(
  save: SaveSlot,
  contract: MigrationContract,
  source: StorySnapshot,
  target: StorySnapshot,
): MigrationPreview {
  const oldP = source.project;
  const newP = target.project;
  const oldNames = names(oldP);
  const newNames = names(newP);
  const conflicts: MigrationConflict[] = [];
  const changes: MigrationChange[] = [];

  const bad = hashConflict(contract, save, source, target);
  if (bad) {
    return infeasible(contract, 'direct', save, source, target, null, [], [bad], [],
      '直接转换合同已失效：绑定哈希不一致，未转换任何状态。');
  }

  const oldState = save.state;
  const newItemDefs = new Map(newP.items.map((i) => [i.id, i]));
  const inventory: Record<string, number> = {};
  newP.items.forEach((i) => { inventory[i.id] = 0; });
  const flagSet = new Set<string>();

  // 1. 当前场景映射
  const mappedScene = contract.sceneMap[oldState.sceneId];
  if (mappedScene === undefined) {
    conflicts.push({
      stepIndex: 0,
      code: 'UNMAPPED_SCENE',
      message: `旧档当前场景「${oldNames.scene(oldState.sceneId)}」（${oldState.sceneId}）没有场景映射，不能猜测同名新场景`,
      oldSceneId: oldState.sceneId,
    });
  } else if (!getScene(newP, mappedScene)) {
    conflicts.push({
      stepIndex: 0,
      code: 'TARGET_SCENE_MISSING',
      message: `场景映射指向的新场景 ${mappedScene} 在新稿中不存在`,
      oldSceneId: oldState.sceneId,
    });
  } else {
    changes.push({
      kind: 'scene',
      refId: mappedScene,
      label: '当前场景',
      oldValue: oldNames.scene(oldState.sceneId),
      newValue: newNames.scene(mappedScene),
      basis: `场景映射 ${oldState.sceneId} → ${mappedScene}`,
    });
  }

  // 2. 标记映射
  for (const oldFlag of oldState.flags) {
    const mapped = contract.flagMap[oldFlag];
    if (mapped === undefined) {
      conflicts.push({
        stepIndex: 0,
        code: 'UNMAPPED_FLAG',
        message: `旧档持有的标记「${oldNames.flag(oldFlag)}」（${oldFlag}）没有标记映射，无法保留`,
      });
      continue;
    }
    if (!newP.flags.some((f) => f.id === mapped)) {
      conflicts.push({
        stepIndex: 0,
        code: 'UNMAPPED_FLAG',
        message: `标记映射指向的新标记 ${mapped} 在新稿中不存在`,
      });
      continue;
    }
    flagSet.add(mapped);
    changes.push({
      kind: 'flag',
      refId: mapped,
      label: `标记：${newNames.flag(mapped)}`,
      oldValue: '真',
      newValue: '真',
      basis: `标记映射 ${oldFlag} → ${mapped}`,
    });
  }

  // 3. 物品映射 + 有界数量转换
  const mapsByOld = new Map<string, ItemMapEntry[]>();
  for (const entry of contract.itemMaps) {
    const list = mapsByOld.get(entry.oldItem) ?? [];
    list.push(entry);
    mapsByOld.set(entry.oldItem, list);
  }
  for (const oldItem of oldP.items) {
    const oldCount = oldState.inventory[oldItem.id] ?? 0;
    const entries = mapsByOld.get(oldItem.id) ?? [];
    if (entries.length === 0) {
      // 没有映射：数量为 0 不丢东西；大于 0 则是静默丢背包，必须报冲突
      if (oldCount > 0) {
        conflicts.push({
          stepIndex: 0,
          code: 'UNMAPPED_ITEM',
          message: `旧档持有 ${oldCount} 个「${oldNames.item(oldItem.id)}」，但作者没有给出物品映射，不能静默丢弃`,
          detail: oldItem.id,
        });
        changes.push({
          kind: 'item',
          refId: oldItem.id,
          label: `物品：${oldNames.item(oldItem.id)}`,
          oldValue: `×${oldCount}`,
          newValue: '（无映射，将丢失）',
          basis: '缺少物品映射约定',
        });
      }
      continue;
    }
    for (const entry of entries) {
      const def = newItemDefs.get(entry.newItem);
      const produced = entry.convert.kind === 'carry' ? oldCount : entry.convert.amount;
      const basis =
        entry.convert.kind === 'carry'
          ? `物品映射 ${entry.oldItem} → ${entry.newItem}（数量原样搬运，按新上限 ${def?.max ?? '?'} 裁剪）`
          : `物品映射 ${entry.oldItem} → ${entry.newItem}（固定给 ${entry.convert.amount}）`;
      if (!def) {
        conflicts.push({
          stepIndex: 0,
          code: 'UNMAPPED_ITEM',
          message: `物品映射指向的新物品 ${entry.newItem} 在新稿中不存在`,
          detail: entry.newItem,
        });
        continue;
      }
      const accumulated = (inventory[entry.newItem] ?? 0) + produced;
      if (accumulated > def.max) {
        conflicts.push({
          stepIndex: 0,
          code: 'ITEM_OUT_OF_RANGE',
          message: `「${newNames.item(def.id)}」转换后为 ${accumulated}，超过新版上限 ${def.max}（有界数量转换不允许越界）`,
          detail: `${entry.oldItem} → ${entry.newItem}`,
        });
        inventory[entry.newItem] = def.max; // 预览里裁剪到上限，仅用于展示
      } else {
        inventory[entry.newItem] = accumulated;
      }
      if (produced > 0 || entry.convert.kind === 'fixed') {
        changes.push({
          kind: 'item',
          refId: entry.newItem,
          label: `物品：${newNames.item(def.id)}`,
          oldValue: `旧「${oldNames.item(entry.oldItem)}」×${oldCount}`,
          newValue: `×${inventory[entry.newItem]}`,
          basis,
        });
      }
    }
  }

  const proposedState: StoryState = {
    sceneId: mappedScene ?? '',
    flags: [...flagSet].sort(),
    inventory,
  };

  // 4. 转换后按新稿检查条件与范围：非结局场景若一个可选项都不成立，玩家会被卡死
  if (!conflicts.some((c) => c.code === 'UNMAPPED_SCENE' || c.code === 'TARGET_SCENE_MISSING')) {
    const scene = getScene(newP, proposedState.sceneId)!;
    if (!scene.ending && availableChoices(newP, proposedState).length === 0) {
      conflicts.push({
        stepIndex: 0,
        code: 'CHOICE_CONDITION_FAILED',
        message: `转换后的状态在新场景「${scene.title}」没有任何条件成立的选项，玩家将被卡死`,
        oldSceneId: oldState.sceneId,
      });
    }
  }

  const feasible = conflicts.length === 0;
  const summary = feasible
    ? `直接转换合同可行：不重放选择，按 ${contract.itemMaps.length} 条物品映射、${Object.keys(contract.flagMap).length} 条标记映射与场景映射直接改写旧状态，进度保留；但结果由映射约定决定，并非原经历的无损恢复。`
    : `直接转换合同存在 ${conflicts.length} 处冲突，已停在具体问题上；不会自动猜测同名场景，也不会创建迁移档。请作者补全约定或继续留在旧版。`;

  return {
    contract,
    method: 'direct',
    sourceContentHash: source.contentHash,
    targetContentHash: target.contentHash,
    feasible,
    proposedState,
    changes,
    conflicts,
    replaySteps: [],
    summary,
  };
}

// ---------------------------------------------------------------------------
// 合同二：选择映射重放
// ---------------------------------------------------------------------------

export function previewReplay(
  save: SaveSlot,
  contract: MigrationContract,
  source: StorySnapshot,
  target: StorySnapshot,
): MigrationPreview {
  const oldP = source.project;
  const newP = target.project;
  const oldNames = names(oldP);
  const newNames = names(newP);
  const conflicts: MigrationConflict[] = [];
  const replaySteps: MigrationReplayStep[] = [];
  const changes: MigrationChange[] = [];

  const bad = hashConflict(contract, save, source, target);
  if (bad) {
    return infeasible(contract, 'replay', save, source, target, null, [], [bad], [],
      '选择重放合同已失效：绑定哈希不一致，未重放任何选择。');
  }

  const ctx = buildContext(newP);
  let state = initialState(newP);
  const choiceIndex = new Map(
    contract.choiceMaps.map((e) => [`${e.oldScene}::${e.oldChoice}`, e]),
  );

  let stoppedAt: number | null = null;
  save.history.forEach((step, i) => {
    if (stoppedAt !== null) return; // 停住后不再继续，保留部分进度
    const index = i + 1;
    const entry = choiceIndex.get(`${step.sceneId}::${step.choiceId}`);
    if (!entry) {
      stoppedAt = index;
      conflicts.push({
        stepIndex: index,
        code: 'UNMAPPED_CHOICE',
        message: `第 ${index} 步旧选择「${step.choiceText}」（场景 ${step.sceneId} / 选择 ${step.choiceId}）在新版被删除或未给出选择映射，重放停在这里`,
        oldSceneId: step.sceneId,
        oldChoiceId: step.choiceId,
      });
      return;
    }
    if (state.sceneId !== entry.newScene) {
      stoppedAt = index;
      conflicts.push({
        stepIndex: index,
        code: 'CHOICE_EFFECT_INVALID',
        message: `选择映射与新稿实际路径不一致：重放当前在场景 ${state.sceneId}，映射却要求在 ${entry.newScene} 执行第 ${index} 步`,
        oldSceneId: step.sceneId,
        oldChoiceId: step.choiceId,
      });
      return;
    }
    const newScene = getScene(newP, entry.newScene);
    const newChoice = newScene?.choices.find((c) => c.id === entry.newChoice);
    if (!newScene || !newChoice) {
      stoppedAt = index;
      conflicts.push({
        stepIndex: index,
        code: 'UNMAPPED_CHOICE',
        message: `第 ${index} 步映射指向的新选择（场景 ${entry.newScene} / 选择 ${entry.newChoice}）不存在`,
        oldSceneId: step.sceneId,
        oldChoiceId: step.choiceId,
      });
      return;
    }

    const conditionPassed = isConditionMet(newChoice.condition, state, ctx);
    if (!conditionPassed) {
      stoppedAt = index;
      conflicts.push({
        stepIndex: index,
        code: 'CHOICE_CONDITION_FAILED',
        message: `第 ${index} 步「${newChoice.text}」的新版条件在重放状态下不成立，重放停住（不会强行执行）`,
        oldSceneId: step.sceneId,
        oldChoiceId: step.choiceId,
        detail: `新版条件：${newChoice.condition ? conditionToText(newChoice.condition) : '无条件'}`,
      });
      replaySteps.push({
        index,
        oldSceneId: step.sceneId,
        oldChoiceId: step.choiceId,
        oldChoiceText: step.choiceText,
        newSceneId: entry.newScene,
        newChoiceId: entry.newChoice,
        newChoiceText: newChoice.text,
        ok: false,
        newConditionText: newChoice.condition ? conditionToText(newChoice.condition) : null,
        conditionPassed: false,
        newEffectTexts: [],
      });
      return;
    }

    try {
      const applied = applyChoice(newP, state, newChoice.id, ctx);
      state = applied.state;
      replaySteps.push({
        index,
        oldSceneId: step.sceneId,
        oldChoiceId: step.choiceId,
        oldChoiceText: step.choiceText,
        newSceneId: entry.newScene,
        newChoiceId: entry.newChoice,
        newChoiceText: newChoice.text,
        ok: true,
        newConditionText: applied.step.conditionText,
        conditionPassed: true,
        newEffectTexts: applied.step.effectTexts,
      });
    } catch (err) {
      stoppedAt = index;
      const reason = err instanceof ChoiceApplicationError ? err.message : String(err);
      conflicts.push({
        stepIndex: index,
        code: 'CHOICE_EFFECT_INVALID',
        message: `第 ${index} 步「${newChoice.text}」的新版效果无法合法应用（可能耗尽物品或越过数量上限）：${reason}`,
        oldSceneId: step.sceneId,
        oldChoiceId: step.choiceId,
      });
      replaySteps.push({
        index,
        oldSceneId: step.sceneId,
        oldChoiceId: step.choiceId,
        oldChoiceText: step.choiceText,
        newSceneId: entry.newScene,
        newChoiceId: entry.newChoice,
        newChoiceText: newChoice.text,
        ok: false,
        newConditionText: newChoice.condition ? conditionToText(newChoice.condition) : null,
        conditionPassed: true,
        newEffectTexts: [],
      });
    }
  });

  const feasible = conflicts.length === 0;

  // 差异对照：场景 / 物品 / 标记，原因交给 replaySteps 的逐步新版效果解释
  changes.push({
    kind: 'scene',
    refId: state.sceneId,
    label: '当前场景',
    oldValue: oldNames.scene(save.state.sceneId),
    newValue: newNames.scene(state.sceneId),
    basis: `按新版规则重放 ${replaySteps.filter((r) => r.ok).length} 步后的落点`,
  });
  const itemIds = new Set([...oldP.items.map((i) => i.id), ...newP.items.map((i) => i.id)]);
  itemIds.forEach((id) => {
    const oldCount = save.state.inventory[id] ?? 0;
    const newCount = state.inventory[id] ?? 0;
    if (oldCount === newCount && !newP.items.some((i) => i.id === id)) return;
    changes.push({
      kind: 'item',
      refId: id,
      label: `物品：${newP.items.some((i) => i.id === id) ? newNames.item(id) : oldNames.item(id)}`,
      oldValue: `×${oldCount}`,
      newValue: `×${newCount}`,
      basis: '按新版选择效果逐步重放结算（差异原因见下方逐步记录）',
    });
  });
  const flagIds = new Set([...save.state.flags, ...state.flags]);
  flagIds.forEach((id) => {
    changes.push({
      kind: 'flag',
      refId: id,
      label: `标记：${newP.flags.some((f) => f.id === id) ? newNames.flag(id) : oldNames.flag(id)}`,
      oldValue: save.state.flags.includes(id) ? '真' : '假',
      newValue: state.flags.includes(id) ? '真' : '假',
      basis: '按新版规则重放结算',
    });
  });

  const summary = feasible
    ? `选择重放合同可行：从新稿初态按映射重放了 ${replaySteps.length} 步真实经历，结果完全由新版规则结算，数值可能与旧档不同（例如某选择新版多耗物品），这不是原经历的无损恢复。`
    : `选择重放合同在第 ${stoppedAt ?? '?'} 步停住：${conflicts.map((c) => c.message).join('；')}。仅生成了前 ${replaySteps.filter((r) => r.ok).length} 步的部分状态，不会创建迁移档；请作者补约定或留在旧版。`;

  return {
    contract,
    method: 'replay',
    sourceContentHash: source.contentHash,
    targetContentHash: target.contentHash,
    feasible,
    proposedState: state,
    changes,
    conflicts,
    replaySteps,
    summary,
  };
}

function infeasible(
  contract: MigrationContract,
  method: 'direct' | 'replay',
  save: SaveSlot,
  source: StorySnapshot,
  target: StorySnapshot,
  proposedState: StoryState | null,
  changes: MigrationChange[],
  conflicts: MigrationConflict[],
  replaySteps: MigrationReplayStep[],
  summary: string,
): MigrationPreview {
  void save;
  return {
    contract,
    method,
    sourceContentHash: source.contentHash,
    targetContentHash: target.contentHash,
    feasible: false,
    proposedState,
    changes,
    conflicts,
    replaySteps,
    summary,
  };
}
