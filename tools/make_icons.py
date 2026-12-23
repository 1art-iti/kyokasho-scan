"""アプリのアイコンを描く（Pillow が必要）。開いた本と、読み取りの枠。"""
import os
from PIL import Image, ImageDraw
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "docs", "icons")
S = 2048


def draw(scale, rounded):
    im = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle((0, 0, S - 1, S - 1), 440 if rounded else 0, fill="#cc2b26")
    p = lambda x, y: (S / 2 + (x - 512) * 2 * scale, S / 2 + (y - 512) * 2 * scale)
    d.polygon([p(512, 372), p(470, 344), p(400, 330), p(262, 330), p(262, 676), p(400, 676), p(470, 690), p(512, 716)], fill="#ffffff")
    d.polygon([p(512, 372), p(554, 344), p(624, 330), p(762, 330), p(762, 676), p(624, 676), p(554, 690), p(512, 716)], fill="#f4dcda")
    for i, y in enumerate((420, 476, 532, 588)):
        d.line([p(310, y), p(452 if i < 3 else 400, y)], fill="#cc2b26", width=int(38 * scale))
        d.line([p(572, y), p(714 if i < 3 else 660, y)], fill="#cc2b26", width=int(38 * scale))
    w = int(76 * scale)
    for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
        cx, cy = 512 + sx * 344, 512 + sy * 344
        r = w / 2
        a, b, c = p(cx, cy - sy * 128), p(cx, cy), p(cx - sx * 128, cy)
        d.line([a, b, c], fill="#ffffff", width=w, joint="curve")
        for q in (a, b, c):
            d.ellipse((q[0] - r, q[1] - r, q[0] + r, q[1] + r), fill="#ffffff")
    return im


os.makedirs(OUT, exist_ok=True)
for name, size, scale, rounded in (("icon-192", 192, 1, True), ("icon-512", 512, 1, True), ("icon-maskable", 512, .8, False), ("apple-touch-icon", 180, .92, False)):
    im = draw(scale, rounded).resize((size, size), Image.LANCZOS)
    (im if rounded else im.convert("RGB")).save(os.path.join(OUT, name + ".png"), optimize=True)
