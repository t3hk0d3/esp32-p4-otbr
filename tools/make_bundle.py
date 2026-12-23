#!/usr/bin/env python3
"""Build or inspect an OTBR OTA bundle (spec 5.6, R14: web image and P4 app image only).

Bundle = header | web image (trailing 0xFF trimmed) | P4 app image
header = magic u32 | format_version u16 | reserved u16 | web_len u32 | web_sha256[32]   (44 bytes, little-endian)

--inspect also prints the board descriptor of the app image (spec 3.4, p4/components/board_desc/include/board_desc.h):
magic u32 "OTBD" | format u16 | reserved u16 | board_id[32] | radio_chip[16] at 0x120 of the app image. An app image
without it is a release from before the descriptor: board_id and radio_chip print as unknown.
"""

import argparse
import hashlib
import struct
import sys
from pathlib import Path

MAGIC = 0x4242544F  # "OTBB"
FORMAT_VERSION = 1
HEADER = struct.Struct("<IHHI32s")
BOARD_DESC_MAGIC = 0x4442544F  # "OTBD"
BOARD_DESC_OFFSET = 0x120
BOARD_DESC = struct.Struct("<IHH32s16s")


def board_descriptor(app):
    """(board_id, radio_chip) of an app image; ("unknown", "unknown") without a descriptor."""
    if len(app) < BOARD_DESC_OFFSET + BOARD_DESC.size:
        return "unknown", "unknown"
    magic, fmt, _reserved, board_id, radio_chip = BOARD_DESC.unpack_from(
        app, BOARD_DESC_OFFSET
    )
    if magic != BOARD_DESC_MAGIC or fmt < 1:
        return "unknown", "unknown"
    return (
        board_id.split(b"\0", 1)[0].decode(errors="replace"),
        radio_chip.split(b"\0", 1)[0].decode(errors="replace"),
    )


def build(web_path, app_path, out_path):
    web = Path(web_path).read_bytes().rstrip(b"\xff")
    app = Path(app_path).read_bytes()
    if not web:
        print("make_bundle: the web image is empty (all 0xFF)", file=sys.stderr)
        return 1
    if not app:
        print("make_bundle: the app image is empty", file=sys.stderr)
        return 1
    header = HEADER.pack(
        MAGIC, FORMAT_VERSION, 0, len(web), hashlib.sha256(web).digest()
    )
    Path(out_path).write_bytes(header + web + app)
    return 0


def inspect(bundle_path):
    data = Path(bundle_path).read_bytes()
    if len(data) < HEADER.size:
        print("make_bundle: shorter than the 44-byte header", file=sys.stderr)
        return 1
    magic, version, reserved, web_len, sha = HEADER.unpack_from(data)
    if magic != MAGIC or version != FORMAT_VERSION:
        print(
            f"make_bundle: not a bundle (magic 0x{magic:08x}, format_version {version})",
            file=sys.stderr,
        )
        return 1
    app_len = len(data) - HEADER.size - web_len
    if app_len <= 0:
        print(
            "make_bundle: truncated bundle (no app image after the web image)",
            file=sys.stderr,
        )
        return 1
    web_ok = hashlib.sha256(data[HEADER.size : HEADER.size + web_len]).digest() == sha
    board_id, radio_chip = board_descriptor(data[HEADER.size + web_len :])
    print(f"magic: 0x{magic:08x}")
    print(f"format_version: {version}")
    print(f"reserved: {reserved}")
    print(f"web_len: {web_len}")
    print(f"web_sha256: {sha.hex()}")
    print(f"app_len: {app_len}")
    print(f"web_sha256_matches: {'yes' if web_ok else 'no'}")
    print(f"board_id: {board_id}")
    print(f"radio_chip: {radio_chip}")
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("--web", help="web SPIFFS image, e.g. p4/build/web_0.bin")
    parser.add_argument("--app", help="P4 app image, e.g. p4/build/p4.bin")
    parser.add_argument("--out", help="bundle to write")
    parser.add_argument(
        "--inspect",
        metavar="BUNDLE",
        help="print the header fields and the app's board descriptor of a bundle",
    )
    args = parser.parse_args(argv)
    if args.inspect:
        return inspect(args.inspect)
    if not (args.web and args.app and args.out):
        parser.error("--web, --app and --out are required (or --inspect <bundle>)")
    return build(args.web, args.app, args.out)


if __name__ == "__main__":
    sys.exit(main())
