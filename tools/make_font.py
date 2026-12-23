"""PDFの「見えない文字」用に、中身が空の最小フォントを作る（docs/js/glyphless.js を生成）。
文字の形は持たず、検索やコピーのために「どの文字か」だけをPDFに伝える。"""
import base64, os, struct, zlib


def table_checksum(b):
    b += b"\0" * (-len(b) % 4)
    return sum(struct.unpack(f">{len(b)//4}I", b)) & 0xFFFFFFFF


UPM = 1000
glyf = b""
tables = {
    b"head": struct.pack(">IIIIHHqqhhhhHHhhh", 0x10000, 0x10000, 0, 0x5F0F3CF5, 0, UPM, 0, 0, 0, 0, UPM, UPM, 0, 8, 2, 1, 0),
    b"hhea": struct.pack(">IhhhHhhhhhhhhhhhH", 0x10000, 880, -120, 0, UPM, 0, 0, UPM, 1, 0, 0, 0, 0, 0, 0, 0, 2),
    b"maxp": struct.pack(">IHHHHHHHHHHHHHH", 0x10000, 2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0),
    b"hmtx": struct.pack(">HhHh", UPM, 0, UPM, 0),
    b"loca": struct.pack(">III", 0, 0, 0),
    b"glyf": glyf,
    b"cmap": struct.pack(">HHHHI", 0, 1, 3, 1, 12) + struct.pack(">HHHHHHH", 4, 24, 0, 2, 2, 0, 0) + struct.pack(">HHHHH", 0xFFFF, 0, 0xFFFF, 1, 0),
    b"post": struct.pack(">IIhhIIIII", 0x30000, 0, -100, 50, 1, 0, 0, 0, 0),
}
name = "GlyphLess".encode("utf-16-be")
tables[b"name"] = struct.pack(">HHH", 0, 4, 6 + 12 * 4) + b"".join(
    struct.pack(">HHHHHH", 3, 1, 0x409, i, len(name), 0) for i in (1, 2, 4, 6)) + name
tables[b"OS/2"] = struct.pack(">HhHHHhhhhhhhhhhh", 3, UPM, 400, 5, 0, 650, 600, 0, 75, 650, 600, 0, 350, 50, 260, 0) + bytes(10) + struct.pack(
    ">IIII4sHHHhhhHHIIhhHHH", 0, 0, 0, 0, b"NONE", 0x40, 0, 0xFFFF, 880, -120, 0, 880, 120, 0, 0, 450, 700, 0, 32, 1)
n = len(tables)
off = 12 + 16 * n
directory, body = b"", b""
for tag in sorted(tables):
    data = tables[tag]
    directory += struct.pack(">4sIII", tag, table_checksum(data), off + len(body), len(data))
    body += data + b"\0" * (-len(data) % 4)
font = struct.pack(">IHHHH", 0x10000, n, 128, 3, n * 16 - 128) + directory + body
adj = (0xB1B0AFBA - table_checksum(font)) & 0xFFFFFFFF
hp = font.index(b"\x5f\x0f\x3c\xf5") - 4
font = font[:hp] + struct.pack(">I", adj) + font[hp + 4:]
cid2gid = zlib.compress(b"\0\x01" * 65536, 9)
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "docs", "js", "glyphless.js")
with open(out, "w", encoding="utf-8", newline="\n") as f:
    f.write("// tools/make_font.py が作ったファイル（手で直さない）。検索用の見えない文字に使う空のフォント。\n")
    f.write(f"export const FONT_LENGTH = {len(font)};\nexport const FONT_Z = '{base64.b64encode(zlib.compress(font, 9)).decode()}';\n")
    f.write(f"export const CID2GID_Z = '{base64.b64encode(cid2gid).decode()}';\n")
print(len(font), "bytes font,", len(cid2gid), "bytes map")
