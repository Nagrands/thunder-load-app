#!/usr/bin/env python3
from __future__ import annotations

import argparse
import io
import json
import re
import shutil
import struct
import xml.etree.ElementTree as ET
from pathlib import Path

from PIL import Image, ImageColor, ImageDraw
from resvg_py import svg_to_bytes


ROOT = Path(__file__).resolve().parents[1]
ICONS_DIR = ROOT / "assets" / "icons"
APP_DIR = ICONS_DIR / "app"
APP_ICON_MASTER_PATH = APP_DIR / "app-icon-master.png"
TRAY_DIR = ICONS_DIR / "tray"
MACOS_DIR = ICONS_DIR / "platform" / "macos"
ICONSET_DIR = MACOS_DIR / "app.iconset"
WEBSITE_ICONS_DIR = ROOT / "website" / "public" / "icons"
MENU_DIR = ICONS_DIR / "menu"
NOTIFICATIONS_DIR = ICONS_DIR / "notifications"
TOKENS_PATH = ROOT / "assets" / "brand" / "tokens" / "thunder.tokens.json"


TOKENS = json.loads(TOKENS_PATH.read_text(encoding="utf-8"))


def load_brand_colors() -> dict[str, str]:
    color = TOKENS["color"]
    return {
        "blue": color["primary"]["blue600"],
        "blue_light": color["primary"]["blue300"],
        "cyan": color["primary"]["electricCyan400"],
        "white": color["accent"]["boltWhite"],
        "ink": color["neutral"]["ink950"],
        "tile": color["neutral"]["ink800"],
        "success": color["semantic"]["success500"],
        "danger": color["semantic"]["danger500"],
    }


COLORS = load_brand_colors()

APP_ICON_SIZE = 1024
ICONSET_SPECS = [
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
ICO_SIZES = (16, 24, 32, 48, 64, 128, 256)

TRAY_STATES = ("idle", "downloading", "paused", "error", "offline")
MACOS_TRAY_NAMES = {
    "idle": "trayTemplate",
    "downloading": "trayActiveTemplate",
    "paused": "trayPausedTemplate",
    "error": "trayErrorTemplate",
    "offline": "trayOfflineTemplate",
}
WINDOWS_TRAY_NAMES = {
    "idle": "tray.ico",
    "downloading": "tray-active.ico",
    "paused": "tray-paused.ico",
    "error": "tray-error.ico",
    "offline": "tray-offline.ico",
}
MACOS_TRAY_SIZES = (16, 18, 22)
WINDOWS_TRAY_SIZES = (16, 20, 24, 32, 48)


SVG_DIR = ROOT / "assets/brand/svg"
PUBLIC = WEBSITE_ICONS_DIR.parent
BOLT = TOKENS["brand"]["symbolGeometry"]["boltPath"]
PALETTE = TOKENS["color"]["identity"]


def render(svg: str, size: int) -> Image.Image:
    # Oversample small curves and preserve transparent edges in launcher sizes.
    side = max(128, size * 2)
    root = ET.fromstring(svg)
    root.set("width", str(side))
    root.set("height", str(side))
    data = svg_to_bytes(svg_string=ET.tostring(root, encoding="unicode"), skip_system_fonts=True)
    return Image.open(io.BytesIO(data)).convert("RGBA").resize(
        (size, size), Image.Resampling.LANCZOS
    )


def symbol_svg(tile: bool = False) -> str:
    background = ""
    if tile:
        background = """
  <rect x="2" y="2" width="252" height="252" rx="57" fill="url(#surface)"/>
  <rect x="3" y="3" width="250" height="250" rx="56" fill="none" stroke="#DAD6FF" stroke-opacity=".09"/>
"""
    return f"""<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
  <title>Thunder — Obsidian Violet</title>
  <defs>
    <linearGradient id="surface" x2=".28" y2="1">
      <stop stop-color="{PALETTE['tileTop']}"/>
      <stop offset="1" stop-color="{PALETTE['tile']}"/>
    </linearGradient>
    <linearGradient id="violet" x1=".25" x2=".62" y2="1">
      <stop stop-color="{PALETTE['boltTop']}"/>
      <stop offset=".54" stop-color="{PALETTE['boltCore']}"/>
      <stop offset="1" stop-color="{PALETTE['boltTip']}"/>
    </linearGradient>
  </defs>{background}
  <path d="{BOLT}" fill="url(#violet)"/>
</svg>
"""


def render_lightning_symbol(size: int) -> Image.Image:
    return render(symbol_svg(), size)


def create_app_icon(size: int = APP_ICON_SIZE) -> Image.Image:
    return render(symbol_svg(tile=True), size)


def build_vectors() -> None:
    for name in ("symbol", "favicon"):
        source = SVG_DIR / f"{name}.svg"
        source.write_text(symbol_svg(name == "favicon"), encoding="utf-8")
        shutil.copyfile(source, (PUBLIC if name == "favicon" else PUBLIC / "brand") / source.name)

    # Keep the layout and typography of each standalone asset editable.
    gradient = re.search(r'<linearGradient id="violet".*?</linearGradient>', symbol_svg(), re.S)[0]
    for source in [*SVG_DIR.glob("*-*.svg"), PUBLIC / "og.svg", *(TRAY_DIR / "windows").glob("*.svg")]:
        svg = source.read_text(encoding="utf-8")
        svg, count = re.subn(r'(<path id="download" d=")[^"]+"', rf'\g<1>{BOLT}"', svg)
        svg = re.sub(r'<linearGradient id="violet".*?</linearGradient>', gradient, svg, flags=re.S)
        if count != 1:
            raise ValueError(f"Expected one download symbol in {source}")
        source.write_text(svg, encoding="utf-8")
    shutil.copyfile(SVG_DIR / "horizontal-logo.svg", PUBLIC / "brand/horizontal-logo.svg")
    (PUBLIC / "og.png").write_bytes(svg_to_bytes(svg_path=str(PUBLIC / "og.svg")))


def build_website_icons() -> None:
    WEBSITE_ICONS_DIR.mkdir(parents=True, exist_ok=True)
    for size in (256, 512):
        shutil.copyfile(
            APP_DIR / f"app-icon-{size}.png",
            WEBSITE_ICONS_DIR / f"app-icon-{size}.png",
        )


def create_menu_icon(name: str, size: int = 16) -> Image.Image:
    """Draw a crisp system-menu glyph directly on the 16 px pixel grid."""
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(canvas)
    neutral = (*ImageColor.getrgb(COLORS["white"]), 238)
    blue = (*ImageColor.getrgb(COLORS["blue"]), 255)

    if name == "video":
        draw.rounded_rectangle((2, 4, 11, 12), radius=2, outline=neutral, width=1)
        draw.polygon(((6, 6), (6, 10), (9, 8)), fill=blue)
        draw.polygon(((11, 6), (14, 5), (14, 11), (11, 10)), fill=neutral)
    elif name == "open-folder":
        draw.polygon(((1, 5), (6, 5), (7, 7), (15, 7), (13, 13), (2, 13)), fill=neutral)
        draw.polygon(((2, 4), (7, 4), (8, 6), (14, 6), (14, 7), (2, 7)), fill=blue)
    elif name == "settings":
        draw.ellipse((3, 3, 13, 13), outline=neutral, width=2)
        draw.ellipse((6, 6, 10, 10), fill=blue)
        for box in ((7, 1, 9, 4), (7, 12, 9, 15), (1, 7, 4, 9), (12, 7, 15, 9)):
            draw.rectangle(box, fill=neutral)
    elif name == "logout":
        draw.arc((1, 2, 11, 14), 75, 285, fill=neutral, width=2)
        draw.line((8, 8, 15, 8), fill=blue, width=2)
        draw.polygon(((12, 5), (15, 8), (12, 11)), fill=blue)
    else:
        raise ValueError(f"Unsupported menu icon: {name}")
    return canvas


def create_notification_icon(state: str, size: int = 256) -> Image.Image:
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    symbol_size = round(size * 0.86)
    symbol = render_lightning_symbol(symbol_size)
    offset = (size - symbol_size) // 2
    canvas.alpha_composite(symbol, (offset, offset))
    draw = ImageDraw.Draw(canvas)
    badge_size = round(size * 0.32)
    margin = round(size * 0.07)
    left = size - badge_size - margin
    top = size - badge_size - margin
    right = size - margin
    bottom = size - margin
    badge_color = COLORS["success"] if state == "done" else COLORS["danger"]
    draw.ellipse((left, top, right, bottom), fill=badge_color, outline=COLORS["ink"], width=max(2, size // 64))
    width = max(4, size // 32)
    if state == "done":
        draw.line(
            ((left + badge_size * 0.23, top + badge_size * 0.53),
             (left + badge_size * 0.43, top + badge_size * 0.72),
             (left + badge_size * 0.78, top + badge_size * 0.31)),
            fill=COLORS["white"],
            width=width,
            joint="curve",
        )
    elif state == "error":
        inset = round(badge_size * 0.28)
        draw.line((left + inset, top + inset, right - inset, bottom - inset), fill=COLORS["white"], width=width)
        draw.line((right - inset, top + inset, left + inset, bottom - inset), fill=COLORS["white"], width=width)
    else:
        raise ValueError(f"Unsupported notification state: {state}")
    return canvas


def draw_tray_indicator(
    draw: ImageDraw.ImageDraw,
    size: int,
    state: str,
    color: tuple[int, int, int, int],
) -> None:
    indicator_size = max(3, round(size * 0.22))
    left = size - indicator_size
    top = size - indicator_size
    right = size - 1
    bottom = size - 1

    if state == "downloading":
        draw.ellipse((left, top, right, bottom), fill=color)
    elif state == "paused":
        bar_width = max(1, round(size * 0.07))
        gap = max(1, round(size * 0.05))
        center = round((left + right) / 2)
        draw.rectangle((center - gap - bar_width, top, center - gap, bottom), fill=color)
        draw.rectangle((center + gap, top, center + gap + bar_width, bottom), fill=color)
    elif state == "error":
        width = max(1, round(size * 0.08))
        draw.line((left, top, right, bottom), fill=color, width=width)
        draw.line((right, top, left, bottom), fill=color, width=width)
    elif state == "offline":
        width = max(1, round(size * 0.07))
        draw.line((left, bottom, right, top), fill=color, width=width)


def create_windows_tray_icon(size: int, state: str = "idle") -> Image.Image:
    source = TRAY_DIR / "windows" / f"{state}.svg"
    return render(source.read_text(encoding="utf-8"), size)


def create_macos_template(size: int, state: str = "idle") -> Image.Image:
    side = size * 4
    svg = f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="24 24 208 208">
      <path d="{BOLT}" fill="black"/>
    </svg>"""
    canvas = render(svg, side)
    if state != "idle":
        draw_tray_indicator(ImageDraw.Draw(canvas), side, state, (0, 0, 0, 255))
    return canvas.resize((size, size), Image.Resampling.LANCZOS)


def save_ico(images: list[Image.Image], path: Path) -> None:
    """Encode a standards-compliant multi-resolution Windows icon with Pillow."""
    largest = max(images, key=lambda image: image.width)
    sizes = [image.size for image in images]
    path.parent.mkdir(parents=True, exist_ok=True)
    largest.save(path, format="ICO", sizes=sizes)


def save_tray_ico(images: list[Image.Image], path: Path) -> None:
    """Keep independently rendered small tray frames in their ICO container."""
    png_frames: list[bytes] = []
    for image in images:
        output = io.BytesIO()
        image.save(output, format="PNG", optimize=True)
        png_frames.append(output.getvalue())

    offset = 6 + 16 * len(images)
    directory = bytearray(struct.pack("<HHH", 0, 1, len(images)))
    for image, png_data in zip(images, png_frames):
        width, height = image.size
        directory.extend(
            struct.pack(
                "<BBBBHHII",
                width,
                height,
                0,
                0,
                1,
                32,
                len(png_data),
                offset,
            ),
        )
        offset += len(png_data)

    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(bytes(directory) + b"".join(png_frames))


def build_tray_icons() -> None:
    for state in TRAY_STATES:
        basename = MACOS_TRAY_NAMES[state]
        for size in MACOS_TRAY_SIZES:
            suffix = "" if size == 18 else f"-{size}"
            save_png(create_macos_template(size, state), TRAY_DIR / f"{basename}{suffix}.png")
            save_png(
                create_macos_template(size * 2, state),
                TRAY_DIR / f"{basename}{suffix}@2x.png",
            )

        frames = [create_windows_tray_icon(size, state) for size in WINDOWS_TRAY_SIZES]
        save_tray_ico(frames, TRAY_DIR / WINDOWS_TRAY_NAMES[state])


def save_png(image: Image.Image, path: Path, size: int | None = None) -> None:
    output = image if size is None else image.resize((size, size), Image.Resampling.LANCZOS)
    path.parent.mkdir(parents=True, exist_ok=True)
    output.save(path)


def create_macos_icon(size: int = APP_ICON_SIZE) -> Image.Image:
    # Center the 252-unit tile in a 312-unit Dock canvas (~81% visible).
    svg = ET.fromstring(symbol_svg(tile=True))
    svg.set("viewBox", "-28 -28 312 312")
    return render(ET.tostring(svg, encoding="unicode"), size)


def build_iconset() -> None:
    ICONSET_DIR.mkdir(parents=True, exist_ok=True)
    for filename, size in ICONSET_SPECS:
        save_png(create_macos_icon(size), ICONSET_DIR / filename)


def build_icns() -> None:
    """Encode the macOS icon with Pillow's system-compatible ICNS writer."""
    create_macos_icon().save(MACOS_DIR / "app-icon.icns", format="ICNS")


def build_app_icons() -> None:
    app_icon = create_app_icon()
    save_png(app_icon, APP_ICON_MASTER_PATH)
    save_png(app_icon, APP_DIR / "app-icon.png")
    save_ico([create_app_icon(size) for size in ICO_SIZES], APP_DIR / "app-icon.ico")
    save_png(create_app_icon(512), APP_DIR / "app-icon-512.png")
    save_png(create_app_icon(256), APP_DIR / "app-icon-256.png")
    build_website_icons()

    build_iconset()
    build_icns()


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate Thunder brand icons")
    parser.add_argument(
        "--app-only",
        action="store_true",
        help="regenerate app, platform, and website launcher icons only",
    )
    args = parser.parse_args()
    build_app_icons()
    if args.app_only:
        return

    build_vectors()
    for name in ("video", "open-folder", "settings", "logout"):
        save_png(create_menu_icon(name), MENU_DIR / f"{name}.png")
    save_png(create_notification_icon("done"), NOTIFICATIONS_DIR / "info-done.png")
    save_png(create_notification_icon("error"), NOTIFICATIONS_DIR / "info-error.png")

    build_tray_icons()


if __name__ == "__main__":
    main()
