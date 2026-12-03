"""common/radio_board flash constants agree with partitions_radio.csv (ROM recovery derives its regions from them)."""

import csv
import re
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent.parent
HEADER = ROOT / "common/radio_board/radio_board.h"
TABLE = ROOT / "common/radio_board/partitions_radio.csv"


def constants():
    return {
        name: int(value, 16)
        for name, value in re.findall(
            r"#define\s+(RADIO_FLASH_\w+)\s+(0x[0-9a-fA-F]+)", HEADER.read_text()
        )
    }


def bootloader_offset(chip_header):
    return int(
        re.search(
            r"#define\s+RADIO_FLASH_BOOTLOADER_OFFSET\s+(0x[0-9a-fA-F]+)",
            (ROOT / "common/radio_board" / chip_header).read_text(),
        ).group(1),
        16,
    )


def partitions():
    rows = csv.reader(
        line for line in TABLE.read_text().splitlines() if not line.startswith("#")
    )
    return {r[0].strip(): (int(r[3], 16), int(r[4], 16)) for r in rows if len(r) >= 5}


def test_otadata_region_matches_the_partition_table():
    assert partitions()["otadata"] == (
        constants()["RADIO_FLASH_OTADATA_OFFSET"],
        constants()["RADIO_FLASH_OTADATA_SIZE"],
    )


def test_test_region_matches_the_partition_table():
    assert partitions()["test"] == (
        constants()["RADIO_FLASH_TEST_OFFSET"],
        constants()["RADIO_FLASH_TEST_SIZE"],
    )


def test_nvs_and_ota_0_offsets_match_the_partition_table():
    assert partitions()["nvs"][0] == constants()["RADIO_FLASH_NVS_OFFSET"]
    assert partitions()["ota_0"][0] == constants()["RADIO_FLASH_OTA0_OFFSET"]


# ROM bootloader offsets (ESP-IDF components/bootloader/Kconfig.projbuild: CONFIG_BOOTLOADER_OFFSET_IN_FLASH is 0x0 on the
# C6 and 0x2000 on the C5, unlike the 0x1000 of older chips). The partition table offset is stated in
# radio_updater/sdkconfig.defaults. No build artifact is read, so the test needs no prior build.
BOOTLOADER_OFFSETS = {"radio_esp32c6.h": 0x0, "radio_esp32c5.h": 0x2000}


@pytest.mark.parametrize("chip_header", BOOTLOADER_OFFSETS)
def test_bootloader_offset_is_the_chips_rom_constant(chip_header):
    assert bootloader_offset(chip_header) == BOOTLOADER_OFFSETS[chip_header]


def test_partition_table_offset_matches_the_updater_defaults():
    defaults = (ROOT / "radio_updater/sdkconfig.defaults").read_text()
    table = int(
        re.search(
            r"^CONFIG_PARTITION_TABLE_OFFSET=(0x[0-9a-fA-F]+)", defaults, re.MULTILINE
        ).group(1),
        16,
    )
    assert constants()["RADIO_FLASH_PTABLE_OFFSET"] == table


# ESP-IDF's bootloader size check (bootloader/CMakeLists.txt) fails a build whose bootloader does not fit before the
# partition table; 0x6000 is the room the C5 updater's bootloader is built for (spec 3.7).
BOOTLOADER_ROOM_MIN = 0x6000
RADIO_CHIPS = {"radio_esp32c6.h": "esp32c6", "radio_esp32c5.h": "esp32c5"}


@pytest.mark.parametrize("chip_header", RADIO_CHIPS)
def test_bootloader_ends_below_the_partition_table_with_room_for_it(chip_header):
    room = constants()["RADIO_FLASH_PTABLE_OFFSET"] - bootloader_offset(chip_header)
    assert room >= BOOTLOADER_ROOM_MIN


@pytest.mark.parametrize("chip_header", RADIO_CHIPS)
def test_radio_build_reports_the_bootloader_offset_of_the_chip(chip_header):
    """targets.py radio-build, which package_release.sh and make radio-flash-base use, gives the offset the header has."""
    out = subprocess.run(
        [
            sys.executable,
            str(ROOT / "tools" / "targets.py"),
            "radio-build",
            "radio_updater",
            RADIO_CHIPS[chip_header],
        ],
        check=True,
        capture_output=True,
        text=True,
    ).stdout
    info = dict(line.split("=", 1) for line in out.splitlines())
    assert int(info["bootloader_offset"], 16) == bootloader_offset(chip_header)
