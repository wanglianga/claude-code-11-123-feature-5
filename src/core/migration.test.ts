import { beforeEach, describe, expect, it } from 'vitest';
import type {
  MigrationContract,
  PlayStep,
  SaveSlot,
  StoryProject,
  StorySnapshot,
  StoryState,
} from './types';
import { publishProject } from './publish';
import { createSave, createMigratedSave } from './transfer';
import {
  buildIdempotencyKey,
  contractStillValid,
  emptyContractFromDiff,
  previewDirect,
  previewReplay,
  validateContract,
} from './migration';
import { diffProjects } from './diff';
import {
  __resetDatabaseForTests,
  createMigratedSaveIdempotent,
  putSnapshot,
} from '../db/storage';

const NOW = '2026-11-30T08:00:00.000Z';

/** 最小但可发布的两场景工程：start --c_buy--> road --c_end--> end */
function buildV1(): StoryProject {
  return {
    format: 'branchwork-story/v1',
    id: 'p-mig',
    title: '迁移测试故事',
    author: 't',
    createdAt: NOW,
    updatedAt: NOW,
    startSceneId: 'start',
    items: [
      { id: 'key', name: '旧钥匙', max: 1 },
      { id: 'coin', name: '金币', max: 5 },
    ],
    flags: [{ id: 'f_done', name: '办妥' }],
    initialInventory: { key: 1, coin: 3 },
    initialFlags: [],
    scenes: [
      {
        id: 'start', title: '起点', text: '', x: 0, y: 0, ending: false,
        choices: [
          // v1 里这个选项不耗金币
          { id: 'c_buy', text: '买通行', condition: null, effects: { itemOps: [], setFlags: [], clearFlags: [] }, target: 'road' },
        ],
      },
      {
        id: 'road', title: '路上', text: '', x: 0, y: 0, ending: false,
        choices: [
          { id: 'c_end', text: '到终点', condition: null, effects: { itemOps: [], setFlags: [], clearFlags: [] }, target: 'end' },
        ],
      },
      { id: 'end', title: '终点', text: '', x: 0, y: 0, ending: true, choices: [] },
    ],
  };
}

function publish(project: StoryProject, version: number): StorySnapshot {
  const versions = Array.from({ length: version - 1 }, (_, i) => i + 1);
  const outcome = publishProject(project, versions, NOW);
  if (!outcome.ok || !outcome.snapshot) throw new Error(outcome.errors.join('；'));
  return outcome.snapshot;
}

/** 玩家在 v1 走过一次 c_buy，停在 road，仍持 1 钥匙、3 金币（旧选项不耗钱） */
function buildSave(snapshot: StorySnapshot): SaveSlot {
  const state: StoryState = { sceneId: 'road', flags: [], inventory: { key: 1, coin: 3 } };
  const history: PlayStep[] = [
    {
      sceneId: 'start', choiceId: 'c_buy', choiceText: '买通行',
      conditionText: null, conditionPassed: true, effectTexts: [], nextSceneId: 'road',
    },
  ];
  return createSave(snapshot, state, history, '旧档', NOW);
}

function identityContract(source: StorySnapshot, target: StorySnapshot): MigrationContract {
  return emptyContractFromDiff(source, target, NOW);
}

describe('版本差异 diff：只认稳定 id', () => {
  it('钥匙改名（id 不变）记为改名而非删除新增', () => {
    const v1 = publish(buildV1(), 1);
    const p2 = structuredClone(buildV1());
    p2.items.find((i) => i.id === 'key')!.name = '新钥匙';
    const v2 = publish(p2, 2);
    const diff = diffProjects(v1.project, v2.project);
    expect(diff.items.renamed.map((x) => x.id)).toContain('key');
    expect(diff.items.removed).toHaveLength(0);
    expect(diff.items.added).toHaveLength(0);
  });

  it('标题相同但 id 不同：视为删除 + 新增，绝不配对', () => {
    const v1 = publish(buildV1(), 1);
    const p2 = structuredClone(buildV1());
    const road = p2.scenes.find((s) => s.id === 'road')!;
    road.id = 'road_renamed_id'; // 标题仍叫“路上”，但换了 id
    // 同步把指向 road 的连线改到新 id，保持工程可发布（语义上仍是“同一条路换了身份”）
    p2.scenes.find((s) => s.id === 'start')!.choices[0].target = 'road_renamed_id';
    const v2 = publish(p2, 2);
    const diff = diffProjects(v1.project, v2.project);
    expect(diff.scenes.removed.map((x) => x.id)).toContain('road');
    expect(diff.scenes.added.map((x) => x.id)).toContain('road_renamed_id');
    expect(diff.scenes.renamed).toHaveLength(0);
  });
});

describe('迁移合同：改名保钥匙 + 金币 3/2 对比', () => {
  function v2WithCostOne(): { v1: StorySnapshot; v2: StorySnapshot; save: SaveSlot; contract: MigrationContract } {
    const v1 = publish(buildV1(), 1);
    const p2 = structuredClone(buildV1());
    p2.items.find((i) => i.id === 'key')!.name = '新钥匙'; // 仅改名，id 不变
    p2.scenes.find((s) => s.id === 'start')!.choices[0].effects.itemOps = [{ item: 'coin', delta: -1 }];
    const v2 = publish(p2, 2);
    const contract = identityContract(v1, v2);
    expect(validateContract(contract, v1, v2)).toEqual([]);
    return { v1, v2, save: buildSave(v1), contract };
  }

  it('直接转换：钥匙保住、金币保留为 3（保进度不重放）', () => {
    const { v1, v2, save, contract } = v2WithCostOne();
    const preview = previewDirect(save, contract, v1, v2);
    expect(preview.feasible).toBe(true);
    expect(preview.proposedState!.inventory.key).toBe(1); // 改名但 id 不变，carry 保住
    expect(preview.proposedState!.inventory.coin).toBe(3); // 不重放，沿用旧状态
    expect(preview.proposedState!.sceneId).toBe('road');
    expect(preview.summary).toContain('并非原经历的无损恢复');
  });

  it('选择重放：钥匙保住、金币按新规则得 2，并写明原因', () => {
    const { v1, v2, save, contract } = v2WithCostOne();
    const preview = previewReplay(save, contract, v1, v2);
    expect(preview.feasible).toBe(true);
    expect(preview.proposedState!.inventory.key).toBe(1);
    expect(preview.proposedState!.inventory.coin).toBe(2); // 初态 3，新规则多耗 1
    expect(preview.replaySteps).toHaveLength(1);
    expect(preview.replaySteps[0].newEffectTexts.join(' ')).toContain('失去 金币 ×1');
    expect(preview.summary).toContain('不是原经历的无损恢复');
    // 两种合同结果不同，且都不允许自称无损
    expect(preview.method).toBe('replay');
  });

  it('两种合同的差异必须都对玩家可见（changes 非空且含依据）', () => {
    const { v1, v2, save, contract } = v2WithCostOne();
    const direct = previewDirect(save, contract, v1, v2);
    const replay = previewReplay(save, contract, v1, v2);
    expect(direct.changes.some((c) => c.kind === 'item')).toBe(true);
    expect(replay.changes.some((c) => c.newValue === '×2' && c.refId === 'coin')).toBe(true);
    expect(replay.changes.every((c) => c.basis.length > 0)).toBe(true);
  });
});

describe('迁移冲突：停在具体问题，不自动猜同名', () => {
  it('旧选择被删且无选择映射：重放停在第 1 步 UNMAPPED_CHOICE，直接转换仍可行', () => {
    const v1 = publish(buildV1(), 1);
    const p2 = structuredClone(buildV1());
    p2.scenes.find((s) => s.id === 'start')!.choices = []; // 删掉 c_buy（start 变死路，仅用于迁移引擎单测）
    p2.scenes = p2.scenes.filter((s) => s.id !== 'road'); // 连带删掉只由 c_buy 到达的 road
    p2.scenes.find((s) => s.id === 'start')!.choices = [
      { id: 'c_direct_end', text: '直达终点', condition: null, effects: { itemOps: [], setFlags: [], clearFlags: [] }, target: 'end' },
    ];
    const v2 = publish(p2, 2);
    const contract = identityContract(v1, v2);
    const save = buildSave(v1);

    const replay = previewReplay(save, contract, v1, v2);
    expect(replay.feasible).toBe(false);
    expect(replay.conflicts[0].code).toBe('UNMAPPED_CHOICE');
    expect(replay.conflicts[0].stepIndex).toBe(1);

    // 直接转换：旧档停在 road，但 road 在新版被删且无场景映射 → 同样报 UNMAPPED_SCENE，而不是送到同名场景
    const direct = previewDirect(save, contract, v1, v2);
    expect(direct.feasible).toBe(false);
    expect(direct.conflicts.some((c) => c.code === 'UNMAPPED_SCENE')).toBe(true);
  });

  it('物品一分为二却没有映射：直接转换报 UNMAPPED_ITEM，不静默丢背包', () => {
    const v1 = publish(buildV1(), 1);
    const p2 = structuredClone(buildV1());
    // 新版把钥匙拆成 key + gem，且作者合同里不给旧 key 任何映射
    p2.items.push({ id: 'gem', name: '宝石', max: 1 });
    const v2 = publish(p2, 2);
    const contract = identityContract(v1, v2);
    contract.itemMaps = contract.itemMaps.filter((m) => m.oldItem !== 'key'); // 作者漏配
    const save = buildSave(v1);
    const preview = previewDirect(save, contract, v1, v2);
    expect(preview.feasible).toBe(false);
    expect(preview.conflicts.some((c) => c.code === 'UNMAPPED_ITEM')).toBe(true);
  });

  it('重放耗尽物品：新版条件不成立停在 CHOICE_CONDITION_FAILED', () => {
    const v1 = publish(buildV1(), 1);
    const p2 = structuredClone(buildV1());
    const buy = p2.scenes.find((s) => s.id === 'start')!.choices[0];
    buy.condition = { kind: 'cmp', item: 'coin', op: '>=', value: 5 }; // 旧档只有 3，条件不成立
    const v2 = publish(p2, 2);
    const contract = identityContract(v1, v2);
    const preview = previewReplay(buildSave(v1), contract, v1, v2);
    expect(preview.feasible).toBe(false);
    expect(preview.conflicts[0].code).toBe('CHOICE_CONDITION_FAILED');
    expect(preview.replaySteps[0].ok).toBe(false);
  });

  it('重放效果越下界：applyChoice 抛错转成 CHOICE_EFFECT_INVALID，且不产生部分效果', () => {
    const v1 = publish(buildV1(), 1);
    const p2 = structuredClone(buildV1());
    p2.scenes.find((s) => s.id === 'start')!.choices[0].effects.itemOps = [{ item: 'coin', delta: -5 }];
    const v2 = publish(p2, 2);
    const contract = identityContract(v1, v2);
    const preview = previewReplay(buildSave(v1), contract, v1, v2);
    expect(preview.feasible).toBe(false);
    expect(preview.conflicts[0].code).toBe('CHOICE_EFFECT_INVALID');
    // 停在半路：proposedState 仍是新稿初态（3 金币），没有被扣成负数
    expect(preview.proposedState!.inventory.coin).toBe(3);
  });

  it('有界数量转换越上限：carry 超过新上限报 ITEM_OUT_OF_RANGE', () => {
    const v1 = publish(buildV1(), 1);
    const p2 = structuredClone(buildV1());
    p2.items.find((i) => i.id === 'coin')!.max = 1; // 新版金币上限降到 1
    p2.initialInventory.coin = 1; // 新稿初态合法；旧档仍持有 3 枚
    const v2 = publish(p2, 2);
    const contract = identityContract(v1, v2); // coin 仍 carry，旧档有 3
    const preview = previewDirect(buildSave(v1), contract, v1, v2);
    expect(preview.feasible).toBe(false);
    expect(preview.conflicts.some((c) => c.code === 'ITEM_OUT_OF_RANGE')).toBe(true);
  });

  it('固定数量映射超过新版上限：合同体检阶段就拒绝', () => {
    const v1 = publish(buildV1(), 1);
    const p2 = structuredClone(buildV1());
    p2.items.find((i) => i.id === 'coin')!.max = 2;
    p2.initialInventory.coin = 2;
    const v2 = publish(p2, 2);
    const contract = identityContract(v1, v2);
    contract.itemMaps.find((m) => m.oldItem === 'coin')!.convert = { kind: 'fixed', amount: 4 };
    const errors = validateContract(contract, v1, v2);
    expect(errors.join(' ')).toContain('超过新版上限');
  });

  it('重放到一半退出：两步历史第一步成功、第二步停住，且不允许建仓', () => {
    const v1 = publish(buildV1(), 1);
    // 旧档走两步：c_buy -> road，再 c_end -> end
    const state: StoryState = { sceneId: 'end', flags: [], inventory: { key: 1, coin: 3 } };
    const history: PlayStep[] = [
      { sceneId: 'start', choiceId: 'c_buy', choiceText: '买通行', conditionText: null, conditionPassed: true, effectTexts: [], nextSceneId: 'road' },
      { sceneId: 'road', choiceId: 'c_end', choiceText: '到终点', conditionText: null, conditionPassed: true, effectTexts: [], nextSceneId: 'end' },
    ];
    const save = createSave(v1, state, history, '两步旧档', NOW);

    const p2 = structuredClone(buildV1());
    // 第二步 c_end 在新版换了新选择 id（终点仍可达），旧 c_end 因此没有选择映射
    p2.scenes.find((s) => s.id === 'road')!.choices = [
      { id: 'c_end_v2', text: '到终点（新）', condition: null, effects: { itemOps: [], setFlags: [], clearFlags: [] }, target: 'end' },
    ];
    const v2 = publish(p2, 2);
    const contract = identityContract(v1, v2);
    const preview = previewReplay(save, contract, v1, v2);
    expect(preview.feasible).toBe(false);
    expect(preview.replaySteps.filter((r) => r.ok)).toHaveLength(1); // 第一步成功
    expect(preview.conflicts[0].stepIndex).toBe(2); // 停在第二步
    expect(() => createMigratedSave(preview, save, v2, NOW)).toThrow(); // 冲突档不能落地
  });
});

describe('连续升级与再发稿失效', () => {
  it('v1→v2→v3 连续迁移：来源链清晰，状态按各版合同结算', () => {
    const v1 = publish(buildV1(), 1);
    const p2 = structuredClone(buildV1());
    p2.scenes.find((s) => s.id === 'start')!.choices[0].effects.itemOps = [{ item: 'coin', delta: -1 }];
    const v2 = publish(p2, 2);
    const p3 = structuredClone(p2);
    p3.scenes.find((s) => s.id === 'road')!.choices[0].effects.setFlags = ['f_done'];
    const v3 = publish(p3, 3);

    // 第一次：选择重放 v1→v2，金币 3→2
    const c12 = identityContract(v1, v2);
    const save1 = buildSave(v1);
    const prev12 = previewReplay(save1, c12, v1, v2);
    expect(prev12.feasible).toBe(true);
    const migrated12 = createMigratedSave(prev12, save1, v2, NOW);
    expect(migrated12.contentHash).toBe(v2.contentHash);
    expect(migrated12.state.inventory.coin).toBe(2);

    // 第二次：直接转换 v2→v3（v3 未改物品，carry 后金币仍 2）
    const c23 = identityContract(v2, v3);
    const prev23 = previewDirect(migrated12, c23, v2, v3);
    expect(prev23.feasible).toBe(true);
    const migrated23 = createMigratedSave(prev23, migrated12, v3, NOW);
    expect(migrated23.contentHash).toBe(v3.contentHash);
    expect(migrated23.state.inventory.coin).toBe(2);
    // 来源链：第二个迁移档记录其来源是 v2 的迁移档
    expect(migrated23.migratedFrom!.sourceSaveId).toBe(migrated12.saveId);
    expect(migrated23.migratedFrom!.sourceVersion).toBe(2);
    expect(migrated23.migratedFrom!.targetVersion).toBe(3);
  });

  it('两次预览之间作者再次发稿：合同哈希失效，预览报 BAD_CONTRACT_HASH', () => {
    const v1 = publish(buildV1(), 1);
    const p2 = structuredClone(buildV1());
    p2.items.find((i) => i.id === 'key')!.name = '新钥匙';
    const v2 = publish(p2, 2);
    const contract = identityContract(v1, v2);

    // 作者又发了一版 v3（内容哈希变化），却仍拿绑定 v2 的合同去预览
    const p3 = structuredClone(p2);
    p3.items.find((i) => i.id === 'coin')!.max = 9;
    const v3 = publish(p3, 3);
    expect(contractStillValid(contract, v1, v3)).toBe(false);

    const save = buildSave(v1);
    const direct = previewDirect(save, contract, v1, v3);
    const replay = previewReplay(save, contract, v1, v3);
    expect(direct.feasible).toBe(false);
    expect(replay.feasible).toBe(false);
    expect(direct.conflicts[0].code).toBe('BAD_CONTRACT_HASH');
    expect(replay.conflicts[0].code).toBe('BAD_CONTRACT_HASH');
  });
});

describe('迁移档幂等（IndexedDB）', () => {
  beforeEach(async () => {
    await __resetDatabaseForTests();
  });

  it('同一旧档+合同+方式重复确认只创建一个迁移档', async () => {
    const v1 = publish(buildV1(), 1);
    const p2 = structuredClone(buildV1());
    p2.items.find((i) => i.id === 'key')!.name = '新钥匙';
    const v2 = publish(p2, 2);
    await putSnapshot(v1);
    await putSnapshot(v2);
    const contract = identityContract(v1, v2);
    const save = buildSave(v1);
    const preview = previewDirect(save, contract, v1, v2);

    const first = createMigratedSave(preview, save, v2, NOW);
    const r1 = await createMigratedSaveIdempotent(first);
    const r2 = await createMigratedSaveIdempotent(structuredClone(first));
    expect(r1.created).toBe(true);
    expect(r2.created).toBe(false);
    expect(r1.save.saveId).toBe(r2.save.saveId);
    // 幂等键确定性
    expect(first.migratedFrom!.idempotencyKey).toBe(buildIdempotencyKey(save.saveId, contract.contractId, 'direct'));
  });
});
