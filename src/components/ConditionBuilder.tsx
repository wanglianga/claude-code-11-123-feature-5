import type { CompareOp, Condition, StoryProject } from '../core/types';
import { conditionToText } from '../core/condition';
import { defaultCondition } from '../state/projectFactory';

interface Props {
  condition: Condition | null;
  project: StoryProject;
  onChange: (next: Condition | null) => void;
}

/**
 * 条件构造器：只允许拼标记、数量比较与与或非，杜绝自由文本脚本。
 */
export default function ConditionBuilder({ condition, project, onChange }: Props) {
  if (condition === null) {
    return (
      <div className="stack">
        <span className="muted">该选项当前无条件，始终可见。</span>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <button className="small-btn" onClick={() => onChange(defaultCondition('flag'))}>加标记条件</button>
          <button className="small-btn" onClick={() => onChange(defaultCondition('cmp'))}>加数量比较</button>
          <button className="small-btn" onClick={() => onChange(defaultCondition('and'))}>加“与”</button>
          <button className="small-btn" onClick={() => onChange(defaultCondition('or'))}>加“或”</button>
          <button className="small-btn" onClick={() => onChange(defaultCondition('not'))}>加“非”</button>
        </div>
      </div>
    );
  }

  const wrap = (next: Condition) => onChange(next);

  const kindSwitch = (
    <select value={condition.kind} onChange={(e) => onChange(defaultCondition(e.target.value as Condition['kind']))}>
      <option value="flag">标记为真</option>
      <option value="cmp">数量比较</option>
      <option value="and">与（全部成立）</option>
      <option value="or">或（任一成立）</option>
      <option value="not">非（取反）</option>
    </select>
  );

  return (
    <div className={`cond-node ${condition.kind === 'flag' || condition.kind === 'cmp' ? 'leaf' : ''}`}>
      <div className="flex-between" style={{ marginBottom: 6 }}>
        <div style={{ width: 150 }}>{kindSwitch}</div>
        <button className="small-btn danger" onClick={() => onChange(null)}>删除条件</button>
      </div>

      {condition.kind === 'flag' && (
        <select value={condition.flag} onChange={(e) => wrap({ ...condition, flag: e.target.value })}>
          <option value="">— 选择标记 —</option>
          {project.flags.map((f) => (
            <option key={f.id} value={f.id}>{f.name}（{f.id}）</option>
          ))}
        </select>
      )}

      {condition.kind === 'cmp' && (
        <div className="row">
          <select
            value={condition.item}
            onChange={(e) => wrap({ ...condition, item: e.target.value })}
            aria-label="物品"
          >
            <option value="">— 选择物品 —</option>
            {project.items.map((i) => (
              <option key={i.id} value={i.id}>{i.name}（上限 {i.max}）</option>
            ))}
          </select>
          <select
            className="fixed"
            style={{ width: 70 }}
            value={condition.op}
            onChange={(e) => wrap({ ...condition, op: e.target.value as CompareOp })}
            aria-label="比较符"
          >
            <option value=">=">≥</option>
            <option value="<=">≤</option>
            <option value="==">=</option>
            <option value=">">＞</option>
            <option value="<">＜</option>
          </select>
          <input
            className="fixed"
            style={{ width: 90 }}
            type="number"
            value={condition.value}
            onChange={(e) => wrap({ ...condition, value: Number(e.target.value) })}
            aria-label="比较常量"
          />
        </div>
      )}

      {(condition.kind === 'and' || condition.kind === 'or') && (
        <div className="stack">
          {condition.children.map((child, idx) => (
            <ConditionBuilder
              key={idx}
              condition={child}
              project={project}
              onChange={(next) => {
                if (next === null) {
                  wrap({ ...condition, children: condition.children.filter((_, i) => i !== idx) });
                } else {
                  const children = [...condition.children];
                  children[idx] = next;
                  wrap({ ...condition, children });
                }
              }}
            />
          ))}
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <button className="small-btn" onClick={() => wrap({ ...condition, children: [...condition.children, defaultCondition('flag')] })}>
              子条件：标记
            </button>
            <button className="small-btn" onClick={() => wrap({ ...condition, children: [...condition.children, defaultCondition('cmp')] })}>
              子条件：数量
            </button>
            <button className="small-btn" onClick={() => wrap({ ...condition, children: [...condition.children, defaultCondition('not')] })}>
              子条件：非
            </button>
          </div>
        </div>
      )}

      {condition.kind === 'not' && (
        <ConditionBuilder
          condition={condition.child}
          project={project}
          onChange={(next) => wrap({ ...condition, child: next ?? defaultCondition('flag') })}
        />
      )}

      <hr />
      <div className="muted">预览：{conditionToText(condition)}</div>
    </div>
  );
}
