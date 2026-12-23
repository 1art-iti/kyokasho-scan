// テスト用：教科書を机に置いて撮った写真を、立体的に計算して作る（正解の四隅つき）
export function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

const BODY = [
  '物体に力がはたらくと、物体の速度は変化する。このとき生じる加速度の大きさは、',
  '力の大きさに比例し、物体の質量に反比例する。これを運動の第二法則という。',
  '質点の位置をベクトルで表すと、速度は位置の時間変化の割合であり、加速度は',
  '速度の時間変化の割合である。外力の総和が零であれば、運動量は保存される。',
  '次に、保存力がはたらく場合を考える。位置エネルギーと運動エネルギーの和は',
  '一定に保たれ、これを力学的エネルギー保存の法則とよぶ。摩擦がある場合には、',
  '力学的エネルギーの一部が熱に変わるため、この法則はそのままでは成り立たない。',
];
export function drawPage(no, opt = {}) {
  const W = 1500, H = 2121, c = new OffscreenCanvas(W, H), g = c.getContext('2d');
  g.fillStyle = '#fbfaf6'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#111'; g.textBaseline = 'alphabetic';
  const lines = [];
  const put = (t, x, y, font, col = '#151515') => { g.font = font; g.fillStyle = col; g.fillText(t, x, y); lines.push(t); };
  const mincho = '"Yu Mincho","BIZ UDMincho",serif', gothic = '"Yu Gothic","Meiryo",sans-serif';
  put(`第${no}節　運動の法則`, 130, 210, `bold 56px ${gothic}`);
  g.fillRect(130, 236, 1240, 4);
  let y = 330;
  for (let i = 0; i < 7; i++) { put(BODY[(i + no) % 7], 130, y, `33px ${mincho}`); y += 60; }
  g.font = `italic 52px "Times New Roman",serif`; g.fillText('F = ma = m d²x/dt²', 480, y + 40); y += 130;
  if (opt.color) {
    g.fillStyle = '#dcebfa'; g.fillRect(130, y, 1240, 330);
    put('重要', 170, y + 70, `bold 38px ${gothic}`, '#d6263a');
    put('運動方程式は座標系を定めてから立てる。', 170, y + 140, `34px ${gothic}`);
    put('力の向きと符号に注意すること。', 170, y + 205, `34px ${gothic}`, '#d6263a');
  } else {
    g.strokeStyle = '#222'; g.lineWidth = 4; g.strokeRect(130, y, 1240, 330);
    g.beginPath(); g.moveTo(300, y + 280); g.lineTo(700, y + 280); g.lineTo(700, y + 80); g.closePath(); g.stroke();
    g.fillStyle = '#666'; g.fillRect(860, y + 60, 380, 210); g.fillStyle = '#bbb'; g.beginPath(); g.arc(1050, y + 165, 70, 0, 7); g.fill();
  }
  y += 420;
  for (let i = 0; i < 9 && y < 1960; i++) { put(BODY[(i * 3 + no) % 7], 130, y, `33px ${mincho}`); y += 60; }
  put(String(no), no % 2 ? 1330 : 130, 2050, `30px ${mincho}`);
  return { canvas: c, lines };
}

/**
 * @param o {seed, spread, color, W, H, bulge, tilt, noise, blur, desk:'wood'|'white'|'dark', flat}
 * @returns {canvas, pages:[正解の四隅...], refs:[元のページ]}
 */
export function photo(o = {}) {
  const R = rng(o.seed ?? 1), W = o.W ?? 2016, H = o.H ?? 1512, spread = o.spread !== false;
  const refs = [drawPage(12 + (o.seed ?? 0) * 2, { color: o.color }), drawPage(13 + (o.seed ?? 0) * 2, { color: o.color })];
  const tex = refs.map((r) => r.canvas.getContext('2d').getImageData(0, 0, r.canvas.width, r.canvas.height));
  const PH = 1.414, A = o.flat ? 0 : (o.bulge ?? 0.05 + R() * 0.07);
  const f = (x) => { const s = Math.min(1.05, Math.abs(x)); return A * (1 - Math.exp(-s / 0.13)) * (1 - 0.75 * s); };
  // 紙に沿った長さ（文字は紙の上で等間隔）
  const N = 400, arc = [0];
  for (let i = 1; i <= N; i++) arc.push(arc[i - 1] + Math.hypot(1 / N, f(i / N) - f((i - 1) / N)));
  const uOf = (s) => { const t = Math.min(N - 1e-6, s * N), k = t | 0; return (arc[k] + (arc[k + 1] - arc[k]) * (t - k)) / arc[N]; };
  // カメラ
  const tilt = o.tilt ?? 0.16, fx = 1.15 * W;
  const cxw = spread ? 0 : 0.5, dist = (spread ? 2.55 : 2.05) * (0.97 + R() * 0.12) * Math.max(1, (W / H < 1 ? (spread ? 1.4 : 1) * 1.0 : 1)) * (W / H < 1 ? 1 : (spread ? 1 : 1.35));
  const rx = (R() - 0.5) * 2 * tilt, ry = (R() - 0.5) * 2 * tilt, rz = (R() - 0.5) * 2 * tilt * 0.6;
  const rot = (v) => {
    let [x, y, z] = v;
    [x, y] = [x * Math.cos(rz) - y * Math.sin(rz), x * Math.sin(rz) + y * Math.cos(rz)];
    [y, z] = [y * Math.cos(rx) - z * Math.sin(rx), y * Math.sin(rx) + z * Math.cos(rx)];
    [x, z] = [x * Math.cos(ry) + z * Math.sin(ry), -x * Math.sin(ry) + z * Math.cos(ry)];
    return [x, y, z];
  };
  const m = [rot([1, 0, 0]), rot([0, 1, 0]), rot([0, 0, 1])]; // カメラ座標の軸（世界座標）
  const at = [cxw + (R() - 0.5) * 0.08, PH / 2 + (R() - 0.5) * 0.08, 0];
  const C = [at[0] + m[2][0] * dist, at[1] + m[2][1] * dist, at[2] + m[2][2] * dist]; // z 上向き
  const proj = (p) => {
    const d = [p[0] - C[0], p[1] - C[1], p[2] - C[2]];
    const X = d[0] * m[0][0] + d[1] * m[0][1] + d[2] * m[0][2], Y = d[0] * m[1][0] + d[1] * m[1][1] + d[2] * m[1][2], Z = -(d[0] * m[2][0] + d[1] * m[2][1] + d[2] * m[2][2]);
    return { x: (fx * X / Z + W / 2) / W, y: (fx * Y / Z + H / 2) / H };
  };
  const cv = new OffscreenCanvas(W, H), g = cv.getContext('2d'), im = g.createImageData(W, H), D = im.data;
  const desk = { wood: [150, 108, 72], white: [205, 203, 198], dark: [52, 54, 60] }[o.desk ?? 'wood'];
  const lx = R() - 0.5, ly = R() - 0.5, warm = [1, 0.97 - R() * 0.03, 0.93 - R() * 0.12];
  const shx = R() * 2 - 1, shy = R() * PH, shr = 0.5 + R() * 0.6, shd = o.shadow ?? 0.35;
  const noise = o.noise ?? 4;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const a = (x + 0.5 - W / 2) / fx, b = (y + 0.5 - H / 2) / fx;
    const dx = a * m[0][0] + b * m[1][0] - m[2][0], dy = a * m[0][1] + b * m[1][1] - m[2][1], dz = a * m[0][2] + b * m[1][2] - m[2][2];
    let t = -C[2] / dz, X = 0, Y = 0;
    for (let it = 0; it < 7; it++) { X = C[0] + t * dx; Y = C[1] + t * dy; t = ((Math.abs(X) <= 1.0 ? f(X) : 0) - C[2]) / dz; }
    X = C[0] + t * dx; Y = C[1] + t * dy;
    let r, gg, bb;
    const s = Math.abs(X);
    if (s <= 1 && Y >= 0 && Y <= PH) {
      const T = tex[X < 0 ? 0 : 1];
      const u = X < 0 ? 1 - uOf(s) : uOf(s);
      const tx = Math.min(T.width - 1.01, u * (T.width - 1)), ty = Math.min(T.height - 1.01, Y / PH * (T.height - 1));
      const xi = tx | 0, yi = ty | 0, fu = tx - xi, fv = ty - yi, k = (yi * T.width + xi) * 4, w4 = T.width * 4, q = T.data;
      const mix = (c) => (q[k + c] * (1 - fu) + q[k + 4 + c] * fu) * (1 - fv) + (q[k + w4 + c] * (1 - fu) + q[k + w4 + 4 + c] * fu) * fv;
      const sl = (f(X + 0.005) - f(X - 0.005)) / 0.01;
      const shade = (1 - Math.max(-0.25, Math.min(0.3, sl * lx * 0.9))) * (1 - 0.5 * Math.exp(-s / 0.035));
      r = mix(0) * shade; gg = mix(1) * shade; bb = mix(2) * shade;
    } else if (s <= 1.025 && Y >= 0.004 && Y <= PH + 0.012) {
      const st = 175 + 25 * Math.sin(s * 2500); r = st; gg = st * 0.97; bb = st * 0.9;
    } else {
      const n = Math.sin(Y * 40 + Math.sin(X * 6) * 2) * 9 + Math.sin(Y * 170 + X * 9) * 5;
      const near = Math.max(0, Math.max(s - 1, Math.max(-Y, Y - PH))), ao = 1 - 0.35 * Math.exp(-near / 0.03);
      r = (desk[0] + n) * ao; gg = (desk[1] + n) * ao; bb = (desk[2] + n) * ao;
    }
    const li = (0.88 + lx * X * 0.25 + ly * (Y - 0.7) * 0.25) * (1 - shd * Math.max(0, 1 - Math.hypot(X - shx, Y - shy) / shr) ** 0.7);
    const nz = noise ? (R() + R() + R() - 1.5) * noise * 1.4 : 0, o4 = (y * W + x) * 4;
    D[o4] = r * li * warm[0] + nz; D[o4 + 1] = gg * li * warm[1] + nz; D[o4 + 2] = bb * li * warm[2] + nz; D[o4 + 3] = 255;
  }
  g.putImageData(im, 0, 0);
  let out = cv;
  if (o.blur) { out = new OffscreenCanvas(W, H); const q = out.getContext('2d'); q.filter = `blur(${o.blur}px)`; q.drawImage(cv, 0, 0); }
  const corner = (x, y) => proj([x, y, f(x)]);
  const left = [corner(-1, 0), corner(0, 0), corner(0, PH), corner(-1, PH)], right = [corner(0, 0), corner(1, 0), corner(1, PH), corner(0, PH)];
  return { canvas: out, left, right, outer: [left[0], right[1], right[2], left[3]], refs };
}
