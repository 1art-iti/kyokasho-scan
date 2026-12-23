// 図形の計算（台形補正に使う行列など）。座標はすべて {x, y}、四角形は [左上, 右上, 右下, 左下] の順。

/** 4点 src を 4点 dst に移す射影変換（長さ9の配列）を求める */
export function homography(src, dst) {
  const a = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i];
    const { x: u, y: v } = dst[i];
    a.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
    a.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r;
    if (Math.abs(a[p][c]) < 1e-12) return null;
    [a[c], a[p]] = [a[p], a[c]];
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = a[r][c] / a[c][c];
      if (f) for (let k = c; k < 9; k++) a[r][k] -= f * a[c][k];
    }
  }
  const h = a.map((row, i) => row[8] / row[i]);
  h.push(1);
  return h;
}

export function project(h, x, y) {
  const w = h[6] * x + h[7] * y + h[8];
  return { x: (h[0] * x + h[1] * y + h[2]) / w, y: (h[3] * x + h[4] * y + h[5]) / w };
}

export const UNIT = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
export const FULL = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];

export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

export function quadArea(q) {
  let s = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4];
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2; // 画面座標（yが下向き）で時計回りなら正
}

export function isConvex(q) {
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
    if ((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) <= 0) return false;
  }
  return true;
}

export const scaleQuad = (q, sx, sy) => q.map((p) => ({ x: p.x * sx, y: p.y * sy }));

/** 保存データから読んだ四角形が正しい形かを確かめる */
export function validQuad(q) {
  return Array.isArray(q) && q.length === 4 &&
    q.every((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y) && Math.abs(p.x) < 3 && Math.abs(p.y) < 3) &&
    isConvex(q);
}
