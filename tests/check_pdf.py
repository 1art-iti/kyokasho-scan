"""できたPDFを、アプリとは別のソフト（pypdf と、Chromeと同じ pdfium）で検査する。使い方: python check_pdf.py ファイル [画像の出力先]"""
import sys, pypdf, pypdfium2 as pdfium
path = sys.argv[1]
r = pypdf.PdfReader(path, strict=True)
print("題名:", r.metadata.title, "/ ページ数:", len(r.pages), "/ ページ番号:", r.page_labels[:4], "/ 目次:", [o.title for o in r.outline])
print("pypdf 文字:", repr(r.pages[0].extract_text()[:90]))
d = pdfium.PdfDocument(path)
for i, p in enumerate(d):
    if i > 2: break
    tp = p.get_textpage(); t = tp.get_text_range()
    print("pdfium", i, "大きさ", [round(v) for v in p.get_size()], "文字数", len(t), repr(t[:60]))
    s = tp.search("運動の"); hit = s.get_next()
    if hit: print("   検索「運動の」→ 位置", [round(v) for v in tp.get_charbox(hit[0])])
    if len(sys.argv) > 2: p.render(scale=1.2).to_pil().save(f"{sys.argv[2]}_{i}.png")
