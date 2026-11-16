"""tools/targets.py: the registry of firmware targets (board_id x chip_id) and the files each one builds from."""

import json
import subprocess
import sys
from pathlib import Path

import pytest

TOOL = Path(__file__).resolve().parent.parent / "targets.py"
REGISTRY = {
    "default": {"board": "B1", "chip": "C1"},
    "radios": {"r6": {"short": "6", "name": "Radio six"}},
    "boards": {
        "B1": {
            "name": "Board one",
            "flash_mb": 32,
            "radio_chip": "r6",
            "usb_full_speed": False,
        },
        "B2": {
            "name": "Board two",
            "flash_mb": 16,
            "radio_chip": "r6",
            "usb_full_speed": True,
        },
    },
    "chips": {
        "C1": {"name": "Chip one", "min_rev": 0, "max_rev": 199},
        "C2": {"name": "Chip two", "min_rev": 301, "max_rev": 399},
    },
    "targets": [
        {"board": "B1", "chip": "C1"},
        {"board": "B1", "chip": "C2"},
        {"board": "B2", "chip": "C2"},
    ],
}


def write_registry(tmp_path, data):
    """targets.json plus a boards/<id>.defaults overlay with the flash size each board states."""
    boards = tmp_path / "boards"
    boards.mkdir(exist_ok=True)
    for ident, board in data["boards"].items():
        (boards / f"{ident}.defaults").write_text(
            f"CONFIG_ESPTOOLPY_FLASHSIZE_{board['flash_mb']}MB=y\n"
        )
    path = tmp_path / "targets.json"
    path.write_text(json.dumps(data))
    return path


def import_targets():
    sys.path.insert(0, str(TOOL.parent))
    try:
        import targets
    finally:
        sys.path.pop(0)
    return targets


@pytest.fixture
def registry(tmp_path):
    return write_registry(tmp_path, REGISTRY)


def run(registry, *args):
    return subprocess.run(
        [sys.executable, str(TOOL), "--registry", str(registry), *args],
        check=False,
        capture_output=True,
        text=True,
    )


def resolve(registry, *ids):
    result = run(registry, "resolve", *ids)
    assert result.returncode == 0, result.stderr
    return dict(line.split("=", 1) for line in result.stdout.splitlines())


def test_default_target_builds_into_p4_build(registry):
    info = resolve(registry, "B1", "C1")
    assert info["build_dir"] == "p4/build"
    assert info["sdkconfig"] == "p4/sdkconfig"


def test_resolve_without_ids_is_the_default_target(registry):
    assert resolve(registry) == resolve(registry, "B1", "C1")


def test_another_target_builds_into_its_own_dir_and_sdkconfig(registry):
    info = resolve(registry, "B2", "C2")
    assert info["build_dir"] == "p4/build_B2_C2"
    assert info["sdkconfig"] == "p4/sdkconfig_B2_C2"


@pytest.mark.parametrize("ids", [("B1", "C1"), ("B2", "C2")])
def test_defaults_are_common_then_board_then_chip(registry, ids):
    board, chip = ids
    info = resolve(registry, board, chip)
    assert info["defaults"].split(";") == [
        "p4/sdkconfig.defaults",
        f"p4/targets/boards/{board}.defaults",
        f"p4/targets/chips/{chip}.defaults",
    ]
    assert info["board_id"] == board
    assert info["chip_id"] == chip


@pytest.mark.parametrize("ids", [("NOPE", "C1"), ("B1", "NOPE")])
def test_unknown_id_exits_2_listing_the_known_ids(registry, ids):
    result = run(registry, "resolve", *ids)
    assert result.returncode == 2
    for known in ("B1", "B2", "C1", "C2"):
        assert known in result.stderr


def test_known_ids_that_are_not_a_listed_pair_exit_2_listing_the_targets(
    registry,
):
    result = run(registry, "resolve", "B2", "C1")
    assert result.returncode == 2
    for pair in ("B1/C1", "B1/C2", "B2/C2"):
        assert pair in result.stderr


def test_list_prints_every_target(registry):
    result = run(registry, "list")
    assert result.returncode == 0
    assert result.stdout.split() == ["B1/C1", "B1/C2", "B2/C2"]


def test_load_rejects_an_id_with_an_underscore(tmp_path):
    targets = import_targets()
    bad = json.loads(json.dumps(REGISTRY))
    bad["boards"]["B_3"] = {**bad["boards"]["B1"], "name": "Bad"}
    path = write_registry(tmp_path, bad)
    with pytest.raises(ValueError, match="B_3"):
        targets.load(path)


def test_load_rejects_a_target_whose_file_name_a_board_would_refuse(tmp_path):
    targets = import_targets()
    bad = json.loads(json.dumps(REGISTRY))
    long_board = "B" * 60
    bad["boards"][long_board] = {**bad["boards"]["B1"], "name": "Long"}
    bad["targets"].append({"board": long_board, "chip": "C1"})
    path = write_registry(tmp_path, bad)
    with pytest.raises(ValueError, match="longer than 64"):
        targets.load(path)


def test_the_real_registry_is_consistent():
    result = subprocess.run(
        [sys.executable, str(TOOL), "resolve"],
        check=False,
        capture_output=True,
        text=True,
    )
    assert result.returncode == 0, result.stderr
    assert "build_dir=p4/build\n" in result.stdout


def real_registry():
    return json.loads(
        (TOOL.parent.parent / "p4" / "targets" / "targets.json").read_text()
    )


def test_real_registry_lists_the_radio_boards_with_both_chips():
    pairs = {(t["board"], t["chip"]) for t in real_registry()["targets"]}
    for board in ("ESP32-P4-WIFI6-DEV-KIT", "ESP32-P4-Module-DEV-KIT", "ESP32-P4-NANO"):
        assert (board, "ESP32-P4-rev1.3") in pairs
        assert (board, "ESP32-P4-rev3.0") in pairs


def test_every_board_has_flash_mb_radio_chip_and_usb_speed():
    data = real_registry()
    for ident, board in data["boards"].items():
        assert isinstance(board["flash_mb"], int), ident
        assert board["radio_chip"] in data["radios"], ident
        assert isinstance(board["usb_full_speed"], bool), ident
    assert data["radios"]["esp32c6"] == {"short": "c6", "name": "ESP32-C6"}


def test_board_without_flash_mb_exits_2_naming_it(tmp_path):
    bad = json.loads(json.dumps(REGISTRY))
    del bad["boards"]["B2"]["flash_mb"]
    (tmp_path / "boards").mkdir()
    (tmp_path / "boards" / "B1.defaults").write_text(
        "CONFIG_ESPTOOLPY_FLASHSIZE_32MB=y\n"
    )
    (tmp_path / "boards" / "B2.defaults").write_text(
        "CONFIG_ESPTOOLPY_FLASHSIZE_16MB=y\n"
    )
    path = tmp_path / "targets.json"
    path.write_text(json.dumps(bad))
    result = run(path, "list")
    assert result.returncode == 2
    assert "B2" in result.stderr
    assert "flash_mb" in result.stderr


def test_radio_chip_not_in_radios_exits_2_naming_board_and_value(tmp_path):
    bad = json.loads(json.dumps(REGISTRY))
    bad["boards"]["B2"]["radio_chip"] = "nope"
    result = run(write_registry(tmp_path, bad), "list")
    assert result.returncode == 2
    assert "B2" in result.stderr
    assert "nope" in result.stderr


def test_overlay_without_flash_size_exits_2_naming_it(tmp_path):
    path = write_registry(tmp_path, REGISTRY)
    (tmp_path / "boards" / "B2.defaults").write_text("# nothing\n")
    result = run(path, "list")
    assert result.returncode == 2
    assert "B2.defaults" in result.stderr


def test_overlay_flash_size_disagreeing_with_flash_mb_exits_2(tmp_path):
    path = write_registry(tmp_path, REGISTRY)
    (tmp_path / "boards" / "B2.defaults").write_text(
        "CONFIG_ESPTOOLPY_FLASHSIZE_32MB=y\n"
    )
    result = run(path, "list")
    assert result.returncode == 2
    assert "B2" in result.stderr
    assert "32" in result.stderr
    assert "flash_mb" in result.stderr


def test_resolve_prints_the_board_facts():
    result = subprocess.run(
        [
            sys.executable,
            str(TOOL),
            "resolve",
            "ESP32-P4-WIFI6-DEV-KIT",
            "ESP32-P4-rev3.0",
        ],
        check=False,
        capture_output=True,
        text=True,
    )
    assert result.returncode == 0, result.stderr
    info = dict(line.split("=", 1) for line in result.stdout.splitlines())
    assert info["build_dir"] == "p4/build_ESP32-P4-WIFI6-DEV-KIT_ESP32-P4-rev3.0"
    assert info["defaults"].split(";") == [
        "p4/sdkconfig.defaults",
        "p4/targets/boards/ESP32-P4-WIFI6-DEV-KIT.defaults",
        "p4/targets/chips/ESP32-P4-rev3.0.defaults",
    ]
    assert info["radio_chip"] == "esp32c6"
    assert info["flash_mb"] == "16"
    assert info["usb_full_speed"] == "1"


def run_real(*args):
    return subprocess.run(
        [sys.executable, str(TOOL), *args],
        check=False,
        capture_output=True,
        text=True,
    )


def key_values(stdout):
    return dict(line.split("=", 1) for line in stdout.splitlines())


def test_real_registry_lists_the_nano_db_with_rev3_only_and_esp32c5():
    data = real_registry()
    chips = [
        t["chip"] for t in data["targets"] if t["board"] == "ESP32-P4-NANO-WIFI6-DB"
    ]
    assert chips == ["ESP32-P4-rev3.0"]
    board = data["boards"]["ESP32-P4-NANO-WIFI6-DB"]
    assert board["radio_chip"] == "esp32c5"
    assert board["flash_mb"] == 16
    assert board["usb_full_speed"] is False
    assert data["radios"]["esp32c5"] == {"short": "c5", "name": "ESP32-C5"}


def test_nano_db_with_rev3_resolves_radio_chip_esp32c5():
    result = run_real("resolve", "ESP32-P4-NANO-WIFI6-DB", "ESP32-P4-rev3.0")
    assert result.returncode == 0, result.stderr
    info = key_values(result.stdout)
    assert info["radio_chip"] == "esp32c5"
    assert info["build_dir"] == "p4/build_ESP32-P4-NANO-WIFI6-DB_ESP32-P4-rev3.0"


def test_nano_db_with_rev1_3_exits_2_not_a_listed_pair():
    result = run_real("resolve", "ESP32-P4-NANO-WIFI6-DB", "ESP32-P4-rev1.3")
    assert result.returncode == 2
    assert "is not a target" in result.stderr


def test_radio_build_esp32c6_uses_the_project_build_and_sdkconfig():
    result = run_real("radio-build", "radio_rcp", "esp32c6")
    assert result.returncode == 0, result.stderr
    info = key_values(result.stdout)
    assert info["build_dir"] == "radio_rcp/build"
    assert info["sdkconfig"] == "radio_rcp/sdkconfig"
    assert info["short"] == "c6"
    assert info["bootloader_offset"] == "0x0"
    assert info["image_chip_id"] == "0x000D"


def test_radio_build_esp32c5_uses_its_own_build_dir_and_sdkconfig():
    result = run_real("radio-build", "radio_updater", "esp32c5")
    assert result.returncode == 0, result.stderr
    info = key_values(result.stdout)
    assert info["build_dir"] == "radio_updater/build_esp32c5"
    assert info["sdkconfig"] == "radio_updater/sdkconfig_esp32c5"
    assert info["short"] == "c5"
    assert info["bootloader_offset"] == "0x2000"
    assert info["image_chip_id"] == "0x0017"


@pytest.mark.parametrize(
    "chip, sdkconfig",
    [
        ("esp32c6", "radio_rcp/sdkconfig.test"),
        ("esp32c5", "radio_rcp/sdkconfig_esp32c5.test"),
    ],
)
def test_radio_build_with_test_appends_test_to_the_sdkconfig(chip, sdkconfig):
    result = run_real("radio-build", "--test", "radio_rcp", chip)
    assert result.returncode == 0, result.stderr
    info = key_values(result.stdout)
    assert info["sdkconfig"] == sdkconfig
    assert not info["build_dir"].endswith(".test")


def test_radio_build_of_an_unknown_radio_chip_exits_2_listing_the_radios():
    result = run_real("radio-build", "radio_rcp", "esp32")
    assert result.returncode == 2
    assert "esp32c6" in result.stderr
    assert "esp32c5" in result.stderr


def test_radio_chips_lists_each_radio_chip_of_a_listed_target_once(tmp_path):
    data = json.loads(json.dumps(REGISTRY))
    data["radios"]["r5"] = {"short": "5", "name": "Radio five"}
    data["radios"]["r9"] = {"short": "9", "name": "Unused radio"}
    data["boards"]["B3"] = {**data["boards"]["B2"], "radio_chip": "r5"}
    data["boards"]["B4"] = {**data["boards"]["B2"], "radio_chip": "r9"}
    data["targets"].append({"board": "B3", "chip": "C2"})
    result = run(write_registry(tmp_path, data), "radio-chips")
    assert result.returncode == 0, result.stderr
    assert result.stdout.split() == ["r6", "r5"]


def test_radio_chips_of_the_real_registry_are_esp32c6_then_esp32c5():
    result = run_real("radio-chips")
    assert result.returncode == 0, result.stderr
    assert result.stdout.split() == ["esp32c6", "esp32c5"]
