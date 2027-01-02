"""The built p4.map of each target: the C library's memory functions do not come from a Rust library, which brings weak
copies of its own, and rust_core adds no other part of Rust's runtime. Skipped for an image that is not built (CI's no-build job)."""

import re
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(ROOT / "tools"))
import targets

DATA = targets.load()
MEMORY_FUNCTIONS = ("memcpy", "memmove", "memset", "memcmp")
RUST_LIBRARIES = ("librust_core.a", "libziggurat_ot.a")
INPUT = re.compile(r"\s0x[0-9a-f]+\s+0x[0-9a-f]+\s+(\S.*\S)$")
SYMBOL = re.compile(r"^\s+0x[0-9a-f]+\s+(\w+)(\s+=.*)?$")


def providers(map_text):
    """Each memory function's input file, or "linker script" for an address of the chip's ROM."""
    found, current = {}, None
    for line in map_text.splitlines():
        if match := SYMBOL.match(line):
            name, assigned = match.groups()
            if name in MEMORY_FUNCTIONS:
                found[name] = "linker script" if assigned else current
        elif match := INPUT.search(line):
            current = match.group(1)
    return found


def from_rust(map_text):
    return {
        name: path
        for name, path in providers(map_text).items()
        if any(library in path for library in RUST_LIBRARIES)
    }


MAP = """
 .text.memcpy   0x4ff0af40       0xd4 /tools/libc.a(libc_memcpy.S.o)
                0x4ff0af40                memcpy
                0x4fc00268                        memset = 0x4fc00268
 .text.memcmp.a_long_section_name
                0x4ff0af02       0x3e esp-idf/rust/librust_core.a(x.o)
                0x4ff0af02                memcmp
"""


def test_providers_reads_files_and_rom_addresses():
    assert providers(MAP) == {
        "memcpy": "/tools/libc.a(libc_memcpy.S.o)",
        "memset": "linker script",
        "memcmp": "esp-idf/rust/librust_core.a(x.o)",
    }


def test_from_rust_names_only_the_rust_library():
    assert list(from_rust(MAP)) == ["memcmp"]


@pytest.mark.parametrize(
    "target",
    [(t["board"], t["chip"]) for t in DATA["targets"]],
    ids=targets.pairs(DATA),
)
def test_memory_functions_do_not_come_from_rust(target):
    map_file = ROOT / targets.resolve(DATA, *target)["build_dir"] / "p4.map"
    if not map_file.is_file():
        pytest.skip(f"{map_file} not built")
    text = map_file.read_text(errors="replace")
    assert set(providers(text)) == set(MEMORY_FUNCTIONS)
    assert from_rust(text) == {}
    assert set(re.findall(r"librust_core\.a\(([\w]+)-", text)) == {"rust_core"}
