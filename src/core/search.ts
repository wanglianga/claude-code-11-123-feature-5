// 可达性验证：从指定初态出发，查找到达目标结局的最少选择路线。
// 提供两种算法，均以「完整状态」（场景+标记+背包）为去重/防环单位：
//   BFS  ：全局 visited 去重，少重复展开；宽分支下需要保存更多状态。
//   IDDFS ：逐深加深，仅阻止当前路径上的循环；同时存量小，但会重复走浅层。

import {
  applyChoice,
  availableChoices,
  buildContext,
  cloneState,
  stateKey,
} from './engine';
import type {
  RouteStep,
  SearchAlgorithm,
  SearchResult,
  SearchStats,
  StoryProject,
  StoryState,
} from './types';

interface SearchFrame {
  state: StoryState;
  path: RouteStep[];
}

const DEFAULT_BUDGET = 20000;

function baseStats(algorithm: SearchAlgorithm, budget: number): SearchStats {
  return {
    algorithm,
    expanded: 0,
    peakStored: 0,
    visitedStates: 0,
    depthReached: 0,
    budget,
    budgetUsed: 0,
    truncated: false,
    depthRounds: [],
  };
}

function toStep(apply: ReturnType<typeof applyChoice>): RouteStep {
  const s = apply.step;
  return {
    sceneId: s.sceneId,
    choiceId: s.choiceId,
    choiceText: s.choiceText,
    conditionText: s.conditionText,
    effectTexts: s.effectTexts,
    nextSceneId: s.nextSceneId,
  };
}

/** 展开一个状态：返回所有真正可走（条件成立且效果合法）的后继 */
function successors(project: StoryProject, frame: SearchFrame, ctx: ReturnType<typeof buildContext>): SearchFrame[] {
  const out: SearchFrame[] = [];
  for (const choice of availableChoices(project, frame.state, ctx)) {
    try {
      const applied = applyChoice(project, frame.state, choice.id, ctx);
      out.push({ state: applied.state, path: [...frame.path, toStep(applied)] });
    } catch {
      // 效果无法合法应用（数量越界等）的选项视为封死，不展开
    }
  }
  return out;
}

function bfs(
  project: StoryProject,
  start: StoryState,
  targetSceneId: string,
  budget: number,
): SearchResult {
  const stats = baseStats('BFS', budget);
  const ctx = buildContext(project);
  const visited = new Set<string>([stateKey(start)]);
  const queue: SearchFrame[] = [{ state: cloneState(start), path: [] }];
  let truncated = false;

  if (start.sceneId === targetSceneId) {
    stats.visitedStates = 1;
    stats.peakStored = 1;
    return win([], stats, '起点即目标，0 步可达');
  }

  while (queue.length > 0) {
    // visited 已包含队列中的状态，峰值同时保存量就是 visited 的规模
    stats.peakStored = Math.max(stats.peakStored, visited.size);
    const frame = queue.shift()!;
    stats.expanded += 1;
    stats.budgetUsed = stats.expanded;
    stats.depthReached = Math.max(stats.depthReached, frame.path.length);

    if (stats.expanded >= budget) {
      truncated = true;
      stats.truncated = true;
      break;
    }

    for (const next of successors(project, frame, ctx)) {
      if (next.state.sceneId === targetSceneId) {
        stats.depthReached = Math.max(stats.depthReached, next.path.length);
        stats.peakStored = Math.max(stats.peakStored, visited.size);
        stats.visitedStates = visited.size;
        return win(next.path, stats, `BFS 找到最少 ${next.path.length} 步路线`);
      }
      const key = stateKey(next.state);
      // 只有完整状态相同才去重：场景相同但背包/标记不同会各自保留
      if (!visited.has(key)) {
        visited.add(key);
        queue.push(next);
      }
    }
  }

  stats.visitedStates = visited.size;
  if (truncated) {
    return exhausted(stats, `展开预算 ${budget} 已耗尽，搜索不完整：仅展示已有结果，未找到路线并不等于结局走不到`);
  }
  return lose(stats, '有限状态已全部查完，目标结局不可达');
}

function iddfs(
  project: StoryProject,
  start: StoryState,
  targetSceneId: string,
  budget: number,
): SearchResult {
  const stats = baseStats('IDDFS', budget);
  const ctx = buildContext(project);
  let truncated = false;

  if (start.sceneId === targetSceneId) {
    stats.peakStored = 1;
    return win([], stats, '起点即目标，0 步可达');
  }

  // 深度限制逐轮加深；每轮独立 DFS，只凭当前路径阻止循环
  for (let limit = 1; limit <= budget; limit += 1) {
    let roundExpanded = 0;
    let cutoff = false; // 本轮是否有节点撞上深度限制（没撞上说明空间已穷尽）
    // DLS 三态：found 找到目标 / null 本分支持尽 / 预算截断由 truncated 表达
    const dls = (frame: SearchFrame, pathKeys: Set<string>): SearchFrame | null => {
      if (stats.expanded >= budget) {
        truncated = true;
        return null;
      }
      stats.expanded += 1;
      roundExpanded += 1;
      stats.peakStored = Math.max(stats.peakStored, pathKeys.size + 1);

      for (const next of successors(project, frame, ctx)) {
        if (next.state.sceneId === targetSceneId) return next;
        if (next.path.length >= limit) {
          cutoff = true;
          continue;
        }
        const key = stateKey(next.state);
        // 阻止当前路径循环；不同分支上的重复状态仍会被重新探索
        if (pathKeys.has(key)) continue;
        pathKeys.add(key);
        const found = dls(next, pathKeys);
        pathKeys.delete(key);
        if (found) return found;
        if (truncated) return null;
      }
      return null;
    };

    const found = dls({ state: cloneState(start), path: [] }, new Set([stateKey(start)]));
    stats.depthRounds.push(roundExpanded);
    stats.depthReached = limit;
    stats.visitedStates += roundExpanded; // IDDFS 重复走浅层，这里统计的是累计展开次数
    if (found) {
      return win(found.path, stats, `IDDFS 在深度限制 ${limit} 找到最少 ${found.path.length} 步路线`);
    }
    if (truncated) {
      stats.truncated = true;
      return exhausted(stats, `展开预算 ${budget} 已耗尽，搜索不完整：仅展示已有结果，未找到路线并不等于结局走不到`);
    }
    // 本轮没有任何节点撞上深度限制 → 有限状态已穷尽，再加深也不会有新节点
    if (!cutoff) break;
  }

  return lose(stats, '有限状态已全部查完，目标结局不可达');
}

function win(route: RouteStep[], stats: SearchStats, message: string): SearchResult {
  return {
    reachable: true,
    truncated: false,
    depth: route.length,
    route,
    stats,
    message,
  };
}

function lose(stats: SearchStats, message: string): SearchResult {
  return { reachable: false, truncated: false, depth: null, route: null, stats, message };
}

function exhausted(stats: SearchStats, message: string): SearchResult {
  return { reachable: false, truncated: true, depth: null, route: null, stats, message };
}
export function searchRoute(
  project: StoryProject,
  start: StoryState,
  targetSceneId: string,
  algorithm: SearchAlgorithm = 'BFS',
  budget: number = DEFAULT_BUDGET,
): SearchResult {
  if (!project.scenes.some((s) => s.id === targetSceneId)) {
    return {
      reachable: false,
      truncated: false,
      depth: null,
      route: null,
      stats: baseStats(algorithm, budget),
      message: `目标场景不存在：${targetSceneId}`,
    };
  }
  return algorithm === 'BFS'
    ? bfs(project, start, targetSceneId, budget)
    : iddfs(project, start, targetSceneId, budget);
}
