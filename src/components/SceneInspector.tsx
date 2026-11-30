import type { Choice, Scene, StoryProject } from '../core/types';
import { conditionToText } from '../core/condition';
import { emptyChoice } from '../state/projectFactory';
import ConditionBuilder from './ConditionBuilder';
import EffectsEditor from './EffectsEditor';

interface Props {
  project: StoryProject;
  scene: Scene;
  selectedChoiceId: string | null;
  onSelectChoice: (choiceId: string | null) => void;
  onChange: (next: StoryProject) => void;
}

export default function SceneInspector({
  project,
  scene,
  selectedChoiceId,
  onSelectChoice,
  onChange,
}: Props) {
  const patchScene = (mutate: (s: Scene) => void) => {
    onChange({
      ...project,
      scenes: project.scenes.map((s) => {
        if (s.id !== scene.id) return s;
        const clone = structuredClone(s);
        mutate(clone);
        return clone;
      }),
      updatedAt: new Date().toISOString(),
    });
  };

  const patchChoice = (choiceId: string, mutate: (c: Choice) => void) => {
    patchScene((s) => {
      const c = s.choices.find((x) => x.id === choiceId);
      if (c) mutate(c);
    });
  };

  const addChoice = () => {
    const choice = emptyChoice(project.scenes.find((s) => s.id !== scene.id)?.id ?? scene.id);
    patchScene((s) => s.choices.push(choice));
    onSelectChoice(choice.id);
  };

  const deleteScene = () => {
    if (!window.confirm(`删除场景「${scene.title}」？指向它的连线会变成悬空连线。`)) return;
    onChange({
      ...project,
      scenes: project.scenes.filter((s) => s.id !== scene.id),
      startSceneId: project.startSceneId === scene.id ? null : project.startSceneId,
      updatedAt: new Date().toISOString(),
    });
    onSelectChoice(null);
  };

  const selected = scene.choices.find((c) => c.id === selectedChoiceId) ?? null;

  return (
    <div className="stack">
      <div className="card">
        <h3>场景属性</h3>
        <div className="stack">
          <div>
            <label>标题</label>
            <input value={scene.title} onChange={(e) => patchScene((s) => { s.title = e.target.value; })} />
          </div>
          <div>
            <label>正文（玩家看到的场景文字）</label>
            <textarea rows={5} value={scene.text} onChange={(e) => patchScene((s) => { s.text = e.target.value; })} />
          </div>
          <div className="row">
            <label className="fixed" style={{ margin: 0 }}>
              <input
                type="checkbox"
                style={{ width: 'auto', marginRight: 6 }}
                checked={scene.ending}
                onChange={(e) => patchScene((s) => { s.ending = e.target.checked; })}
              />
              结局场景（不再提供选择）
            </label>
          </div>
          <div className="row">
            <button
              className="small-btn"
              disabled={project.startSceneId === scene.id}
              onClick={() => onChange({ ...project, startSceneId: scene.id, updatedAt: new Date().toISOString() })}
            >
              {project.startSceneId === scene.id ? '★ 已是起点' : '设为起点'}
            </button>
            <button className="small-btn danger" onClick={deleteScene}>删除场景</button>
          </div>
          <div className="muted">
            画布坐标 ({Math.round(scene.x)}, {Math.round(scene.y)})，可直接在左侧拖拽节点；拖节点右侧圆点到另一节点可连线。
          </div>
        </div>
      </div>

      <div className="card">
        <div className="flex-between">
          <h3 style={{ margin: 0 }}>选择与连线（{scene.choices.length}）</h3>
          <button className="small-btn" disabled={scene.ending} onClick={addChoice}>
            + 新选择
          </button>
        </div>
        {scene.ending && <p className="muted">结局场景的选择不会对玩家显示。</p>}
        <div className="stack" style={{ marginTop: 8 }}>
          {scene.choices.map((c) => (
            <div
              key={c.id}
              className={`choice-item ${selectedChoiceId === c.id ? 'selected' : ''}`}
              onClick={() => onSelectChoice(c.id)}
            >
              <div className="flex-between">
                <strong>{c.text || '（未命名选择）'}</strong>
                <button
                  className="small-btn danger"
                  onClick={(e) => {
                    e.stopPropagation();
                    patchScene((s) => {
                      s.choices = s.choices.filter((x) => x.id !== c.id);
                    });
                    if (selectedChoiceId === c.id) onSelectChoice(null);
                  }}
                >
                  删
                </button>
              </div>
              <div className="muted">
                条件：{conditionToText(c.condition)} · 目标：{project.scenes.find((s) => s.id === c.target)?.title ?? c.target}
              </div>
            </div>
          ))}
          {scene.choices.length === 0 && <span className="muted">暂无选择。</span>}
        </div>
      </div>

      {selected && (
        <div className="card">
          <h3>选择详情</h3>
          <div className="stack">
            <div>
              <label>选项文字</label>
              <input
                value={selected.text}
                onChange={(e) => patchChoice(selected.id, (c) => { c.text = e.target.value; })}
              />
            </div>
            <div>
              <label>连线目标场景</label>
              <select
                value={selected.target}
                onChange={(e) => patchChoice(selected.id, (c) => { c.target = e.target.value; })}
              >
                {project.scenes.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.title || s.id}{s.ending ? '（结局）' : ''}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label>显示条件（先按旧状态判断，不成立则玩家看不到该选项）</label>
              <ConditionBuilder
                condition={selected.condition}
                project={project}
                onChange={(next) => patchChoice(selected.id, (c) => { c.condition = next; })}
              />
            </div>
            <div>
              <label>效果（全部校验通过后才会同时应用）</label>
              <EffectsEditor
                effect={selected.effects}
                project={project}
                onChange={(next) => patchChoice(selected.id, (c) => { c.effects = next; })}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
