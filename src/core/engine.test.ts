import { describe, expect, it } from 'vitest';
import {
  applyChoice,
  availableChoices,
  buildContext,
  initialState,
  stateKey,
  ChoiceApplicationError,
} from './engine';
import { evalCondition } from './condition';
import { validateProject, hasBlockingErrors } from './validation';
import { createSampleStory } from './sampleStory';
import { searchRoute } from './search';
import type { StoryProject, StoryState } from './types';

function sample(): StoryProject {
  return structuredClone(createSampleStory());
}

describe('条件求值', () => {
  it('支持标记、数量比较与与或非', () => {
    const p = sample();
    const ctx = buildContext(p);
    const s = initialState(p); // torch=1, ration=1, 无标记
    expect(evalCondition({ kind: 'cmp', item: 'torch', op: '>=', value: 1 }, s, ctx)).toBe(true);
    expect(evalCondition({ kind: 'cmp', item: 'ration', op: '==', value: 2 }, s, ctx)).toBe(false);
    expect(evalCondition({ kind: 'not', child: { kind: 'flag', flag: 'found_map' } }, s, ctx)).toBe(true);
    expect(
      evalCondition(
        {
          kind: 'and',
          children: [
            { kind: 'cmp', item: 'torch', op: '>=', value: 1 },
            { kind: 'or', children: [
              { kind: 'flag', flag: 'found_map' },
              { kind: 'cmp', item: 'ration', op: '>', value: 0 },
            ] },
          ],
        },
        s,
        ctx,
      ),
    ).toBe(true);
  });
});

describe('选择应用的原子性', () => {
  it('条件按旧状态判断，全部通过才同时应用效果并切场景', () => {
    const p = sample();
    let s = initialState(p);
    // forest 的拾火把条件 torch<=1（旧状态 torch=1 成立），应用后变 2
    s = applyChoice(p, s, 'c_enter_forest').state;
    expect(s.sceneId).toBe('forest');
    const r = applyChoice(p, s, 'c_pick_torch');
    expect(r.state.inventory.torch).toBe(2);
    expect(r.state.sceneId).toBe('forest'); // 自环回森林
  });

  it('同物品多次增减先合计，再统一核范围', () => {
    const p = sample();
    const scene = p.scenes.find((x) => x.id === 'forest')!;
    scene.choices.push({
      id: 'c_net',
      text: '先捡后用（净 -1）',
      condition: null,
      effects: {
        itemOps: [
          { item: 'ration', delta: 2 },
          { item: 'ration', delta: -3 },
        ],
        setFlags: [],
        clearFlags: [],
      },
      target: 'forest',
    });
    let s = initialState(p);
    s = applyChoice(p, s, 'c_enter_forest').state;
    // 1 + (2-3) = 0，合法
    const r = applyChoice(p, s, 'c_net');
    expect(r.state.inventory.ration).toBe(0);
  });

  it('数量将低于 0 或超过上限时整体失败，不产生部分效果', () => {
    const p = sample();
    const scene = p.scenes.find((x) => x.id === 'forest')!;
    scene.choices.push({
      id: 'c_over',
      text: '超过火把上限',
      condition: null,
      effects: { itemOps: [{ item: 'torch', delta: 5 }], setFlags: [], clearFlags: [] },
      target: 'cave',
    });
    let s = initialState(p);
    s = applyChoice(p, s, 'c_enter_forest').state;
    const before = stateKey(s);
    expect(() => applyChoice(p, s, 'c_over')).toThrow(ChoiceApplicationError);
    expect(stateKey(s)).toBe(before); // 原状态未被修改
    // 同样验证下限
    scene.choices.push({
      id: 'c_under',
      text: '干粮变负数',
      condition: null,
      effects: { itemOps: [{ item: 'ration', delta: -9 }], setFlags: [], clearFlags: [] },
      target: 'cave',
    });
    expect(() => applyChoice(p, s, 'c_under')).toThrow(ChoiceApplicationError);
    expect(s.inventory.ration).toBe(1);
  });

  it('同一标记同次选择同时置真置假会被拒绝', () => {
    const p = sample();
    const scene = p.scenes.find((x) => x.id === 'forest')!;
    scene.choices.push({
      id: 'c_flagclash',
      text: '标记冲突',
      condition: null,
      effects: { itemOps: [], setFlags: ['found_map'], clearFlags: ['found_map'] },
      target: 'cave',
    });
    const issues = validateProject(p);
    expect(issues.some((i) => i.code === 'FLAG_CONFLICT')).toBe(true);
    let s = initialState(p);
    s = applyChoice(p, s, 'c_enter_forest').state;
    expect(() => applyChoice(p, s, 'c_flagclash')).toThrow(ChoiceApplicationError);
  });

  it('条件不成立的选项不可见也不可执行', () => {
    const p = sample();
    let s = initialState(p);
    s = applyChoice(p, s, 'c_enter_forest').state;
    s = applyChoice(p, s, 'c_pick_torch').state; // torch 变 2
    // torch<=1 不再成立
    expect(availableChoices(p, s).map((c) => c.id)).not.toContain('c_pick_torch');
    expect(() => applyChoice(p, s, 'c_pick_torch')).toThrow(ChoiceApplicationError);
  });

  it('结局场景不再提供可执行选择', () => {
    const p = sample();
    const s: StoryState = { sceneId: 'ending_good', flags: [], inventory: { torch: 0, ration: 0 } };
    expect(availableChoices(p, s)).toEqual([]);
    expect(() => applyChoice(p, s, 'whatever')).toThrow(ChoiceApplicationError);
  });
});

describe('静态校验', () => {
  it('样例工程零 error', () => {
    const issues = validateProject(sample());
    expect(issues.filter((i) => i.level === 'error')).toEqual([]);
  });

  it('阻止悬空场景、未知物品与非法表达式', () => {
    const p = sample();
    // 制造悬空场景：新增一个无人能到达的场景
    p.scenes.push({
      id: 'ghost',
      title: '无人之境',
      text: '',
      x: 0,
      y: 0,
      ending: true,
      choices: [],
    });
    // 制造悬空连线与未知引用
    const forest = p.scenes.find((s) => s.id === 'forest')!;
    forest.choices.push({
      id: 'c_bad',
      text: '坏连线',
      condition: { kind: 'cmp', item: 'ghost_item', op: '>=', value: 1 },
      effects: { itemOps: [{ item: 'ghost_item', delta: 1 }], setFlags: ['ghost_flag'], clearFlags: [] },
      target: 'missing_scene',
    });
    const issues = validateProject(p);
    const codes = new Set(issues.map((i) => i.code));
    expect(codes.has('ORPHAN_SCENE')).toBe(true);
    expect(codes.has('DANGLING_LINK')).toBe(true);
    expect(codes.has('UNKNOWN_ITEM')).toBe(true);
    expect(codes.has('UNKNOWN_FLAG')).toBe(true);
    expect(hasBlockingErrors(issues)).toBe(true);
  });

  it('上限必须为正整数，初值超出范围会报错', () => {
    const p = sample();
    p.items[0].max = 0;
    expect(validateProject(p).some((i) => i.code === 'BAD_LIMIT')).toBe(true);
    const p2 = sample();
    p2.initialInventory.torch = 99;
    expect(validateProject(p2).some((i) => i.code === 'BAD_INITIAL')).toBe(true);
  });
});

describe('可达性搜索', () => {
  it('BFS 与 IDDFS 都给出 4 步见证，并记录累计展开与峰值保存', () => {
    const p = sample();
    const start = initialState(p);
    for (const algo of ['BFS', 'IDDFS'] as const) {
      const r = searchRoute(p, start, 'ending_good', algo, 5000);
      expect(r.reachable).toBe(true);
      expect(r.depth).toBe(4);
      expect(r.route).toHaveLength(4);
      expect(r.route!.map((x) => x.nextSceneId)).toEqual([
        'forest',
        'cave',
        'lighthouse',
        'ending_good',
      ]);
      expect(r.stats.expanded).toBeGreaterThan(0);
      expect(r.stats.peakStored).toBeGreaterThan(0);
    }
  });

  it('场景相同但背包/标记不同的状态不会被归并', () => {
    const p = sample();
    // 秘密结局需要 found_map；若错误归并状态将找不到该结局
    const start = initialState(p);
    const r = searchRoute(p, start, 'ending_secret', 'BFS', 5000);
    expect(r.reachable).toBe(true);
    expect(r.depth).toBe(5); // 村→林→洞(读图)→洞→塔→密室
  });

  it('被条件封死的结局：预算内查完则报告不可达', () => {
    const p = sample();
    // 把初始火把清零且删掉所有获取火把的途径 → 隧道永远无法通过
    p.initialInventory.torch = 0;
    p.scenes.find((s) => s.id === 'forest')!.choices = p.scenes
      .find((s) => s.id === 'forest')!
      .choices.filter((c) => c.id !== 'c_pick_torch');
    const start = initialState(p);
    const r = searchRoute(p, start, 'ending_good', 'BFS', 5000);
    expect(r.reachable).toBe(false);
    expect(r.truncated).toBe(false);
    expect(r.message).toContain('不可达');
  });

  it('预算耗尽只显示预算耗尽与已有结果，不能断言不可达', () => {
    const p = sample();
    const start = initialState(p);
    const r = searchRoute(p, start, 'ending_good', 'BFS', 1);
    expect(r.truncated).toBe(true);
    expect(r.reachable).toBe(false);
    expect(r.message).toContain('预算');
    expect(r.message).not.toContain('不可达');
  });

  it('IDDFS 逐轮加深，depthRounds 体现浅层被重复展开', () => {
    const p = sample();
    const r = searchRoute(p, initialState(p), 'ending_good', 'IDDFS', 5000);
    expect(r.stats.depthRounds).toBeDefined();
    expect(r.stats.depthRounds!.length).toBe(4); // 深度限制 1..4
    // 累计展开大于单轮，证明浅层被重复走
    const lastRound = r.stats.depthRounds![3];
    expect(r.stats.expanded).toBeGreaterThan(lastRound);
  });

  it('回环不会让搜索死循环', () => {
    const p = sample();
    const rBfs = searchRoute(p, initialState(p), 'ending_lost', 'BFS', 5000);
    const rId = searchRoute(p, initialState(p), 'ending_lost', 'IDDFS', 5000);
    expect(rBfs.reachable && rId.reachable).toBe(true);
    expect(rBfs.depth).toBe(rId.depth);
  });
});
