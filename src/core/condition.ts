// 条件 AST 的求值与人类可读渲染。
// 条件只能引用已声明的布尔标记和物品数量，比较对象是整数常量，不执行脚本。

import type {
  CompareOp,
  Condition,
  FlagId,
  ItemDef,
  StoryState,
} from './types';

export interface ConditionContext {
  itemDefs: Map<string, ItemDef>;
  /** 已声明的标记全集，用于识别未知引用；标记的真假一律以 state.flags 为准 */
  declaredFlags: Set<FlagId>;
}

export class ConditionError extends Error {}

function compare(left: number, op: CompareOp, right: number): boolean {
  switch (op) {
    case '>=':
      return left >= right;
    case '<=':
      return left <= right;
    case '==':
      return left === right;
    case '>':
      return left > right;
    case '<':
      return left < right;
  }
}

const OP_TEXT: Record<CompareOp, string> = {
  '>=': '≥',
  '<=': '≤',
  '==': '=',
  '>': '>',
  '<': '<',
};

/** 在给定完整状态上求值；引用未知标记/物品时抛 ConditionError（校验阶段也会先拦截） */
export function evalCondition(cond: Condition, state: StoryState, ctx: ConditionContext): boolean {
  const inventory = state.inventory;
  switch (cond.kind) {
    case 'flag':
      // 标记真假只看当前完整状态，声明集合不参与求值
      return state.flags.includes(cond.flag);
    case 'cmp': {
      if (!ctx.itemDefs.has(cond.item)) {
        throw new ConditionError(`条件引用了未声明的物品：${cond.item}`);
      }
      const n = inventory[cond.item] ?? 0;
      return compare(n, cond.op, cond.value);
    }
    case 'and':
      return cond.children.every((c) => evalCondition(c, state, ctx));
    case 'or':
      return cond.children.some((c) => evalCondition(c, state, ctx));
    case 'not':
      return !evalCondition(cond.child, state, ctx);
  }
}

/** 条件为 null（无条件选项）时视为通过 */
export function isConditionMet(
  cond: Condition | null,
  state: StoryState,
  ctx: ConditionContext,
): boolean {
  if (cond === null) return true;
  return evalCondition(cond, state, ctx);
}

const FLAG_NAME = (id: string) => `标记「${id}」`;
const ITEM_NAME = (id: string) => `「${id}」`;

/** 把条件 AST 渲染成中文表达式，供玩家与作者逐布核对 */
export function conditionToText(cond: Condition | null): string {
  if (cond === null) return '无条件';
  switch (cond.kind) {
    case 'flag':
      return FLAG_NAME(cond.flag);
    case 'cmp':
      return `${ITEM_NAME(cond.item)} 数量 ${OP_TEXT[cond.op]} ${cond.value}`;
    case 'and':
      return `(${cond.children.map(conditionToText).join(' 且 ')})`;
    case 'or':
      return `(${cond.children.map(conditionToText).join(' 或 ')})`;
    case 'not':
      return `非 ${conditionToText(cond.child)}`;
  }
}

/** 收集条件中引用的全部物品与标记（校验用） */
export function collectRefs(cond: Condition | null): { items: Set<string>; flags: Set<string> } {
  const items = new Set<string>();
  const flags = new Set<string>();
  const walk = (c: Condition | null): void => {
    if (c === null) return;
    switch (c.kind) {
      case 'flag':
        flags.add(c.flag);
        return;
      case 'cmp':
        items.add(c.item);
        return;
      case 'and':
      case 'or':
        c.children.forEach(walk);
        return;
      case 'not':
        walk(c.child);
        return;
    }
  };
  walk(cond);
  return { items, flags };
}
