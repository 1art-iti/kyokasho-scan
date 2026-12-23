// PDFを作る・自分で作ったPDFを読み戻す。
// 画像はそのまま（JPEGのまま）つなぐので、何百ページでもメモリをほとんど使わない。
import { FONT_LENGTH, FONT_Z, CID2GID_Z } from './glyphless.js';

const enc = new TextEncoder();
const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const hex16 = (s) => { let o = ''; for (let i = 0; i < s.length; i++) o += s.charCodeAt(i).toString(16).padStart(4, '0'); return o.toUpperCase(); };
const pdfText = (s) => `<FEFF${hex16(String(s))}>`;
const n2 = (v) => (Math.round(v * 100) / 100).toString();
export const META_VERSION = 1;
const PAGE_LONG = 728.5; // B5の高さ（ポイント）

/** JPEGの大きさと色数を、先頭の情報から読む */
export async function jpegInfo(blob) {
  const v = new DataView(await blob.slice(0, 65536).arrayBuffer());
  if (v.byteLength < 4 || v.getUint16(0) !== 0xFFD8) throw new Error('JPEGではない画像です');
  let p = 2;
  while (p + 9 < v.byteLength) {
    if (v.getUint8(p) !== 0xFF) throw new Error('画像の形式が正しくありません');
    const m = v.getUint8(p + 1);
    if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) {
      return { h: v.getUint16(p + 5), w: v.getUint16(p + 7), comps: v.getUint8(p + 9) };
    }
    p += 2 + v.getUint16(p + 2);
  }
  throw new Error('画像の大きさを読み取れません');
}

/**
 * @param doc {title, author?, startNo?, pages:[{blob, lines?:[{t,x,y,w,h}] (0〜1の割合)}], outline?:[{title,index}], meta?}
 *   startNo … 1枚目が教科書の何ページか（PDFのページ番号表示も教科書に合わせる）
 */
export async function buildPdf(doc) {
  const parts = [], offsets = [];
  let pos = 0;
  const put = (x) => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); pos += b.size ?? b.byteLength; };
  let count = 0;
  const alloc = () => ++count;
  const open = (id) => { offsets[id] = pos; put(`${id} 0 obj\n`); };
  const obj = (id, body) => { open(id); put(`${body}\nendobj\n`); };
  const stream = (id, dict, data) => {
    const b = typeof data === 'string' ? enc.encode(data) : data;
    open(id);
    put(`<< ${dict} /Length ${b.size ?? b.byteLength} >>\nstream\n`);
    const at = pos;
    put(b); put('\nendstream\nendobj\n');
    return at;
  };
  put('%PDF-1.7\n'); put(new Uint8Array([0x25, 0xE2, 0xE3, 0xCF, 0xD3, 0x0A]));

  const catalog = alloc(), pagesId = alloc(), info = alloc();
  const hasText = doc.pages.some((p) => p.lines?.length);
  let font = 0;
  if (hasText) {
    font = alloc();
    const cid = alloc(), desc = alloc(), file = alloc(), map = alloc(), uni = alloc();
    obj(font, `<< /Type /Font /Subtype /Type0 /BaseFont /GlyphLess /Encoding /Identity-H /DescendantFonts [${cid} 0 R] /ToUnicode ${uni} 0 R >>`);
    obj(cid, `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /GlyphLess /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${desc} 0 R /DW 1000 /CIDToGIDMap ${map} 0 R >>`);
    obj(desc, `<< /Type /FontDescriptor /FontName /GlyphLess /Flags 5 /FontBBox [0 -120 1000 880] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 880 /StemV 80 /FontFile2 ${file} 0 R >>`);
    stream(file, `/Filter /FlateDecode /Length1 ${FONT_LENGTH}`, b64(FONT_Z));
    stream(map, '/Filter /FlateDecode', b64(CID2GID_Z));
    stream(uni, '', '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n1 beginbfrange\n<0000> <FFFF> <0000>\nendbfrange\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend');
  }
  const kids = [], metaPages = [];
  for (const p of doc.pages) {
    const { w, h, comps } = await jpegInfo(p.blob);
    const k = PAGE_LONG / Math.max(w, h), pw = w * k, ph = h * k;
    const page = alloc(), content = alloc(), image = alloc();
    kids.push(page);
    obj(page, `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${n2(pw)} ${n2(ph)}] /Resources << /XObject << /I ${image} 0 R >>${font ? ` /Font << /F ${font} 0 R >>` : ''} >> /Contents ${content} 0 R >>`);
    let ops = `q ${n2(pw)} 0 0 ${n2(ph)} 0 0 cm /I Do Q\n`;
    if (p.lines?.length) {
      ops += 'BT 3 Tr\n';
      for (const l of p.lines) {
        const t = String(l.t).replace(/[\u0000-\u001f]/g, ' ');
        const fs = Math.max(1, l.h * ph * 0.92), width = l.w * pw;
        if (!t || width <= 0) continue;
        ops += `/F ${n2(fs)} Tf ${n2(Math.max(1, 100 * width / (t.length * fs)))} Tz 1 0 0 1 ${n2(l.x * pw)} ${n2(ph - (l.y + l.h * 0.86) * ph)} Tm <${hex16(t)}> Tj\n`;
      }
      ops += 'ET\n';
    }
    stream(content, '', ops);
    const space = { 1: '/DeviceGray', 3: '/DeviceRGB' }[comps];
    if (!space) throw new Error('対応していない色形式の画像です');
    const at = stream(image, `/Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace ${space} /BitsPerComponent 8 /Filter /DCTDecode`, p.blob);
    metaPages.push({ off: at, len: p.blob.size, w, h, ...(p.lines ? { lines: p.lines } : {}), ...(p.meta || {}) });
  }
  let outlines = 0;
  if (doc.outline?.length) {
    outlines = alloc();
    const ids = doc.outline.map(() => alloc());
    obj(outlines, `<< /Type /Outlines /First ${ids[0]} 0 R /Last ${ids.at(-1)} 0 R /Count ${ids.length} >>`);
    doc.outline.forEach((o, i) => obj(ids[i], `<< /Title ${pdfText(o.title)} /Parent ${outlines} 0 R /Dest [${kids[o.index]} 0 R /Fit]${i ? ` /Prev ${ids[i - 1]} 0 R` : ''}${i < ids.length - 1 ? ` /Next ${ids[i + 1]} 0 R` : ''} >>`));
  }
  let metaId = 0;
  if (doc.meta) {
    metaId = alloc();
    stream(metaId, '/Type /KyokashoMeta', JSON.stringify({ v: META_VERSION, ...doc.meta, pages: metaPages }));
  }
  obj(pagesId, `<< /Type /Pages /Count ${kids.length} /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] >>`);
  const labels = doc.labels?.length
    ? doc.labels.map((l) => `${l.index} << /S /D /St ${l.no} >>`).join(' ')
    : (doc.startNo > 0 ? `0 << /S /D /St ${doc.startNo} >>` : '');
  obj(catalog, `<< /Type /Catalog /Pages ${pagesId} 0 R /Lang (ja-JP) /ViewerPreferences << /DisplayDocTitle true >>${labels ? ` /PageLabels << /Nums [${labels}] >>` : ''}${outlines ? ` /Outlines ${outlines} 0 R /PageMode /UseOutlines` : ''} >>`);
  const d = new Date(), z = (v) => String(v).padStart(2, '0');
  const stamp = `(D:${d.getUTCFullYear()}${z(d.getUTCMonth() + 1)}${z(d.getUTCDate())}${z(d.getUTCHours())}${z(d.getUTCMinutes())}${z(d.getUTCSeconds())}Z)`;
  obj(info, `<< /Title ${pdfText(doc.title)}${doc.author ? ` /Author ${pdfText(doc.author)}` : ''} /CreationDate ${stamp} /ModDate ${stamp} >>`);
  const xref = pos;
  let table = `xref\n0 ${count + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= count; i++) table += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  put(table);
  put(`trailer\n<< /Size ${count + 1} /Root ${catalog} 0 R /Info ${info} 0 R${metaId ? ` /KyokashoMeta ${metaId} 0 R` : ''} >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}

/** このアプリで作ったPDFからページ画像と文字を取り出す。別のソフトのPDFなら null */
export async function readOwnPdf(file) {
  const latin = async (a, b) => new TextDecoder('latin1').decode(await file.slice(a, b).arrayBuffer());
  const tail = await latin(Math.max(0, file.size - 2048), file.size);
  const id = tail.match(/\/KyokashoMeta (\d{1,7}) 0 R/), sx = tail.match(/startxref\s+(\d{1,12})\s+%%EOF/);
  if (!id || !sx) return null;
  const row = Number(sx[1]) + (await latin(+sx[1], +sx[1] + 64)).indexOf('0000000000 65535') + 20 * Number(id[1]);
  const off = Number((await latin(row, row + 10)));
  if (!Number.isInteger(off) || off <= 0 || off >= file.size) return null;
  const head = await latin(off, off + 200);
  const len = head.match(/\/Type \/KyokashoMeta \/Length (\d{1,10}) >>\nstream\n/);
  if (!len) return null;
  const start = off + len.index + len[0].length;
  let meta;
  try { meta = JSON.parse(await file.slice(start, start + Number(len[1])).text()); } catch { return null; }
  if (!meta || meta.v > META_VERSION || !Array.isArray(meta.pages) || meta.pages.length > 5000) return null;
  const pages = [];
  for (const p of meta.pages) {
    if (![p.off, p.len, p.w, p.h].every((v) => Number.isInteger(v) && v > 0) || p.off + p.len > file.size) return null;
    const blob = file.slice(p.off, p.off + p.len, 'image/jpeg');
    const i = await jpegInfo(blob).catch(() => null);
    if (!i) return null;
    pages.push({ blob, w: i.w, h: i.h, lines: cleanLines(p.lines), no: Number.isInteger(p.no) ? p.no : null, color: !!p.color });
  }
  const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
  return { bookId: str(meta.bookId, 64), bookTitle: str(meta.bookTitle, 200), chapterId: str(meta.chapterId, 64), chapterTitle: str(meta.chapterTitle, 200), startNo: Number.isInteger(meta.startNo) ? meta.startNo : null, pages };
}

function cleanLines(lines) {
  if (!Array.isArray(lines)) return null;
  return lines.filter((l) => l && typeof l.t === 'string' && [l.x, l.y, l.w, l.h].every(Number.isFinite)).map(({ t, x, y, w, h }) => ({ t, x, y, w, h }));
}
