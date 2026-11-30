import { describe, expect, it } from 'vitest';
import {
  deleteSave,
  listSavesOfSnapshot,
  listSnapshots,
  loadDraft,
  putSave,
  putSnapshot,
  saveDraft,
} from '../db/storage';
import { createSampleStory } from '../core/sampleStory';
import { publishProject } from '../core/publish';
import { createSave, verifySaveBinding } from '../core/transfer';
import { initialState } from '../core/engine';

describe('IndexedDB 存储往返', () => {
  it('草稿、快照、存档分别写入并读出', async () => {
    const project = createSampleStory();
    project.id = `p-${Math.random().toString(36).slice(2)}`;
    await saveDraft(project);
    const loaded = await loadDraft(project.id);
    expect(loaded?.title).toBe('雾灯塔');
    expect(loaded?.scenes).toHaveLength(9);

    const published = publishProject(project, [], new Date().toISOString());
    expect(published.ok).toBe(true);
    const snapshot = published.snapshot!;
    await putSnapshot(snapshot);
    const all = await listSnapshots();
    expect(all.some((s) => s.snapshotId === snapshot.snapshotId)).toBe(true);

    const state = initialState(project);
    const save = createSave(snapshot, state, [], '测试存档', new Date().toISOString());
    await putSave(save);
    const saves = await listSavesOfSnapshot(snapshot.snapshotId);
    expect(saves.some((x) => x.saveId === save.saveId)).toBe(true);
    expect(verifySaveBinding(saves.find((x) => x.saveId === save.saveId)!, snapshot)).toBe(true);

    await deleteSave(save.saveId);
    const after = await listSavesOfSnapshot(snapshot.snapshotId);
    expect(after.some((x) => x.saveId === save.saveId)).toBe(false);
  });

  it('存档绑定校验：换内容哈希即不匹配', async () => {
    const project = createSampleStory();
    project.id = `p-${Math.random().toString(36).slice(2)}`;
    const snapshot = publishProject(project, [], new Date().toISOString()).snapshot!;
    const save = createSave(snapshot, initialState(project), [], 'x', new Date().toISOString());
    const tampered = { ...save, contentHash: '00000000' };
    expect(verifySaveBinding(tampered, snapshot)).toBe(false);
  });
});
