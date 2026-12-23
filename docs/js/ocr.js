// 文字認識（端末の中だけで動く）。画像は外部に送らない。
let worker = null, loading = null, idle = 0;
const base = new URL('../vendor/tesseract/', import.meta.url).href;

async function get() {
  clearTimeout(idle);
  if (worker) return worker;
  loading ??= (async () => {
    const T = (await import('../vendor/tesseract/tesseract.esm.min.js')).default;
    return T.createWorker('jpn', 1, {
      workerPath: base + 'worker.min.js',
      corePath: base + 'tesseract-core-simd-lstm.wasm.js',
      langPath: base.replace(/\/$/, ''),
      workerBlobURL: false, // 自分のサイトのファイルだけを使う
      cacheMethod: 'none', // 保存はアプリ側のオフライン機能に任せる
      gzip: true,
      errorHandler: () => {},
    });
  })();
  try { worker = await loading; } finally { loading = null; }
  return worker;
}

const CJK = '\\u3000-\\u30ff\\u3400-\\u9fff\\uf900-\\ufaff\\uff00-\\uffef';
const gap = new RegExp(`(?<=[${CJK}])\\s+(?=[${CJK}])`, 'g');
export const tidy = (s) => s.replace(/[\r\n]+/g, ' ').replace(gap, '').replace(/\s+/g, ' ').trim();

/** @returns [{t, x, y, w, h}] 行ごとの文字と位置（位置は画像に対する 0〜1 の割合） */
export async function recognize(blob, width, height) {
  const w = await get();
  const { data } = await w.recognize(blob, {}, { blocks: true, text: false });
  const out = [], r = (v) => Math.round(v * 1e4) / 1e4;
  for (const b of data.blocks || []) for (const p of b.paragraphs) for (const l of p.lines) {
    const t = tidy(l.text);
    if (!t || l.confidence < 35) continue;
    const { x0, y0, x1, y1 } = l.bbox;
    out.push({ t, x: r(x0 / width), y: r(y0 / height), w: r((x1 - x0) / width), h: r((y1 - y0) / height) });
  }
  idle = setTimeout(release, 60000); // 使わないときはメモリを返す
  return out;
}

export async function release() {
  const w = worker;
  worker = null;
  await w?.terminate();
}
