// 发布：把通过校验的草稿冻结成不可变快照；快照与玩家、验证视图同源。

import { contentHash, uid } from './hash';
import type { StoryProject, StorySnapshot } from './types';
import { hasBlockingErrors, validateProject } from './validation';

export interface PublishOutcome {
  ok: boolean;
  snapshot?: StorySnapshot;
  errors: string[];
}

/**
 * 发布快照。error 级校验问题未解决时拒绝发布，绝不伪装通过。
 * version 取同一 projectId 已有快照的最大版本 + 1。
 */
export function publishProject(
  project: StoryProject,
  existingVersions: number[],
  nowIso: string,
): PublishOutcome {
  const issues = validateProject(project);
  if (hasBlockingErrors(issues)) {
    return { ok: false, errors: issues.filter((i) => i.level === 'error').map((i) => i.message) };
  }
  const version = existingVersions.length === 0 ? 1 : Math.max(...existingVersions) + 1;
  // 深拷贝冻结内容：此后草稿再怎么改都影响不到快照。
  // 不改写 updatedAt，保证发布瞬间快照与草稿内容哈希一致（之后任何编辑都会打破一致）。
  const frozen: StoryProject = structuredClone(project);
  const snapshot: StorySnapshot = {
    format: 'branchwork-snapshot/v1',
    snapshotId: uid('snap'),
    projectId: frozen.id,
    title: frozen.title,
    publishedAt: nowIso,
    version,
    contentHash: contentHash(frozen),
    project: frozen,
  };
  return { ok: true, snapshot, errors: [] };
}

/** 草稿相对已发布快照是否有内容差异（提示作者“改稿未发布”） */
export function draftMatchesSnapshot(project: StoryProject, snapshot: StorySnapshot): boolean {
  return contentHash(project) === snapshot.contentHash;
}
