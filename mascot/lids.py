"""Closed eyes for the default avatars, six across on one sheet. They are laid over the avatars that perch on the header.
    FACE=blink SIZE=256 SPP=16 N=36000 OUT=out/flock-blink .venv/bin/python flock.py
    python3 lids.py out/flock-blink ../public/flock/lids.webp
The position on the avatar is repeated in src/ui/Avatar.module.css."""
import sys
from PIL import Image, ImageDraw, ImageFilter
X, Y, W, H = 68, 100, 104, 56
# Only the eyes: the hair falls a little differently in every render.
mask = Image.new('L', (W, H), 0); d = ImageDraw.Draw(mask)
for cx, cy, ry in ((89, 133, 16), (148, 125, 13)): d.ellipse((cx-X-14, cy-Y-ry, cx-X+14, cy-Y+ry), fill=255)
mask = mask.filter(ImageFilter.GaussianBlur(1.8)); sheet = Image.new('RGBA', (W*6, H*4))
for i in range(24):
    p = Image.open(f'{sys.argv[1]}/{i:02d}.png').convert('RGBA').crop((X, Y, X+W, Y+H)); p.putalpha(mask); sheet.paste(p, (i % 6*W, i//6*H))
sheet.save(sys.argv[2], quality=86, method=6)
