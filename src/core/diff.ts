// 发布版本差异：按稳定 id 对比两个已发布快照的工程内容。
// 关键口径：只认 id，绝不按标题/名字判断“同一个场景/物品”。标题相同但 id 不同，视为删除 + 新增。

import { conditionToText } from './condition';
import { effectToTexts } from './engine';
import type {
  Choice,
  FlagDef,
  ItemDef,
  Scene,
  StoryProject,
} from './types';

export interface EntityChange {
  id: string;
  /** 变化时便于人读的名称（旧名或新名） */
  name: string;
  detail: string;
}

export interface ChoiceChange {
  sceneId: string;
  sceneTitle: string;
  choiceId: string;
  text: string;
  change: 'added' | 'removed' | 'modified';
  details: string[];
}

export interface VersionDiff {
  scenes: {
    added: EntityChange[];
    removed: EntityChange[];
    renamed: EntityChange[];
    textChanged: EntityChange[];
  };
  items: {
    added: EntityChange[];
    removed: EntityChange[];
    renamed: EntityChange[];
    maxChanged: EntityChange[];
  };
  flags: {
    added: EntityChange[];
    removed: EntityChange[];
    renamed: EntityChange[];
  };
  choices: ChoiceChange[];
  hasChanges: boolean;
}

function emptyBuckets() {
  return {
    scenes: { added: [] as EntityChange[], removed: [] as EntityChange[], renamed: [] as EntityChange[], textChanged: [] as EntityChange[] },
    items: { added: [] as EntityChange[], removed: [] as EntityChange[], renamed: [] as EntityChange[], maxChanged: [] as EntityChange[] },
    flags: { added: [] as EntityChange[], removed: [] as EntityChange[], renamed: [] as EntityChange[] },
    choices: [] as ChoiceChange[],
  };
}

function choiceSignature(choice: Choice, project: StoryProject): string[] {
  const targetTitle = project.scenes.find((s) => s.id === choice.target)?.title ?? choice.target;
  return [
    `文字：${choice.text}`,
    `条件：${conditionToText(choice.condition)}`,
    `效果：${effectToTexts(project, choice.effects).join('；') || '无'}`,
    `目标：${targetTitle}（${choice.target}）`,
  ];
}

function diffChoices(oldScene: Scene, newScene: Scene, oldProject: StoryProject, newProject: StoryProject): ChoiceChange[] {
  const out: ChoiceChange[] = [];
  const oldMap = new Map(oldScene.choices.map((c) => [c.id, c]));
  const newMap = new Map(newScene.choices.map((c) => [c.id, c]));

  for (const choice of newScene.choices) {
    if (!oldMap.has(choice.id)) {
      out.push({
        sceneId: newScene.id,
        sceneTitle: newScene.title,
        choiceId: choice.id,
        text: choice.text,
        change: 'added',
        details: ['新版新增的选择'],
      });
    }
  }
  for (const choice of oldScene.choices) {
    const fresh = newMap.get(choice.id);
    if (!fresh) {
      out.push({
        sceneId: oldScene.id,
        sceneTitle: oldScene.title,
        choiceId: choice.id,
        text: choice.text,
        change: 'removed',
        details: ['该选择在新版被删除，旧档若走过它需要作者给出选择映射，否则重放会停在这里'],
      });
      continue;
    }
    const oldSig = choiceSignature(choice, oldProject);
    const newSig = choiceSignature(fresh, newProject);
    const details: string[] = [];
    oldSig.forEach((line, idx) => {
      if (line !== newSig[idx]) details.push(`${line} → ${newSig[idx]}`);
    });
    if (details.length > 0) {
      out.push({
        sceneId: newScene.id,
        sceneTitle: newScene.title,
        choiceId: fresh.id,
        text: fresh.text,
        change: 'modified',
        details,
      });
    }
  }
  return out;
}

/**
 * 计算旧快照工程 → 新快照工程的版本差异。
 * 入参是两个不可变快照里的 project；同名不同 id 不会被当作同一对象。
 */
export function diffProjects(oldProject: StoryProject, newProject: StoryProject): VersionDiff {
  const buckets = emptyBuckets();

  const diffEntityList = <T extends { id: string; name: string }>(
    oldList: T[],
    newList: T[],
    bucket: { added: EntityChange[]; removed: EntityChange[]; renamed: EntityChange[] },
  ) => {
    const oldMap = new Map(oldList.map((x) => [x.id, x]));
    const newMap = new Map(newList.map((x) => [x.id, x]));
    for (const n of newList) {
      if (!oldMap.has(n.id)) bucket.added.push({ id: n.id, name: n.name, detail: `新版新增：${n.name}` });
    }
    for (const o of oldList) {
      const fresh = newMap.get(o.id);
      if (!fresh) {
        bucket.removed.push({ id: o.id, name: o.name, detail: `新版删除：${o.name}（id ${o.id}）` });
      } else if (fresh.name !== o.name) {
        bucket.renamed.push({ id: o.id, name: fresh.name, detail: `改名：${o.name} → ${fresh.name}（id 不变）` });
      }
    }
  };

  // 物品（额外比对上限）
  diffEntityList(oldProject.items as ItemDef[], newProject.items as ItemDef[], buckets.items);
  const oldItemMap = new Map(oldProject.items.map((i) => [i.id, i]));
  for (const n of newProject.items) {
    const o = oldItemMap.get(n.id);
    if (o && o.max !== n.max) {
      buckets.items.maxChanged.push({ id: n.id, name: n.name, detail: `上限变化：${o.max} → ${n.max}` });
    }
  }

  // 标记
  diffEntityList(oldProject.flags as FlagDef[], newProject.flags as FlagDef[], buckets.flags);

  // 场景（按 id 配对，比对标题与正文）
  const oldSceneMap = new Map(oldProject.scenes.map((s) => [s.id, s]));
  const newSceneMap = new Map(newProject.scenes.map((s) => [s.id, s]));
  for (const n of newProject.scenes) {
    if (!oldSceneMap.has(n.id)) {
      buckets.scenes.added.push({ id: n.id, name: n.title, detail: `新版新增场景：${n.title}` });
    }
  }
  for (const o of oldProject.scenes) {
    const fresh = newSceneMap.get(o.id);
    if (!fresh) {
      buckets.scenes.removed.push({ id: o.id, name: o.title, detail: `新版删除场景：${o.title}（id ${o.id}）` });
      continue;
    }
    if (fresh.title !== o.title) {
      buckets.scenes.renamed.push({ id: o.id, name: fresh.title, detail: `场景改名：${o.title} → ${fresh.title}（id 不变）` });
    }
    if (fresh.text !== o.text) {
      buckets.scenes.textChanged.push({ id: o.id, name: fresh.title, detail: '场景正文有改动' });
    }
    // 仅对两个版本都存在的场景比对选择
    buckets.choices.push(...diffChoices(o, fresh, oldProject, newProject));
  }

  const flatten = Object.values(buckets.scenes)
    .concat(Object.values(buckets.items))
    .concat(Object.values(buckets.flags))
    .reduce((n: number, arr: EntityChange[]) => n + arr.length, 0);
  const hasChanges = flatten > 0 || buckets.choices.length > 0;

  return { ...buckets, hasChanges };
}
