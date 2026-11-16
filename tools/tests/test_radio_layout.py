"""common/radio_board flash constants agree with partitions_radio.csv (ROM recovery derives its regions from them)."""

import csv
import re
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
