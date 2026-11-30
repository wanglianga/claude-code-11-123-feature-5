import { useEffect, useMemo, useState } from 'react';
import type {
  ItemMapEntry,
  MigrationContract,
  StorySnapshot,
} from '../core/types';
import { diffProjects, type VersionDiff } from '../core/diff';
import {
  contractStillValid,
  emptyContractFromDiff,
  validateContract,
} from '../core/migration';

interface Props {
  projectId: string;
  snapshots: StorySnapshot[];
  contracts: MigrationContract[];
  onSave: (contract: MigrationContract) => void;
  onDelete: (contractId: string) => void;
}

/**
 * 作者侧迁移合同编辑器：选择旧/新两个发布版本，查看按稳定 id 的版本差异，
 * 并通过下拉声明场景、标记、物品（含一分为多与有界数量转换）、选择映射。
 * 保存前做引用与哈希体检；合同绑定两端内容哈希，任一端再发稿即标红失效。
 */
export default function MigrationContractEditor({
  projectId,
  snapshots,
  contracts,
  onSave,
  onDelete,
}: Props) {
  const mine = useMemo(
    () => snapshots.filter((s) => s.projectId === projectId).sort((a, b) => a.version - b.version),
    [snapshots, projectId],
  );
  const [sourceId, setSourceId] = useState('');
  const [targetId, setTargetId] = useState('');
  const [draft, setDraft] = useState<MigrationContract | null>(null);
  const [errors, setErrors] = useState<string[]>([]);

  const source = mine.find((s) => s.snapshotId === sourceId) ?? null;
  const target = mine.find((s) => s.snapshotId === targetId) ?? null;

  // 选定一对版本后，按 id 恒等/搬运关系预填一份可编辑合同
  useEffect(() => {
    if (source && target && source.snapshotId !== target.snapshotId) {
      setDraft(emptyContractFromDiff(source, target, new Date().toISOString()));
      setErrors([]);
    } else {
      setDraft(null);
    }
  }, [sourceId, targetId, source?.contentHash, target?.contentHash]);

  const diff: VersionDiff | null = useMemo(
    () => (source && target ? diffProjects(source.project, target.project) : null),
    [source, target],
  );

  if (mine.length < 2) {
    return (
      <div className="card">
        <h3>版本迁移合同</h3>
        <p className="muted">
          至少需要同一作品的两个已发布快照才能声明迁移映射。当前只有 {mine.length} 个版本，
          请先修改草稿并再次发布。
        </p>
      </div>
    );
  }

  const patchDraft = (mutate: (c: MigrationContract) => void) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const next = structuredClone(prev);
      mutate(next);
      return next;
    });
  };

  const setSceneMap = (oldId: string, newId: string) => {
    patchDraft((c) => {
      if (newId === '') delete c.sceneMap[oldId];
      else c.sceneMap[oldId] = newId;
    });
  };
  const setFlagMap = (oldId: string, newId: string) => {
    patchDraft((c) => {
      if (newId === '') delete c.flagMap[oldId];
      else c.flagMap[oldId] = newId;
    });
  };
  const updateItemEntry = (idx: number, patch: Partial<ItemMapEntry>) => {
    patchDraft((c) => {
      c.itemMaps[idx] = { ...c.itemMaps[idx], ...patch };
    });
  };
  const updateItemConvert = (idx: number, kind: 'carry' | 'fixed', amount?: number) => {
    patchDraft((c) => {
      c.itemMaps[idx].convert = kind === 'carry' ? { kind: 'carry' } : { kind: 'fixed', amount: amount ?? 0 };
    });
  };
  const addItemSplit = (oldItem: string) => {
    patchDraft((c) => {
      const firstNew = target?.project.items[0]?.id ?? '';
      c.itemMaps.push({ oldItem, newItem: firstNew, convert: { kind: 'carry' } });
    });
  };
  const removeItemEntry = (idx: number) => {
    patchDraft((c) => {
      c.itemMaps.splice(idx, 1);
    });
  };
  const updateChoiceEntry = (
    idx: number,
    patch: Partial<MigrationContract['choiceMaps'][number]>,
  ) => {
    patchDraft((c) => {
      c.choiceMaps[idx] = { ...c.choiceMaps[idx], ...patch };
    });
  };

  const save = () => {
    if (!draft || !source || !target) return;
    const found = validateContract(draft, source, target);
    if (found.length > 0) {
      setErrors(found);
      return;
    }
    setErrors([]);
    onSave(draft);
  };

  return (
    <div className="stack">
      <div className="card">
        <h3>版本迁移合同（按稳定 id 声明，绝不按同名猜测）</h3>
        <p className="muted">
          选择旧发布版本（玩家旧档所在）与新发布版本。系统先按 id 预填恒等映射，
          作者再补场景改名、物品一分为多、固定数量与选择映射；合同保存后绑定两端内容哈希。
        </p>
        <div className="row">
          <div>
            <label>旧版本（迁移来源）</label>
            <select value={sourceId} onChange={(e) => setSourceId(e.target.value)} aria-label="旧版本">
              <option value="">— 选择旧快照 —</option>
              {mine.map((s) => (
                <option key={s.snapshotId} value={s.snapshotId}>v{s.version} · {s.title}</option>
              ))}
            </select>
          </div>
          <div>
            <label>新版本（迁移目标）</label>
            <select value={targetId} onChange={(e) => setTargetId(e.target.value)} aria-label="新版本">
              <option value="">— 选择新快照 —</option>
              {mine.map((s) => (
                <option key={s.snapshotId} value={s.snapshotId}>v{s.version} · {s.title}</option>
              ))}
            </select>
          </div>
        </div>
        {source && target && source.snapshotId === target.snapshotId && (
          <p className="pill err" style={{ marginTop: 8 }}>旧版本与新版本不能是同一个快照。</p>
        )}
      </div>

      {diff && source && target && (
        <DiffCard diff={diff} />
      )}

      {draft && source && target && (
        <>
          <div className="card">
            <h3>场景映射（旧场景 id → 新场景 id）</h3>
            <p className="muted">旧档当前场景若在此找不到映射，直接转换会停在冲突，不会送到同名新场景。</p>
            {source.project.scenes.map((s) => (
              <div className="row" key={s.id} style={{ marginBottom: 6 }}>
                <span className="mono fixed" style={{ flex: '0 0 38%' }}>{s.title}（{s.id}）</span>
                <select
                  className="fixed"
                  value={draft.sceneMap[s.id] ?? ''}
                  onChange={(e) => setSceneMap(s.id, e.target.value)}
                  aria-label={`场景映射 ${s.id}`}
                >
                  <option value="">— 无映射（冲突） —</option>
                  {target.project.scenes.map((n) => (
                    <option key={n.id} value={n.id}>{n.title}（{n.id}）</option>
                  ))}
                </select>
              </div>
            ))}
          </div>

          <div className="card">
            <h3>标记映射（旧标记 id → 新标记 id）</h3>
            {source.project.flags.length === 0 && <p className="muted">旧版本没有标记。</p>}
            {source.project.flags.map((f) => (
              <div className="row" key={f.id} style={{ marginBottom: 6 }}>
                <span className="mono fixed" style={{ flex: '0 0 38%' }}>{f.name}（{f.id}）</span>
                <select
                  className="fixed"
                  value={draft.flagMap[f.id] ?? ''}
                  onChange={(e) => setFlagMap(f.id, e.target.value)}
                  aria-label={`标记映射 ${f.id}`}
                >
                  <option value="">— 无映射（持有时冲突） —</option>
                  {target.project.flags.map((n) => (
                    <option key={n.id} value={n.id}>{n.name}（{n.id}）</option>
                  ))}
                </select>
              </div>
            ))}
          </div>

          <div className="card">
            <h3>物品映射与有界数量转换（同一旧物品可一分为多）</h3>
            <p className="muted">
              carry＝原样搬运并按新上限裁剪；fixed＝无论旧数量给固定值。旧档持有却完全没有映射的物品会报冲突，不静默丢背包。
            </p>
            {source.project.items.map((oldItem) => {
              const rows = draft.itemMaps
                .map((entry, idx) => ({ entry, idx }))
                .filter(({ entry }) => entry.oldItem === oldItem.id);
              return (
                <div key={oldItem.id} className="choice-item" style={{ marginBottom: 8 }}>
                  <strong>{oldItem.name}（{oldItem.id}，旧上限 {oldItem.max}）</strong>
                  {rows.map(({ entry, idx }) => (
                    <div className="row" key={idx} style={{ marginTop: 6 }}>
                      <select
                        value={entry.newItem}
                        onChange={(e) => updateItemEntry(idx, { newItem: e.target.value })}
                        aria-label={`物品映射目标 ${oldItem.id}`}
                      >
                        {target.project.items.map((n) => (
                          <option key={n.id} value={n.id}>{n.name}（{n.id}，上限 {n.max}）</option>
                        ))}
                      </select>
                      <select
                        className="fixed"
                        style={{ width: 130 }}
                        value={entry.convert.kind}
                        onChange={(e) => updateItemConvert(idx, e.target.value as 'carry' | 'fixed',
                          entry.convert.kind === 'fixed' ? entry.convert.amount : 0)}
                        aria-label="数量转换方式"
                      >
                        <option value="carry">原样搬运</option>
                        <option value="fixed">固定数量</option>
                      </select>
                      {entry.convert.kind === 'fixed' && (
                        <input
                          className="fixed"
                          style={{ width: 90 }}
                          type="number"
                          min={0}
                          value={entry.convert.amount}
                          onChange={(e) => updateItemConvert(idx, 'fixed', Number(e.target.value))}
                          aria-label="固定数量"
                        />
                      )}
                      <button className="small-btn danger fixed" onClick={() => removeItemEntry(idx)}>删此行</button>
                    </div>
                  ))}
                  <div style={{ marginTop: 6 }}>
                    <button className="small-btn" onClick={() => addItemSplit(oldItem.id)}>+ 拆分到另一个新物品</button>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="card">
            <h3>选择映射（供“选择重放”合同在新稿初态重放经历）</h3>
            <p className="muted">旧选择在新版被删除时，若不补映射，重放会停在该步并报告具体冲突。</p>
            {source.project.scenes.flatMap((s) =>
              s.choices.map((choice) => {
                const idx = draft.choiceMaps.findIndex(
                  (m) => m.oldScene === s.id && m.oldChoice === choice.id,
                );
                if (idx < 0) return null;
                const entry = draft.choiceMaps[idx];
                const newScene = target.project.scenes.find((n) => n.id === entry.newScene);
                return (
                  <div className="row" key={`${s.id}/${choice.id}`} style={{ marginBottom: 6 }}>
                    <span className="mono fixed" style={{ flex: '0 0 34%', fontSize: 12 }}>
                      {s.title} / {choice.text}
                    </span>
                    <select
                      value={entry.newScene}
                      onChange={(e) => updateChoiceEntry(idx, { newScene: e.target.value, newChoice: '' })}
                      aria-label="重放目标场景"
                    >
                      {target.project.scenes.map((n) => (
                        <option key={n.id} value={n.id}>{n.title}（{n.id}）</option>
                      ))}
                    </select>
                    <select
                      value={entry.newChoice}
                      onChange={(e) => updateChoiceEntry(idx, { newChoice: e.target.value })}
                      aria-label="重放目标选择"
                    >
                      <option value="">— 选择新选项 —</option>
                      {newScene?.choices.map((c) => (
                        <option key={c.id} value={c.id}>{c.text}（{c.id}）</option>
                      ))}
                    </select>
                  </div>
                );
              }),
            )}
          </div>

          {errors.length > 0 && (
            <div className="card" style={{ borderColor: '#fecaca' }}>
              <h3 style={{ color: 'var(--danger)' }}>合同体检未通过</h3>
              {errors.map((e, i) => (
                <div key={i} className="issue error">{e}</div>
              ))}
            </div>
          )}

          <div className="row">
            <button className="primary" onClick={save}>保存迁移合同</button>
            <span className="muted">保存后玩家即可在迁移中心选用本合同预览两种迁移方式。</span>
          </div>
        </>
      )}

      <div className="card">
        <h3>本作品已声明的合同（{contracts.length}）</h3>
        {contracts.length === 0 && <p className="muted">还没有合同。</p>}
        {contracts.map((c) => {
          const s = snapshots.find((x) => x.snapshotId === c.sourceSnapshotId);
          const t = snapshots.find((x) => x.snapshotId === c.targetSnapshotId);
          const valid = s && t && contractStillValid(c, s, t);
          return (
            <div key={c.contractId} className="choice-item" style={{ marginBottom: 8 }}>
              <div className="flex-between">
                <strong>
                  v{c.sourceVersion} → v{c.targetVersion}
                  <span className={`pill ${valid ? 'ok' : 'err'}`} style={{ marginLeft: 8 }}>
                    {valid ? '映射版本有效' : '已失效（一端已再次发稿）'}
                  </span>
                </strong>
                <button className="small-btn danger fixed" onClick={() => onDelete(c.contractId)}>删除</button>
              </div>
              <div className="mono muted" style={{ marginTop: 4 }}>
                {c.itemMaps.length} 物品映射 · {Object.keys(c.sceneMap).length} 场景 · {Object.keys(c.flagMap).length} 标记 · {c.choiceMaps.length} 选择
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function DiffCard({ diff }: { diff: VersionDiff }) {
  const Section = ({ title, items }: { title: string; items: { id: string; name: string; detail: string }[] }) =>
    items.length === 0 ? null : (
      <div style={{ marginBottom: 8 }}>
        <strong>{title}（{items.length}）</strong>
        {items.map((it) => (
          <div key={it.id} className="muted" style={{ fontSize: 12 }}>· {it.detail}</div>
        ))}
      </div>
    );
  return (
    <div className="card">
      <h3>发布版本差异（按稳定 id 比对）</h3>
      {!diff.hasChanges && <p className="pill ok">两个版本内容完全一致，无需迁移。</p>}
      <Section title="新增场景" items={diff.scenes.added} />
      <Section title="删除场景" items={diff.scenes.removed} />
      <Section title="场景改名" items={diff.scenes.renamed} />
      <Section title="正文改动" items={diff.scenes.textChanged} />
      <Section title="新增物品" items={diff.items.added} />
      <Section title="删除物品" items={diff.items.removed} />
      <Section title="物品改名" items={diff.items.renamed} />
      <Section title="物品上限变化" items={diff.items.maxChanged} />
      <Section title="新增标记" items={diff.flags.added} />
      <Section title="删除标记" items={diff.flags.removed} />
      <Section title="标记改名" items={diff.flags.renamed} />
      {diff.choices.length > 0 && (
        <div>
          <strong>选择变化（{diff.choices.length}）</strong>
          {diff.choices.map((c, i) => (
            <div key={i} className="muted" style={{ fontSize: 12 }}>
              · [{c.change === 'added' ? '新增' : c.change === 'removed' ? '删除' : '修改'}] {c.sceneTitle} / {c.text}
              {c.details.map((d, j) => <div key={j} style={{ paddingLeft: 12 }}>– {d}</div>)}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
