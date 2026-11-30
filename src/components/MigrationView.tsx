import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  MigrationContract,
  MigrationPreview,
  SaveSlot,
  StorySnapshot,
} from '../core/types';
import {
  contractStillValid,
  previewDirect,
  previewReplay,
} from '../core/migration';
import { createMigratedSave } from '../core/transfer';
import {
  createMigratedSaveIdempotent,
  listSavesOfProject,
} from '../db/storage';
import { getScene } from '../core/engine';
import { useToast } from '../state/toast';

interface Props {
  projectId: string;
  snapshots: StorySnapshot[];
  contracts: MigrationContract[];
  active: boolean;
  onPlaySnapshot: (snapshotId: string) => void;
}

/**
 * 玩家侧版本迁移中心：
 * 旧作品与旧档继续可玩；玩家选定旧档与作者合同后，分别预览“直接转换/选择重放”两种合同，
 * 看清状态差异、原因与具体冲突，确认后才另建带来源的新档（取消不碰原档，重复请求幂等）。
 */
export default function MigrationView({ projectId, snapshots, contracts, active, onPlaySnapshot }: Props) {
  const toast = useToast();
  const [saves, setSaves] = useState<SaveSlot[]>([]);
  const [saveId, setSaveId] = useState('');
  const [contractId, setContractId] = useState('');
  const [preview, setPreview] = useState<MigrationPreview | null>(null);
  const [createdTargetId, setCreatedTargetId] = useState<string | null>(null);

  const refresh = useCallback(
    () => listSavesOfProject(projectId).then((all) => {
      const sorted = [...all].sort((a, b) => b.savedAt.localeCompare(a.savedAt));
      setSaves(sorted);
      return sorted;
    }),
    [projectId],
  );

  // 视图常驻（按标签隐藏），每次切到迁移中心都重新拉取，确保玩家刚存的旧档立刻可见
  useEffect(() => {
    if (active) refresh().catch(() => undefined);
  }, [active, refresh]);

  const snapshotOf = (id: string) => snapshots.find((s) => s.snapshotId === id);

  const selectedSave = saves.find((s) => s.saveId === saveId) ?? null;

  // 仅展示以所选旧档所在快照为来源、且属于本作品的合同
  const applicableContracts = useMemo(() => {
    if (!selectedSave) return [];
    return contracts.filter((c) => c.projectId === projectId && c.sourceSnapshotId === selectedSave.snapshotId);
  }, [contracts, selectedSave, projectId]);

  const selectedContract = applicableContracts.find((c) => c.contractId === contractId) ?? null;

  // 选了新旧档后重置合同与预览
  useEffect(() => {
    setContractId('');
    setPreview(null);
    setCreatedTargetId(null);
  }, [saveId]);

  const runPreview = (method: 'direct' | 'replay') => {
    if (!selectedSave || !selectedContract) {
      toast('请先选择旧档与迁移合同', 'err');
      return;
    }
    const source = snapshotOf(selectedContract.sourceSnapshotId);
    const target = snapshotOf(selectedContract.targetSnapshotId);
    if (!source || !target || !contractStillValid(selectedContract, source, target)) {
      toast('合同绑定的发布版本已变化（作者再次发稿），请让作者重新声明后再预览', 'err');
      setPreview(null);
      return;
    }
    const result = method === 'direct'
      ? previewDirect(selectedSave, selectedContract, source, target)
      : previewReplay(selectedSave, selectedContract, source, target);
    setPreview(result);
    setCreatedTargetId(null);
  };

  const confirm = async () => {
    if (!selectedSave || !selectedContract || !preview) return;
    const source = snapshotOf(selectedContract.sourceSnapshotId);
    const target = snapshotOf(selectedContract.targetSnapshotId);
    if (!source || !target) {
      toast('找不到合同绑定的发布快照，拒绝迁移', 'err');
      return;
    }
    // 确认瞬间重新核对旧档、新发布与映射版本哈希，并重新算一次预览，杜绝基于过期结果建仓
    const fresh = preview.method === 'direct'
      ? previewDirect(selectedSave, selectedContract, source, target)
      : previewReplay(selectedSave, selectedContract, source, target);
    if (!fresh.feasible) {
      setPreview(fresh);
      toast('迁移已不再可行（预览存在冲突），未创建新档', 'err');
      return;
    }
    try {
      const migrated = createMigratedSave(fresh, selectedSave, target, new Date().toISOString());
      const { save: stored, created } = await createMigratedSaveIdempotent(migrated);
      setCreatedTargetId(target.snapshotId);
      await refresh();
      if (created) {
        toast(`已另建迁移档（${fresh.method === 'direct' ? '直接转换' : '选择重放'}），原档未改动`, 'ok');
      } else {
        toast('该迁移此前已确认过，幂等返回已有迁移档，未重复执行效果', 'ok');
      }
      void stored;
      setPreview(fresh);
    } catch (e) {
      toast(`迁移失败：${(e as Error).message}`, 'err');
    }
  };

  return (
    <div className="full-height" style={{ maxWidth: 960, margin: '0 auto', width: '100%' }}>
      <div className="card">
        <h3>版本迁移中心</h3>
        <p className="muted">
          作者修订并重新发布后，旧作品与旧档<strong>继续可以玩</strong>。在这里先看清升级会保留哪些经历，
          再决定继续旧版，还是采用作者声明的迁移合同另建新档。映射全部按稳定 id，不会因同名场景自动猜测。
        </p>
      </div>

      <div className="card" style={{ marginTop: 14 }}>
        <h3>1. 选择要迁移的旧档（{saves.length}）</h3>
        {saves.length === 0 && <p className="muted">本作品还没有任何存档。先到「玩家试玩」里玩并保存进度。</p>}
        <div className="stack">
          {saves.map((save) => {
            const snap = snapshotOf(save.snapshotId);
            const sceneTitle = snap ? getScene(snap.project, save.state.sceneId)?.title ?? save.state.sceneId : save.state.sceneId;
            return (
              <label key={save.saveId} className="choice-item" style={{ cursor: 'pointer' }}>
                <div className="flex-between">
                  <span>
                    <input
                      type="radio"
                      name="migrate-save"
                      style={{ width: 'auto', marginRight: 8 }}
                      checked={saveId === save.saveId}
                      onChange={() => setSaveId(save.saveId)}
                    />
                    <strong>{save.label}</strong>
                    {save.migratedFrom && (
                      <span className="pill info" style={{ marginLeft: 8 }}>
                        迁移档·{save.migratedFrom.method === 'direct' ? '直接转换' : '选择重放'}
                      </span>
                    )}
                  </span>
                  <span className="muted">v{save.migratedFrom?.sourceVersion ?? snap?.version ?? '?'} → 当前绑定 v{snap?.version ?? '?'}</span>
                </div>
                <div className="muted" style={{ marginTop: 4 }}>
                  场景：{sceneTitle} · 历程 {save.history.length} 步 · 保存于 {new Date(save.savedAt).toLocaleString()}
                </div>
              </label>
            );
          })}
        </div>
      </div>

      {selectedSave && (
        <div className="card" style={{ marginTop: 14 }}>
          <h3>2. 选择作者声明的迁移合同</h3>
          {applicableContracts.length === 0 && (
            <p className="pill warn">该旧档所在版本还没有作者声明的迁移合同，只能继续旧版或等待作者补约定。</p>
          )}
          <div className="stack">
            {applicableContracts.map((c) => {
              const source = snapshotOf(c.sourceSnapshotId);
              const target = snapshotOf(c.targetSnapshotId);
              const valid = !!source && !!target && contractStillValid(c, source, target);
              return (
                <label key={c.contractId} className="choice-item" style={{ cursor: 'pointer' }}>
                  <div className="flex-between">
                    <span>
                      <input
                        type="radio"
                        name="migrate-contract"
                        style={{ width: 'auto', marginRight: 8 }}
                        checked={contractId === c.contractId}
                        onChange={() => setContractId(c.contractId)}
                      />
                      <strong>v{c.sourceVersion} → v{c.targetVersion}</strong>
                      <span className={`pill ${valid ? 'ok' : 'err'}`} style={{ marginLeft: 8 }}>
                        {valid ? '映射版本有效' : '已失效（一端再次发稿）'}
                      </span>
                    </span>
                    <span className="mono muted">{c.contractId.slice(-10)}</span>
                  </div>
                  <div className="muted" style={{ marginTop: 4 }}>
                    {c.itemMaps.length} 物品映射 · {Object.keys(c.sceneMap).length} 场景 · {Object.keys(c.flagMap).length} 标记 · {c.choiceMaps.length} 选择映射
                  </div>
                </label>
              );
            })}
          </div>
          <div className="row" style={{ marginTop: 10 }}>
            <button className="small-btn" onClick={() => onPlaySnapshot(selectedSave.snapshotId)}>
              继续玩旧版（不迁移）
            </button>
            <button className="small-btn primary" disabled={!selectedContract} onClick={() => runPreview('direct')}>
              预览直接转换
            </button>
            <button className="small-btn primary" disabled={!selectedContract} onClick={() => runPreview('replay')}>
              预览选择重放
            </button>
          </div>
        </div>
      )}

      {preview && <PreviewPanel preview={preview} onConfirm={confirm} onCancel={() => setPreview(null)} />}

      {createdTargetId && (
        <div className="card" style={{ marginTop: 14, borderColor: '#bbf7d0' }}>
          <h3 style={{ color: 'var(--ok)' }}>迁移档已创建</h3>
          <p className="muted">
            新档带来源信息（合同、方式、状态差异、幂等键），可在「玩家试玩」进入目标版本后读取，再真正走一步验证它符合新作品规则。
          </p>
          <button className="small-btn primary" onClick={() => onPlaySnapshot(createdTargetId)}>
            进入新版本试玩迁移档
          </button>
        </div>
      )}
    </div>
  );
}

function PreviewPanel({
  preview,
  onConfirm,
  onCancel,
}: {
  preview: MigrationPreview;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const isDirect = preview.method === 'direct';
  return (
    <div className="card" style={{ marginTop: 14, borderColor: preview.feasible ? '#bfdbfe' : '#fecaca' }}>
      <div className="flex-between">
        <h3>
          迁移预览 · {isDirect ? '直接转换合同（保进度、不重放）' : '选择重放合同（新稿初态重放经历）'}
        </h3>
        <span className={`pill ${preview.feasible ? 'ok' : 'err'}`}>
          {preview.feasible ? '可迁移' : '停在冲突'}
        </span>
      </div>
      <p className="muted">{preview.summary}</p>
      <p className="pill warn" style={{ marginTop: 6 }}>
        两种合同得到的状态可能不同，它们都不是原经历的“无损恢复”；请依据下方差异与原因确认。
      </p>

      <h3 style={{ marginTop: 12 }}>状态差异</h3>
      {preview.changes.length === 0 && <p className="muted">无差异。</p>}
      <table className="stats">
        <thead>
          <tr><th>对象</th><th>旧版</th><th>新版（预览结果）</th><th>依据/原因</th></tr>
        </thead>
        <tbody>
          {preview.changes.map((c, i) => (
            <tr key={i}>
              <td>{c.label}</td>
              <td>{c.oldValue}</td>
              <td>{c.newValue}</td>
              <td className="muted">{c.basis}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {preview.replaySteps.length > 0 && (
        <>
          <h3 style={{ marginTop: 12 }}>重放逐步记录（新版规则）</h3>
          {preview.replaySteps.map((step) => (
            <div key={step.index} className={`route-step ${step.ok ? '' : 'replay-current'}`}>
              <strong>第 {step.index} 步</strong>：{step.oldChoiceText} → {step.newChoiceText}
              <div className="muted">
                新版条件：{step.newConditionText ?? '无条件'}（{step.conditionPassed ? '成立' : '不成立'}） ·
                效果：{step.newEffectTexts.length > 0 ? step.newEffectTexts.join('；') : '无'}
              </div>
            </div>
          ))}
        </>
      )}

      {preview.conflicts.length > 0 && (
        <>
          <h3 style={{ marginTop: 12, color: 'var(--danger)' }}>具体冲突（不会自动猜测，也不会建仓）</h3>
          {preview.conflicts.map((c, i) => (
            <div key={i} className="issue error">
              {c.stepIndex > 0 ? `[第 ${c.stepIndex} 步 · ${c.code}] ` : `[${c.code}] `}{c.message}
              {c.detail && <div className="muted">{c.detail}</div>}
            </div>
          ))}
        </>
      )}

      <div className="row" style={{ marginTop: 12 }}>
        <button className="primary" disabled={!preview.feasible} onClick={onConfirm}>
          确认采用此合同并另建新档
        </button>
        <button onClick={onCancel}>取消（不改动原档）</button>
      </div>
    </div>
  );
}
