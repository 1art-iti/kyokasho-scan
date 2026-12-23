// 「AIに渡す」「PDFを書き出す」シート
import { h, fill, sheet, btn, field, segmented, toast, size, copyText, saveFile, canShareFiles, icon, guard } from './ui.js';
import * as store from './store.js';
import { TARGETS, PURPOSES, splitPages, buildPrompt } from './ai.js';
import { buildPdf } from './pdf.js';
import { chapterPdf, fileName } from './sync.js';

export async function openAi({ bookId, chapterId = null, pageIds = null, plain = false }) {
  const book = await store.getBook(bookId), set = await store.getSettings();
  const all = (await store.listChapters(bookId)).filter((c) => !c.remoteOnly && c.pageCount);
  const chosen = new Set(chapterId ? [chapterId] : all.map((c) => c.id));
  let target = TARGETS[set.aiTarget] ? set.aiTarget : 'claude', purpose = 'explain', from = 0, to = 0;

  const load = async () => {
    const list = [];
    for (const c of all) if (chosen.has(c.id)) {
      const pages = (await store.listPages(c.id)).filter((p) => p.status === 'ready');
      pages.forEach((p, i) => { if (!pageIds || pageIds.includes(p.id)) list.push({ p, c, no: store.pageNo(c, i), i }); });
    }
    return list;
  };

  return sheet(plain ? 'PDFを書き出す' : 'AIに渡す', () => {
    const box = h('div');
    const first = async () => {
      const pages = await load();
      if (!pages.length) return fill(box, h('p', null, '渡せるページがまだありません。'));
      const one = chosen.size === 1 && !pageIds, numbered = pages.every((x) => x.c.startNo > 0);
      if (one && (!from || !to)) { from = pages[0].no; to = pages.at(-1).no; }
      const num = (v, on) => h('input', { type: 'number', inputmode: 'numeric', min: pages[0].no, max: pages.at(-1).no, value: v, onchange: (e) => on(Math.floor(Number(e.target.value))) });
      const a = num(from, (v) => { from = v; }), b = num(to, (v) => { to = v; });
      fill(box,
        !plain && h('div', { class: 'field' }, h('span', null, '渡すAI'), segmented('渡すAI', Object.entries(TARGETS).map(([k, v]) => [k, v.name]), target, async (v) => { target = v; tip.textContent = TARGETS[v].tip; await store.setSettings({ aiTarget: v }); })),
        !plain && tip,
        !chapterId && !pageIds && h('div', { class: 'field' }, h('span', null, '章'), h('div', { class: 'checks' }, all.map((c) => h('label', null, h('input', { type: 'checkbox', checked: chosen.has(c.id), onchange: (e) => { e.target.checked ? chosen.add(c.id) : chosen.delete(c.id); from = to = 0; first(); } }), h('span', null, `${c.title}（${c.pageCount}ページ）`))))),
        one && h('div', { class: 'field' }, h('span', null, numbered ? '範囲（教科書のページ番号）' : '範囲（何枚目か）'), h('div', { class: 'range' }, a, '〜', b), !plain && h('small', null, '必要なところだけに絞ると、AIの答えが正確になりやすいです。')),
        pageIds && h('p', null, `${pages.length}ページを渡します。`),
        !plain && h('div', { class: 'field' }, h('span', null, '頼みたいこと'), segmented('頼みたいこと', Object.entries(PURPOSES).map(([k, v]) => [k, v.name]), purpose, (v) => { purpose = v; })),
        h('div', { class: 'row end' }, btn(plain ? 'PDFを作る' : '用意する', async () => {
          const use = one ? pages.filter((x) => x.no >= from && x.no <= to) : pages;
          if (!use.length) return toast(`${pages[0].no}〜${pages.at(-1).no}の範囲で指定してください`);
          fill(box, h('p', { class: 'work' }, h('span', { class: 'spin' }), 'PDFを作っています'));
          try { await second(use, one && use.length === pages.length); } catch (e) { await first(); throw e; }
        }, { kind: 'primary' })));
    };
    const tip = h('p', { class: 'sub' }, TARGETS[target].tip);

    const second = async (use, whole) => {
      const numbered = use.every((x) => x.c.startNo > 0);
      const parts = [...new Set(use.map((x) => x.c.title))];
      for (const x of use) { x.blob = await store.getBlob(`o:${x.p.id}`); x.bytes = x.blob.size; }
      const groups = plain ? [use] : splitPages(use, target);
      const files = [];
      for (const [n, g] of groups.entries()) {
        const suffix = groups.length > 1 ? `_${n + 1}` : '';
        const base = `${book.title}_${parts.length === 1 ? parts[0] : `${parts[0]}ほか`}${whole ? '' : `_${g[0].no}-${g.at(-1).no}`}${suffix}`;
        const name = `${base.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 90)}.pdf`;
        let blob;
        // 章まるごとの書き出しは、あとでこのアプリに取り込み直せる形にする
        if (plain && whole) blob = await chapterPdf(use[0].c, book);
        else {
          const outline = [], labels = [];
          g.forEach((x, i) => { if (!i || x.c.id !== g[i - 1].c.id) { outline.push({ title: x.c.title, index: i }); if (numbered) labels.push({ index: i, no: x.no }); } else if (numbered && x.no !== g[i - 1].no + 1) labels.push({ index: i, no: x.no }); });
          blob = await buildPdf({ title: base, pages: g.map((x) => ({ blob: x.blob, lines: x.p.lines })), outline, labels });
        }
        files.push(new File([blob], plain && whole ? fileName(use[0].c, use[0].c.order) : name, { type: 'application/pdf' }));
      }
      const share = canShareFiles();
      const text = h('textarea', { rows: 9, value: plain ? '' : buildPrompt({ purpose, bookTitle: book.title, parts, from: use[0].no, to: use.at(-1).no, numbered, fileCount: files.length }), 'aria-label': 'AIへの質問文' });
      const send = async () => {
        if (!share) { files.forEach((f, i) => setTimeout(() => saveFile(f, f.name), i * 400)); return toast('「ダウンロード」に保存しました', { kind: 'good' }); }
        await navigator.share({ files });
      };
      const t = TARGETS[target];
      const listed = h('ul', { class: 'files' }, files.map((f) => h('li', null, icon('read', 18), h('span', { class: 'grow' }, f.name), h('small', null, size(f.size)))));
      if (plain) return fill(box, listed, h('div', { class: 'row end' }, btn(share ? '共有・保存する' : '保存する', send, { ic: share ? 'share' : 'down', kind: 'primary' })));
      fill(box,
        h('ol', { class: 'steps' },
          h('li', null, h('b', null, '質問文をコピー'), text, btn('質問文をコピー', async () => { await copyText(text.value); toast('コピーしました。AIの入力欄に貼り付けてください', { kind: 'good' }); }, { ic: 'copy', kind: 'primary' })),
          h('li', null, h('b', null, share ? `PDFを${t.name}に渡す` : 'PDFを保存'), listed, btn(share ? `共有から${t.name}を選ぶ` : 'PDFを保存', send, { ic: share ? 'share' : 'down', kind: 'primary' })),
          h('li', null, h('b', null, `${t.name}で質問文を貼り付けて送る`), h('a', { class: 'btn', href: t.url, target: '_blank', rel: 'noopener noreferrer' }, icon('external', 20), h('span', null, `${t.name}を開く`)))),
        h('p', { class: 'sub' }, '渡したPDFは、そのAIの会社のサーバーに送られます。学習に使われたくないときは、各AIの設定で「モデルの改善に協力する」などの項目をオフにしてください。'),
        h('div', { class: 'row' }, btn('範囲や頼みごとを変える', first)));
    };
    guard(first)();
    return box;
  }, { wide: true });
}
