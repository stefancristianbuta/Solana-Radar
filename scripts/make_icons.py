#!/usr/bin/env python3
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1] / "public" / "icons"
ROOT.mkdir(parents=True, exist_ok=True)


def draw_icon(size: int) -> Image.Image:
    img = Image.new("RGBA", (size, size), (5, 7, 12, 255))
    d = ImageDraw.Draw(img)
    pad = int(size * 0.08)
    d.rounded_rectangle((pad, pad, size - pad, size - pad), radius=int(size * 0.22), fill=(10, 16, 28, 255))
    cx = cy = size // 2
    for i, r in enumerate((0.38, 0.27, 0.16)):
        rad = int(size * r)
        color = (61, 255, 176, 220 - i * 40)
        d.ellipse((cx - rad, cy - rad, cx + rad, cy + rad), outline=color, width=max(2, size // 48))
    d.ellipse((cx - size * 0.05, cy - size * 0.05, cx + size * 0.05, cy + size * 0.05), fill=(92, 225, 255, 255))
    # radar sweep
    d.pieslice((cx - int(size * 0.38), cy - int(size * 0.38), cx + int(size * 0.38), cy + int(size * 0.38)), 300, 350, fill=(61, 255, 176, 70))
    return img


for name, size in (("icon-192.png", 192), ("icon-512.png", 512), ("apple-touch-icon.png", 180)):
    draw_icon(size).save(ROOT / name, "PNG")
    print("wrote", ROOT / name)
