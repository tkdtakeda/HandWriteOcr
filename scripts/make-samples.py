"""サンプル画像・PDF を作る（開発者用。利用者の PC に Python は不要）。

実在の書類や個人の筆跡は使わず、手書き風フォント（SIL OFL）と合成した背景だけで作る。
乱数の種を固定しているので、毎回同じ絵になる。
使い方: python3 scripts/make-samples.py フォントのフォルダー
"""
import io, os, random, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas

FONTS = sys.argv[1]
OUT = os.path.join(os.path.dirname(__file__), "..", "app", "ui", "public", "samples")
os.makedirs(OUT, exist_ok=True)
HAND = ["Yomogi-Regular", "ZenKurenaido-Regular", "KleeOne-Regular", "HachiMaruPop-Regular"]
font = lambda name, size: ImageFont.truetype(f"{FONTS}/{name}.ttf", size)


def surface(w, h, base, seed):
    """金属板や床に見立てた、むらのある背景"""
    g = np.random.default_rng(seed)
    big = np.asarray(Image.fromarray((g.random((h // 90 + 2, w // 90 + 2)) * 255).astype("uint8")).resize((w, h), Image.BICUBIC), float) / 255
    grain = g.normal(0, 5, (h, w))
    light = np.linspace(1.12, 0.82, w)[None, :]
    a = np.stack([(c * (0.75 + 0.4 * big) + grain) * light for c in base], -1)
    return Image.fromarray(a.clip(0, 255).astype("uint8"))


def stain(img, box, color, seed):
    r = random.Random(seed)
    layer = Image.new("RGBA", img.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    x, y, w, h = box
    for _ in range(60):
        cx, cy, s = x + r.random() * w, y + r.random() * h, r.uniform(8, 60)
        d.ellipse([cx - s, cy - s * .7, cx + s, cy + s * .7], fill=color + (r.randint(20, 70),))
    img.paste(Image.alpha_composite(img.convert("RGBA"), layer.filter(ImageFilter.GaussianBlur(5))).convert("RGB"))


def handwrite(d, xy, text, name, size, ink, rng):
    """1 文字ずつ大きさと位置をわずかに揺らす"""
    x, y = xy
    for ch in text:
        s = size * rng.uniform(.93, 1.07)
        f = font(name, int(s))
        d.text((x, y + rng.uniform(-.04, .04) * size), ch, font=f, fill=ink)
        x += f.getlength(ch) * rng.uniform(.94, 1.04)


def note(img, center, lines, name, angle, seed, size=54, paper=(247, 246, 240), ink=(28, 32, 70)):
    r = random.Random(seed)
    w = int(max(sum(font(name, size).getlength(c) for c in l) for l in lines) * 1.12 + 70)
    h = int(len(lines) * size * 1.45 + 46)
    n = Image.new("RGBA", (w, h), paper + (255,))
    d = ImageDraw.Draw(n)
    for i, l in enumerate(lines):
        handwrite(d, (34, 20 + i * size * 1.45), l, name, size, ink, r)
    n = n.rotate(angle, expand=True, resample=Image.BICUBIC)
    x, y = center[0] - n.width // 2, center[1] - n.height // 2
    shadow = Image.new("RGBA", n.size, (0, 0, 0, 0))
    shadow.putalpha(n.getchannel("A").point(lambda v: v * 90 // 255))
    shadow = shadow.filter(ImageFilter.GaussianBlur(6))
    img.paste(shadow, (x + 8, y + 10), shadow)
    img.paste(n, (x, y), n)


def finish(img, name, blur=.6):
    img.filter(ImageFilter.GaussianBlur(blur)).save(os.path.join(OUT, name), quality=84)


def photos():
    a = surface(2000, 1500, (118, 122, 128), 1)
    stain(a, (900, 700, 600, 400), (70, 45, 25), 1)
    note(a, (560, 470), ["汚れ"], HAND[0], 4, 11, 92)
    note(a, (1480, 420), ["12/22 A-105"], HAND[1], -3, 12, 60)
    finish(a, "photo-dirt.jpg")

    b = surface(2000, 1500, (146, 112, 84), 2)
    note(b, (520, 330), ["キズあり", "長さ 35mm"], HAND[1], -5, 21)
    note(b, (1450, 420), ["塗装はがれ", "3箇所"], HAND[3], 3, 22, paper=(250, 248, 236))
    note(b, (620, 1050), ["要交換", "担当 田中"], HAND[2], 2, 23)
    note(b, (1480, 1080), ["ひび割れ", "幅0.3mm"], HAND[0], -4, 24)
    finish(b, "photo-notes.jpg")

    c = surface(1800, 1350, (74, 88, 96), 3)
    note(c, (900, 660), ["点検 12月22日", "1. 汚れ 清掃ずみ", "2. サビ 要塗装", "3. ボルト ゆるみ 2本", "4. 水漏れ なし"], HAND[1], 1.5, 31, 62)
    finish(c, "photo-list.jpg", 1.0)


def pdfs():
    pdfmetrics.registerFont(TTFont("G", f"{FONTS}/BIZUDGothic-Regular.ttf"))
    rows = [("部品番号", "品名", "数量", "判定"), ("A-105", "カバー", "12", ""), ("A-106", "取付金具", "48", ""), ("B-201", "六角ボルト M8", "200", "")]
    c = canvas.Canvas(os.path.join(OUT, "form-embedded.pdf"), pagesize=(595, 842), invariant=1)
    c.setTitle("点検記録表（サンプル）")

    def table(y, marks):
        xs = [60, 170, 340, 420, 535]
        for i, row in enumerate(rows):
            top = y - i * 34
            for x0, x1, t in zip(xs, xs[1:], row):
                c.rect(x0, top - 34, x1 - x0, 34)
                c.setFont("G", 12)
                c.drawString(x0 + 8, top - 22, t)
            if i and marks:
                im = Image.new("RGB", (400, 116), "white")
                handwrite(ImageDraw.Draw(im), (20, 18), marks[i - 1], HAND[1], 74, (30, 40, 120), random.Random(i))
                c.drawImage(ImageReader(im), xs[3] + 3, top - 32, 108, 30)

    c.setFont("G", 20); c.drawString(60, 770, "点検記録表")
    c.setFont("G", 11); c.drawString(60, 740, "点検日：2026年12月22日　　場所：第2工場 南側")
    table(710, None)
    c.drawString(60, 540, "このページは文字がすべて埋め込まれているため、OCR を使わずに読み取れます。")
    c.showPage()
    c.setFont("G", 20); c.drawString(60, 770, "点検記録表（手書き入り）")
    c.setFont("G", 11); c.drawString(60, 740, "判定の欄だけが手書きの画像です。")
    table(710, ["良好", "汚れ", "キズ小"])
    c.showPage()
    c.save()

    # スキャナーが付けた質の低い「隠し文字」入りの PDF
    im = Image.new("RGB", (1240, 700), (250, 249, 245)); d = ImageDraw.Draw(im)
    d.text((90, 80), "作業報告書", font=font("BIZUDGothic-Regular", 54), fill=(30, 30, 30))
    d.text((90, 200), "件名：配管の点検と清掃", font=font("BIZUDGothic-Regular", 34), fill=(30, 30, 30))
    handwrite(d, (90, 320), "異常なし 次回は3月", HAND[2], 60, (30, 40, 110), random.Random(5))
    c = canvas.Canvas(os.path.join(OUT, "scan-hidden-text.pdf"), pagesize=(595, 336), invariant=1)
    b = io.BytesIO(); im.save(b, "JPEG", quality=85); c.drawImage(ImageReader(b), 0, 0, 595, 336)
    t = c.beginText(43, 280); t.setFont("G", 24); t.setTextRenderMode(3); t.textLine("作糞報吉書"); t.textLine("イ牛名 酉己菅の点検"); c.drawText(t)
    c.save()


def tables():
    """傾いた写真の中の手書きの表。空欄を 1 つ含む"""
    img = surface(2000, 1500, (96, 104, 92), 6)
    rows = [("品名", "数量", "場所", "状態"), ("軸受", "12", "A棚", "良好"), ("ベルト", "8", "B棚", "汚れ"), ("パッキン", "150", "", "良好"), ("ボルト", "36", "C棚", "サビ")]
    xs, row_h = [40, 380, 600, 860, 1160], 118
    n = Image.new("RGBA", (1200, 740), (248, 247, 242, 255))
    d, r = ImageDraw.Draw(n), random.Random(61)
    handwrite(d, (44, 22), "棚おろしメモ", HAND[2], 58, (28, 32, 70), r)
    for y, row in enumerate(rows):
        for x0, x1, t in zip(xs, xs[1:], row):
            top = 116 + y * row_h
            d.rectangle((x0, top, x1, top + row_h), outline=(120, 124, 130), width=3)
            handwrite(d, (x0 + 26, top + 24), t, HAND[2], 60, (28, 32, 70), r)
    n = n.rotate(2.5, expand=True, resample=Image.BICUBIC)
    img.paste(n, (380, 340), n)
    finish(img, "photo-table.jpg")


def sheets():
    """同じ様式に手書きした 3 枚。様式の使い回しを試すため、項目の位置はそろえる"""
    c = canvas.Canvas(os.path.join(OUT, "form-sheets.pdf"), pagesize=(595, 420), invariant=1)
    c.setTitle("点検票 3 枚（サンプル）")
    for page, values in enumerate([("A-105", "汚れあり 清掃ずみ", "田中"), ("B-201", "異常なし", "佐藤"), ("C-330", "サビ 要塗装", "鈴木")]):
        im = Image.new("RGB", (1488, 1050), (251, 250, 247)); d = ImageDraw.Draw(im)
        d.text((90, 70), "点検票", font=font("BIZUDGothic-Regular", 60), fill=(30, 30, 30))
        r = random.Random(70 + page)
        for i, (label, v) in enumerate(zip(("品番", "内容", "担当"), values)):
            y = 230 + i * 230
            d.rectangle((90, y, 1390, y + 170), outline=(60, 60, 60), width=3); d.line((370, y, 370, y + 170), fill=(60, 60, 60), width=3)
            d.text((140, y + 60), label, font=font("BIZUDGothic-Regular", 46), fill=(30, 30, 30))
            handwrite(d, (430, y + 38), v, HAND[1 + page % 2], 78, (30, 40, 110), r)
        b = io.BytesIO(); im.filter(ImageFilter.GaussianBlur(.6)).save(b, "JPEG", quality=85)
        c.drawImage(ImageReader(b), 0, 0, 595, 420); c.showPage()
    c.save()


def verticals():
    """縦書き：手書きの写真と、文字が埋め込まれた PDF"""
    img = surface(1500, 1800, (120, 96, 80), 8)
    n = Image.new("RGBA", (900, 1240), (249, 247, 240, 255)); d = ImageDraw.Draw(n); r = random.Random(81)
    for i, line in enumerate(["点検のお願い", "配管の汚れを確認", "して下さい", "倉庫の鍵は受付へ"]):
        x, y = 720 - i * 200, 80
        for ch in line:
            s = int(96 * r.uniform(.94, 1.06)); f = font(HAND[2], s)
            d.text((x + r.uniform(-4, 4), y), ch, font=f, fill=(28, 32, 70)); y += s * 1.12
    n = n.rotate(-1.5, expand=True, resample=Image.BICUBIC)
    img.paste(n, (290, 270), n)
    finish(img, "photo-vertical.jpg")

    c = canvas.Canvas(os.path.join(OUT, "vertical.pdf"), pagesize=(420, 595), invariant=1)
    c.setTitle("縦書きの案内（サンプル）")
    for i, line in enumerate(["設備点検のご案内", "来週の月曜日に点検を行います", "通路の荷物を片付けて下さい", "ご協力をお願いします"]):
        c.setFont("G", 20 if i == 0 else 15)
        for k, ch in enumerate(line):
            c.drawString(340 - i * 48, 530 - k * (24 if i == 0 else 18), ch)
    c.save()


def album():
    """デジカメの写真 2 枚を A4 に貼って PDF にしたもの"""
    c = canvas.Canvas(os.path.join(OUT, "photo-album.pdf"), pagesize=(595, 842), invariant=1)
    c.setTitle("写真帳（サンプル）")
    for name, y in (("photo-dirt.jpg", 436), ("photo-list.jpg", 30)):
        c.drawImage(os.path.join(OUT, name), 45, y, 505, 379)
    c.save()


photos()
pdfs()
tables()
sheets()
verticals()
album()
