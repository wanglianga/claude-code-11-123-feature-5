// 故事运行引擎：条件按旧状态判断，效果通过全部校验后原子应用。
// 任何一步失败都不会产生部分效果——不会“扣一半物品”。

import { isConditionMet, conditionToText, type ConditionContext } from './condition';
import type {
  Choice,
  Effect,
  ItemDef,
  PlayStep,
  Scene,
  StoryProject,
  StoryState,
} from './types';

export class ChoiceApplicationError extends Error {}

export function buildContext(project: StoryProject): ConditionContext {
  const itemDefs = new Map<string, ItemDef>();
  project.items.forEach((item) => itemDefs.set(item.id, item));
  return { itemDefs, declaredFlags: new Set(project.flags.map((f) => f.id)) };
}

export function itemName(project: StoryProject, itemId: string): string {
  return project.items.find((i) => i.id === itemId)?.name ?? itemId;
}

export function flagName(project: StoryProject, flagId: string): string {
  return project.flags.find((f) => f.id === flagId)?.name ?? flagId;
}

/** 从工程声明构造完整初态 */
export function initialState(project: StoryProject): StoryState {
  const inventory: Record<string, number> = {};
  project.items.forEach((item) => {
    inventory[item.id] = project.initialInventory[item.id] ?? 0;
  });
  return {
    sceneId: project.startSceneId ?? '',
    flags: [...project.initialFlags],
    inventory,
  };
}

export function getScene(project: StoryProject, sceneId: string): Scene | undefined {
  return project.scenes.find((s) => s.id === sceneId);
}

/** 当前场景下玩家真正可见可点的选项；结局场景返回空列表 */
export function availableChoices(
  project: StoryProject,
  state: StoryState,
  ctx: ConditionContext = buildContext(project),
): Choice[] {
  const scene = getScene(project, state.sceneId);
  if (!scene || scene.ending) return [];
  return scene.choices.filter((c) => isConditionMet(c.condition, state, ctx));
}

function integerDelta(value: number): boolean {
  return Number.isInteger(value);
}

/** 把效果渲染成中文摘要，用于回放与存档 */
export function effectToTexts(project: StoryProject, effect: Effect): string[] {
  const texts: string[] = [];
  const merged = new Map<string, number>();
  effect.itemOps.forEach((op) => {
    if (!integerDelta(op.delta)) return;
    merged.set(op.item, (merged.get(op.item) ?? 0) + op.delta);
  });
  merged.forEach((delta, itemId) => {
    const name = itemName(project, itemId);
    if (delta > 0) texts.push(`获得 ${name} ×${delta}`);
    else texts.push(`失去 ${name} ×${Math.abs(delta)}`);
  });
  effect.setFlags.forEach((f) => texts.push(`标记置真：${flagName(project, f)}`));
  effect.clearFlags.forEach((f) => texts.push(`标记置假：${flagName(project, f)}`));
  return texts;
}

export interface ApplyResult {
  state: StoryState;
  step: PlayStep;
}

/**
 * 执行一次选择，严格按题目规定的顺序：
 * 1. 在旧状态上判断条件（不满足直接失败，状态不变）
 * 2. 同物品增减先合计
 * 3. 核对数量范围 [0, max]
 * 4. 同一标记同时被要求置真与置假 → 拒绝
 * 5. 全部通过后才同时应用效果并切换场景
 */
export function applyChoice(
  project: StoryProject,
  state: StoryState,
  choiceId: string,
  ctx: ConditionContext = buildContext(project),
): ApplyResult {
  const scene = getScene(project, state.sceneId);
  if (!scene) {
    throw new ChoiceApplicationError(`当前场景不存在：${state.sceneId}`);
  }
  if (scene.ending) {
    throw new ChoiceApplicationError('结局场景不再提供可执行选择');
  }
  const choice = scene.choices.find((c) => c.id === choiceId);
  if (!choice) {
    throw new ChoiceApplicationError(`当前场景不存在该选项：${choiceId}`);
  }

  // 1. 条件按旧状态判断
  if (!isConditionMet(choice.condition, state, ctx)) {
    throw new ChoiceApplicationError('选项条件在当前状态下不成立');
  }

  const effect = choice.effects;

  // 4. 标记冲突先判（同次选择要求同时置真与置假 → 拒绝发布/执行）
  const conflict = effect.setFlags.find((f) => effect.clearFlags.includes(f));
  if (conflict) {
    throw new ChoiceApplicationError(`标记「${flagName(project, conflict)}」被同次选择同时置真与置假`);
  }
  effect.setFlags.forEach((f) => {
    if (!ctx.declaredFlags.has(f)) throw new ChoiceApplicationError(`效果引用了未声明标记：${f}`);
  });
  effect.clearFlags.forEach((f) => {
    if (!ctx.declaredFlags.has(f)) throw new ChoiceApplicationError(`效果引用了未声明标记：${f}`);
  });

  // 2. 同物品增减合计
  const merged = new Map<string, number>();
  for (const op of effect.itemOps) {
    if (!integerDelta(op.delta)) {
      throw new ChoiceApplicationError(`物品变化量必须是整数：${op.item} -> ${op.delta}`);
    }
    if (!ctx.itemDefs.has(op.item)) {
      throw new ChoiceApplicationError(`效果引用了未声明物品：${op.item}`);
    }
    merged.set(op.item, (merged.get(op.item) ?? 0) + op.delta);
  }

  // 3. 核对数量范围（基于旧数量 + 合计增量）
  const nextInventory: Record<string, number> = { ...state.inventory };
  for (const [itemId, delta] of merged) {
    const def = ctx.itemDefs.get(itemId)!;
    const current = state.inventory[itemId] ?? 0;
    const next = current + delta;
    if (next < 0) {
      throw new ChoiceApplicationError(`物品「${def.name}」将变为 ${next}，不能低于 0`);
    }
    if (next > def.max) {
      throw new ChoiceApplicationError(`物品「${def.name}」将变为 ${next}，超过上限 ${def.max}`);
    }
    nextInventory[itemId] = next;
  }

  const target = getScene(project, choice.target);
  if (!target) {
    throw new ChoiceApplicationError(`选项指向不存在的场景：${choice.target}`);
  }

  // 5. 全部通过 → 同时应用并切场景
  const flagSet = new Set(state.flags);
  effect.clearFlags.forEach((f) => flagSet.delete(f));
  effect.setFlags.forEach((f) => flagSet.add(f));

  const nextState: StoryState = {
    sceneId: choice.target,
    flags: [...flagSet].sort(),
    inventory: nextInventory,
  };

  const step: PlayStep = {
    sceneId: scene.id,
    choiceId: choice.id,
    choiceText: choice.text,
    conditionText: choice.condition ? conditionToText(choice.condition) : null,
    conditionPassed: true,
    effectTexts: effectToTexts(project, effect),
    nextSceneId: choice.target,
  };

  return { state: nextState, step };
}

/** 状态的完整序列化键：场景相同但背包/标记不同绝不归并 */
export function stateKey(state: StoryState): string {
  const inv = Object.keys(state.inventory)
    .sort()
    .map((k) => `${k}=${state.inventory[k]}`)
    .join(',');
  const flags = [...state.flags].sort().join(',');
  return `${state.sceneId}|${flags}|${inv}`;
}

export function cloneState(state: StoryState): StoryState {
  return {
    sceneId: state.sceneId,
    flags: [...state.flags],
    inventory: { ...state.inventory },
  };
}
