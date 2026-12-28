#!/usr/bin/env python3
"""Generate Remote Working Desktop icon family (checklist / task management motif).

Outputs:
  resources/icon.png          1024x1024 dark   (app icon, macOS Dock)
  resources/icon_inverted.png 1024x1024 light  (inverted for dark-mode fallback)
  resources/remoteworking_trayTemplate@4x.png    64x64 active tray template
  resources/remoteworking_emptyTemplate@4x.png   64x64 inactive tray template
  resources/remoteworking_trayTemplate_inverted@4x.png  64x64 inverted active
  resources/remoteworking_emptyTemplate_inverted@4x.png 64x64 inverted inactive
  build/icon.png              1024x1024 dark   (electron-builder)
  build/icon.ico              Windows ICO (16,24,32,48,96,128,256)
  build/icon.icns             macOS ICNS (16..1024)
  resources/linux_icon.png    256x256 dark     (Linux tray)
  resources/linux_icon_inverted.png 256x256 light
"""
import os
import subprocess
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

RES = Path(__file__).parent / "resources"
BUILD = Path(__file__).parent / "build"


# ── SVG definitions (no comments — rsvg-convert is picky) ──────────────

SVG_DARK = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000">
  <rect width="1000" height="1000" rx="220" fill="#0F172A"/>
  <g transform="translate(180,180)">
    <rect x="40" y="40" width="560" height="560" rx="48" fill="#1E293B"/>
    <!-- Row 1 – checked -->
    <rect x="100" y="120" width="80" height="80" rx="20" fill="#3B82F6"/>
    <path d="M120 160 L145 185 L165 140" stroke="#fff" stroke-width="14" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
    <rect x="220" y="144" width="320" height="32" rx="16" fill="#F8FAFC"/>
    <!-- Row 2 – checked -->
    <rect x="100" y="280" width="80" height="80" rx="20" fill="#3B82F6"/>
    <path d="M120 320 L145 345 L165 300" stroke="#fff" stroke-width="14" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
    <rect x="220" y="304" width="240" height="32" rx="16" fill="#94A3B8"/>
    <!-- Row 3 – active / in-progress -->
    <rect x="100" y="440" width="80" height="80" rx="20" fill="#10B981"/>
    <path d="M120 480 L145 505 L165 460" stroke="#fff" stroke-width="14" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
    <rect x="220" y="464" width="280" height="32" rx="16" fill="#64748B"/>
  </g>
</svg>"""

SVG_LIGHT = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000">
  <rect width="1000" height="1000" rx="220" fill="#FFFFFF"/>
  <g transform="translate(180,180)">
    <rect x="40" y="40" width="560" height="560" rx="48" fill="#F1F5F9" stroke="#CBD5E1" stroke-width="16"/>
    <rect x="100" y="120" width="80" height="80" rx="20" fill="#3B82F6"/>
    <path d="M120 160 L145 185 L165 140" stroke="#fff" stroke-width="14" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
    <rect x="220" y="144" width="320" height="32" rx="16" fill="#1E293B"/>
    <rect x="100" y="280" width="80" height="80" rx="20" fill="#3B82F6"/>
    <path d="M120 320 L145 345 L165 300" stroke="#fff" stroke-width="14" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
    <rect x="220" y="304" width="240" height="32" rx="16" fill="#475569"/>
    <rect x="100" y="440" width="80" height="80" rx="20" fill="#10B981"/>
    <path d="M120 480 L145 505 L165 460" stroke="#fff" stroke-width="14" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
    <rect x="220" y="464" width="280" height="32" rx="16" fill="#94A3B8"/>
  </g>
</svg>"""

SVG_TRAY_ACTIVE = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <g transform="translate(8,8)">
    <rect x="0" y="0" width="12" height="12" rx="3" fill="#000000"/>
    <path d="M3 6 L5.5 9 L10 3" stroke="#ffffff" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
    <rect x="20" y="2" width="36" height="8" rx="4" fill="#000000"/>
    <rect x="0" y="18" width="12" height="12" rx="3" fill="#000000"/>
    <path d="M3 24 L5.5 27 L10 21" stroke="#ffffff" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
    <rect x="20" y="20" width="28" height="8" rx="4" fill="#000000"/>
    <rect x="0" y="36" width="12" height="12" rx="3" fill="#000000"/>
    <path d="M3 42 L5.5 45 L10 39" stroke="#ffffff" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
    <rect x="20" y="38" width="32" height="8" rx="4" fill="#000000"/>
  </g>
</svg>"""

SVG_TRAY_INACTIVE = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <g transform="translate(8,8)">
    <rect x="0" y="0" width="12" height="12" rx="3" fill="none" stroke="#000000" stroke-width="2"/>
    <rect x="20" y="2" width="36" height="8" rx="4" fill="#000000"/>
    <rect x="0" y="18" width="12" height="12" rx="3" fill="none" stroke="#000000" stroke-width="2"/>
    <rect x="20" y="20" width="28" height="8" rx="4" fill="#000000"/>
    <rect x="0" y="36" width="12" height="12" rx="3" fill="none" stroke="#000000" stroke-width="2"/>
    <rect x="20" y="38" width="32" height="8" rx="4" fill="#000000"/>
  </g>
</svg>"""


def render_svg_to_png(svg_text, size):
    """Render an SVG string to a PNG via rsvg-convert."""
    tmp = Path("/tmp/rwd_icon.svg")
    tmp.write_text(svg_text)
    out = Path(f"/tmp/rwd_icon_{size}.png")
    subprocess.run(["rsvg-convert", "-w", str(size), "-h", str(size), "-o", str(out), str(tmp)], check=True)
    return out


def make_transparent(pil_img):
    """Convert to RGBA and set non-black pixels to transparent."""
    arr = pil_img.convert("RGBA")
    data = list(arr.getdata())
    new_data = []
    for r, g, b, a in data:
        if r < 50 and g < 50 and b < 50:
            new_data.append((r, g, b, a))
        else:
            new_data.append((0, 0, 0, 0))
    arr.putdata(new_data)
    return arr


def generate_all():
    # 1. Dark & light app icons
    for name, svg, dst in [
        ("icon.png", SVG_DARK, RES / "icon.png"),
        ("icon_inverted.png", SVG_LIGHT, RES / "icon_inverted.png"),
    ]:
        png = render_svg_to_png(svg, 1024)
        img = Image.open(png).convert("RGBA")
        img.save(dst)
        print(f"  {dst}  ({img.size})")

    # 2. Tray templates (active + inactive, with inverted variants)
    for name, svg, dst in [
        ("remoteworking_trayTemplate@4x.png", SVG_TRAY_ACTIVE, RES / "remoteworking_trayTemplate@4x.png"),
        ("remoteworking_emptyTemplate@4x.png", SVG_TRAY_INACTIVE, RES / "remoteworking_emptyTemplate@4x.png"),
        ("remoteworking_trayTemplate_inverted@4x.png", SVG_TRAY_ACTIVE, RES / "remoteworking_trayTemplate_inverted@4x.png"),
        ("remoteworking_emptyTemplate_inverted@4x.png", SVG_TRAY_INACTIVE, RES / "remoteworking_emptyTemplate_inverted@4x.png"),
    ]:
        png = render_svg_to_png(svg, 64)
        img = Image.open(png).convert("RGBA")
        if "inverted" in name:
            img = make_transparent(img)
        img.save(dst)
        print(f"  {dst}  ({img.size})")

    # 3. Copy to build/
    for f in ["icon.png", "icon_inverted.png"]:
        (BUILD / f).write_bytes((RES / f).read_bytes())
        print(f"  build/{f}")

    # 4. Linux icons (256x256)
    for name, svg, dst in [
        ("linux_icon.png", SVG_DARK, RES / "linux_icon.png"),
        ("linux_icon_inverted.png", SVG_LIGHT, RES / "linux_icon_inverted.png"),
    ]:
        png = render_svg_to_png(svg, 256)
        img = Image.open(png).convert("RGBA")
        img.save(dst)
        print(f"  {dst}  ({img.size})")

    # 5. ICNS (macOS) — start from the 1024 master and let PIL downscale to each size
    icns_sizes = [16, 32, 64, 128, 256, 512, 1024]
    icns_out = BUILD / "icon.icns"
    icns_master = Image.open(render_svg_to_png(SVG_DARK, 1024)).convert("RGBA")
    icns_master.save(icns_out, format="ICNS", sizes=[(s, s) for s in icns_sizes])
    print(f"  {icns_out}  ({', '.join(str(s) for s in icns_sizes)}px)")

    # 6. ICO (Windows) — start from the 256 master (ICO caps at 256) and let PIL downscale
    ico_sizes = [16, 24, 32, 48, 96, 128, 256]
    ico_out = BUILD / "icon.ico"
    ico_master = Image.open(render_svg_to_png(SVG_DARK, 256)).convert("RGBA")
    ico_master.save(ico_out, format="ICO", sizes=[(s, s) for s in ico_sizes])
    print(f"  {ico_out}  ({', '.join(str(s) for s in ico_sizes)}px)")

    print("\nDone.")


if __name__ == "__main__":
    generate_all()
