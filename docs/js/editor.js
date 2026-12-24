// 1ページの調整：枠・反り補正・色・回転
import { h, add, fill, btn, iconBtn, segmented, toggle, toast, guard, sheet } from './ui.js';
import * as store from './store.js';
import { desk } from './imaging.js';
import { kick } from './pipeline.js';
import { isConvex, FULL } from './geometry.js';
import { go, removePage } from './screens.js';

export async function editorScreen(root, pageId) {
  const p = await store.getPage(pageId);
  if (p?.status !== 'ready') return go(p ? `#/c/${p.chapterId}` : '#/');
  const c = await store.getChapter(p.chapterId);
  const list = (await store.listPages(p.chapterId)).filter((x) => x.status === 'ready'), at = list.findIndex((x) => x.id === pageId);
  const src = p.srcId ? await store.getBlob(`s:${p.srcId}`) : null;
  const out = await store.getBlob(`o:${pageId}`);
  const set = store.QUALITY[(await store.getSettings()).quality];
  const st = { quad: (p.quad || FULL).map((q) => ({ ...q })), useCurve: p.useCurve ?? false, mode: p.mode || 'auto', wipe: p.wipe ?? false, rot: p.rot || 0 };
  let dirty = false, result = null, view = 'done', turn = 0;
  root.classList.add('editor');
  const urls = [];
  const url = (b) => { const u = URL.createObjectURL(b); urls.push(u); return u; };

  const stage = h('div', { class: 'stage' }), tools = h('div', { class: 'tools' });
  const move = (d) => { const n = list[at + d]; if (n) go(`#/e/${n.id}`); };
  const saveBtn = btn('保存', save, { kind: 'primary' });
  const title = `${c.startNo > 0 ? 'p.' : ''}${store.pageNo(c, at)}`;
  add(root, [h('header', { class: 'bar' }, iconBtn('back', '戻る', leave), h('h1', null, title), h('div', { class: 'bar-right' }, iconBtn('trash', 'このページを消す', remove), iconBtn('up', '前のページ', () => move(-1), { disabled: at <= 0, class: 'ibtn turn-l' }), iconBtn('down', '次のページ', () => move(1), { disabled: at >= list.length - 1, class: 'ibtn turn-l' }), saveBtn)), stage, tools]);

  /** 消したら次のページへ進む。めくりながら、要らないページだけ消していける */
  async function remove() {
    if (!(await removePage(pageId, { show: false, onback: () => { if (location.hash.startsWith('#/e/')) go(`#/e/${pageId}`); } }))) return;
    const left = new Set((await store.listPages(p.chapterId)).map((x) => x.id)), next = [...list.slice(at + 1), ...list.slice(0, at).reverse()].find((x) => left.has(x.id));
    location.replace(next ? `#/e/${next.id}` : `#/c/${p.chapterId}`);
  }
  async function leave() {
    if (dirty) {
      const r = await sheet('変更を保存しますか？', (close) => h('div', { class: 'row end' }, btn('保存しない', () => close('no')), btn('保存する', () => close('yes'), { kind: 'primary' })));
      if (!r) return;
      if (r === 'yes') await apply();
    }
    go(`#/c/${p.chapterId}`);
  }
  async function save() { if (dirty) { await apply(); toast('保存しました', { kind: 'good' }); } go(`#/c/${p.chapterId}`); }
  async function apply() {
    const r = result || await render();
    await store.replaceRender(pageId, r);
    dirty = false;
    kick();
  }
  async function render() {
    if (!src) return { ...(await desk.call('rotate', { blob: out, rot: turn, q: 0.88 })), rot: 0 };
    return desk.call('render', { blob: src, key: p.srcId, spread: p.spread, side: p.side, ...st, ...set });
  }
  let job = 0;
  async function preview() {
    const me = ++job;
    stage.classList.add('busy');
    try {
      const r = await render();
      if (me !== job) return;
      result = r;
      if (view === 'done') showDone();
    } finally { if (me === job) stage.classList.remove('busy'); }
  }
  const change = (patch) => { Object.assign(st, patch); dirty = true; result = null; return view === 'done' ? preview() : undefined; };

  function showDone() { fill(stage, h('img', { class: 'done', src: url(result?.blob || out), alt: '仕上がり' })); }

  // ---- 枠の調整 ----
  function showFrame() {
    const NS = 'http://www.w3.org/2000/svg', mk = (t, a) => { const e = document.createElementNS(NS, t); for (const [k, v] of Object.entries(a)) e.setAttribute(k, v); return e; };
    const img = h('img', { src: url(src), alt: '撮った写真' }), box = h('div', { class: 'frame' }, img);
    const svg = mk('svg', { preserveAspectRatio: 'none', viewBox: '0 0 1 1' }), shade = mk('path', { class: 'shade', 'fill-rule': 'evenodd' }), line = mk('path', { class: 'edge', 'vector-effect': 'non-scaling-stroke' });
    svg.append(shade, line);
    const loupe = h('canvas', { class: 'loupe', width: 260, height: 260, hidden: true });
    const names = ['左上', '右上', '右下', '左下'];
    const draw = () => {
      const d = `M${st.quad.map((q) => `${q.x} ${q.y}`).join('L')}Z`;
      line.setAttribute('d', d); shade.setAttribute('d', `M0 0H1V1H0Z${d}`);
      dots.forEach((el, i) => { el.style.setProperty('left', `${st.quad[i].x * 100}%`); el.style.setProperty('top', `${st.quad[i].y * 100}%`); });
    };
    const zoom = (i) => {
      const g = loupe.getContext('2d'), q = st.quad[i], w = img.naturalWidth, hh = img.naturalHeight, r = Math.max(w, hh) * 0.045;
      g.fillStyle = '#222'; g.fillRect(0, 0, 260, 260);
      g.drawImage(img, q.x * w - r, q.y * hh - r, r * 2, r * 2, 0, 0, 260, 260);
      g.strokeStyle = '#ff4338'; g.lineWidth = 3; g.beginPath();
      for (const k of [(i + 3) % 4, (i + 1) % 4]) { const n = st.quad[k]; g.moveTo(130, 130); const s = 130 / r; g.lineTo(130 + (n.x - q.x) * w * s, 130 + (n.y - q.y) * hh * s); }
      g.stroke();
      loupe.classList.toggle('right', q.x < 0.5);
    };
    const put = (i, x, y) => {
      const next = st.quad.map((q, k) => (k === i ? { x: Math.max(0, Math.min(1, x)), y: Math.max(0, Math.min(1, y)) } : q));
      if (!isConvex(next)) return;
      st.quad = next; dirty = true; result = null; draw(); zoom(i);
    };
    const dots = names.map((n, i) => {
      const el = h('button', { type: 'button', class: 'dot4', 'aria-label': `${n}の角（矢印キーでも動かせます）` });
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault(); el.setPointerCapture(e.pointerId); el.focus();
        const r = box.getBoundingClientRect(), ox = st.quad[i].x - (e.clientX - r.left) / r.width, oy = st.quad[i].y - (e.clientY - r.top) / r.height;
        loupe.hidden = false; zoom(i);
        el.onpointermove = (m) => put(i, (m.clientX - r.left) / r.width + ox, (m.clientY - r.top) / r.height + oy);
        el.onpointerup = el.onpointercancel = () => { el.onpointermove = null; loupe.hidden = true; };
      });
      el.addEventListener('keydown', (e) => { const s = e.shiftKey ? 0.01 : 0.002, d = { ArrowLeft: [-s, 0], ArrowRight: [s, 0], ArrowUp: [0, -s], ArrowDown: [0, s] }[e.key]; if (d) { e.preventDefault(); put(i, st.quad[i].x + d[0], st.quad[i].y + d[1]); } });
      return el;
    });
    box.append(svg, ...dots);
    img.addEventListener('load', () => { box.style.setProperty('--r', String(img.naturalWidth / img.naturalHeight)); draw(); });
    fill(stage, box, loupe);
  }

  function showTools() {
    if (!src) return fill(tools, h('div', { class: 'row' }, btn('右に回す', async () => { turn = (turn + 90) % 360; dirty = turn !== 0; result = null; await preview(); }, { ic: 'rotate' })), h('p', { class: 'sub' }, 'このページは加工前の写真が端末にないため、回転だけできます。枠や色を変えたいときは、撮り直してください。'));
    fill(tools,
      segmented('表示', [['done', '仕上がり'], ['frame', '枠を直す']], view, (v) => { view = v; show(); }),
      view === 'frame'
        ? h('div', { class: 'row' }, btn('自動で見つける', async () => { const r = await desk.call('detect', { blob: src, key: p.srcId, spread: p.spread, side: p.side }); if (!r.found) return toast('ページの端を見つけられませんでした。角を手で動かしてください'); st.quad = r.quad; dirty = true; result = null; showFrame(); }, { ic: 'crop' }), btn('写真全体', () => { st.quad = FULL.map((q) => ({ ...q })); dirty = true; result = null; showFrame(); }))
        : [segmented('色', [['auto', '自動'], ['color', 'カラー'], ['gray', '白黒'], ['original', '写真のまま']], st.mode, (v) => change({ mode: v })),
          h('div', { class: 'row' }, btn('右に回す', () => change({ rot: (st.rot + 90) % 360 }), { ic: 'rotate' }),
            btn(p.spread ? '1ページとして切り直す' : '見開きとして2ページに分ける', async () => { await store.reprocessSource(pageId, !p.spread); kick(); go(`#/c/${p.chapterId}`); }, { ic: p.spread ? 'one' : 'two' }))],
      toggle('紙の反りを直す', null, st.useCurve, (v) => change({ useCurve: v })),
      toggle('写り込んだ指を消す', (result || p).finger === 2 ? '指のすぐそばに字があります。隠れた字は戻せないので、読めないときは撮り直してください' : null, st.wipe, (v) => change({ wipe: v })));
  }
  function show() { showTools(); if (view === 'frame') showFrame(); else { showDone(); if (dirty && !result) guard(preview)(); } }
  show();
  return () => { job++; urls.forEach((u) => URL.revokeObjectURL(u)); };
}
