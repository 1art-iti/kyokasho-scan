// AIに渡すための準備：渡し先の上限に合わせてPDFを分け、質問文も用意する。
// 上限は2026年12月に各社の公式ヘルプで確認した値より、少し余裕を持たせてある。
const MB = 1024 * 1024;
export const TARGETS = {
  claude: { name: 'Claude', url: 'https://claude.ai/', maxPages: 100, maxBytes: 200 * MB, tip: '100ページを超えるPDFは図や画像を見てもらえなくなるため、100ページごとに分けます。' },
  chatgpt: { name: 'ChatGPT', url: 'https://chatgpt.com/', maxPages: 400, maxBytes: 400 * MB, tip: '無料版は1日に渡せるファイルが3つまでなので、なるべく1つにまとめます。' },
  gemini: { name: 'Gemini', url: 'https://gemini.google.com/', maxPages: 1000, maxBytes: 90 * MB, tip: '1ファイル100MBまで、1回に10ファイルまでです。90MBごとに分けます。' },
  notebooklm: { name: 'NotebookLM', url: 'https://notebooklm.google.com/', maxPages: 5000, maxBytes: 180 * MB, tip: '1つの資料は200MBまでです。180MBごとに分けます。' },
};
export const PURPOSES = {
  explain: { name: 'やさしく解説', ask: 'この範囲の内容を、初めて学ぶ人にもわかるように、順を追って解説してください。大事な式は、記号の意味と、なぜその式になるのかも説明してください。' },
  summary: { name: '要点まとめ', ask: 'この範囲の要点を、試験前に見直せるようにまとめてください。重要な用語・公式・考え方を、それぞれ教科書のページ番号つきで整理してください。' },
  quiz: { name: '確認問題を作る', ask: 'この範囲の理解を確かめる問題を、基本から応用まで5問作ってください。まず問題だけを出し、私が答えたあとで、採点と解説をしてください。' },
  hint: { name: '問題のヒント', ask: 'この範囲の問題を解くのを手伝ってください。答えはすぐに言わず、考え方のヒントを1つずつ出してください。取り組みたい問題は次のとおりです：\n' },
  terms: { name: '用語と公式の一覧', ask: 'この範囲に出てくる用語と公式を、一覧表にしてください。用語には短い説明を、公式には記号の意味と使う場面をつけ、教科書のページ番号も書いてください。' },
  free: { name: '自分で質問する', ask: '' },
};

export function buildPrompt({ purpose, bookTitle, parts, from, to, numbered, fileCount }) {
  const range = numbered ? `（教科書の${from}${to !== from ? `〜${to}` : ''}ページ）` : '';
  const lines = [
    `添付のPDFは、私が学習用に撮影した教科書「${bookTitle}」の「${parts.join('」「')}」${range}です。${fileCount > 1 ? `${fileCount}つのファイルに分かれています。` : ''}`,
    numbered ? 'ページを示すときは、PDFの枚数ではなく教科書のページ番号を使ってください。' : 'ページを示すときは、PDFの何枚目かを書いてください。',
    '数式・図・表は、PDFに埋め込まれた文字ではなく、ページの画像を見て読み取ってください（埋め込み文字は自動認識なので誤りがあります）。',
    '読み取れない箇所や教科書に書かれていないことは、推測で補わずに、そのことを教えてください。',
  ];
  const ask = PURPOSES[purpose]?.ask;
  return lines.join('\n') + '\n\n【お願い】\n' + (ask || '');
}

/** 渡し先の上限に収まるように、ページをいくつかの束に分ける */
export function splitPages(pages, target) {
  const { maxPages, maxBytes } = TARGETS[target];
  const out = [];
  let cur = [], size = 0;
  for (const p of pages) {
    const s = p.bytes + 6000;
    if (cur.length && (cur.length >= maxPages || size + s > maxBytes)) { out.push(cur); cur = []; size = 0; }
    cur.push(p); size += s;
  }
  if (cur.length) out.push(cur);
  return out;
}
