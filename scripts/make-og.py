"""Draws docs/og.png (1200x630) with macOS system fonts."""
from PIL import Image, ImageDraw, ImageFilter, ImageFont

W, H = 1200, 630
ACCENT, PINK = (165, 150, 255), (231, 162, 255)


def font(size, weight=700):
    f = ImageFont.truetype('/System/Library/Fonts/SFNS.ttf', size)
    f.set_variation_by_axes([100, min(96, max(17, size)), 400, weight])
    return f


img = Image.new('RGBA', (W, H), (15, 14, 23, 255))
halo = Image.new('RGBA', (W, H), ACCENT + (0,))
d = ImageDraw.Draw(halo)
d.ellipse([200, -260, 760, 280], fill=ACCENT + (80,))
d.ellipse([620, -200, 1100, 260], fill=PINK + (55,))
img = Image.alpha_composite(img, halo.filter(ImageFilter.GaussianBlur(90)))
d = ImageDraw.Draw(img)
title = font(76, 760)
d.text((W / 2, 150), 'Compaction forgets.', font=title, fill=(243, 241, 251), anchor='mm')
line = 'Afterimage remembers.'
# Ghost copies behind the line: the afterimage.
for i, a in ((3, 26), (2, 44), (1, 70)):
    ghost = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(ghost).text((W / 2 + i * 9, 240 + i * 4), line, font=title, fill=ACCENT + (a,), anchor='mm')
    img = Image.alpha_composite(img, ghost)
d = ImageDraw.Draw(img)
tw = d.textlength(line, font=title)
x0 = (W - tw) / 2
mask = Image.new('L', (W, H), 0)
ImageDraw.Draw(mask).text((W / 2, 240), line, font=title, fill=255, anchor='mm')
grad = Image.new('RGBA', (W, H))
g = ImageDraw.Draw(grad)
for x in range(W):
    t = min(1, max(0, (x - x0) / tw))
    g.line([(x, 0), (x, H)], fill=(int(216 + (231 - 216) * t), int(209 + (162 - 209) * t), 255, 255))
img.paste(grad, (0, 0), mask)
d = ImageDraw.Draw(img)
d.text((W / 2, 318), 'See what Claude Code and Codex compaction dropped. Search it. Bring it back.', font=font(25, 430), fill=(189, 183, 211), anchor='mm')
# A small card.
cx, cy, cw = 330, 380, 540
d.rounded_rectangle([cx, cy, cx + cw, cy + 170], radius=18, fill=(29, 27, 40), outline=(52, 48, 74), width=2)
d.rounded_rectangle([cx + 22, cy + 22, cx + 40, cy + 40], radius=5, fill=ACCENT)
d.text((cx + 52, cy + 31), 'Afterimage', font=font(20, 650), fill=(243, 241, 251), anchor='lm')
d.text((cx + 22, cy + 62), '1 compaction · 86 turns summarized, originals still on disk', font=font(16, 430), fill=(139, 133, 166), anchor='lm')
mono = ImageFont.truetype('/System/Library/Fonts/SFNSMono.ttf', 16)
for i, (n, txt, sel) in enumerate((('#12', 'Run the migration', True), ('#13', 'Fix the users table', False))):
    y = cy + 92 + i * 36
    d.rounded_rectangle([cx + 22, y, cx + cw - 22, y + 28], radius=8, fill=(22, 20, 31), outline=ACCENT if sel else (52, 48, 74), width=2)
    d.rounded_rectangle([cx + 34, y + 8, cx + 46, y + 20], radius=3, fill=ACCENT if sel else None, outline=ACCENT if sel else (139, 133, 166), width=2)
    d.text((cx + 58, y + 14), n, font=mono, fill=(139, 133, 166), anchor='lm')
    d.text((cx + 100, y + 14), txt, font=font(16, 480), fill=(243, 241, 251), anchor='lm')
d.text((60, H - 40), 'Free · Open source · No network', font=font(18, 480), fill=(139, 133, 166), anchor='lm')
d.text((W - 60, H - 40), 'lucasyanzy.github.io/afterimage', font=font(18, 480), fill=(139, 133, 166), anchor='rm')
img.convert('RGB').save('docs/og.png')
