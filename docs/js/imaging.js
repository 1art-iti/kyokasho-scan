// 画像処理の担当（image-worker.js）への連絡口
class Crew {
  constructor() { this.wait = new Map(); this.n = 0; }
  start() {
    this.w = new Worker(new URL('./image-worker.js', import.meta.url), { type: 'module' });
    this.w.onmessage = ({ data }) => { const p = this.wait.get(data.id); this.wait.delete(data.id); if (data.ok) p?.ok(data.result); else p?.ng(new Error(data.error)); };
    this.w.onerror = (e) => { e.preventDefault?.(); this.w.terminate(); this.w = null; for (const p of this.wait.values()) p.ng(new Error('画像の処理が途中で止まりました')); this.wait.clear(); };
  }
  call(op, args, transfer = []) {
    if (!this.w) this.start();
    return new Promise((ok, ng) => { const id = ++this.n; this.wait.set(id, { ok, ng }); this.w.postMessage({ id, op, args }, transfer); });
  }
  stop() { this.w?.terminate(); this.w = null; this.wait.clear(); }
}
export const batch = new Crew(); // 取り込んだ写真の加工
export const desk = new Crew(); // 編集画面・カメラ用（待たせない）
