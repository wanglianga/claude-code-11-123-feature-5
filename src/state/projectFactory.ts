// 工程工厂与编辑期的不可变更新辅助。

import { uid } from '../core/hash';
import type {
  Choice,
  Condition,
  Effect,
  Scene,
  StoryProject,
} from '../core/types';

export function emptyEffect(): Effect {
  return { itemOps: [], setFlags: [], clearFlags: [] };
}

export function emptyChoice(target = ''): Choice {
  return {
    id: uid('ch'),
    text: '新的选择',
    condition: null,
    effects: emptyEffect(),
    target,
  };
}

export function emptyScene(x: number, y: number): Scene {
  return {
    id: uid('sc'),
    title: '新场景',
    text: '',
    x,
    y,
    ending: false,
    choices: [],
  };
}

export function createEmptyStory(): StoryProject {
  const now = new Date().toISOString();
  const first = emptyScene(80, 200);
  first.title = '起点';
  return {
    format: 'branchwork-story/v1',
    id: uid('proj'),
    title: '未命名故事',
    author: '',
    createdAt: now,
    updatedAt: now,
    startSceneId: first.id,
    items: [],
    flags: [],
    initialInventory: {},
    initialFlags: [],
    scenes: [first],
  };
}

/** 深拷贝工程并替换 updatedAt（编辑操作统一走它） */
export function withProject(project: StoryProject, mutate: (draft: StoryProject) => void): StoryProject {
  const clone = structuredClone(project);
  mutate(clone);
  clone.updatedAt = new Date().toISOString();
  return clone;
}

export function updateScene(
  project: StoryProject,
  sceneId: string,
  mutate: (scene: Scene) => void,
): StoryProject {
  return withProject(project, (draft) => {
    const scene = draft.scenes.find((s) => s.id === sceneId);
    if (scene) mutate(scene);
  });
}

export function updateChoice(
  project: StoryProject,
  sceneId: string,
  choiceId: string,
  mutate: (choice: Choice) => void,
): StoryProject {
  return updateScene(project, sceneId, (scene) => {
    const choice = scene.choices.find((c) => c.id === choiceId);
    if (choice) mutate(choice);
  });
}

/** 条件构造器的“新增子节点”默认值 */
export function defaultCondition(kind: Condition['kind']): Condition {
  switch (kind) {
    case 'flag':
      return { kind: 'flag', flag: '' };
    case 'cmp':
      return { kind: 'cmp', item: '', op: '>=', value: 0 };
    case 'and':
      return { kind: 'and', children: [] };
    case 'or':
      return { kind: 'or', children: [] };
    case 'not':
      return { kind: 'not', child: { kind: 'flag', flag: '' } };
  }
}
