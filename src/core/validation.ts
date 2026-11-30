// 发布前静态校验：阻止悬空场景、未知引用与非法表达式。
// 未解决的 error 级问题会阻止发布；warning 只提示不拦截。

import { collectRefs } from './condition';
import type { Condition, StoryProject, ValidationIssue } from './types';

function push(
  issues: ValidationIssue[],
  level: ValidationIssue['level'],
  code: string,
  message: string,
  sceneId?: string,
  choiceId?: string,
): void {
  issues.push({ level, code, message, sceneId, choiceId });
}

function validateCondition(
  cond: Condition | null,
  knownItems: Set<string>,
  knownFlags: Set<string>,
  issues: ValidationIssue[],
  sceneId: string,
  choiceId: string,
): void {
  if (cond === null) return;
  switch (cond.kind) {
    case 'flag':
      if (!knownFlags.has(cond.flag)) {
        push(issues, 'error', 'UNKNOWN_FLAG', `条件引用了未声明的标记：${cond.flag}`, sceneId, choiceId);
      }
      return;
    case 'cmp': {
      if (!knownItems.has(cond.item)) {
        push(issues, 'error', 'UNKNOWN_ITEM', `条件引用了未声明的物品：${cond.item}`, sceneId, choiceId);
      }
      if (!Number.isInteger(cond.value)) {
        push(issues, 'error', 'BAD_EXPR', `数量比较的常量必须是整数：${cond.value}`, sceneId, choiceId);
      }
      return;
    }
    case 'and':
    case 'or':
      if (cond.children.length === 0) {
        push(issues, 'error', 'BAD_EXPR', `${cond.kind === 'and' ? '与' : '或'}条件不能为空`, sceneId, choiceId);
      }
      cond.children.forEach((c) =>
        validateCondition(c, knownItems, knownFlags, issues, sceneId, choiceId),
      );
      return;
    case 'not':
      validateCondition(cond.child, knownItems, knownFlags, issues, sceneId, choiceId);
      return;
  }
}

export function validateProject(project: StoryProject): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const scenes = project.scenes ?? [];
  const sceneIds = new Set(scenes.map((s) => s.id));

  // 物品与标记声明
  const knownItems = new Set<string>();
  for (const item of project.items ?? []) {
    if (!item.id.trim()) push(issues, 'error', 'EMPTY_ID', '存在没有 id 的物品声明');
    if (knownItems.has(item.id)) push(issues, 'error', 'DUP_ID', `物品 id 重复：${item.id}`);
    knownItems.add(item.id);
    if (!Number.isInteger(item.max) || item.max <= 0) {
      push(issues, 'error', 'BAD_LIMIT', `物品「${item.name || item.id}」的上限必须是正整数（当前：${item.max}）`);
    }
    const init = project.initialInventory?.[item.id] ?? 0;
    if (!Number.isInteger(init) || init < 0 || init > item.max) {
      push(issues, 'error', 'BAD_INITIAL', `物品「${item.name || item.id}」初值 ${init} 超出 [0, ${item.max}]`);
    }
  }
  const knownFlags = new Set<string>();
  for (const flag of project.flags ?? []) {
    if (!flag.id.trim()) push(issues, 'error', 'EMPTY_ID', '存在没有 id 的标记声明');
    if (knownFlags.has(flag.id)) push(issues, 'error', 'DUP_ID', `标记 id 重复：${flag.id}`);
    knownFlags.add(flag.id);
  }
  for (const f of project.initialFlags ?? []) {
    if (!knownFlags.has(f)) push(issues, 'error', 'UNKNOWN_FLAG', `初态引用了未声明标记：${f}`);
  }

  // 场景结构
  if (scenes.length === 0) {
    push(issues, 'error', 'NO_SCENE', '作品至少需要一个场景');
  }
  if (!project.startSceneId) {
    push(issues, 'error', 'NO_START', '尚未设置起点场景');
  } else if (!sceneIds.has(project.startSceneId)) {
    push(issues, 'error', 'BAD_START', `起点场景不存在：${project.startSceneId}`);
  }

  const incoming = new Set<string>();
  const endings = scenes.filter((s) => s.ending);
  if (endings.length === 0) {
    push(issues, 'warning', 'NO_ENDING', '还没有任何结局场景，玩家无法走到正式结局');
  }

  for (const scene of scenes) {
    if (!scene.title.trim() && !scene.text.trim()) {
      push(issues, 'warning', 'EMPTY_SCENE', `场景 ${scene.id} 没有标题与正文`, scene.id);
    }
    if (scene.ending && scene.choices.length > 0) {
      push(
        issues,
        'warning',
        'ENDING_CHOICES',
        `结局场景「${scene.title || scene.id}」上的选择永远不会对玩家显示`,
        scene.id,
      );
    }
    if (!scene.ending && scene.choices.length === 0) {
      push(issues, 'warning', 'DEAD_END', `非结局场景「${scene.title || scene.id}」没有任何选择，玩家会被困住`, scene.id);
    }

    for (const choice of scene.choices) {
      // 悬空连线：目标场景不存在
      if (!sceneIds.has(choice.target)) {
        push(
          issues,
          'error',
          'DANGLING_LINK',
          `选择「${choice.text || choice.id}」指向不存在的场景：${choice.target}`,
          scene.id,
          choice.id,
        );
      } else if (choice.target !== scene.id) {
        incoming.add(choice.target);
      }

      validateCondition(
        choice.condition,
        knownItems,
        knownFlags,
        issues,
        scene.id,
        choice.id,
      );

      // 效果引用与冲突
      const effect = choice.effects;
      const set = new Set(effect.setFlags);
      for (const f of effect.setFlags) {
        if (!knownFlags.has(f)) {
          push(issues, 'error', 'UNKNOWN_FLAG', `效果引用了未声明标记：${f}`, scene.id, choice.id);
        }
      }
      for (const f of effect.clearFlags) {
        if (!knownFlags.has(f)) {
          push(issues, 'error', 'UNKNOWN_FLAG', `效果引用了未声明标记：${f}`, scene.id, choice.id);
        }
        if (set.has(f)) {
          push(
            issues,
            'error',
            'FLAG_CONFLICT',
            `标记「${f}」被同次选择同时置真与置假，必须二选一`,
            scene.id,
            choice.id,
          );
        }
      }

      const merged = new Map<string, number>();
      const hasGain = new Set<string>();
      const hasLoss = new Set<string>();
      for (const op of effect.itemOps) {
        if (!knownItems.has(op.item)) {
          push(issues, 'error', 'UNKNOWN_ITEM', `效果引用了未声明物品：${op.item}`, scene.id, choice.id);
          continue;
        }
        if (!Number.isInteger(op.delta)) {
          push(issues, 'error', 'BAD_DELTA', `物品「${op.item}」变化量必须是整数`, scene.id, choice.id);
        }
        if (op.delta > 0) hasGain.add(op.item);
        if (op.delta < 0) hasLoss.add(op.item);
        merged.set(op.item, (merged.get(op.item) ?? 0) + op.delta);
        const def = project.items.find((i) => i.id === op.item);
        if (def && Number.isInteger(op.delta) && Math.abs(op.delta) > def.max) {
          push(
            issues,
            'error',
            'BAD_DELTA',
            `单次变化 ${op.delta} 超过物品「${def.name}」上限 ${def.max}，该选择永远无法执行`,
            scene.id,
            choice.id,
          );
        }
      }
      for (const itemId of merged.keys()) {
        if (hasGain.has(itemId) && hasLoss.has(itemId)) {
          const def = project.items.find((i) => i.id === itemId);
          push(
            issues,
            'warning',
            'MIXED_ITEM_OPS',
            `选择「${choice.text || choice.id}」同时得失物品「${def?.name ?? itemId}」，运行时按净值 ${merged.get(itemId)} 合计`,
            scene.id,
            choice.id,
          );
        }
      }

      // 条件引用汇总（双重保险，结构错误也能拦）
      const refs = collectRefs(choice.condition);
      refs.items.forEach((id) => {
        if (!knownItems.has(id)) {
          push(issues, 'error', 'UNKNOWN_ITEM', `条件引用了未声明物品：${id}`, scene.id, choice.id);
        }
      });
      refs.flags.forEach((id) => {
        if (!knownFlags.has(id)) {
          push(issues, 'error', 'UNKNOWN_FLAG', `条件引用了未声明标记：${id}`, scene.id, choice.id);
        }
      });
    }
  }

  // 悬空场景：不是起点、也没有任何连线指入（自环不计入入边）
  for (const scene of scenes) {
    if (scene.id !== project.startSceneId && !incoming.has(scene.id)) {
      push(
        issues,
        'error',
        'ORPHAN_SCENE',
        `悬空场景「${scene.title || scene.id}」：没有任何选择能到达它`,
        scene.id,
      );
    }
  }

  return issues;
}

export function hasBlockingErrors(issues: ValidationIssue[]): boolean {
  return issues.some((i) => i.level === 'error');
}

/** 导入时的结构体检：文件格式/字段缺失等（缺引用由 validateProject 继续细查） */
export function validateProjectShape(raw: unknown): string[] {
  const errors: string[] = [];
  if (typeof raw !== 'object' || raw === null) {
    errors.push('文件内容不是 JSON 对象');
    return errors;
  }
  const p = raw as Record<string, unknown>;
  if (p.format !== 'branchwork-story/v1') {
    errors.push(`格式标识不符（期望 branchwork-story/v1，实际：${String(p.format)}）`);
  }
  const checkArray = (key: string): unknown[] => {
    if (!Array.isArray(p[key])) {
      errors.push(`字段 ${key} 缺失或不是数组`);
      return [];
    }
    return p[key] as unknown[];
  };
  checkArray('items');
  checkArray('flags');
  const scenes = checkArray('scenes');
  scenes.forEach((s, idx) => {
    const scene = s as Record<string, unknown> | null;
    if (!scene || typeof scene !== 'object' || typeof scene.id !== 'string') {
      errors.push(`第 ${idx + 1} 个场景结构非法（缺少 id）`);
      return;
    }
    if (!Array.isArray(scene.choices)) errors.push(`场景 ${scene.id} 缺少 choices 数组`);
  });
  if (p.initialInventory !== undefined && (typeof p.initialInventory !== 'object' || p.initialInventory === null)) {
    errors.push('initialInventory 必须是对象');
  }
  return errors;
}
