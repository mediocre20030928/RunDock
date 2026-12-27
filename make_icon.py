#!/usr/bin/env python3
"""Generate the RunDock app icon (1024 PNG + macOS .icns) with Pillow/numpy.

Run with the bundled Python (Pillow + numpy available):
  python3 make_icon.py
Outputs src-tauri/icons/icon.png + icon.icns and preview/RunDock-图标.png.
Design: dark indigo squircle with a glowing teal→blue terminal prompt ">_" .
"""
import os
import subprocess
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

HERE = Path(__file__).resolve().parent
OUT_DIR = Path(os.environ.get("ICON_OUT", str(HERE / "src-tauri" / "icons")))
PREVIEW_DIR = Path(os.environ.get("ICON_PREVIEW", str(HERE / "preview")))
OUT_DIR.mkdir(parents=True, exist_ok=True)
PREVIEW_DIR.mkdir(parents=True, exist_ok=True)
OUT_PNG = OUT_DIR / "icon.png"
OUT_ICNS = OUT_DIR / "icon.icns"

SIZE = 1024
K = 2
S = SIZE * K


def rgb(hex_color):
    h = hex_color.lstrip("#")
    return tuple(int(h[i : i + 2], 16) for i in (0, 2, 4))


def scaled_rect(x0, y0, x1, y1):
    return [x0 * K, y0 * K, x1 * K, y1 * K]


def rounded_mask(rect, radius):
    mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(mask).rounded_rectangle(rect, radius=radius * K, fill=255)
    return mask


def build_background():
    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32)
    nx = xx / (S - 1)
    ny = yy / (S - 1)
    t = np.clip(nx * 0.55 + ny * 0.65, 0, 1)
    stops = [
        (0.0, rgb("#1d2548")),
        (0.42, rgb("#131830")),
        (1.0, rgb("#070912")),
    ]
    channels = []
    for ch in range(3):
        xs = [s[0] for s in stops]
        ys = [s[1][ch] for s in stops]
        channels.append(np.interp(t, xs, ys))
    rgb_arr = np.stack(channels, axis=-1).astype(np.float32)

    def glow(cx, cy, radius, color, strength):
        dist = np.sqrt((nx - cx) ** 2 + (ny - cy) ** 2)
        a = np.exp(-((dist / radius) ** 2) * 2.6) * strength
        for ch in range(3):
            rgb_arr[:, :, ch] = rgb_arr[:, :, ch] * (1 - a) + color[ch] * a

    glow(0.30, 0.24, 0.55, rgb("#2f6dff"), 0.58)
    glow(0.74, 0.80, 0.50, rgb("#744bff"), 0.36)
    glow(0.52, 0.52, 0.52, rgb("#28d9c4"), 0.16)

    base = Image.fromarray(np.clip(rgb_arr, 0, 255).astype(np.uint8), "RGB").convert("RGBA")
    base.putalpha(255)
    return base


def gradient_layer(colors, bbox, angle=1.0):
    x0, y0, x1, y1 = bbox
    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32)
    tx = np.clip((xx - x0) / max(1.0, (x1 - x0)), 0, 1)
    ty = np.clip((yy - y0) / max(1.0, (y1 - y0)), 0, 1)
    t = np.clip((tx * angle + ty) / (1 + angle), 0, 1)
    channels = []
    for ch in range(3):
        xs = [s[0] for s in colors]
        ys = [s[1][ch] for s in colors]
        channels.append(np.interp(t, xs, ys))
    arr = np.stack(channels, axis=-1).astype(np.uint8)
    alpha = np.full((S, S), 255, dtype=np.uint8)
    return Image.fromarray(np.dstack([arr, alpha]), "RGBA")


def draw_glyph():
    chevron = Image.new("L", (S, S), 0)
    dc = ImageDraw.Draw(chevron)
    pts = [(326 * K, 348 * K), (472 * K, 512 * K), (326 * K, 676 * K)]
    width = round(88 * K)
    dc.line(pts, fill=255, width=width, joint="curve")
    cap = width / 2
    for px, py in pts:
        dc.ellipse([px - cap, py - cap, px + cap, py + cap], fill=255)

    bar = Image.new("L", (S, S), 0)
    db = ImageDraw.Draw(bar)
    db.rounded_rectangle(scaled_rect(560, 640, 746, 714), radius=37 * K, fill=255)
    return chevron, bar


def render():
    rect = scaled_rect(72, 72, 952, 952)
    radius = 198
    mask = rounded_mask(rect, radius)

    canvas = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    shadow_mask = rounded_mask(scaled_rect(72, 88, 952, 968), radius)
    shadow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    shadow.paste((0, 0, 0, 150), (0, 0), shadow_mask)
    shadow = shadow.filter(ImageFilter.GaussianBlur(30 * K))
    canvas.alpha_composite(shadow)

    bg = build_background()
    bg.putalpha(mask)

    chevron_mask, bar_mask = draw_glyph()
    combined = Image.new("L", (S, S), 0)
    combined.paste(chevron_mask, (0, 0), chevron_mask)
    combined.paste(bar_mask, (0, 0), bar_mask)

    glow_wide = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    glow_wide.paste((60, 175, 255, 150), (0, 0), combined.filter(ImageFilter.GaussianBlur(56 * K)))
    glow_tight = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    glow_tight.paste((120, 235, 255, 110), (0, 0), combined.filter(ImageFilter.GaussianBlur(9 * K)))

    chevron_grad = gradient_layer(
        [(0.0, rgb("#7bf7d8")), (0.55, rgb("#48c8ff")), (1.0, rgb("#5b7dff"))],
        (300 * K, 320 * K, 760 * K, 720 * K),
        angle=1.25,
    )
    chevron_grad.putalpha(chevron_mask)
    bar_grad = gradient_layer(
        [(0.0, rgb("#b7e8ff")), (1.0, rgb("#ffffff"))],
        (540 * K, 620 * K, 760 * K, 730 * K),
        angle=1.0,
    )
    bar_grad.putalpha(bar_mask)

    glyph_layer = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    glyph_layer.alpha_composite(glow_wide)
    glyph_layer.alpha_composite(glow_tight)
    glyph_layer.alpha_composite(chevron_grad)
    glyph_layer.alpha_composite(bar_grad)
    glyph_clipped = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    glyph_clipped.paste(glyph_layer, (0, 0), mask)

    sheen = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    ds = ImageDraw.Draw(sheen)
    ds.rounded_rectangle(rect, radius=radius * K, outline=(255, 255, 255, 34), width=round(2 * K))
    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32)
    ny = yy / (S - 1)
    top = np.clip(1 - ny / 0.42, 0, 1) ** 2 * 0.10 * 255
    gloss = Image.new("RGBA", (S, S), (255, 255, 255, 0))
    gloss.putalpha(Image.fromarray(top.astype(np.uint8), "L"))
    gloss.putalpha(Image.composite(gloss.getchannel("A"), Image.new("L", (S, S), 0), mask))

    out = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    out.alpha_composite(bg)
    out.alpha_composite(glyph_clipped)
    out.alpha_composite(gloss)
    out.alpha_composite(sheen)
    return out.resize((SIZE, SIZE), Image.LANCZOS)


def main():
    icon = render()
    icon.save(OUT_PNG, "PNG")
    icon.save(PREVIEW_DIR / "RunDock-图标.png", "PNG")
    with tempfile.TemporaryDirectory() as tmp:
        iconset = Path(tmp) / "icon.iconset"
        iconset.mkdir()
        sizes = [
            ("icon_16x16.png", 16),
            ("icon_16x16@2x.png", 32),
            ("icon_32x32.png", 32),
            ("icon_32x32@2x.png", 64),
            ("icon_128x128.png", 128),
            ("icon_128x128@2x.png", 256),
            ("icon_256x256.png", 256),
            ("icon_256x256@2x.png", 512),
            ("icon_512x512.png", 512),
            ("icon_512x512@2x.png", 1024),
        ]
        for name, size in sizes:
            img = icon if size == 1024 else icon.resize((size, size), Image.LANCZOS)
            img.save(iconset / name, "PNG")
        subprocess.run(["iconutil", "-c", "icns", str(iconset), "-o", str(OUT_ICNS)], check=True)
    print("wrote", OUT_PNG, OUT_ICNS)


if __name__ == "__main__":
    main()
