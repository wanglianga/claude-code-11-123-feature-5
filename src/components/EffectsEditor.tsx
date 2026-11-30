import type { Effect, StoryProject } from '../core/types';

interface Props {
  effect: Effect;
  project: StoryProject;
  onChange: (next: Effect) => void;
}

/** 效果编辑：物品整数增减（上限由物品声明约束）、标记置真/置假 */
export default function EffectsEditor({ effect, project, onChange }: Props) {
  const setItemOps = (itemOps: Effect['itemOps']) => onChange({ ...effect, itemOps });
  const setFlags = (setFlags: string[]) => onChange({ ...effect, setFlags });
  const clearFlags = (clearFlags: string[]) => onChange({ ...effect, clearFlags });

  const toggleSet = (list: string[], id: string, commit: (v: string[]) => void) => {
    commit(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  };

  return (
    <div className="stack">
      <div>
        <label>物品增减（同一物品可写多行，执行时先合计再核 [0, 上限]）</label>
        {effect.itemOps.map((op, idx) => (
          <div className="row" key={idx} style={{ marginBottom: 6 }}>
            <select
              value={op.item}
              onChange={(e) =>
                setItemOps(effect.itemOps.map((o, i) => (i === idx ? { ...o, item: e.target.value } : o)))
              }
            >
              <option value="">— 物品 —</option>
              {project.items.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}（0~{item.max}）
                </option>
              ))}
            </select>
            <input
              className="fixed"
              style={{ width: 90 }}
              type="number"
              value={op.delta}
              onChange={(e) =>
                setItemOps(
                  effect.itemOps.map((o, i) => (i === idx ? { ...o, delta: Number(e.target.value) } : o)),
                )
              }
              aria-label="增减量（正为获得，负为失去）"
            />
            <button
              className="small-btn danger fixed"
              onClick={() => setItemOps(effect.itemOps.filter((_, i) => i !== idx))}
            >
              删
            </button>
          </div>
        ))}
        <button
          className="small-btn"
          onClick={() => setItemOps([...effect.itemOps, { item: project.items[0]?.id ?? '', delta: 1 }])}
        >
          + 一行物品变化
        </button>
      </div>

      <div>
        <label>标记置真（执行后为真）</label>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          {project.flags.length === 0 && <span className="muted">尚未声明标记</span>}
          {project.flags.map((f) => (
            <button
              key={f.id}
              className={`small-btn ${effect.setFlags.includes(f.id) ? 'primary' : ''}`}
              onClick={() => toggleSet(effect.setFlags, f.id, setFlags)}
            >
              {f.name}
            </button>
          ))}
        </div>
      </div>

      <div>
        <label>标记置假（执行后为假）</label>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          {project.flags.length === 0 && <span className="muted">尚未声明标记</span>}
          {project.flags.map((f) => (
            <button
              key={f.id}
              className={`small-btn ${effect.clearFlags.includes(f.id) ? 'primary' : ''}`}
              onClick={() => toggleSet(effect.clearFlags, f.id, clearFlags)}
            >
              {f.name}
            </button>
          ))}
        </div>
        {effect.setFlags.some((f) => effect.clearFlags.includes(f)) && (
          <span className="pill err" style={{ marginTop: 6 }}>
            存在同一标记同时置真与置假，发布将被阻止
          </span>
        )}
      </div>
    </div>
  );
}
