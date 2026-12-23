"""The built p4.bin of each target and the radio files of each radio chip; skipped for an image that is not built (CI's
no-build job)."""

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


def radio_built(project, radio_chip, role):
    info = targets.radio_build(DATA, project, radio_chip)
    image = ROOT / info["build_dir"] / f"{info['short']}_{role}.bin"
    if not image.is_file():
        pytest.skip(f"{image} not built")
    return info, image.read_bytes()


@pytest.mark.parametrize("role", ["rcp", "installer", "updater"])
@pytest.mark.parametrize("radio_chip", targets.radio_chips(DATA))
def test_radio_file_header_carries_the_chips_image_id(radio_chip, role):
    info, image = radio_built(f"radio_{role}", radio_chip, role)
    assert image[0] == 0xE9
    assert struct.unpack_from("<H", image, 12)[0] == int(info["image_chip_id"], 16)


@pytest.mark.parametrize("radio_chip", targets.radio_chips(DATA))
def test_installer_embeds_the_updater_of_its_own_chip(radio_chip):
    _, updater = radio_built("radio_updater", radio_chip, "updater")
    _, installer = radio_built("radio_installer", radio_chip, "installer")
    assert updater in installer


@pytest.mark.parametrize(
    "target",
    [(t["board"], t["chip"]) for t in DATA["targets"]],
    ids=targets.pairs(DATA),
)
def test_app_image_embeds_the_updater_of_the_boards_radio_chip(target):
    radio_chip = targets.resolve(DATA, *target)["radio_chip"]
    _, updater = radio_built("radio_updater", radio_chip, "updater")
    assert updater in built(*target)
