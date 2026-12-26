"""Launch pictures for iPhones: the yeti on the colour the app starts with. Run after changing public/mascot/still.webp.

    python3 scripts/splash.py        (needs Pillow; prints the link tags for index.html)
"""
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
PAGE = (0x10, 0x16, 0x2F)  # --page, and background_color in the manifest
SIZES = [(375, 667, 2), (375, 812, 3), (390, 844, 3), (393, 852, 3), (402, 874, 3), (414, 896, 2), (414, 896, 3), (420, 912, 3), (428, 926, 3), (430, 932, 3), (440, 956, 3)]
WIDTH = 124

still = Image.open(ROOT / 'public/mascot/still.webp').convert('RGBA')
for w, h, r in SIZES:
    page = Image.new('RGB', (w * r, h * r), PAGE)
    yeti = still.resize((WIDTH * r, round(WIDTH * r * still.height / still.width)), Image.LANCZOS)
    page.paste(yeti, ((page.width - yeti.width) // 2, (page.height - yeti.height) // 2), yeti)
    name = f'{w * r}x{h * r}.png'
    page.quantize(96, dither=Image.Dither.NONE).save(ROOT / 'public/splash' / name, optimize=True)
    print(f'    <link rel="apple-touch-startup-image" media="(device-width: {w}px) and (device-height: {h}px) and (-webkit-device-pixel-ratio: {r}) and (orientation: portrait)" href="%BASE_URL%splash/{name}" />')
