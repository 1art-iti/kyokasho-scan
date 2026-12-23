// 画面を組み立てる小さな道具。文字は必ず「文字」として入れる（プログラムとして解釈させない）。
import { getBlob, bus } from './store.js';

export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'value') continue; // 選択肢などを入れたあとで設定する
    if (k === 'class') el.className = v;
    else if (k === 'style') for (const [n, x] of Object.entries(v)) el.style.setProperty(n, x);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && !['list', 'form', 'type'].includes(k) && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  add(el, kids);
  if (props?.value !== undefined && props.value !== null) el.value = props.value;
  return el;
}
export function add(el, kids) {
  for (const k of [].concat(kids).flat(3)) if (k !== null && k !== undefined && k !== false) el.append(k);
  return el;
}
export const fill = (el, ...kids) => { el.replaceChildren(); return add(el, kids); };

const P = {
  back: 'M15 5l-7 7 7 7', plus: 'M12 5v14M5 12h14', gear: 'M12 9a3 3 0 100 6 3 3 0 000-6zM19 12l2-1-2-4-2 1-2-1V5h-4v2L9 8 7 7l-2 4 2 1-2 1 2 4 2-1 2 1v2h4v-2l2-1 2 1 2-4z',
  search: 'M11 5a6 6 0 100 12 6 6 0 000-12zM20 20l-4.7-4.7', camera: 'M4 8h3l2-3h6l2 3h3v11H4zM12 10a3.5 3.5 0 100 7 3.5 3.5 0 000-7z', image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15.5 9h.01',
  read: 'M12 6c-2-1.500-5-2-8-2v14c3 0 6 .5 8 2 2-1.500 5-2 8-2V4c-3 0-6 .5-8 2zM12 6v14', spark: 'M12 3l1.800 5.200L19 10l-5.200 1.800L12 17l-1.800-5.200L5 10l5.200-1.800zM19 16l.8 2.200L22 19l-2.200.8L19 22l-.8-2.200L16 19l2.200-.8z',
  check: 'M5 12.500l4.500 4.500L19 7.500', cloud: 'M7 18a4 4 0 01-.5-7.970A5.500 5.500 0 0117 9.500 4.300 4.300 0 0117 18z', cloudUp: 'M7 18a4 4 0 01-.5-7.970A5.500 5.500 0 0117 9.500 4.300 4.300 0 0117 18M12 20v-8M9 14.500l3-3 3 3', cloudDown: 'M7 18a4 4 0 01-.5-7.970A5.500 5.500 0 0117 9.500 4.300 4.300 0 0117 18M12 12v8M9 17.500l3 3 3-3',
  trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13M10.500 11v5M13.500 11v5', rotate: 'M19 12a7 7 0 11-2.300-5.200M19 4v4h-4', more: 'M6 12h.01M12 12h.01M18 12h.01', edit: 'M5 19l1-4L16 5l3 3L9 18z', close: 'M6 6l12 12M18 6L6 18', warn: 'M12 4l9 16H3zM12 10v4M12 17h.01',
  up: 'M12 19V6M6 11l6-6 6 6', down: 'M12 5v13M6 13l6 6 6-6', move: 'M5 12h14M13 6l6 6-6 6', split: 'M4 5h16v5H4zM4 14h16v5H4z', share: 'M12 15V4M8 7.500L12 3.500l4 4M6 11H5v9h14v-9h-1', copy: 'M9 9h10v11H9zM5 15V4h10', text: 'M5 6h14M5 11h14M5 16h9', sheet: 'M5 4h14v16H5zM5 10h14', bolt: 'M13 3L5 14h6l-1 7 8-11h-6z', one: 'M7 4h10v16H7z', two: 'M3 5h9v14H3zM12 5h9v14h-9z', auto: 'M12 4a8 8 0 100 16 8 8 0 000-16zM12 8v4l3 2', undo: 'M9 7L4 12l5 5M4 12h10a5 5 0 010 10', external: 'M14 5h5v5M19 5l-8 8M17 14v5H5V7h5', crop: 'M7 3v14h14M3 7h14v14',
};
export function icon(name, size = 24) {
  const NS = 'http://www.w3.org/2000/svg', s = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', 'stroke-width': name === 'more' ? 3 : 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) s.setAttribute(k, v);
  p.setAttribute('d', P[name]);
  s.append(p);
  return s;
}
export const btn = (label, onclick, { ic, kind = '', ...rest } = {}) => h('button', { type: 'button', class: `btn ${kind}`, onclick: guard(onclick), ...rest }, ic && icon(ic, 20), h('span', null, label));
export const iconBtn = (ic, label, onclick, props = {}) => h('button', { type: 'button', class: 'ibtn', 'aria-label': label, title: label, onclick: guard(onclick), ...props }, icon(ic));

/** ボタンの処理で失敗したら、黙って終わらずに知らせる。処理中の二度押しも防ぐ */
export function guard(fn) {
  let busy = false;
  return async (e) => {
    if (busy) return;
    busy = true;
    try { await fn?.(e); } catch (err) { if (err?.name !== 'AbortError') toast(explain(err), { kind: 'bad' }); } finally { busy = false; }
  };
}
export function explain(e) {
  if (e?.name === 'QuotaExceededError') return '端末の空き容量が足りません。設定の「空きを作る」を試してください';
  return e?.message && /[ぁ-んァ-ヶ一-龠]/.test(e.message) ? e.message : 'うまくいきませんでした。もう一度試してください';
}

let toastBox = null;
export function toast(text, { kind = '', action, onaction, ms = 4500 } = {}) {
  toastBox ??= document.body.appendChild(h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' }));
  // 画面の上に重なっているシートがあれば、その中に出す（隠れないように）
  const top = [...document.querySelectorAll('dialog[open]')].at(-1);
  (top || document.body).append(toastBox);
  const t = h('div', { class: `toast ${kind}` }, h('span', null, text), action && h('button', { type: 'button', onclick: guard(async () => { t.remove(); await onaction(); }) }, action));
  toastBox.append(t);
  while (toastBox.children.length > 3) toastBox.firstChild.remove();
  setTimeout(() => t.remove(), action ? 8000 : ms);
}

/** 下から出るシート。body(close) が中身を返す */
export function sheet(title, body, { wide = false } = {}) {
  return new Promise((done) => {
    let result;
    const close = (v) => { result = v; d.close(); };
    const d = h('dialog', { class: `sheet${wide ? ' wide' : ''}`, 'aria-label': title });
    d.addEventListener('close', () => { d.remove(); done(result); });
    d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
    add(d, h('div', { class: 'sheet-in' }, h('div', { class: 'sheet-head' }, h('h2', null, title), iconBtn('close', '閉じる', () => d.close())), body(close)));
    document.body.append(d);
    d.showModal();
  });
}
export const ask = (title, text, yes, { danger = false, no = 'やめる' } = {}) => sheet(title, (close) => [
  [].concat(text).map((t) => h('p', null, t)),
  h('div', { class: 'row end' }, btn(no, () => close(false)), btn(yes, () => close(true), { kind: danger ? 'danger' : 'primary' })),
]);
export const field = (label, input, hint) => h('label', { class: 'field' }, h('span', null, label), input, hint && h('small', null, hint));
export function segmented(label, options, value, onchange) {
  const name = `s${Math.random().toString(36).slice(2)}`;
  return h('fieldset', { class: 'seg', 'aria-label': label }, options.map(([v, t, ic]) => h('label', null,
    h('input', { type: 'radio', name, value: v, checked: v === value, onchange: guard(() => onchange(v)) }), h('span', null, ic && icon(ic, 18), t))));
}
export const toggle = (label, hint, checked, onchange) => h('label', { class: 'switch' }, h('span', null, label, hint && h('small', null, hint)), h('input', { type: 'checkbox', role: 'switch', checked, onchange: guard((e) => onchange(e.target.checked)) }));

// ---- 画像の表示（同じ画像を何度も読み込まないように覚えておく） ----
const urls = new Map();
export async function blobUrl(key, rev = 0) {
  const k = `${key}@${rev}`;
  if (urls.has(k)) { const u = urls.get(k); urls.delete(k); urls.set(k, u); return u; }
  const p = getBlob(key).then((b) => (b ? URL.createObjectURL(b) : null));
  urls.set(k, p);
  if (urls.size > 500) { const [old, u] = urls.entries().next().value; urls.delete(old); u.then((x) => x && setTimeout(() => URL.revokeObjectURL(x), 3000)); }
  return p;
}
const lazy = new IntersectionObserver((es) => {
  for (const e of es) if (e.isIntersecting) { lazy.unobserve(e.target); e.target.dispatchEvent(new Event('near')); }
}, { rootMargin: '400px' });
export function pic(key, rev, alt, cls = '') {
  const im = h('img', { alt, class: cls, decoding: 'async', draggable: false });
  im.addEventListener('near', async () => { const u = await blobUrl(key, rev); if (u) im.src = u; });
  lazy.observe(im);
  return im;
}

export const size = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)}GB` : n >= 1e6 ? `${Math.round(n / 1e6)}MB` : `${Math.max(1, Math.round(n / 1e3))}KB`);
export async function copyText(t) {
  try { await navigator.clipboard.writeText(t); } catch {
    const a = h('textarea', { value: t, class: 'offscreen' });
    (document.querySelector('dialog[open]') || document.body).append(a);
    a.select();
    const ok = document.execCommand('copy');
    a.remove();
    if (!ok) throw new Error('コピーできませんでした。文章を長押しして選んでください');
  }
}
export function saveFile(blob, name) {
  const u = URL.createObjectURL(blob);
  const a = h('a', { href: u, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 60000);
}
export const canShareFiles = () => { try { return matchMedia('(pointer: coarse)').matches && !!navigator.canShare?.({ files: [new File(['x'], 'x.pdf', { type: 'application/pdf' })] }); } catch { return false; } };

/** 画面を離れたら自動で外れる、変更の見張り */
export function watch(root, kinds, fn) {
  const on = (e) => { if (!root.isConnected) { bus.removeEventListener('change', on); return; } if (kinds.some((k) => e.detail.has(k))) fn(e.detail); };
  bus.addEventListener('change', on);
}
