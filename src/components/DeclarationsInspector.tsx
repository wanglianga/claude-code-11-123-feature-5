import { uid } from '../core/hash';
import type { StoryProject } from '../core/types';

interface Props {
  project: StoryProject;
  onChange: (next: StoryProject) => void;
}

/** 物品（含整数上限）、布尔标记与初态声明 */
export default function DeclarationsInspector({ project, onChange }: Props) {
  const patch = (mutate: (p: StoryProject) => void) => {
    const clone = structuredClone(project);
    mutate(clone);
    clone.updatedAt = new Date().toISOString();
    onChange(clone);
  };

  return (
    <div className="stack">
      <div className="card">
        <div className="flex-between">
          <h3 style={{ margin: 0 }}>物品声明（整数数量 + 显式上限）</h3>
          <button
            className="small-btn"
            onClick={() =>
              patch((p) => {
                const id = uid('item');
                p.items.push({ id, name: '新物品', max: 1 });
                p.initialInventory[id] = 0;
              })
            }
          >
            + 物品
          </button>
        </div>
        {project.items.map((item) => (
          <div className="row" key={item.id} style={{ marginTop: 8 }}>
            <input
              value={item.name}
              aria-label="物品名称"
              onChange={(e) => patch((p) => { p.items.find((i) => i.id === item.id)!.name = e.target.value; })}
            />
            <input
              className="fixed"
              style={{ width: 84 }}
              type="number"
              min={1}
              value={item.max}
              aria-label="数量上限"
              onChange={(e) => patch((p) => { p.items.find((i) => i.id === item.id)!.max = Number(e.target.value); })}
            />
            <input
              className="fixed"
              style={{ width: 84 }}
              type="number"
              min={0}
              value={project.initialInventory[item.id] ?? 0}
              aria-label="初始数量"
              onChange={(e) => patch((p) => { p.initialInventory[item.id] = Number(e.target.value); })}
            />
            <button
              className="small-btn danger fixed"
              onClick={() =>
                patch((p) => {
                  p.items = p.items.filter((i) => i.id !== item.id);
                  delete p.initialInventory[item.id];
                })
              }
            >
              删
            </button>
          </div>
        ))}
        <div className="muted" style={{ marginTop: 6 }}>每行依次为：名称 · 上限 · 初始数量（须在 [0, 上限]）。</div>
      </div>

      <div className="card">
        <div className="flex-between">
          <h3 style={{ margin: 0 }}>布尔标记声明</h3>
          <button
            className="small-btn"
            onClick={() => patch((p) => p.flags.push({ id: uid('flag'), name: '新标记' }))}
          >
            + 标记
          </button>
        </div>
        {project.flags.map((flag) => (
          <div className="row" key={flag.id} style={{ marginTop: 8 }}>
            <input
              value={flag.name}
              aria-label="标记名称"
              onChange={(e) => patch((p) => { p.flags.find((f) => f.id === flag.id)!.name = e.target.value; })}
            />
            <label className="fixed" style={{ margin: 0, whiteSpace: 'nowrap' }}>
              <input
                type="checkbox"
                style={{ width: 'auto', marginRight: 4 }}
                checked={project.initialFlags.includes(flag.id)}
                onChange={(e) =>
                  patch((p) => {
                    p.initialFlags = e.target.checked
                      ? [...p.initialFlags, flag.id]
                      : p.initialFlags.filter((f) => f !== flag.id);
                  })
                }
              />
              初态为真
            </label>
            <button
              className="small-btn danger fixed"
              onClick={() =>
                patch((p) => {
                  p.flags = p.flags.filter((f) => f.id !== flag.id);
                  p.initialFlags = p.initialFlags.filter((f) => f !== flag.id);
                })
              }
            >
              删
            </button>
          </div>
        ))}
        {project.flags.length === 0 && <div className="muted" style={{ marginTop: 6 }}>暂无标记。</div>}
      </div>
    </div>
  );
}
