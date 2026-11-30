// 互动故事工程的核心数据模型。
// 设计原则：一切逻辑都是声明式数据（条件 AST + 效果列表），不存在任何可执行脚本。

export type ItemId = string;
export type FlagId = string;
export type SceneId = string;
export type ChoiceId = string;

/** 物品声明：整数数量，带显式上限 */
export interface ItemDef {
  id: ItemId;
  name: string;
  /** 声明式整数上限，必须为正整数；运行时数量恒满足 0 <= n <= max */
  max: number;
}

/** 布尔标记声明 */
export interface FlagDef {
  id: FlagId;
  name: string;
}

/**
 * 条件 AST —— 仅允许三种原子与三种组合：
 *  - flag：布尔标记为真
 *  - cmp ：物品数量与整数常量比较
 *  - and / or / not：与或非
 * 不含变量引用、函数调用或任何脚本。
 */
export type Condition =
  | { kind: 'flag'; flag: FlagId }
  | { kind: 'cmp'; item: ItemId; op: CompareOp; value: number }
  | { kind: 'and'; children: Condition[] }
  | { kind: 'or'; children: Condition[] }
  | { kind: 'not'; child: Condition };

export type CompareOp = '>=' | '<=' | '==' | '>' | '<';

/** 单次物品增减操作；同一物品可出现多次，应用前先合计 */
export interface ItemOp {
  item: ItemId;
  delta: number;
}

/** 选择的效果：物品增减 + 标记置真/置假，全部声明式 */
export interface Effect {
  itemOps: ItemOp[];
  setFlags: FlagId[];
  clearFlags: FlagId[];
}

export interface Choice {
  id: ChoiceId;
  text: string;
  /** null 表示无条件选项 */
  condition: Condition | null;
  effects: Effect;
  target: SceneId;
}

export interface Scene {
  id: SceneId;
  title: string;
  text: string;
  x: number;
  y: number;
  /** 结局场景：不再提供任何可执行选择 */
  ending: boolean;
  choices: Choice[];
}

export interface StoryProject {
  format: 'branchwork-story/v1';
  id: string;
  title: string;
  author: string;
  createdAt: string;
  updatedAt: string;
  startSceneId: SceneId | null;
  items: ItemDef[];
  flags: FlagDef[];
  initialInventory: Record<ItemId, number>;
  initialFlags: FlagId[];
  scenes: Scene[];
}

/** 完整玩家状态：当前场景 + 布尔标记集合 + 各物品数量 */
export interface StoryState {
  sceneId: SceneId;
  flags: FlagId[];
  inventory: Record<ItemId, number>;
}

/** 发布快照：不可变，草稿再怎么改都不影响已发布作品 */
export interface StorySnapshot {
  format: 'branchwork-snapshot/v1';
  snapshotId: string;
  projectId: string;
  title: string;
  publishedAt: string;
  version: number;
  /** 对工程内容计算的哈希，存档据此绑定快照 */
  contentHash: string;
  project: StoryProject;
}

/** 玩家走的一步（用于回放与存档历史） */
export interface PlayStep {
  sceneId: SceneId;
  choiceId: ChoiceId;
  choiceText: string;
  /** 在旧状态下求值的条件 */
  conditionText: string | null;
  conditionPassed: boolean;
  /** 实际生效的效果摘要 */
  effectTexts: string[];
  nextSceneId: SceneId;
}

/** 存档：绑定作品快照 + 完整玩家状态 */
export interface SaveSlot {
  format: 'branchwork-save/v1';
  saveId: string;
  snapshotId: string;
  projectId: string;
  contentHash: string;
  storyTitle: string;
  label: string;
  savedAt: string;
  state: StoryState;
  history: PlayStep[];
  /** 迁移来源：仅当本档由旧档迁移创建时存在；玩家在旧快照里手动建的档没有该字段 */
  migratedFrom?: SaveProvenance;
}

// ===================================================================
// 发布版本迁移：作者声明的迁移合同 + 迁移预览/来源
// 一切映射都按稳定 id（场景/标记/物品/选择 id）声明，绝不按标题猜同名。
// ===================================================================

/** 物品映射条目：旧物品 → 一个或多个新物品；amount 为有界数量转换（按旧数量给固定量或搬运全部） */
export interface ItemMapEntry {
  /** 旧版物品 id */
  oldItem: ItemId;
  /** 新版物品 id */
  newItem: ItemId;
  /**
   * 数量转换方式：
   *  - { kind: 'carry' }：把旧数量原样搬到新物品（再按新上限裁剪到 [0, 上限]）；
   *  - { kind: 'fixed', amount: n }：无论旧数量多少，给 n 个（n 必须是非负整数）。
   */
  convert: { kind: 'carry' } | { kind: 'fixed'; amount: number };
}

/** 选择映射条目：旧版（场景 id, 选择 id）→ 新版（场景 id, 选择 id），供重放合同使用 */
export interface ChoiceMapEntry {
  oldScene: SceneId;
  oldChoice: ChoiceId;
  newScene: SceneId;
  newChoice: ChoiceId;
}

/**
 * 作者声明的迁移合同，绑定一对具体快照（含双方内容哈希）。
 * 任一方再发稿导致哈希变化，合同立即失效，必须重新声明，绝不沿用。
 */
export interface MigrationContract {
  format: 'branchwork-migration-contract/v1';
  contractId: string;
  projectId: string;
  /** 旧发布快照 */
  sourceSnapshotId: string;
  sourceVersion: number;
  sourceContentHash: string;
  /** 新发布快照 */
  targetSnapshotId: string;
  targetVersion: number;
  targetContentHash: string;
  createdAt: string;
  /** 旧场景 id → 新场景 id（直接转换合同用） */
  sceneMap: Record<SceneId, SceneId>;
  /** 旧标记 id → 新标记 id（直接转换合同用） */
  flagMap: Record<FlagId, FlagId>;
  /** 旧物品 → 新物品的有界数量转换；同一旧物品可映射到多个新物品（一分为多） */
  itemMaps: ItemMapEntry[];
  /** 旧选择 → 新选择（重放合同用） */
  choiceMaps: ChoiceMapEntry[];
}

/** 单条状态差异（人类可读，用于预览与回查） */
export interface MigrationChange {
  kind: 'scene' | 'flag' | 'item';
  refId: string;
  label: string;
  oldValue: string;
  newValue: string;
  /** 该差异依据的合同约定，便于玩家看清“为什么” */
  basis: string;
}

/** 迁移在第几步、因何停住（删除的选择/无映射的拆分/重放条件不成立或耗尽物品等） */
export interface MigrationConflict {
  /** 重放合同时表示停在第几步（从 1 起）；直接转换合同为 0 */
  stepIndex: number;
  code:
    | 'UNMAPPED_SCENE'
    | 'UNMAPPED_FLAG'
    | 'UNMAPPED_ITEM'
    | 'ITEM_OUT_OF_RANGE'
    | 'UNMAPPED_CHOICE'
    | 'CHOICE_CONDITION_FAILED'
    | 'CHOICE_EFFECT_INVALID'
    | 'TARGET_SCENE_MISSING'
    | 'BAD_CONTRACT_HASH';
  message: string;
  /** 触发冲突的旧选择/场景/物品等定位信息 */
  oldSceneId?: SceneId;
  oldChoiceId?: ChoiceId;
  detail?: string;
}

/** 重放合同逐步记录：每一步是否成功、新旧条件/效果是否等价 */
export interface MigrationReplayStep {
  /** 从 1 起的序号 */
  index: number;
  oldSceneId: SceneId;
  oldChoiceId: ChoiceId;
  oldChoiceText: string;
  newSceneId: SceneId;
  newChoiceId: ChoiceId;
  newChoiceText: string;
  ok: boolean;
  /** 该步在新版规则下的条件文本与是否成立 */
  newConditionText: string | null;
  conditionPassed: boolean;
  /** 该步实际生效的新版效果摘要 */
  newEffectTexts: string[];
}

/**
 * 迁移预览：不写任何存档，只展示“采用哪种合同、会得到什么、与原状态差在哪、是否停在冲突”。
 * 两种合同各自产出一个预览，页面必须明确标注合同类型，且不得把两者都称作无损恢复。
 */
export interface MigrationPreview {
  contract: MigrationContract;
  method: 'direct' | 'replay';
  /** 旧档绑定的快照与新发布快照哈希（确认时再次核对） */
  sourceContentHash: string;
  targetContentHash: string;
  /** 无冲突且得到完整新状态时为 true */
  feasible: boolean;
  /** 转换/重放后的新状态（停在冲突时为已走到的部分状态，仅供查看，不会被写入） */
  proposedState: StoryState | null;
  changes: MigrationChange[];
  conflicts: MigrationConflict[];
  replaySteps: MigrationReplayStep[];
  /** 合同与差异的人类可读结论，页面原样展示 */
  summary: string;
}

/** 迁移档的来源信息：玩家可回查实际采用的合同、方式、状态差异与未迁移原因 */
export interface SaveProvenance {
  contractId: string;
  method: 'direct' | 'replay';
  sourceSaveId: string;
  sourceSnapshotId: string;
  sourceVersion: number;
  sourceContentHash: string;
  targetSnapshotId: string;
  targetVersion: number;
  targetContentHash: string;
  /** 确认时核对的旧档哈希 */
  sourceSaveContentHash: string;
  migratedAt: string;
  /** 实际采用后产生的状态差异快照 */
  changes: MigrationChange[];
  /** 幂等键：同一（旧档 + 合同 + 方式）重复请求只创建一次 */
  idempotencyKey: string;
  /** 重放合同时实际成功重放的步数（直接转换为 0） */
  replayedSteps: number;
  conflictMessages: string[];
}

/** 验证搜索产出的路线一步 */
export interface RouteStep {
  sceneId: SceneId;
  choiceId: ChoiceId;
  choiceText: string;
  conditionText: string | null;
  effectTexts: string[];
  nextSceneId: SceneId;
}

export type SearchAlgorithm = 'BFS' | 'IDDFS';

export interface SearchStats {
  algorithm: SearchAlgorithm;
  /** 累计展开的状态数 */
  expanded: number;
  /** 搜索过程中同时保存的峰值状态数 */
  peakStored: number;
  /** 去重后见过的完整状态数 */
  visitedStates: number;
  depthReached: number;
  budget: number;
  budgetUsed: number;
  /** 因预算耗尽而提前停止 */
  truncated: boolean;
  /** IDDFS 每个深度限制轮次的展开数（展示重复走浅层的代价）；BFS 为空 */
  depthRounds: number[];
}

export interface SearchResult {
  reachable: boolean;
  truncated: boolean;
  depth: number | null;
  route: RouteStep[] | null;
  stats: SearchStats;
  message: string;
}

export interface ValidationIssue {
  level: 'error' | 'warning';
  code: string;
  message: string;
  sceneId?: SceneId;
  choiceId?: ChoiceId;
}
