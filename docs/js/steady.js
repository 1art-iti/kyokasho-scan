// 自動撮影の判断：手持ちの揺れがあっても、動きの小さい瞬間を選んで撮る。
// 「スマホの揺れ」と「本のページの変化」を分けて見る（枠の中の見た目 look は、スマホが揺れても変わらない）。
const gap = (a, b) => { let t = 0; for (let i = 0; i < a.length; i++) t += Math.min(40, Math.abs(a[i] - b[i])); return t / a.length; };
const CALM = 0.35, LOOSE = 0.95; // 1コマ（0.15秒）で枠が動いた量（横幅に対する%）。最初は厳しく、待つほど少しずつゆるめる

export class Steady {
  constructor() { this.shot = null; this.reset(); }
  reset() { this.prev = null; this.count = 0; this.since = 0; this.lost = 0; this.speed = 99; }
  /** @returns 'lost' 本が見えない / 'moving' 動いている / 'done' 撮影ずみ / 'ready' 撮ってよい */
  push({ quad, score, look }, now) {
    if (!quad || score <= 0.45) {
      this.prev = null; this.count = 0; this.speed = 99;
      if (++this.lost >= 3) this.turned(); // めくっている途中など
      return 'lost';
    }
    this.lost = 0;
    const p = this.prev, dt = p ? Math.max(0.5, Math.min(4, (now - p.now) / 150)) : 1;
    this.prev = { quad, look, now };
    if (!p || p.look.length !== look.length) { this.count = 0; return 'moving'; }
    this.speed = quad.reduce((s, c, i) => s + Math.hypot(c.x - p.quad[i].x, (c.y - p.quad[i].y) * 0.75), 0) * 25 / dt;
    if (this.shot?.look && gap(this.shot.look, look) > 4) this.turned();
    const waiting = this.shot && !this.shot.turned; // 撮ったあと、まだめくられた様子がない
    if (this.speed > 2.4 || gap(p.look, look) > 3.6) { this.count = 0; return waiting ? 'done' : 'moving'; }
    if (++this.count === 1) this.since = now;
    const calm = this.count >= 3 && this.speed < Math.min(LOOSE, CALM + (now - this.since) / 1000 * 0.25);
    if (waiting) return calm && now >= this.shot.ask ? 'ready' : 'done'; // めくられた様子がなくても、ときどき確かめる
    return calm ? 'ready' : 'moving';
  }
  /** 撮った、または「さっきと同じページ」だった。しばらく待ってから、めくられたかを確かめる */
  took(now) { this.shot = { look: this.prev?.look, ask: now + 1500, turned: false }; this.count = 0; }
  /** めくられたらしい。次に落ち着いたら、待たずに確かめる */
  turned() { if (this.shot) { this.shot.ask = 0; this.shot.turned = true; } }
  forget() { this.shot = null; this.reset(); }
}
