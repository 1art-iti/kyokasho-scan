// 不具合を調べるための短い記録。本の名前や中身は入れない。端末の外には送らない。
const items = [];
export function note(where, e) {
  items.push(`${new Date().toISOString().slice(5, 19)} [${where}] ${e?.name || ''} ${String(e?.message || e).slice(0, 160)}`);
  if (items.length > 60) items.shift();
}
export const readLog = () => items.join('\n');
