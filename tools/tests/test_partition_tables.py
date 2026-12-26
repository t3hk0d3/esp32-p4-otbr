"""p4/partitions*.csv: the 16 MB table keeps the 32 MB table's partitions and fits the smaller flash."""

import importlib.util
import os
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(ROOT / "tools"))
import targets

IDF_PATH = os.environ.get("IDF_PATH") or str(Path.home() / "esp" / "esp-idf-v6.1.1")
GEN = Path(IDF_PATH) / "components" / "partition_table" / "gen_esp32part.py"
CHECKED = ("nvs", "otadata", "coredump", "ota_0", "ota_1", "web_0", "web_1")
MB = 1 << 20

if not GEN.is_file():
    pytest.skip(f"{GEN} not found (set IDF_PATH)", allow_module_level=True)
spec = importlib.util.spec_from_file_location("gen_esp32part", GEN)
gen = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gen)


def parse(name):
    text = (ROOT / "p4" / name).read_text()
    table = gen.PartitionTable.from_csv(text)
    table.verify()
    return {entry.name: entry for entry in table}


def test_16mb_table_ends_within_16_mb():
    end = max(e.offset + e.size for e in parse("partitions_16mb.csv").values())
    assert end <= 16 * MB


def test_16mb_table_has_the_same_partitions_as_the_32mb_table():
    small, big = parse("partitions_16mb.csv"), parse("partitions.csv")
    for name in CHECKED:
        assert (small[name].type, small[name].subtype) == (
            big[name].type,
            big[name].subtype,
        ), name
    assert set(CHECKED) <= set(small)


def test_ota_and_web_slots_pair_up():
    parts = parse("partitions_16mb.csv")
    assert parts["ota_0"].size == parts["ota_1"].size == 6 * MB
    assert parts["web_0"].size == parts["web_1"].size == 1 * MB


@pytest.mark.parametrize("board", list(targets.load()["boards"]))
def test_every_board_selects_a_table_that_fits_its_flash(board):
    overlay = ROOT / "p4" / "targets" / "boards" / f"{board}.defaults"
    chosen = [
        line.split("=", 1)[1].strip('"')
        for line in overlay.read_text().splitlines()
        if line.startswith("CONFIG_PARTITION_TABLE_FILENAME=")
    ]
    name = (
        chosen[-1] if chosen else "partitions.csv"
    )  # sdkconfig.defaults picks partitions.csv
    end = max(e.offset + e.size for e in parse(name).values())
    assert end <= targets.load()["boards"][board]["flash_mb"] * MB
