import { useMemo, useState } from 'react';
import type {
  RouteStep,
  SearchAlgorithm,
  SearchResult,
  StoryProject,
  StoryState,
} from '../core/types';
import { initialState } from '../core/engine';
import { searchRoute } from '../core/search';
import { contentHash } from '../core/hash';
import { hasBlockingErrors, validateProject } from '../core/validation';

interface Props {
  project: StoryProject;
  onReplay: (route: RouteStep[]) => void;
}

export default function VerifyView({ project, onReplay }: Props) {
  const [algorithm, setAlgorithm] = useState<SearchAlgorithm>('BFS');
  const endings = useMemo(() => project.scenes.filter((s) => s.ending), [project]);
  const [targetId, setTargetId] = useState<string>(endings[0]?.id ?? '');
  const [budget, setBudget] = useState(20000);
  const [invOverride, setInvOverride] = useState<Record<string, number>>({});
  const [flagsOverride, setFlagsOverride] = useState<Record<string, boolean>>({});
  const [result, setResult] = useState<SearchResult | null>(null);
  const [ranHash, setRanHash] = useState<string | null>(null);

  const issues = useMemo(() => validateProject(project), [project]);
  const blocked = hasBlockingErrors(issues);
  const currentHash = contentHash(project);
  const stale = ranHash !== null && ranHash !== currentHash;

  const effectiveTarget = targetId || endings[0]?.id || '';

  const buildStart = (): StoryState => {
    const base = initialState(project);
    project.items.forEach((item) => {
      if (invOverride[item.id] !== undefined) base.inventory[item.id] = invOverride[item.id];
    });
    base.flags = project.flags
      .map((f) => f.id)
      .filter((id) => (flagsOverride[id] !== undefined ? flagsOverride[id] : project.initialFlags.includes(id)));
    return base;
  };

  const run = () => {
    if (!project.startSceneId) return;
    if (!effectiveTarget) return;
    const r = searchRoute(project, buildStart(), effectiveTarget, algorithm, Math.max(1, Math.floor(budget)));
    setResult(r);
    setRanHash(currentHash);
  };

  const startStatePreview = buildStart();

  return (
    <div className="workspace">
      <div className="side-stack">
        <div className="card">
          <h3>验证配置</h3>
          {blocked && (
            <div className="issue error">
              工程存在阻止发布的错误，验证结果只反映当前草稿；请先在「校验发布」页解决。
            </div>
          )}
          <div className="stack">
            <div>
              <label>搜索算法</label>
              <div className="row">
                <button
                  className={`small-btn ${algorithm === 'BFS' ? 'primary' : ''}`}
                  onClick={() => setAlgorithm('BFS')}
                >
                  BFS 广度优先
                </button>
                <button
                  className={`small-btn ${algorithm === 'IDDFS' ? 'primary' : ''}`}
                  onClick={() => setAlgorithm('IDDFS')}
                >
                  IDDFS 逐深加深
                </button>
              </div>
              <p className="muted" style={{ marginTop: 6 }}>
                {algorithm === 'BFS'
                  ? '全局 visited 按完整状态去重，少重复展开；宽分支下同时保存的状态更多。'
                  : '每轮深度限制 +1，只阻止当前路径上的循环；同时存量小，但浅层会被反复展开。'}
              </p>
            </div>

            <div>
              <label>目标结局场景</label>
              <select value={effectiveTarget} onChange={(e) => setTargetId(e.target.value)}>
                {endings.length === 0 && <option value="">（工程还没有结局场景）</option>}
                {endings.map((s) => (
                  <option key={s.id} value={s.id}>{s.title || s.id}</option>
                ))}
              </select>
            </div>

            <div>
              <label>展开预算（状态数上限）</label>
              <input type="number" min={1} value={budget} onChange={(e) => setBudget(Number(e.target.value))} />
            </div>

            <div>
              <label>指定初态 · 物品数量（留空则用工程初值）</label>
              {project.items.map((item) => (
                <div className="row" key={item.id} style={{ marginBottom: 6 }}>
                  <span className="fixed" style={{ flex: 2 }}>{item.name}（0~{item.max}）</span>
                  <input
                    className="fixed"
                    style={{ width: 100 }}
                    type="number"
                    placeholder={String(project.initialInventory[item.id] ?? 0)}
                    value={invOverride[item.id] ?? ''}
                    onChange={(e) =>
                      setInvOverride({
                        ...invOverride,
                        [item.id]: e.target.value === '' ? undefined! : Number(e.target.value),
                      })
                    }
                  />
                </div>
              ))}
              {project.items.length === 0 && <span className="muted">无物品</span>}
            </div>

            <div>
              <label>指定初态 · 布尔标记</label>
              {project.flags.map((f) => (
                <label key={f.id} style={{ display: 'flex', alignItems: 'center', marginBottom: 4, color: 'var(--text)' }}>
                  <input
                    type="checkbox"
                    style={{ width: 'auto', marginRight: 6 }}
                    checked={flagsOverride[f.id] ?? project.initialFlags.includes(f.id)}
                    onChange={(e) => setFlagsOverride({ ...flagsOverride, [f.id]: e.target.checked })}
                  />
                  {f.name}
                </label>
              ))}
              {project.flags.length === 0 && <span className="muted">无标记</span>}
            </div>

            <button className="primary" disabled={!project.startSceneId || !effectiveTarget} onClick={run}>
              开始验证搜索
            </button>
            <p className="muted">
              当前起点：{project.scenes.find((s) => s.id === project.startSceneId)?.title ?? '未设置'}；
              初态场景 {startStatePreview.sceneId}
            </p>
          </div>
        </div>
      </div>

      <div className="full-height" style={{ flex: 1 }}>
        {!result && (
          <div className="card">
            <h3>搜索工作展示</h3>
            <p className="muted">
              运行后这里会展示：是否找到最少选择路线、累计展开状态数、峰值同时保存状态数、去重/防环口径，以及逐步路线见证。
              场景相同但背包或标记不同的状态不会被归并。
            </p>
          </div>
        )}

        {result && (
          <div className="stack">
            {stale && (
              <div className="issue warning">
                草稿在本次搜索之后被修改过，以下结果基于修改前的内容（哈希 {ranHash}），请重新运行以保证与当前草稿同源。
              </div>
            )}
            <div className="card">
              <div className="flex-between">
                <h3 style={{ margin: 0 }}>结论</h3>
                {result.reachable ? (
                  <span className="pill ok">可达 · 最少 {result.depth} 步</span>
                ) : result.truncated ? (
                  <span className="pill warn">预算耗尽 · 结果不完整</span>
                ) : (
                  <span className="pill err">有限状态查完 · 不可达</span>
                )}
              </div>
              <p>{result.message}</p>
              {result.truncated && (
                <p className="muted">
                  按要求：预算耗尽时只显示已有结果，不会把“没查到”伪装成“结局不可达”。可增大预算后重跑。
                </p>
              )}

              <table className="stats">
                <tbody>
                  <tr><th>算法</th><td>{result.stats.algorithm}</td></tr>
                  <tr><th>累计展开状态数</th><td>{result.stats.expanded}</td></tr>
                  <tr><th>峰值同时保存状态数</th><td>{result.stats.peakStored}</td></tr>
                  <tr><th>见过的完整状态数 / 累计展开</th><td>{result.stats.visitedStates}</td></tr>
                  <tr><th>到达深度</th><td>{result.stats.depthReached}</td></tr>
                  <tr><th>预算 / 已用</th><td>{result.stats.budget} / {result.stats.budgetUsed}</td></tr>
                  {result.stats.depthRounds.length > 0 && (
                    <tr>
                      <th>IDDFS 各深度轮次展开数</th>
                      <td className="mono">{result.stats.depthRounds.join(' → ')}</td>
                    </tr>
                  )}
                </tbody>
              </table>

              {result.route && (
                <>
                  <hr />
                  <div className="flex-between">
                    <h3 style={{ margin: 0 }}>路线见证（{result.route.length} 步）</h3>
                    <button className="primary small-btn" onClick={() => onReplay(result.route!)}>
                      一键在玩家视图按快照回放
                    </button>
                  </div>
                  {result.route.map((step: RouteStep, idx) => (
                    <div className="route-step" key={idx}>
                      <strong>第 {idx + 1} 步</strong> · 在「
                      {project.scenes.find((s) => s.id === step.sceneId)?.title ?? step.sceneId}」选择：
                      {step.choiceText}
                      <div className="muted">条件：{step.conditionText ?? '无条件（恒成立）'}</div>
                      <div className="muted">
                        效果：{step.effectTexts.length > 0 ? step.effectTexts.join('；') : '无'}
                      </div>
                      <div className="muted">
                        进入场景：{project.scenes.find((s) => s.id === step.nextSceneId)?.title ?? step.nextSceneId}
                      </div>
                    </div>
                  ))}
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
