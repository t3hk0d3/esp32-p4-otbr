"""The built p4.bin of each target; skipped for a target that is not built (CI's no-build job)."""

import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(ROOT / "tools"))
import targets  # noqa: E402

DATA = targets.load()


def built(board, chip):
    info = targets.resolve(DATA, board, chip)
    image = ROOT / info["build_dir"] / "p4.bin"
    if not image.is_file():
        pytest.skip(f"{image} not built")
    return image.read_bytes()


@pytest.mark.parametrize(
    "target", [(t["board"], t["chip"]) for t in DATA["targets"]], ids=targets.pairs(DATA)
)
def test_vendor_name_is_the_board_id(target):
    board, _chip = target
    assert board.encode() + b"\0" in built(*target)
