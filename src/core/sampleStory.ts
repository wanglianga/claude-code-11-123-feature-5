// 随项目提供的虚构短故事《雾灯塔》：
// - 回环：森林拾取火把后回到森林；山洞研读壁画后回到山洞；多处可返回森林
// - 三路分支：森林场景恰有三个选择（拾火把 / 去山洞 / 去河岸）
// - 从起点到主结局「点亮灯塔」的最短路线恰为 4 步，BFS 与 IDDFS 都应给出 4 步见证
import type { StoryProject } from './types';

export function createSampleStory(): StoryProject {
  const now = new Date('2026-11-30T08:00:00.000Z').toISOString();
  return {
    format: 'branchwork-story/v1',
    id: 'sample-fog-lighthouse',
    title: '雾灯塔',
    author: '分支工坊（示例作品）',
    createdAt: now,
    updatedAt: now,
    startSceneId: 'village',
    items: [
      { id: 'torch', name: '火把', max: 2 },
      { id: 'ration', name: '干粮', max: 3 },
    ],
    flags: [{ id: 'found_map', name: '看懂星图' }],
    initialInventory: { torch: 1, ration: 1 },
    initialFlags: [],
    scenes: [
      {
        id: 'village',
        title: '雾锁村口',
        text: '海雾吞掉了整条街。老灯塔已经熄灭三夜，你攥着半截火把站在村口，林子里传来风穿过空心树干的呜声。',
        x: 60,
        y: 210,
        ending: false,
        choices: [
          {
            id: 'c_enter_forest',
            text: '走进黑森林',
            condition: null,
            effects: { itemOps: [], setFlags: [], clearFlags: [] },
            target: 'forest',
          },
        ],
      },
      {
        id: 'forest',
        title: '黑森林岔路',
        text: '三条路在蘑菇圈旁分开。朽木上还嵌着能掰下来的火把，远处一边是山洞的湿冷风，一边是河水的响动。',
        x: 380,
        y: 210,
        ending: false,
        choices: [
          {
            id: 'c_pick_torch',
            text: '在朽木上掰下一截火把',
            condition: { kind: 'cmp', item: 'torch', op: '<=', value: 1 },
            effects: { itemOps: [{ item: 'torch', delta: 1 }], setFlags: [], clearFlags: [] },
            target: 'forest',
          },
          {
            id: 'c_to_cave',
            text: '循着风声去山洞',
            condition: null,
            effects: { itemOps: [], setFlags: [], clearFlags: [] },
            target: 'cave',
          },
          {
            id: 'c_to_river',
            text: '沿河岸往下游走',
            condition: null,
            effects: { itemOps: [], setFlags: [], clearFlags: [] },
            target: 'riverbank',
          },
        ],
      },
      {
        id: 'cave',
        title: '潮声山洞',
        text: '洞壁刻着环形星图，隧道深处飘来咸腥味。没有火把，隧道里的黑是会吞人的。',
        x: 700,
        y: 70,
        ending: false,
        choices: [
          {
            id: 'c_mural',
            text: '研读洞壁上的星图',
            condition: { kind: 'not', child: { kind: 'flag', flag: 'found_map' } },
            effects: { itemOps: [], setFlags: ['found_map'], clearFlags: [] },
            target: 'cave',
          },
          {
            id: 'c_tunnel',
            text: '举火把穿过隧道',
            condition: { kind: 'cmp', item: 'torch', op: '>=', value: 1 },
            effects: { itemOps: [{ item: 'torch', delta: -1 }], setFlags: [], clearFlags: [] },
            target: 'lighthouse',
          },
          {
            id: 'c_cave_back',
            text: '返回森林',
            condition: null,
            effects: { itemOps: [], setFlags: [], clearFlags: [] },
            target: 'forest',
          },
        ],
      },
      {
        id: 'riverbank',
        title: '灰绿河岸',
        text: '河水比看上去急。对岸的灯塔底座隐约可见，雾角一声一声，像在数数。',
        x: 700,
        y: 360,
        ending: false,
        choices: [
          {
            id: 'c_rescue',
            text: '吃干粮扎营，等待救援',
            condition: { kind: 'cmp', item: 'ration', op: '>=', value: 1 },
            effects: { itemOps: [{ item: 'ration', delta: -1 }], setFlags: [], clearFlags: [] },
            target: 'ending_rescued',
          },
          {
            id: 'c_drift',
            text: '抱住枯木顺流漂走',
            condition: null,
            effects: { itemOps: [], setFlags: [], clearFlags: [] },
            target: 'ending_lost',
          },
          {
            id: 'c_river_back',
            text: '涉水回到森林',
            condition: null,
            effects: { itemOps: [], setFlags: [], clearFlags: [] },
            target: 'forest',
          },
        ],
      },
      {
        id: 'lighthouse',
        title: '灯塔底座',
        text: '铁门虚掩。螺旋梯通向塔顶，底座的圆环上刻着与山洞星图相同的纹路。',
        x: 1020,
        y: 70,
        ending: false,
        choices: [
          {
            id: 'c_light',
            text: '登上塔顶，重新点亮灯火',
            condition: null,
            effects: { itemOps: [], setFlags: [], clearFlags: [] },
            target: 'ending_good',
          },
          {
            id: 'c_star_door',
            text: '按星图转动底座圆环',
            condition: { kind: 'flag', flag: 'found_map' },
            effects: { itemOps: [], setFlags: [], clearFlags: [] },
            target: 'ending_secret',
          },
        ],
      },
      {
        id: 'ending_good',
        title: '结局 · 一盏灯重新亮起',
        text: '透镜转动，光柱切开海雾。返航的渔船朝着光排队进港，村里的钟敲了九下。',
        x: 1340,
        y: 20,
        ending: true,
        choices: [],
      },
      {
        id: 'ending_secret',
        title: '结局 · 星图密室',
        text: '圆环沉下去，墙后是守塔人留下的航海图与一封未寄出的信。雾还没散，但你已经知道海的形状。',
        x: 1340,
        y: 140,
        ending: true,
        choices: [],
      },
      {
        id: 'ending_lost',
        title: '结局 · 漂向海平线',
        text: '枯木在涡流里打转，雾角声越来越远。你把最后一点力气用来盯住天边，直到光也放弃了你。',
        x: 1020,
        y: 480,
        ending: true,
        choices: [],
      },
      {
        id: 'ending_rescued',
        title: '结局 · 等雾散的人',
        text: '干粮撑到了第三天清晨，搜救队的吆喝穿过林子。灯塔仍黑着，但至少你活着讲完了这个故事。',
        x: 1340,
        y: 320,
        ending: true,
        choices: [],
      },
    ],
  };
}
