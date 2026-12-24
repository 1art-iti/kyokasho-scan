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
  g.fillStyle = opt.paper ?? '#fbfaf6'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#111'; g.textBaseline = 'alphabetic';
  const lines = [], mr = rng(no * 977), mix = (t) => (opt.mix ? [...t].map(() => BODY[mr() * 7 | 0][mr() * 34 | 0]).join('').slice(0, mr() < 0.25 ? 12 + mr() * 20 : 38) : t); // mix：ページごとに文章を変える
  const put = (t, x, y, font, col = '#151515') => { g.font = font; g.fillStyle = col; g.fillText(t, x, y); lines.push(t); };
  const mincho = '"Yu Mincho","BIZ UDMincho",serif', gothic = '"Yu Gothic","Meiryo",sans-serif';
  put(`第${no}節　運動の法則`, 130, 210, `bold 56px ${gothic}`);
  g.fillRect(130, 236, 1240, 4);
  let y = 330;
  for (let i = 0; i < 7; i++) { put(mix(BODY[(i + no) % 7]), 130, y, `33px ${mincho}`); y += 60; }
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
  for (let i = 0; i < 9 && y < 1960; i++) { put(mix(BODY[(i * 3 + no) % 7]), 130, y, `33px ${mincho}`); y += 60; }
  if (opt.tab) { g.fillStyle = opt.tab; g.fillRect(no % 2 ? W - 75 : 0, 700, 75, 420); } // ページ端に刷られた色の帯（ツメ見出し）
  if (opt.bleed) { const gr = g.createLinearGradient(0, 1300, W, 1750); gr.addColorStop(0, '#e9b795'); gr.addColorStop(0.5, '#d59a78'); gr.addColorStop(1, '#eac0a4'); g.fillStyle = gr; g.fillRect(no % 2 ? 700 : 0, 1300, W - 700, 450); g.fillStyle = '#a5654a'; g.beginPath(); g.ellipse(no % 2 ? 1200 : 300, 1520, 130, 90, 0.4, 0, 7); g.fill(); } // 端まである肌色の写真
  put(String(no), no % 2 ? 1330 : 130, 2050, `30px ${mincho}`);
  return { canvas: c, lines };
}

/**
 * @param o {wave: 下の辺の波打ち（0.05ならページの高さの5%）, seed, spread, color, W, H, bulge, tilt, noise, blur, desk:'wood'|'white'|'dark', flat}
 * @returns {canvas, pages:[正解の四隅...], refs:[元のページ]}
 */
export function photo(o = {}) {
  const R = rng(o.seed ?? 1), W = o.W ?? 2016, H = o.H ?? 1512, spread = o.spread !== false;
  const no = o.no ?? 12 + (o.seed ?? 0) * 2, refs = [drawPage(no, { color: o.color, mix: o.mix, tab: o.tab, bleed: o.bleed, paper: o.paper }), drawPage(no + 1, { color: o.color, mix: o.mix, tab: o.tab, bleed: o.bleed, paper: o.paper })];
  const tex = refs.map((r) => r.canvas.getContext('2d').getImageData(0, 0, r.canvas.width, r.canvas.height));
  const PH = 1.414, A = o.flat ? 0 : (o.bulge ?? 0.05 + R() * 0.07);
  const f = (x) => { const s = Math.min(1.05, Math.abs(x)); return A * (1 - Math.exp(-s / 0.13)) * (1 - 0.75 * s); };
  const wave = o.wave ?? 0, bot = (x) => PH * (1 - wave * (0.5 + 0.5 * Math.sin(x * 5 + (o.seed ?? 1)))); // ページの下の辺の位置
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
    const yb = s <= 1.025 ? bot(X) : PH;
    if (s <= 1 && Y >= 0 && Y <= yb) {
      const T = tex[X < 0 ? 0 : 1];
      const u = X < 0 ? 1 - uOf(s) : uOf(s);
      const tx = Math.min(T.width - 1.01, u * (T.width - 1)), ty = Math.min(T.height - 1.01, Y / yb * (T.height - 1));
      const xi = tx | 0, yi = ty | 0, fu = tx - xi, fv = ty - yi, k = (yi * T.width + xi) * 4, w4 = T.width * 4, q = T.data;
      const mix = (c) => (q[k + c] * (1 - fu) + q[k + 4 + c] * fu) * (1 - fv) + (q[k + w4 + c] * (1 - fu) + q[k + w4 + 4 + c] * fu) * fv;
      const sl = (f(X + 0.005) - f(X - 0.005)) / 0.01;
      const shade = (1 - Math.max(-0.25, Math.min(0.3, sl * lx * 0.9))) * (1 - 0.5 * Math.exp(-s / 0.035));
      r = mix(0) * shade; gg = mix(1) * shade; bb = mix(2) * shade;
    } else if (s <= 1.025 && Y >= 0.004 && Y <= yb + 0.012) {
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
  const hands = o.hands ? drawHands(g, W, H, { spread, seed: o.seed ?? 1, kinds: o.hands, deep: o.deep ?? 0, big: o.big, tone: o.tone, warm, noise, at: (x, y) => { const p = proj([x, y, f(x) + 0.03]); return [p.x * W, p.y * H]; } }) : null;
  let out = cv;
  if (o.blur) { out = new OffscreenCanvas(W, H); const q = out.getContext('2d'); q.filter = `blur(${o.blur}px)`; q.drawImage(cv, 0, 0); }
  const corner = (x, y) => proj([x, y ? bot(x) : 0, f(x)]);
  const left = [corner(-1, 0), corner(0, 0), corner(0, PH), corner(-1, PH)], right = [corner(0, 0), corner(1, 0), corner(1, PH), corner(0, PH)];
  // ページの中の位置（0〜1）が、写真のどこに写っているか
  const xAt = (want) => { let k = 0; while (k < N && arc[k + 1] / arc[N] < want) k++; return (k + (want * arc[N] - arc[k]) / Math.max(1e-9, arc[k + 1] - arc[k])) / N; };
  const spot = (side, u, v) => { const x = side ? xAt(u) : -xAt(1 - u); return proj([x, v * bot(x), f(x)]); };
  // 仕上がりのページ座標（300x424）で、どこが手に隠れているか（1=隠れている）
  const hidden = [0, 1].map((side) => {
    const m = new Uint8Array(300 * 424);
    if (hands) for (let i = 0; i < 300; i++) {
      const want = side ? (i + 0.5) / 300 : 1 - (i + 0.5) / 300; let k = 0; while (k < N && arc[k + 1] / arc[N] < want) k++;
      const x = (side ? 1 : -1) * (k + (want * arc[N] - arc[k]) / Math.max(1e-9, arc[k + 1] - arc[k])) / N;
      for (let j = 0; j < 424; j++) { const q = proj([x, (j + 0.5) / 424 * bot(x), f(x)]), xx = q.x * W | 0, yy = q.y * H | 0; if (xx >= 0 && yy >= 0 && xx < W && yy < H && hands[(yy * W + xx) * 4 + 3] > 8) m[j * 300 + i] = 1; }
    }
    return m;
  });
  return { hidden, spot, canvas: out, left, right, outer: [left[0], right[1], right[2], left[3]], refs };
}

const TONES = [[238, 192, 164], [224, 172, 140], [203, 150, 118], [172, 122, 94], [122, 82, 62], [86, 57, 44]];
/** 本を押さえる手を描く。kinds: 'L','R'（左右から親指）,'CL','CR','TL'（角を隠す）,'BL','BR'（下から）,'TC'（上から綴じ目）,'P'（ページをめくる手）,'F'（左下から指3本） */
function drawHands(g, W, H, o) {
  const R = rng(9000 + o.seed * 31), c = new OffscreenCanvas(W, H), q = c.getContext('2d');
  const PH = 1.414, tone = TONES[o.tone ?? (R() * 6 | 0)], li = 0.86 + R() * 0.16, col = (k, a = 1) => `rgba(${tone.map((v, i) => Math.min(255, v * li * k * o.warm[i]) | 0)},${a})`;
  for (const k of o.kinds.flatMap((k) => (k === 'F' ? ['F0', 'F1', 'F2'] : k))) {
    const x0 = o.spread ? -1 : 0, dp = 0.09 + R() * 0.07 + o.deep, j = R() - 0.5;
    const [tip, dir] = { L: [[x0 + dp, 0.95 + j * 0.5], [-1, 0.35 + j * 0.4]], R: [[1 - dp, 0.95 + j * 0.5], [1, 0.35 + j * 0.4]], ...Object.fromEntries([0, 1, 2].map((i) => ['F' + i, [[-0.72 + i * 0.16, PH - dp * 0.9], [-0.35, 1]]])), BL: [[-0.55 + j * 0.4, PH - dp], [-0.45 + j * 0.3, 1]], BR: [[0.55 + j * 0.4, PH - dp], [0.45 + j * 0.3, 1]], TC: [[j * 0.1 + 0.03, dp], [0.25 + j, -1]], P: [[0.45 + j * 0.3, 0.75 + j * 0.3], [0.9, 0.8]], CL: [[x0 + dp * 0.8, PH - dp * 0.8], [-1, 0.9 + j]], CR: [[1 - dp * 0.8, PH - dp * 0.8], [1, 0.9 + j]], TL: [[x0 + dp * 0.8, dp * 0.8], [-1, -0.8 + j]] }[k];
    const n = Math.hypot(...dir), dx = dir[0] / n, dy = dir[1] / n, w = (0.062 + R() * 0.014) * (o.big ?? 1);
    const at = (d, s) => o.at(tip[0] + dx * d - dy * s, tip[1] + dy * d + dx * s);
    const curve = (pts) => { q.beginPath(); pts.forEach((p, i) => { const m = pts[(i + 1) % pts.length], e = [(p[0] + m[0]) / 2, (p[1] + m[1]) / 2]; if (!i) q.moveTo(...e); else q.quadraticCurveTo(...p, ...e); if (i === pts.length - 1) q.quadraticCurveTo(...pts[0], (pts[0][0] + pts[1][0]) / 2, (pts[0][1] + pts[1][1]) / 2); }); q.closePath(); };
    const [ax, ay] = at(0.2, -w), [bx, by] = at(0.2, w), sh = Math.hypot(ax - bx, ay - by);
    // 親指 → 手のひら → 腕（写真の外まで続く）
    curve([at(-0.02, 0), at(0, -w * 0.75), at(0.07, -w), at(0.22, -w * 1.02), at(0.36, -w * 1.5), at(0.5, -w * 3.4), at(0.8, -w * 3.8), at(2.4, -w * 3), at(2.4, w * 3), at(0.8, w * 3.6), at(0.5, w * 2.6), at(0.34, w * 1.25), at(0.2, w), at(0.07, w), at(0, w * 0.75)]);
    q.save(); q.shadowColor = 'rgba(30,18,10,.55)'; q.shadowBlur = sh * 0.35; q.shadowOffsetX = sh * 0.08; q.shadowOffsetY = sh * 0.1;
    const gr = q.createLinearGradient(ax, ay, bx, by); gr.addColorStop(0, col(0.8)); gr.addColorStop(0.35, col(1.06)); gr.addColorStop(0.6, col(1)); gr.addColorStop(1, col(0.68));
    q.fillStyle = gr; q.fill(); q.restore();
    curve([at(0.004, 0), at(0.012, -w * 0.5), at(0.075, -w * 0.52), at(0.088, 0), at(0.075, w * 0.52), at(0.012, w * 0.5)]);
    q.fillStyle = `rgba(${[245, 205, 192].map((v, i) => v * li * o.warm[i] | 0)},.75)`; q.fill();
    q.strokeStyle = col(0.72, 0.8); q.lineWidth = sh * 0.02; for (const d of [0.15, 0.165]) { q.beginPath(); q.moveTo(...at(d, -w * 0.6)); q.quadraticCurveTo(...at(d + 0.01, 0), ...at(d, w * 0.6)); q.stroke(); }
  }
  g.drawImage(c, 0, 0);
  const d = c.getContext('2d').getImageData(0, 0, W, H).data;
  return d;
}
