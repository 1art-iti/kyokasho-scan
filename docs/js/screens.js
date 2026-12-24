// 本棚・本・章・検索・設定の画面
import { h, add, fill, icon, btn, iconBtn, toast, sheet, ask, field, segmented, toggle, pic, blobUrl, size, watch, guard, copyText } from './ui.js';
import * as store from './store.js';
import * as drive from './drive.js';
import { sync, syncNow, needsSave, fetchChapter, resolveConflict, saveAgain, trashRemote, unsavedCount, importPdf } from './sync.js';
import { work, kick } from './pipeline.js';
import { desk } from './imaging.js';
import { openAi } from './aisheet.js';
import { readLog, note } from './log.js';
import { wipe } from './db.js';
import { APP_VERSION } from './config.js';

export const go = (hash) => { location.hash = hash; };
const back = (to) => iconBtn('back', '戻る', () => go(to));
const bar = (left, title, ...right) => h('header', { class: 'bar' }, left, h('h1', null, title), h('div', { class: 'bar-right' }, right));
const isIos = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

// ---- ドライブの状態表示 ----
export function driveChip() {
  const el = h('button', { type: 'button', class: 'chip', onclick: guard(onTap) });
  async function onTap() {
    if (!(await drive.clientId())) return go('#/settings/drive');
    if (!drive.hasToken()) return drive.login('sync');
    await syncNow();
    toast('Google ドライブと同じ状態になりました', { kind: 'good' });
  }
  const draw = async () => {
    const id = await drive.clientId(), n = await unsavedCount();
    let ic = 'cloud', text = '', cls = '';
    if (!id) text = 'ドライブ未設定';
    else if (sync.state === 'running') { ic = 'cloudUp'; text = sync.progress ? `保存中 ${Math.round(sync.progress * 100)}%` : '確認中'; cls = 'run'; }
    else if (n) { ic = 'cloudUp'; text = `未保存 ${n}章`; cls = 'warn'; }
    else if (sync.state === 'error') { ic = 'warn'; text = '保存できません'; cls = 'warn'; }
    else if (!drive.hasToken()) text = 'ドライブに接続';
    else { ic = 'check'; text = 'ドライブ保存済み'; cls = 'ok'; }
    el.className = `chip ${cls}`;
    fill(el, icon(ic, 18), h('span', null, text));
  };
  watch(el, ['data', 'sync', 'saved', 'settings', 'ocr'], draw);
  draw();
  return el;
}

function workLine() {
  const el = h('p', { class: 'work', role: 'status' });
  const draw = () => {
    const t = work.photos ? `写真を整えています（残り${work.photos}枚）` : work.ocr && !work.paused ? `文字を読み取っています（残り${work.ocr}ページ）` : '';
    el.hidden = !t;
    fill(el, h('span', { class: 'spin' }), t);
  };
  watch(el, ['work', 'data', 'ocr'], draw);
  draw();
  return el;
}

// ---- 本棚 ----
export async function library(root) {
  const grid = h('div', { class: 'shelf' }), hint = h('div');
  add(root, [
    bar(null, '本棚', driveChip(), iconBtn('search', '文字を検索', () => go('#/search')), iconBtn('gear', '設定', () => go('#/settings'))),
    h('main', null, hint, workLine(), grid),
  ]);
  const draw = async () => {
    const books = await store.listBooks(), chapters = await store.listChapters();
    fill(hint, isIos && !standalone && h('div', { class: 'note' }, h('b', null, 'ホーム画面に追加してください'), h('p', null, 'Safariの共有ボタン →「ホーム画面に追加」で、アプリとして使えます。追加しないと、しばらく使わなかったときに、iPhoneが端末内のデータを消すことがあります。')));
    fill(grid, books.map((b) => {
      const cs = chapters.filter((c) => c.bookId === b.id), n = cs.reduce((s, c) => s + (c.pageCount || 0), 0);
      return h('a', { class: `cover c${b.color}`, href: `#/b/${b.id}` },
        h('strong', null, b.title),
        h('span', { class: 'cover-foot' }, cs.length ? `${cs.length}章・${n}ページ` : 'まだ章がありません', cs.some(needsSave) && h('i', { class: 'dot', title: '未保存の章があります' })));
    }), h('button', { type: 'button', class: 'cover new', onclick: guard(() => editBook()) }, icon('plus', 32), h('span', null, books.length ? '本を追加' : '最初の本を追加')));
    if (!books.length) grid.append(h('div', { class: 'intro' },
      h('h2', null, '教科書を、いつでも読めるPDFに'),
      h('ol', null, h('li', null, '本を追加して、章を作る'), h('li', null, 'ページを撮る（見開きなら1枚で2ページ分）'), h('li', null, '傾き・影・紙の反りは自動で直り、章ごとに1つのPDFになる')),
      h('p', { class: 'sub' }, '写真の加工も文字の読み取りも、この端末の中だけで行います。')));
  };
  watch(grid, ['data', 'saved'], draw);
  await draw();
}

export async function editBook(book = null) {
  let color = book?.color ?? Math.floor(Math.random() * 8), binding = book?.binding ?? 'ltr';
  const title = h('input', { type: 'text', maxlength: 100, required: true, placeholder: '例：基礎物理学 力学', value: book?.title ?? '', enterkeyhint: 'done' });
  await sheet(book ? '本の設定' : '本を追加', (close) => {
    const save = async () => {
      if (!title.value.trim()) { title.focus(); return toast('本の名前を入れてください'); }
      if (book) { await store.updateBook(book.id, { title: title.value.trim(), color, binding }); return close(); }
      const b = await store.addBook({ title: title.value, color, binding });
      close();
      go(`#/b/${b.id}`);
    };
    return h('form', { onsubmit: (e) => { e.preventDefault(); guard(save)(); } },
      field('本の名前', title),
      h('div', { class: 'field' }, h('span', null, '表紙の色'), h('div', { class: 'swatches' }, [...Array(8).keys()].map((i) => h('label', { class: `sw c${i}` }, h('input', { type: 'radio', name: 'color', value: String(i), checked: i === color, 'aria-label': `色${i + 1}`, onchange: () => { color = i; } }))))),
      h('div', { class: 'field' }, h('span', null, '本の開き方'), segmented('本の開き方', [['ltr', '横書き（左から右へ）'], ['rtl', '縦書き（右から左へ）']], binding, (v) => { binding = v; }), h('small', null, '見開きで撮ったとき、左右どちらを先のページにするかが決まります。')),
      h('div', { class: 'row end' }, h('button', { class: 'btn primary', type: 'submit' }, book ? '保存' : '追加する')));
  });
}

// ---- 本（章の一覧） ----
export async function bookScreen(root, id) {
  if (!(await store.getBook(id))) return go('#/');
  const list = h('div', { class: 'chapters' }), head = h('div'), foot = h('div', { class: 'row' });
  let sorting = false;
  add(root, [head, h('main', null, workLine(), list, foot)]);
  const draw = async () => {
    const b = await store.getBook(id);
    if (!b) return go('#/');
    const cs = await store.listChapters(id);
    fill(head, h('div', { class: `band c${b.color}` },
      h('div', { class: 'bar' }, back('#/'), h('div', { class: 'bar-right' }, driveChip(), iconBtn('more', 'この本のメニュー', () => bookMenu(b, cs, () => { sorting = !sorting; draw(); })))),
      h('h1', null, b.title), h('p', null, `${cs.length}章・${cs.reduce((s, c) => s + (c.pageCount || 0), 0)}ページ`)));
    const rows = [];
    for (const [i, c] of cs.entries()) rows.push(await chapterRow(c, i, cs.length));
    fill(list, rows.length ? rows : h('div', { class: 'empty' }, h('p', null, 'まず章を作ります。1冊まるごと撮るときも、章を1つ作って撮り進め、あとから章に分けられます。')));
    fill(foot, btn('章を追加', () => addChapter(b, cs.length), { ic: 'plus', kind: cs.length ? '' : 'primary' }), cs.some((c) => c.pageCount && !c.remoteOnly) && btn('AIに渡す', () => openAi({ bookId: id }), { ic: 'spark' }));
  };
  async function chapterRow(c, i, n) {
    const pages = c.remoteOnly ? [] : await store.listPages(c.id), first = pages.find((p) => p.status === 'ready');
    const span = c.startNo > 0 && c.pageCount ? `p.${c.startNo}–${c.startNo + c.pageCount - 1}・` : '';
    return h('div', { class: 'chapter' },
      h('a', { href: `#/c/${c.id}` },
        h('span', { class: 'mini' }, first ? pic(`t:${first.id}`, first.rev, '') : icon(c.remoteOnly ? 'cloud' : 'one', 22)),
        h('span', { class: 'grow' }, h('strong', null, c.title), h('small', null, c.pageCount ? `${span}${c.pageCount}ページ` : 'まだページがありません')),
        sorting ? null : stateMark(c)),
      sorting && [iconBtn('up', `「${c.title}」を上へ`, () => store.moveChapter(c.id, -1), { disabled: i === 0 }), iconBtn('down', `「${c.title}」を下へ`, () => store.moveChapter(c.id, 1), { disabled: i === n - 1 })]);
  }
  watch(list, ['data', 'saved', 'sync'], draw);
  await draw();
}
function stateMark(c) {
  const [ic, t, cls] = c.conflict || c.missing ? ['warn', '確認が必要', 'warn'] : c.remoteNewer ? ['cloudDown', '新しい版あり', 'warn'] : c.remoteOnly ? ['cloudDown', 'ドライブ', ''] : !c.pageCount ? [null] : c.dirty ? ['cloudUp', '未保存', 'warn'] : c.drive ? ['check', '保存済み', 'ok'] : [null];
  return ic && h('span', { class: `state ${cls}` }, icon(ic, 18), t);
}
async function addChapter(b, n) {
  const title = h('input', { type: 'text', maxlength: 100, value: `第${n + 1}章`, enterkeyhint: 'done' });
  const start = h('input', { type: 'number', inputmode: 'numeric', min: 1, max: 9999, placeholder: '例：12' });
  await sheet('章を追加', (close) => h('form', { onsubmit: (e) => { e.preventDefault(); guard(async () => {
    const c = await store.addChapter(b.id, title.value.trim() || `第${n + 1}章`, clampNo(start.value));
    close(); go(`#/c/${c.id}`);
  })(); } },
  field('章の名前', title), field('最初のページの番号（なくてもよい）', start, '入れておくと、PDFのページ番号が教科書と同じになります。AIへの質問でも同じ番号が使えます。'),
  h('div', { class: 'row end' }, h('button', { class: 'btn primary', type: 'submit' }, '追加する'))));
}
const clampNo = (v) => { const n = Math.floor(Number(v)); return n >= 1 && n <= 9999 ? n : 0; };

function menu(title, items) {
  return sheet(title, (close) => h('div', { class: 'menu' }, items.filter(Boolean).map(([ic, label, fn, danger]) => h('button', { type: 'button', class: danger ? 'bad' : '', onclick: guard(async () => { close(); await fn(); }) }, icon(ic, 22), h('span', null, label)))));
}
function bookMenu(b, cs, sort) {
  return menu(b.title, [
    ['edit', '名前・色・開き方を変える', () => editBook(b)],
    cs.length > 1 && ['move', '章の順番を変える', sort],
    ['image', 'このアプリで作ったPDFを取り込む', () => importOwn(b, cs.length)],
    ['trash', 'この本を消す', () => removeBook(b, cs), true],
  ]);
}
async function importOwn(b, n) {
  const files = await choose('application/pdf', true);
  for (const f of files) {
    const c = await store.addChapter(b.id, f.name.replace(/^\d+_/, '').replace(/\.pdf$/i, '') || `第${++n}章`);
    try { await importPdf(c.id, f, { dirty: true }); } catch (e) { await store.deleteChapter(c.id, false); throw e; }
  }
  if (files.length) toast(`${files.length}件のPDFを取り込みました`, { kind: 'good' });
}
async function removeBook(b, cs) {
  const onDrive = cs.filter((c) => c.drive).length, only = cs.filter((c) => c.pageCount && (!c.drive || c.dirty)).length;
  const r = await sheet('この本を消しますか？', (close) => [
    h('p', null, `「${b.title}」の${cs.length}章を消します。`),
    only > 0 && h('p', { class: 'bad' }, `${only}章は、最新の内容がまだドライブに保存されていません。消すと元に戻せません。`),
    onDrive > 0 && h('p', null, 'ドライブのPDFを残すと、次に接続したとき本棚に戻ります。'),
    h('div', { class: 'col' }, onDrive > 0 && btn('端末とドライブの両方から消す', () => close('both'), { kind: 'danger' }), btn(onDrive ? '端末からだけ消す' : '消す', () => close('local'), { kind: onDrive ? '' : 'danger' }), btn('やめる', () => close())),
  ]);
  if (!r) return;
  if (r === 'both') { if (!drive.hasToken()) return needLogin(); await trashRemote([b.driveFolderId]); }
  await store.deleteBook(b.id);
  toast(r === 'both' ? '消しました。ドライブのファイルは30日間「ゴミ箱」に残ります' : '端末から消しました');
  go('#/');
}
async function needLogin() { if (await ask('ドライブへの接続が必要です', 'Google ドライブに接続してから、もう一度操作してください。', '接続する')) await drive.login('sync'); }

export function choose(accept, multiple) {
  return new Promise((ok) => {
    const i = h('input', { type: 'file', accept, multiple, class: 'offscreen' });
    i.addEventListener('change', () => { ok([...i.files]); i.remove(); });
    i.addEventListener('cancel', () => { ok([]); i.remove(); });
    document.body.append(i);
    i.click();
  });
}

// ---- 写真の取り込み ----
export async function importPhotos(chapterId, files) {
  let list = files.filter((f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|heic|heif|gif|bmp)$/i.test(f.name));
  if (!list.length) return toast('画像ファイルを選んでください');
  const s = await store.getSettings();
  let spread = s.spread, rot = 0;
  if (list.length > 1) list = list.map((f, i) => [f, i]).sort(([a, i], [b, j]) => a.name.localeCompare(b.name, 'ja', { numeric: true }) || a.lastModified - b.lastModified || i - j).map(([f]) => f);
  const ok = await sheet(`${list.length}枚の写真を取り込む`, (close) => [
    h('div', { class: 'field' }, h('span', null, '1枚の写真に写っているのは'), segmented('写り方', [['1', '1ページ', 'one'], ['2', '見開き2ページ', 'two']], spread ? '2' : '1', (v) => { spread = v === '2'; })),
    h('div', { class: 'field' }, h('span', null, '写真の向き'), segmented('写真の向き', [['0', 'そのまま'], ['90', '右に回す'], ['180', '上下逆'], ['270', '左に回す']], '0', (v) => { rot = Number(v); })),
    list.length > 1 && h('p', { class: 'sub' }, 'ファイル名の順に並べます。順番はあとから変えられます。'),
    h('div', { class: 'row end' }, btn('取り込む', () => close(true), { kind: 'primary' })),
  ]);
  if (!ok) return;
  await store.setSettings({ spread });
  const bad = [];
  let n = 0;
  const t = h('dialog', { class: 'sheet' }), msg = h('p', null, ''), pg = h('progress', { max: list.length, value: 0 });
  add(t, h('div', { class: 'sheet-in' }, h('h2', null, '取り込んでいます'), msg, pg));
  t.addEventListener('cancel', (e) => e.preventDefault());
  document.body.append(t); t.showModal();
  try {
    for (const f of list) {
      msg.textContent = `${++n} / ${list.length}枚`; pg.value = n;
      try {
        const { blob } = await desk.call('sanitize', { blob: f, rot });
        await store.addPhoto(chapterId, blob, { spread });
        kick();
      } catch (e) {
        if (e.name === 'QuotaExceededError') throw e;
        note('import', e); bad.push(f.name);
      }
    }
  } finally { t.close(); t.remove(); }
  if (bad.length) await ask('開けなかった写真があります', [`${bad.slice(0, 5).join('、')}${bad.length > 5 ? ` ほか${bad.length - 5}件` : ''}`, 'iPhoneの「HEIC」形式の写真は、パソコンでは開けないことがあります。iPhoneからこのアプリに直接取り込むか、JPEGにしてから試してください。'], 'わかりました', { no: '閉じる' });
  else toast(`${list.length}枚を取り込みました`, { kind: 'good' });
}

// ---- 章（ページの一覧） ----
export async function chapterScreen(root, id) {
  let c = await store.getChapter(id);
  if (!c) return go('#/');
  const book = await store.getBook(c.bookId);
  let picking = false, moving = false;
  const chosen = new Set(), nodes = new Map();
  const head = h('div'), notice = h('div'), grid = h('div', { class: 'pages' }), dock = h('div', { class: 'dock' });
  add(root, [head, h('main', { class: 'has-dock' }, notice, workLine(), grid), dock]);

  const importHere = async () => importPhotos(id, await choose('image/*', true));
  const draw = async () => {
    c = await store.getChapter(id);
    if (!c) return go(`#/b/${book.id}`);
    const pages = c.remoteOnly ? [] : await store.listPages(id);
    const ready = pages.filter((p) => p.status === 'ready').length;
    fill(head, bar(back(`#/b/${book.id}`), picking ? (moving ? '移動先を選ぶ' : `${chosen.size}ページを選択中`) : c.title,
      picking ? btn('完了', () => stopPicking()) : [stateMark(c), pages.length > 0 && btn('選択', () => { picking = true; draw(); }), iconBtn('more', 'この章のメニュー', () => chapterMenu(c, pages))]));
    fill(notice, noticeFor(c));
    grid.classList.toggle('picking', picking);
    const seen = new Set();
    pages.forEach((p, i) => {
      seen.add(p.id);
      const key = `${p.rev}|${p.status}`;
      let n = nodes.get(p.id);
      if (!n || n.dataset.key !== key) { const m = pageTile(p, key); n?.replaceWith(m); nodes.set(p.id, m); n = m; }
      const no = c.startNo > 0 ? `p.${store.pageNo(c, i)}` : String(i + 1), open = n.querySelector('.open');
      n.querySelector('.no').textContent = no;
      n.querySelector('.del').setAttribute('aria-label', `${no}を消す`);
      n.classList.toggle('on', chosen.has(p.id));
      picking ? open.setAttribute('aria-pressed', String(chosen.has(p.id))) : open.removeAttribute('aria-pressed');
      if (grid.children[i] !== n) grid.insertBefore(n, grid.children[i] || null);
    });
    for (const [k, n] of nodes) if (!seen.has(k)) { n.remove(); nodes.delete(k); chosen.delete(k); }
    grid.querySelector('.empty')?.remove();
    if (!pages.length) grid.append(c.remoteOnly ? remoteBox(c) : h('div', { class: 'empty' }, h('p', null, '教科書を開いて、ページを撮ってください。'), h('p', { class: 'sub' }, '机と本の色が違う場所で、真上から、影が入らないように撮るときれいに仕上がります。')));
    fill(dock, picking ? pickTools(pages) : c.remoteOnly ? null : [
      btn('撮影', () => go(`#/cam/${id}`), { ic: 'camera', kind: 'primary' }), btn('写真を追加', importHere, { ic: 'image' }),
      ready > 0 && btn('読む', () => go(`#/r/${id}/${Math.min(c.lastRead || 0, ready - 1)}`), { ic: 'read' }), ready > 0 && btn('AIに渡す', () => openAi({ bookId: book.id, chapterId: id }), { ic: 'spark' })]);
    dock.hidden = !dock.children.length;
  };
  function stopPicking() { picking = moving = false; chosen.clear(); draw(); }

  function pageTile(p, key) {
    const el = h('div', { class: `page ${p.status}` }, h('button', { type: 'button', class: 'open', onclick: guard(() => tap(p.id)) },
      p.status === 'ready' ? pic(`t:${p.id}`, p.rev, '') : h('span', { class: 'ph' }, p.status === 'new' ? [h('span', { class: 'spin' }), '整えています'] : [icon('warn'), 'うまく加工できませんでした']),
      p.status === 'ready' && (p.sharp < 0.5 || p.finger === 2) && h('span', { class: 'tag' }, p.sharp < 0.5 ? 'ぼけ？' : '指で隠れた？'), h('span', { class: 'tick' }, icon('check', 18)), h('span', { class: 'no' })),
      h('button', { type: 'button', class: 'del', title: 'このページを消す', onclick: guard(() => removePage(p.id)) }, icon('trash', 16)));
    el.dataset.key = key;
    el.addEventListener('contextmenu', (e) => { e.preventDefault(); if (!picking) { picking = true; chosen.add(p.id); draw(); } });
    return el;
  }
  async function tap(pid) {
    const p = await store.getPage(pid);
    if (!p) return;
    if (moving) { if (chosen.has(pid)) return; await store.movePages([...chosen], id, pid); toast('移動しました'); return stopPicking(); }
    if (picking) { chosen.has(pid) ? chosen.delete(pid) : chosen.add(pid); return draw(); }
    if (p.status === 'error') {
      const r = await sheet('このページをどうしますか？', (close) => [h('p', null, p.error || ''), h('div', { class: 'col' }, btn('もう一度加工する', () => close('retry'), { kind: 'primary' }), btn('消す', () => close('del'), { kind: 'danger' }))]);
      if (r === 'retry') { await store.retryPage(pid); kick(); }
      if (r === 'del') await dropWithUndo(id, [pid]);
      return;
    }
    if (p.status === 'ready') go(`#/e/${pid}`);
  }
  function pickTools(pages) {
    const ids = pages.filter((p) => chosen.has(p.id)).map((p) => p.id), none = !ids.length;
    if (moving) return [h('span', { class: 'grow' }, 'タップしたページの前に入ります'), btn('最後へ', async () => { await store.movePages(ids, id, null); stopPicking(); }), btn('やめる', () => { moving = false; draw(); })];
    return [
      btn(ids.length === pages.length ? '選択を外す' : 'すべて選ぶ', () => { ids.length === pages.length ? chosen.clear() : pages.forEach((p) => chosen.add(p.id)); draw(); }),
      btn('消す', async () => {
        await dropWithUndo(id, ids);
        stopPicking();
      }, { ic: 'trash', kind: 'danger', disabled: none }),
      btn('回す', async () => { await rotatePages(ids); }, { ic: 'rotate', disabled: none }),
      btn('移動', () => moveMenu(ids), { ic: 'move', disabled: none }),
      btn('ここから新しい章', () => splitHere(ids[0], pages), { ic: 'split', disabled: ids.length !== 1 || pages[0]?.id === ids[0] }),
    ];
  }
  async function moveMenu(ids) {
    const others = (await store.listChapters(book.id)).filter((x) => x.id !== id && !x.remoteOnly);
    await menu(`${ids.length}ページを移動`, [['move', 'この章の中で場所を変える', () => { moving = true; draw(); }], ...others.map((x) => ['one', `「${x.title}」の最後へ`, async () => { await store.movePages(ids, x.id); toast(`「${x.title}」へ移しました`); stopPicking(); }])]);
  }
  async function splitHere(pid, pages) {
    const n = (await store.listChapters(book.id)).length;
    const title = h('input', { type: 'text', maxlength: 100, value: `第${n + 1}章`, enterkeyhint: 'done' });
    const ok = await sheet('ここから新しい章にする', (close) => h('form', { onsubmit: (e) => { e.preventDefault(); close(true); } },
      h('p', null, `選んだページから後ろの${pages.length - pages.findIndex((p) => p.id === pid)}ページを、新しい章に移します。`), field('新しい章の名前', title), h('div', { class: 'row end' }, h('button', { class: 'btn primary', type: 'submit' }, '分ける'))));
    if (!ok) return;
    const nc = await store.splitChapter(id, pid, title.value.trim() || `第${n + 1}章`);
    stopPicking();
    toast(`「${nc.title}」を作りました`, { action: '開く', onaction: () => go(`#/c/${nc.id}`) });
  }
  function remoteBox(ch) {
    const pg = h('progress', { max: 1, value: 0, hidden: true });
    return h('div', { class: 'empty' }, icon('cloudDown', 40), h('p', null, `この章はGoogle ドライブにあります（${ch.pageCount}ページ・${size(ch.drive?.size || 0)}）。`), pg,
      btn('この端末に取り込んで読む', async () => { if (!drive.hasToken()) return needLogin(); pg.hidden = false; await fetchChapter(id, (v) => { pg.value = v; }); }, { ic: 'cloudDown', kind: 'primary' }), h('p', { class: 'sub' }, '取り込むと、圏外でも読めます。'));
  }
  function noticeFor(ch) {
    if (ch.conflict) return h('div', { class: 'note warn' }, h('b', null, '別の端末でも変更されています'), h('p', null, 'この端末とドライブで内容が違います。どちらを残しますか？'), h('div', { class: 'row' }, btn('この端末の内容を残す', async () => { await resolveConflict(id, 'local'); await syncIfPossible(); }), btn('ドライブの内容にする', async () => { if (!drive.hasToken()) return needLogin(); if (await ask('ドライブの内容にそろえますか？', 'この端末での変更は消えます。', 'そろえる', { danger: true })) await resolveConflict(id, 'drive'); })));
    if (ch.missing) return h('div', { class: 'note warn' }, h('b', null, 'ドライブのPDFが見つかりません'), h('p', null, 'ドライブで消されたか、ゴミ箱に入っています。この端末の中には残っています。'), btn('もう一度ドライブに保存する', async () => { await saveAgain(id); await syncIfPossible(); }));
    if (ch.remoteNewer) return h('div', { class: 'note' }, h('b', null, 'ドライブに新しい版があります'), btn('新しい版を取り込む', async () => { if (!drive.hasToken()) return needLogin(); await fetchChapter(id); }, { ic: 'cloudDown' }));
    return null;
  }
  async function chapterMenu(ch, pages) {
    await menu(ch.title, [
      ['edit', '名前・開始ページを変える', () => renameChapter(ch)],
      !ch.remoteOnly && pages.some((p) => p.srcId && p.status === 'ready') && ['crop', '枠をまとめて付け直す（撮り直し不要）', () => refitAll(ch, pages)],
      !ch.remoteOnly && ch.pageCount > 0 && ['cloudUp', '今すぐドライブに保存', syncIfPossible],
      !ch.remoteOnly && pages.some((p) => p.status === 'ready') && ['share', 'PDFを書き出す', () => openAi({ bookId: book.id, chapterId: id, plain: true })],
      !ch.remoteOnly && ch.drive && !ch.dirty && ['cloud', '端末から消して空きを作る（ドライブには残す）', async () => { await store.deleteChapter(id, true); toast('端末から消しました。ドライブからいつでも取り込めます'); }],
      ['trash', 'この章を消す', () => removeChapter(ch), true],
    ]);
  }
  async function syncIfPossible() {
    if (!(await drive.clientId())) return go('#/settings/drive');
    if (!drive.hasToken()) return drive.login('sync');
    await syncNow();
    const now = await store.getChapter(id);
    toast(now?.dirty ? '写真の加工が終わったら、自動で保存します' : 'Google ドライブに保存しました', { kind: 'good' });
  }
  async function removeChapter(ch) {
    const r = await sheet('この章を消しますか？', (close) => [
      h('p', null, `「${ch.title}」の${ch.pageCount}ページを消します。`), ch.pageCount > 0 && (!ch.drive || ch.dirty) && h('p', { class: 'bad' }, '最新の内容がまだドライブに保存されていません。消すと元に戻せません。'),
      h('div', { class: 'col' }, btn(ch.drive ? '端末とドライブの両方から消す' : '消す', () => close(true), { kind: 'danger' }), btn('やめる', () => close(false)))]);
    if (!r) return;
    if (ch.drive && !ch.missing) { if (!drive.hasToken()) return needLogin(); await trashRemote([ch.drive.fileId]); }
    await store.deleteChapter(id, false);
    toast(ch.drive ? '消しました。ドライブのファイルは30日間「ゴミ箱」に残ります' : '消しました');
    go(`#/b/${book.id}`);
  }
  // パソコンでは、写真をここに直接落としても取り込める
  root.addEventListener('dragover', (e) => { if (!c.remoteOnly) { e.preventDefault(); root.classList.add('drop'); } });
  root.addEventListener('dragleave', (e) => { if (!root.contains(e.relatedTarget)) root.classList.remove('drop'); });
  root.addEventListener('drop', guard(async (e) => { e.preventDefault(); root.classList.remove('drop'); if (!c.remoteOnly) await importPhotos(id, [...e.dataTransfer.files]); }));
  watch(grid, ['data', 'saved'], draw);
  await draw();
}
async function renameChapter(c) {
  const title = h('input', { type: 'text', maxlength: 100, value: c.title }), start = h('input', { type: 'number', inputmode: 'numeric', min: 1, max: 9999, value: c.startNo || '', placeholder: '例：12' });
  await sheet('章の設定', (close) => h('form', { onsubmit: (e) => { e.preventDefault(); guard(async () => { await store.updateChapter(c.id, { title: title.value.trim() || c.title, startNo: clampNo(start.value) }); close(); })(); } },
    field('章の名前', title), field('最初のページの番号', start, '教科書に印刷されている番号です。空にすると1から数えます。'), h('div', { class: 'row end' }, h('button', { class: 'btn primary', type: 'submit' }, '保存'))));
}

/** ページを消して、しばらくの間「元に戻す」を出す。後ろのページの番号は自動で詰まる */
async function dropWithUndo(chapterId, ids, onback) {
  const saved = await store.deletePages(chapterId, ids);
  toast(`${saved.length}ページを消しました`, { action: '元に戻す', onaction: async () => { await store.restorePages(saved); kick(); onback?.(); } });
}
/** 1ページだけ消す。自動撮影で混ざった要らない画像などを、大きく見て確かめてから消せる。消したら true */
export async function removePage(pid, { show = true, onback } = {}) {
  const p = await store.getPage(pid);
  if (!p) return false;
  const c = await store.getChapter(p.chapterId), list = await store.listPages(p.chapterId), at = list.findIndex((x) => x.id === pid);
  const mates = () => store.listPages(p.chapterId).then((l) => l.filter((x) => x.id === pid || (p.srcId && x.srcId === p.srcId)).map((x) => x.id));
  const ready = p.status === 'ready', two = ready && (await mates()).length === 2;
  const r = await sheet(`${c.startNo > 0 ? `p.${store.pageNo(c, at)}` : `${at + 1}ページ目`}を消しますか？`, (close) => {
    const im = show && h('img', { class: 'peek', alt: '消すページ' });
    if (im) blobUrl(ready ? `o:${pid}` : `s:${p.srcId}`, p.rev).then((u) => { if (u) im.src = u; });
    return [im, two && h('p', { class: 'sub' }, '見開きで撮った写真です。左右をまとめて消すこともできます。'),
      h('div', { class: 'col' }, btn('このページを消す', () => close('one'), { kind: 'danger', ic: 'trash' }), two && btn('左右2ページとも消す', () => close('both'), { kind: 'danger', ic: 'trash' }), btn('やめる', () => close(null)))];
  });
  if (!r) return false;
  // 加工の途中だった見開きは、確かめている間に2ページに分かれることがある。写真ごと消す
  await dropWithUndo(p.chapterId, r === 'both' || !ready ? await mates() : [pid], onback);
  return true;
}

export async function rotatePages(ids, deg = 90) {
  const set = store.QUALITY[(await store.getSettings()).quality];
  for (const pid of ids) {
    const p = await store.getPage(pid);
    if (p?.status !== 'ready') continue;
    const src = p.srcId && await store.getBlob(`s:${p.srcId}`);
    const rot = ((p.rot || 0) + deg) % 360;
    if (src) await store.replaceRender(pid, await desk.call('render', { blob: src, key: p.srcId, quad: p.quad, useCurve: p.useCurve, mode: p.mode, wipe: p.wipe, spread: p.spread, side: p.side, rot, ...set }));
    else await store.replaceRender(pid, { ...(await desk.call('rotate', { blob: await store.getBlob(`o:${pid}`), rot: deg, q: 0.88 })), rot: 0 });
  }
  kick();
}

/** 端末に残っている元の写真から、枠・反り・指消しをやり直す。新しいものができるまで、前のページは残しておく */
async function refitAll(ch, pages) {
  const list = pages.filter((p) => p.srcId && p.status === 'ready'), rest = pages.length - list.length;
  if (!(await ask('枠をまとめて付け直しますか？', [`「${ch.title}」の${list.length}ページを、元の写真からもう一度切り取ります。撮り直しはいりません。`, '手で直した枠があれば、それも自動の枠に変わります。', rest > 0 && `ほかの${rest}ページは、元の写真がこの端末にないため、そのまま残ります。`].filter(Boolean), '付け直す'))) return;
  await sheet('枠を付け直しています', (close) => {
    const pg = h('progress', { max: list.length, value: 0 }), say = h('p', { class: 'sub' }, '閉じても、アプリを開いている間は続きます。');
    refitPages(list.map((p) => p.id), (n) => { pg.value = n; }).then(({ done, miss }) => { close(); toast(miss ? `${done}ページを付け直しました。${miss}ページは枠が見つからず、前のままです` : `${done}ページの枠を付け直しました`, { kind: done ? 'good' : 'bad' }); }, (e) => { note('refit', e); close(); toast('途中で止まりました。もう一度試してください', { kind: 'bad' }); });
    return [pg, say];
  });
}
export async function refitPages(ids, onStep = () => {}) {
  const set = store.QUALITY[(await store.getSettings()).quality];
  let done = 0, miss = 0;
  for (const [i, pid] of ids.entries()) {
    const p = await store.getPage(pid), src = p?.status === 'ready' && p.srcId && await store.getBlob(`s:${p.srcId}`);
    const at = src && { blob: src, key: p.srcId, spread: p.spread, side: p.side }, r = at && await desk.call('detect', at);
    if (r?.found) { await store.replaceRender(pid, { ...(await desk.call('render', { ...at, quad: r.quad, useCurve: true, mode: p.mode, wipe: true, rot: p.rot, ...set })), found: true }); done++; } else miss++;
    onStep(i + 1);
  }
  kick();
  return { done, miss };
}

// ---- 検索 ----
const norm = (s) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
export async function searchScreen(root) {
  const input = h('input', { type: 'search', placeholder: '例：運動量保存', enterkeyhint: 'search', 'aria-label': '探す言葉', value: sessionStorage.getItem('q') || '' });
  const out = h('div', { class: 'results' });
  add(root, [h('header', { class: 'bar' }, back('#/'), input), h('main', null, out)]);
  const pages = (await store.allPages()).filter((p) => p.lines?.length);
  const books = new Map((await store.listBooks()).map((b) => [b.id, b])), chs = new Map((await store.listChapters()).map((c) => [c.id, c]));
  const index = new Map();
  for (const c of chs.values()) (await store.listPages(c.id)).filter((p) => p.status === 'ready').forEach((p, i) => index.set(p.id, i));
  const texts = pages.map((p) => ({ p, c: chs.get(p.chapterId), lines: p.lines.map((l) => [l.t, norm(l.t)]) })).filter((x) => x.c);
  texts.sort((a, b) => (a.c.bookId < b.c.bookId ? -1 : a.c.bookId > b.c.bookId ? 1 : a.c.order - b.c.order || index.get(a.p.id) - index.get(b.p.id)));
  const run = () => {
    const q = norm(input.value);
    sessionStorage.setItem('q', input.value);
    if (!q) return fill(out, h('p', { class: 'sub' }, texts.length ? `読み取り済みの${texts.length}ページから探します。自動認識なので、見つからないこともあります。数式は探せません。` : '文字を読み取ったページがまだありません。ページを撮ると、自動で読み取ります。'));
    const hits = [];
    for (const x of texts) {
      const all = x.lines.map((l) => l[1]).join('');
      if (!all.includes(q)) continue;
      const l = x.lines.find((v) => v[1].includes(q));
      hits.push([x, l ? l[0] : x.lines.find((v, i) => (v[1] + (x.lines[i + 1]?.[1] || '')).includes(q))?.[0] || '']);
      if (hits.length >= 200) break;
    }
    fill(out, h('p', { class: 'sub' }, hits.length ? `${hits.length}${hits.length >= 200 ? '件以上' : '件'}見つかりました` : '見つかりませんでした。言葉を短くしてみてください。'),
      hits.map(([x, line]) => h('a', { class: 'hit', href: `#/r/${x.c.id}/${index.get(x.p.id)}` }, h('span', { class: 'mini' }, pic(`t:${x.p.id}`, x.p.rev, '')), h('span', { class: 'grow' }, h('strong', null, line), h('small', null, `${books.get(x.c.bookId)?.title || ''}　${x.c.title}　${x.c.startNo ? 'p.' : ''}${store.pageNo(x.c, index.get(x.p.id))}`)))));
  };
  let t = 0;
  input.addEventListener('input', () => { clearTimeout(t); t = setTimeout(run, 180); });
  run();
  input.focus();
}

// ---- 設定 ----
export async function settingsScreen(root, part) {
  const main = h('main', { class: 'settings' });
  add(root, [bar(back('#/'), '設定'), main]);
  const draw = async () => {
    const s = await store.getSettings(), id = await drive.clientId(), est = await navigator.storage?.estimate?.().catch(() => null);
    const persisted = await navigator.storage?.persisted?.().catch(() => false);
    const input = h('input', { type: 'text', placeholder: '1234567890-xxxxxxxx.apps.googleusercontent.com', value: s.clientId, autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off' });
    fill(main,
      h('section', { id: 'drive' }, h('h2', null, 'Google ドライブ'),
        id ? [h('p', null, drive.hasToken() ? '接続しています。章ごとのPDFが「教科書スキャン」フォルダに入ります。' : '設定済みです。「接続する」を押すと、保存と取り込みができます。接続は安全のため約1時間で切れます。'),
          h('div', { class: 'row' }, drive.hasToken() ? [btn('今すぐそろえる', async () => { await syncNow(); toast('そろいました', { kind: 'good' }); }, { ic: 'cloudUp', kind: 'primary' }), btn('接続を解除', async () => { await drive.logout(); toast('接続を解除しました'); draw(); })] : btn('接続する', () => drive.login('sync'), { ic: 'cloud', kind: 'primary' })),
          toggle('変更を自動で保存', '写真の加工と文字の読み取りが終わったら送ります', s.autoSave, (v) => store.setSettings({ autoSave: v }))]
          : h('p', null, '自動保存を使うには、最初に1回だけ設定が必要です。手順は「はじめての設定」に書いてあります。設定しなくても、撮影・閲覧・PDFの書き出しはできます。'),
        h('details', { open: !id }, h('summary', null, 'クライアントIDの設定'), field('クライアントID', input, `Googleの画面に登録する「リダイレクトURI」：${drive.redirectUri()}`),
          h('div', { class: 'row' }, btn('保存', async () => {
            const v = input.value.trim();
            if (v && !drive.CLIENT_ID_RE.test(v)) return toast('クライアントIDの形が違います。「〜.apps.googleusercontent.com」で終わる文字を貼り付けてください', { kind: 'bad' });
            await store.setSettings({ clientId: v }); toast('保存しました', { kind: 'good' }); draw();
          }), btn('リダイレクトURIをコピー', async () => { await copyText(drive.redirectUri()); toast('コピーしました'); }, { ic: 'copy' })))),
      h('section', null, h('h2', null, '仕上がり'),
        h('div', { class: 'field' }, h('span', null, '画質'), segmented('画質', [['light', '軽い'], ['standard', '標準'], ['high', '高画質']], s.quality, (v) => store.setSettings({ quality: v })), h('small', null, '1ページあたり、軽い：約0.2MB／標準：約0.4MB／高画質：約0.9MBが目安です。これから撮るページに効きます。')),
        toggle('文字を自動で読み取る', 'PDFの中を検索できるようになります。数式と縦書きは苦手です', s.autoOcr, async (v) => { await store.setSettings({ autoOcr: v }); kick(); }),
        toggle('撮影音を鳴らす', '自動撮影のとき、撮れたことが音でわかります', s.sound, (v) => store.setSettings({ sound: v }))),
      h('section', null, h('h2', null, '端末の空き'),
        est && h('p', null, `このアプリは${size(est.usage || 0)}使っています（使える上限の目安：${size(est.quota || 0)}）。${persisted ? '' : ''}`),
        h('p', { class: 'sub' }, 'きれいに加工する前の写真を消すと、大きく空きます。加工後のページは残りますが、枠の調整はできなくなります。'),
        btn('加工前の写真を消して空きを作る', async () => {
          if (!(await ask('加工前の写真を消しますか？', ['加工後のページとPDFは残ります。', '消したあとは、ページの枠・反り補正・色の調整ができなくなります。'], '消す', { danger: true }))) return;
          const n = await store.dropSources(() => true); toast(`${n}枚の写真を消しました`); setTimeout(draw, 500);
        }, { ic: 'trash' })),
      h('section', null, h('h2', null, '安全について'),
        h('ul', null, ['写真の加工・文字の読み取りは、すべてこの端末の中で行います。作った人や第三者のサーバーには何も送りません。', '写真に含まれる撮影場所などの情報は、取り込むときに取り除きます。', '通信する相手はGoogle ドライブだけです。それも「このアプリが作ったファイル」だけに触れる、いちばん小さい権限で使います。', 'AIへは、自分で「AIに渡す」を押したときだけ、自分の手で渡します。', '教科書のコピーは、自分の学習のために使う範囲にとどめてください。PDFを他の人に配ったり、公開したりしないでください。'].map((t) => h('li', null, t)))),
      h('section', null, h('h2', null, '困ったとき'),
        h('div', { class: 'row' }, h('a', { class: 'btn', href: 'guide.html' }, icon('read', 20), h('span', null, '使い方と、はじめての設定')), btn('不具合の記録をコピー', async () => { await copyText(`版 ${APP_VERSION}\n${navigator.userAgent}\n${readLog() || '記録なし'}`); toast('コピーしました（本の名前や中身は入っていません）'); }, { ic: 'copy' })),
        h('p', { class: 'sub' }, `版 ${APP_VERSION}　文字の読み取りに Tesseract（Apache License 2.0）を使っています。`),
        btn('この端末のデータをすべて消す', async () => {
          const n = await unsavedCount();
          if (!(await ask('すべて消しますか？', [n ? `ドライブに未保存の章が${n}つあります。` : '', 'この端末の本・写真・設定をすべて消します。元に戻せません。ドライブのPDFは残ります。'].filter(Boolean), 'すべて消す', { danger: true }))) return;
          await drive.logout(); await wipe(); localStorage.clear(); location.hash = '#/'; location.reload();
        }, { kind: 'danger', ic: 'trash' })));
    if (part) { document.getElementById(part)?.scrollIntoView(); part = null; }
  };
  await draw();
}
