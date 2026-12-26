#!/usr/bin/env python3
"""Stage the web UI for the SPIFFS image: every .html, .css, .js, .svg and .txt file is stored gzipped as <name>.gz.

The web server sends <path>.gz with Content-Encoding: gzip when it exists, so the image holds about a third of the
source bytes. Other files are copied as they are. The output is deterministic (no timestamps or names in the gzip
headers), so an unchanged web UI gives the same image.

Each --add tree is merged into the output at its own relative paths (p4/web/dist holds ui/...); a path in two trees is
an error.

Usage: pack_web.py <web UI dir> <output dir> [--add <dir>]...
"""

import gzip
import shutil
import sys
from pathlib import Path

COMPRESSED = {".html", ".css", ".js", ".svg", ".txt"}
# CONFIG_SPIFFS_OBJ_NAME_LEN (ESP-IDF default 32) counts the leading "/" and the terminating NUL.
SPIFFS_OBJ_NAME_LEN = 32


def packed_name(rel):
    return rel.with_name(rel.name + ".gz") if rel.suffix in COMPRESSED else rel


def pack(src, out, extra=()):
    """Write the staged trees of `src` and `extra` to `out` (replaced). Returns {packed relative path: size}."""
    out = Path(out)
    if out.exists():
        shutil.rmtree(out)
    sizes = {}
    for root in (Path(src), *map(Path, extra)):
        for path in sorted(p for p in root.rglob("*") if p.is_file()):
            rel = packed_name(path.relative_to(root))
            name = "/" + rel.as_posix()
            if len(name) >= SPIFFS_OBJ_NAME_LEN:
                raise SystemExit(
                    f"pack_web: {name} is longer than SPIFFS allows ({SPIFFS_OBJ_NAME_LEN - 1} bytes)"
                )
            if rel.as_posix() in sizes:
                raise SystemExit(f"pack_web: {rel.as_posix()} is in more than one tree")
            data = path.read_bytes()
            if rel != path.relative_to(root):
                data = gzip.compress(data, compresslevel=9, mtime=0)
            target = out / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
            sizes[rel.as_posix()] = len(data)
    return sizes


def main(argv):
    args = argv[1:]
    extra = []
    while "--add" in args:
        i = args.index("--add")
        if i + 1 >= len(args):
            raise SystemExit(__doc__.strip().splitlines()[-1])
        extra.append(args[i + 1])
        del args[i : i + 2]
    if len(args) != 2:
        raise SystemExit(__doc__.strip().splitlines()[-1])
    pack(args[0], args[1], extra)


if __name__ == "__main__":
    main(sys.argv)
