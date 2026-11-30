// 轻量 id 与确定性哈希工具（无第三方依赖）

let counter = 0;

export function uid(prefix = 'id'): string {
  counter += 1;
  const rand = Math.floor(Math.random() * 0xffffff).toString(16);
  return `${prefix}_${Date.now().toString(36)}_${counter.toString(36)}_${rand}`;
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

/** FNV-1a 32 位哈希，输出 8 位十六进制；对相同工程内容稳定 */
export function contentHash(value: unknown): string {
  const text = stableStringify(value);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    // 32 位 FNV 质数
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}
