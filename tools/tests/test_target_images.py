"""The built p4.bin of each target; skipped for a target that is not built (CI's no-build job)."""

import struct
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(ROOT / "tools"))
import targets

DATA = targets.load()
BOARD_DESC_OFFSET = 0x120
BOARD_DESC = struct.Struct(
    "<IHH32s16s"
)  # p4/components/board_desc/include/board_desc.h


def built(board, chip):
    info = targets.resolve(DATA, board, chip)
    image = ROOT / info["build_dir"] / "p4.bin"
    if not image.is_file():
        pytest.skip(f"{image} not built")
    return image.read_bytes()


@pytest.mark.parametrize(
    "target",
    [(t["board"], t["chip"]) for t in DATA["targets"]],
    ids=targets.pairs(DATA),
)
def test_vendor_name_is_the_board_id(target):
    board, _chip = target
    assert board.encode() + b"\0" in built(*target)


@pytest.mark.parametrize(
    "target",
    [(t["board"], t["chip"]) for t in DATA["targets"]],
    ids=targets.pairs(DATA),
)
def test_app_image_carries_the_descriptor_at_0x120(target):
    info = targets.resolve(DATA, *target)
    magic, fmt, _reserved, board_id, radio_chip = BOARD_DESC.unpack_from(
        built(*target), BOARD_DESC_OFFSET
    )
    assert magic == 0x4442544F
    assert fmt == 1
    assert board_id.rstrip(b"\0") == info["board_id"].encode()
    assert radio_chip.rstrip(b"\0") == info["radio_chip"].encode()
