// 工程 JSON 的导出/导入：导出的工程能在新浏览器存储里重新打开，全程不依赖远端服务。
// 导入分两层把关：结构体检（validateProjectShape）+ 引用体检（validateProject）。

import { validateProject, validateProjectShape } from './validation';
import { uid } from './hash';
import { buildIdempotencyKey } from './migration';
import type {
  MigrationPreview,
  SaveProvenance,
  SaveSlot,
  StoryProject,
  StorySnapshot,
  StoryState,
} from './types';

export interface ImportOutcome {
  ok: boolean;
  project?: StoryProject;
  shapeErrors: string[];
  referenceIssues: string[];
}

export function exportProjectFile(project: StoryProject): void {
  const blob = new Blob([JSON.stringify(project, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const safe = project.title.replace(/[\\/:*?"<>|\s]+/g, '_') || 'story';
  a.download = `${safe}.branchwork.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/** 解析并体检导入文件；缺引用等问题原样返回，由 UI 决定是否仍允许载入修订 */
export function importProjectFromText(text: string): ImportOutcome {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    return { ok: false, shapeErrors: [`JSON 解析失败：${(err as Error).message}`], referenceIssues: [] };
  }
  const shapeErrors = validateProjectShape(raw);
  if (shapeErrors.length > 0) {
    return { ok: false, shapeErrors, referenceIssues: [] };
  }
  const project = raw as StoryProject;
  // 重新生成本地 id，避免与浏览器里已有草稿主键冲突；其余内容保持原样
  project.id = uid('proj');
  const issues = validateProject(project);
  const referenceIssues = issues.map((i) => `[${i.level === 'error' ? '错误' : '警告'}] ${i.message}`);
  // 结构合法即允许载入（含引用问题也可载入，方便作者在编辑器里修），错误清单同时给出
  return { ok: true, project, shapeErrors: [], referenceIssues };
}

/** 新建存档：绑定作品快照与完整玩家状态 */
export function createSave(
  snapshot: StorySnapshot,
  state: StoryState,
  history: SaveSlot['history'],
  label: string,
  nowIso: string,
): SaveSlot {
  return {
    format: 'branchwork-save/v1',
    saveId: uid('save'),
    snapshotId: snapshot.snapshotId,
    projectId: snapshot.projectId,
    contentHash: snapshot.contentHash,
    storyTitle: snapshot.title,
    label,
    savedAt: nowIso,
    state: structuredClone(state),
    history: structuredClone(history),
  };
}

/** 读取存档前核对快照绑定：哈希不一致（改稿/错配快照）时拒绝 */
export function verifySaveBinding(save: SaveSlot, snapshot: StorySnapshot): boolean {
  return (
    save.snapshotId === snapshot.snapshotId &&
    save.projectId === snapshot.projectId &&
    save.contentHash === snapshot.contentHash
  );
}

/**
 * 依据一份“可行”的迁移预览创建带来源的新档（另存，不修改旧档）。
 * 调用方必须先用 contractStillValid + 预览 feasible 把关，并在确认时重新核对旧档/新发布/映射哈希。
 * 新档绑定目标快照；history 沿用旧档真实选择历史（本条自行补齐历史，不依赖其他扩展），
 * 重放合同额外把重放步数与未迁移原因写入来源，供玩家回查实际采用方式。
 */
export function createMigratedSave(
  preview: MigrationPreview,
  sourceSave: SaveSlot,
  targetSnapshot: StorySnapshot,
  nowIso: string,
): SaveSlot {
  if (!preview.feasible || !preview.proposedState) {
    throw new Error('迁移预览存在冲突或没有可落地的新状态，不能创建迁移档');
  }
  const contract = preview.contract;
  const provenance: SaveProvenance = {
    contractId: contract.contractId,
    method: preview.method,
    sourceSaveId: sourceSave.saveId,
    sourceSnapshotId: contract.sourceSnapshotId,
    sourceVersion: contract.sourceVersion,
    sourceContentHash: contract.sourceContentHash,
    targetSnapshotId: targetSnapshot.snapshotId,
    targetVersion: targetSnapshot.version,
    targetContentHash: targetSnapshot.contentHash,
    sourceSaveContentHash: sourceSave.contentHash,
    migratedAt: nowIso,
    changes: structuredClone(preview.changes),
    idempotencyKey: buildIdempotencyKey(sourceSave.saveId, contract.contractId, preview.method),
    replayedSteps: preview.replaySteps.filter((r) => r.ok).length,
    conflictMessages: preview.conflicts.map((c) => c.message),
  };
  const methodLabel = preview.method === 'direct' ? '直接转换' : '选择重放';
  return {
    format: 'branchwork-save/v1',
    saveId: uid('save'),
    snapshotId: targetSnapshot.snapshotId,
    projectId: targetSnapshot.projectId,
    contentHash: targetSnapshot.contentHash,
    storyTitle: targetSnapshot.title,
    label: `[迁移·${methodLabel}] ${sourceSave.label}`,
    savedAt: nowIso,
    state: structuredClone(preview.proposedState),
    history: structuredClone(sourceSave.history),
    migratedFrom: provenance,
  };
}
