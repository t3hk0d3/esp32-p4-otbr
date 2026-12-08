#!/usr/bin/env python3
"""Writes the favicons from the project icon (docs/images/icon.svg).

Usage: tools/icons.py

One favicon.ico with a 16, 32, 48 and 64 px PNG image of the icon, written twice: into the vendored web server
component (the P4 app embeds it and serves it at /favicon.ico) and into docs/images/ (the documentation site's).
A browser takes the image that fits the tab and draws <img src="/favicon.ico"> from the largest one. The preview
server's recording (tools/docs_preview/recording.json) answers /favicon.ico for the board, so its body gets the same
bytes. Nothing is written unless every image was rendered.

The images are rendered by rsvg-convert (librsvg), which must be installed. Another librsvg version may render
other bytes, so run this only after the icon changed.
"""

import base64
import json
import struct
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
SOURCE = REPO / "docs" / "images" / "icon.svg"
SIZES = (16, 32, 48, 64)
OUTPUTS = (
    REPO / "p4" / "components" / "esp_ot_br_server" / "favicon.ico",
    REPO / "docs" / "images" / "favicon.ico",
)
RECORDING = REPO / "tools" / "docs_preview" / "recording.json"

PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
ICO_HEADER = struct.Struct("<HHH")  # reserved, type (1: icon), number of images
# width, height, palette size, reserved, planes, bits per pixel, length, offset
ICO_ENTRY = struct.Struct("<BBBBHHII")


def png_width(png: bytes) -> int:
    """The width of a square PNG of at most 256 px, read from its IHDR chunk."""
    if png[:8] != PNG_SIGNATURE or png[12:16] != b"IHDR" or len(png) < 24:
        raise ValueError("not a PNG")
    width, height = struct.unpack_from(">II", png, 16)
    if width != height or not 1 <= width <= 256:
        raise ValueError(
            f"an ICO holds square images of up to 256 px, not {width}x{height}"
        )
    return width


def pack_ico(pngs: list[bytes]) -> bytes:
    """An ICO file that holds the PNG images, in the given order."""
    if not pngs:
        raise ValueError("no images")
    offset = ICO_HEADER.size + ICO_ENTRY.size * len(pngs)
    entries = []
    for png in pngs:
        width = png_width(png) % 256  # 0 stands for 256
        entries.append(ICO_ENTRY.pack(width, width, 0, 0, 1, 32, len(png), offset))
        offset += len(png)
    return ICO_HEADER.pack(0, 1, len(pngs)) + b"".join(entries) + b"".join(pngs)


def ico_sizes(ico: bytes) -> list[int]:
    """The widths of the images of an ICO file, in directory order."""
    if len(ico) < ICO_HEADER.size or ICO_HEADER.unpack_from(ico)[:2] != (0, 1):
        raise ValueError("not an ICO")
    count = ICO_HEADER.unpack_from(ico)[2]
    if len(ico) < ICO_HEADER.size + ICO_ENTRY.size * count:
        raise ValueError("not an ICO")
    return [
        ico[ICO_HEADER.size + ICO_ENTRY.size * index] or 256 for index in range(count)
    ]


def render(svg: Path, size: int) -> bytes:
    """The SVG as a PNG of size x size pixels."""
    command = ["rsvg-convert", "-w", str(size), "-h", str(size), str(svg)]
    try:
        return subprocess.run(command, check=True, capture_output=True).stdout
    except FileNotFoundError:
        sys.exit("icons.py: rsvg-convert (librsvg) is not installed")


def main() -> None:
    ico = pack_ico([render(SOURCE, size) for size in SIZES])
    recording = json.loads(RECORDING.read_text())
    recording["/favicon.ico"]["body"] = base64.b64encode(ico).decode()
    for output in OUTPUTS:
        output.write_bytes(ico)
    # the format tools/docs_preview.py writes
    RECORDING.write_text(json.dumps(recording, indent=1, sort_keys=True) + "\n")


if __name__ == "__main__":
    main()
