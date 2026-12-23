"""tools/package_release.sh: what a release directory holds, and when packaging refuses.

Runs the script in a temporary tree with a build directory for every target in the registry, and a fake IDF_PATH.
"""

import hashlib
import json
import os
import shutil
import struct
import subprocess
import zipfile
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent.parent
BOARD = "ESP32-P4-WIFI6-POE-ETH"
DEFAULT = f"{BOARD}/ESP32-P4-rev1.3"
REV3 = f"{BOARD}/ESP32-P4-rev3.0"
VERSION = "v0.4.0-12-gabc1234"
LICENSE_FILES = (
    "LICENSE",
    "components/openthread/openthread/LICENSE",
    "components/lwip/lwip/COPYING",
    "components/mbedtls/mbedtls/LICENSE",
    "components/esp_phy/lib/LICENSE",
    "components/esp_coex/lib/LICENSE",
    "components/esp_wifi/lib/LICENSE",
)
# The web UI's bundled runtime dependencies (p4/web/node_modules) and their names in third-party-licenses.zip.
WEB_LICENSES = {
    "preact/LICENSE": "preact.txt",
    "@preact/signals/LICENSE": "preact-signals.txt",
    "preact-iso/LICENSE": "preact-iso.txt",
    "@fontsource/ibm-plex-sans/LICENSE": "ibm-plex-sans.txt",
}


def write(path, text=""):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)


def target_files(tree, pair):
    """The build dir and sdkconfig of a target, as tools/targets.py resolves them."""
    board, chip = pair.split("/")
    out = subprocess.run(
        ["python3", str(tree / "tools" / "targets.py"), "resolve", board, chip],
        check=True,
        capture_output=True,
        text=True,
    ).stdout
    values = dict(line.split("=", 1) for line in out.splitlines())
    return tree / values["build_dir"], tree / values["sdkconfig"]


RADIOS = {"esp32c6": "c6", "esp32c5": "c5"}
IMAGE_CHIP_IDS = {
    "esp32c6": 0x000D,
    "esp32c5": 0x0017,
}  # RADIO_IMAGE_CHIP_ID of the facts headers


def app_image(chip_id, payload):
    """An app image with the 0xE9 magic and `chip_id` in its header (offset 12), then `payload`."""
    return b"\xe9" + bytes(11) + struct.pack("<H", chip_id) + bytes(10) + payload


def radio_image(chip, role):
    """The fake <short>_<role>.bin of a radio chip; the installer embeds the chip's updater."""
    short = RADIOS[chip]
    payload = f"{short}_{role}".encode()
    if role == "installer":
        payload += radio_image(chip, "updater")
    return app_image(IMAGE_CHIP_IDS[chip], payload)


def p4_image(pair, radio_chip):
    """The fake p4.bin of a target: it embeds the updater of its board's radio chip."""
    return f"app of {pair}".encode() + radio_image(radio_chip, "updater")


def radio_build(tree, project, chip):
    """The build dir of a radio project for a radio chip, as tools/targets.py radio-build resolves it."""
    out = subprocess.run(
        ["python3", str(tree / "tools" / "targets.py"), "radio-build", project, chip],
        check=True,
        capture_output=True,
        text=True,
    ).stdout
    return tree / dict(line.split("=", 1) for line in out.splitlines())["build_dir"]


def fake_p4_build(tree, pair, min_rev, max_rev, radio_chip):
    build, sdkconfig = target_files(tree, pair)
    write(build / "project_description.json", json.dumps({"project_version": VERSION}))
    write(build / "CMakeCache.txt", "OTBR_TEST_BUILD:BOOL=0\n")
    write(
        build / "flash_args",
        "--flash-mode dio --flash-freq 40m --flash-size 32MB\n"
        "0x2000 bootloader/bootloader.bin\n"
        "0x100000 p4.bin\n"
        "0x1100000 web_0.bin\n",
    )
    write(build / "bootloader" / "bootloader.bin", f"bootloader of {pair}")
    (build / "p4.bin").write_bytes(p4_image(pair, radio_chip))
    write(build / "web_0.bin", f"web of {pair}")
    write(
        sdkconfig,
        f"CONFIG_ESP32P4_REV_MIN_FULL={min_rev}\nCONFIG_ESP32P4_REV_MAX_FULL={max_rev}\n",
    )


@pytest.fixture
def tree(tmp_path):
    tools = tmp_path / "tools"
    tools.mkdir()
    for name in ("package_release.sh", "targets.py", "make_bundle.py"):
        shutil.copy(ROOT / "tools" / name, tools / name)
    shutil.copytree(ROOT / "p4" / "targets", tmp_path / "p4" / "targets")
    registry = json.loads((tmp_path / "p4" / "targets" / "targets.json").read_text())
    for target in registry["targets"]:
        chip = registry["chips"][target["chip"]]
        fake_p4_build(
            tmp_path,
            f"{target['board']}/{target['chip']}",
            chip["min_rev"],
            chip["max_rev"],
            registry["boards"][target["board"]]["radio_chip"],
        )
    (tmp_path / "common" / "radio_board").mkdir(parents=True)
    for header in (ROOT / "common" / "radio_board").glob("radio_esp32*.h"):
        shutil.copy(header, tmp_path / "common" / "radio_board" / header.name)
    for chip, short in RADIOS.items():
        for role in ("rcp", "installer", "updater"):
            build = radio_build(tmp_path, f"radio_{role}", chip)
            write(
                build / "project_description.json",
                json.dumps({"project_version": f"{short}-{role}-1"}),
            )
            write(build / "CMakeCache.txt", "OTBR_TEST_BUILD:BOOL=0\n")
            (build / f"{short}_{role}.bin").write_bytes(radio_image(chip, role))
        updater = radio_build(tmp_path, "radio_updater", chip)
        write(updater / "flash_args", "--flash-mode dio\n")
        write(updater / "bootloader" / "bootloader.bin", f"{short} bootloader")
        write(updater / "partition_table" / "partition-table.bin")
    write(
        tmp_path / "common" / "radio_board" / "partitions_radio.csv",
        "test, app, test, 0x110000, 1M\n",
    )
    for name in ("LICENSE", "NOTICE"):
        write(tmp_path / name, name)
    write(tmp_path / "p4" / "components" / "esp_ot_br_server" / "LICENSE")
    write(tmp_path / "p4" / "components" / "zigbee" / "ziggurat" / "LICENSE.md")
    write(tmp_path / "p4" / "managed_components" / "espressif__fake" / "LICENSE")
    for name in WEB_LICENSES:
        write(tmp_path / "p4" / "web" / "node_modules" / name, f"licence of {name}")
    idf = tmp_path / "idf"
    for name in LICENSE_FILES:
        write(idf / name)
    return tmp_path


def run(tree, out=None, **env):
    out = out or tree / "dist"
    result = subprocess.run(
        [str(tree / "tools" / "package_release.sh"), str(out)],
        check=False,
        capture_output=True,
        text=True,
        env={**os.environ, "IDF_PATH": str(tree / "idf"), **env},
    )
    return result, out


def build_dir(tree, pair):
    return target_files(tree, pair)[0]


def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def zip_names(path):
    with zipfile.ZipFile(path) as archive:
        return set(archive.namelist())


def test_with_every_target_built_it_writes_the_bundle_and_zip_of_each_target(tree):
    result, out = run(tree)
    assert result.returncode == 0, result.stderr
    for pair in (DEFAULT, REV3):
        name = pair.replace("/", "_")
        assert (out / f"{name}.ota").is_file()
        assert {"flash_args", "p4.bin", "web_0.bin"} <= zip_names(
            out / f"full_{name}.zip"
        )


def test_each_target_zip_and_bundle_come_from_its_own_build(tree):
    result, out = run(tree)
    assert result.returncode == 0, result.stderr
    name = REV3.replace("/", "_")
    with zipfile.ZipFile(out / f"full_{name}.zip") as archive:
        assert archive.read("p4.bin") == p4_image(REV3, "esp32c6")
    assert f"app of {REV3}".encode() in (out / f"{name}.ota").read_bytes()


def test_it_writes_the_plain_names_as_copies_of_the_default_target(tree):
    result, out = run(tree)
    assert result.returncode == 0, result.stderr
    name = DEFAULT.replace("/", "_")
    assert (out / "otbr.bundle").read_bytes() == (out / f"{name}.ota").read_bytes()
    assert (out / "p4-flash.zip").read_bytes() == (
        out / f"full_{name}.zip"
    ).read_bytes()


def test_it_lists_every_file_in_sha256sums(tree):
    result, out = run(tree)
    assert result.returncode == 0, result.stderr
    listed = {
        line.split()[1]: line.split()[0]
        for line in (out / "SHA256SUMS").read_text().splitlines()
    }
    for pair in (DEFAULT, REV3):
        name = pair.replace("/", "_")
        for file in (f"{name}.ota", f"full_{name}.zip"):
            assert listed[file] == sha256(out / file)
    assert {"otbr.bundle", "p4-flash.zip", "versions.txt"} <= set(listed)


def test_it_writes_one_p4_app_line_to_versions_txt(tree):
    result, out = run(tree)
    assert result.returncode == 0, result.stderr
    lines = (out / "versions.txt").read_text().splitlines()
    assert [line for line in lines if line.startswith("p4 app:")] == [
        f"p4 app:      {VERSION}"
    ]


def test_third_party_licenses_zip_has_the_web_uis_bundled_dependencies(tree):
    result, out = run(tree)
    assert result.returncode == 0, result.stderr
    with zipfile.ZipFile(out / "third-party-licenses.zip") as archive:
        for source, name in WEB_LICENSES.items():
            assert archive.read(name).decode() == f"licence of {source}"


@pytest.mark.parametrize("missing", list(WEB_LICENSES))
def test_a_missing_web_dependency_licence_exits_1_naming_it_and_writes_nothing(
    tree, missing
):
    (tree / "p4" / "web" / "node_modules" / missing).unlink()
    result, out = run(tree)
    assert result.returncode == 1
    assert f"p4/web/node_modules/{missing}" in result.stderr
    assert "make web-install" in result.stderr
    assert not out.exists()


def test_a_missing_build_dir_exits_1_saying_to_run_make_build_release(tree):
    shutil.rmtree(build_dir(tree, REV3))
    result, out = run(tree)
    assert result.returncode == 1
    assert "make build-release" in result.stderr
    assert REV3 in result.stderr
    assert not out.exists()


def test_a_test_build_exits_1_and_writes_nothing(tree):
    cache = build_dir(tree, REV3) / "CMakeCache.txt"
    cache.write_text("OTBR_TEST_BUILD:BOOL=1\n")
    result, out = run(tree)
    assert result.returncode == 1
    assert "--test build" in result.stderr
    assert not out.exists()


def test_different_versions_between_targets_exit_1_naming_them(tree):
    write(
        build_dir(tree, REV3) / "project_description.json",
        json.dumps({"project_version": "v0.4.0-9-gdef5678"}),
    )
    result, out = run(tree)
    assert result.returncode == 1
    assert VERSION in result.stderr
    assert "v0.4.0-9-gdef5678" in result.stderr
    assert REV3 in result.stderr
    assert not out.exists()


@pytest.mark.parametrize("key", ["MIN", "MAX"])
def test_a_sdkconfig_revision_range_that_differs_from_the_registry_exits_1_naming_the_target(
    tree, key
):
    _, sdkconfig = target_files(tree, REV3)
    text = sdkconfig.read_text()
    sdkconfig.write_text(
        "\n".join(
            f"CONFIG_ESP32P4_REV_{key}_FULL=0" if f"REV_{key}_FULL" in line else line
            for line in text.splitlines()
        )
        + "\n"
    )
    result, out = run(tree)
    assert result.returncode == 1
    assert REV3 in result.stderr
    assert not out.exists()


def test_the_c6_updater_zip_puts_the_bootloader_at_the_c6_offset(tree):
    result, out = run(tree)
    assert result.returncode == 0, result.stderr
    with zipfile.ZipFile(out / "c6-updater-flash.zip") as archive:
        flash_args = archive.read("flash_args").decode().splitlines()
    assert flash_args[1:] == [
        "0x0 bootloader.bin",
        "0x8000 partition-table.bin",
        "0x110000 c6_updater.bin",
    ]


def test_it_writes_the_radio_files_of_both_chips_with_the_c6_names_unchanged(tree):
    result, out = run(tree)
    assert result.returncode == 0, result.stderr
    for name in (
        "c6_rcp.bin",
        "c6_installer.bin",
        "c6-updater-flash.zip",
        "c5_rcp.bin",
        "c5_installer.bin",
        "c5-updater-flash.zip",
    ):
        assert (out / name).is_file(), name
    assert (out / "c5_rcp.bin").read_bytes() == radio_image("esp32c5", "rcp")
    assert (out / "c6_installer.bin").read_bytes() == radio_image(
        "esp32c6", "installer"
    )


def test_it_lists_the_radio_files_in_sha256sums(tree):
    result, out = run(tree)
    assert result.returncode == 0, result.stderr
    listed = {line.split()[1] for line in (out / "SHA256SUMS").read_text().splitlines()}
    assert {
        "c6_rcp.bin",
        "c6_installer.bin",
        "c6-updater-flash.zip",
        "c5_rcp.bin",
        "c5_installer.bin",
        "c5-updater-flash.zip",
    } <= listed


def test_the_c5_updater_zip_puts_the_bootloader_at_0x2000_and_the_c6_one_at_0x0(tree):
    result, out = run(tree)
    assert result.returncode == 0, result.stderr
    for short, offset in (("c6", "0x0"), ("c5", "0x2000")):
        with zipfile.ZipFile(out / f"{short}-updater-flash.zip") as archive:
            flash_args = archive.read("flash_args").decode().splitlines()
            chip = next(c for c, s in RADIOS.items() if s == short)
            assert archive.read(f"{short}_updater.bin") == radio_image(chip, "updater")
        assert flash_args[1:] == [
            f"{offset} bootloader.bin",
            "0x8000 partition-table.bin",
            f"0x110000 {short}_updater.bin",
        ]


def test_versions_txt_has_the_c5_lines_after_the_c6_ones_within_1024_bytes(tree):
    result, out = run(tree, RELEASE_TAG="v0.8.0")
    assert result.returncode == 0, result.stderr
    text = (out / "versions.txt").read_text()
    lines = text.splitlines()
    assert lines[1:] == [
        f"p4 app:      {VERSION}",
        "c6_rcp:      c6-rcp-1",
        "c6 base:     c6-updater-1",
        "c5_rcp:      c5-rcp-1",
        "c5 base:     c5-updater-1",
        lines[-1],
    ]
    assert lines[-1].startswith("ESP-IDF:")
    assert len(text.encode()) <= 1024


def test_a_missing_c5_build_exits_1_naming_it_and_writes_nothing(tree):
    shutil.rmtree(radio_build(tree, "radio_installer", "esp32c5"))
    result, out = run(tree)
    assert result.returncode == 1
    assert "make build-release" in result.stderr
    assert "build_esp32c5" in result.stderr
    assert not out.exists()


def test_a_radio_build_that_targets_py_cannot_resolve_fails_with_its_error(tree):
    registry = tree / "p4" / "targets" / "targets.json"
    data = json.loads(registry.read_text())
    del data["radios"]["esp32c5"]["short"]
    registry.write_text(json.dumps(data))
    result, out = run(tree)
    assert result.returncode != 0
    assert "no build" not in result.stderr
    assert "short" in result.stderr
    assert not out.exists()


@pytest.mark.parametrize("role", ["rcp", "installer", "updater"])
@pytest.mark.parametrize(
    ("chip", "other"), [("esp32c5", "esp32c6"), ("esp32c6", "esp32c5")]
)
def test_a_radio_file_with_another_chips_header_id_exits_1_naming_it_and_writes_nothing(
    tree, role, chip, other
):
    short = RADIOS[chip]
    image = radio_build(tree, f"radio_{role}", chip) / f"{short}_{role}.bin"
    image.write_bytes(app_image(IMAGE_CHIP_IDS[other], b"wrong chip"))
    result, out = run(tree)
    assert result.returncode == 1
    assert f"{short}_{role}.bin" in result.stderr
    assert chip in result.stderr
    assert not out.exists()


def test_a_radio_file_without_the_app_image_magic_exits_1_and_writes_nothing(tree):
    image = radio_build(tree, "radio_rcp", "esp32c5") / "c5_rcp.bin"
    image.write_bytes(b"not an image" + bytes(20))
    result, out = run(tree)
    assert result.returncode == 1
    assert "c5_rcp.bin" in result.stderr
    assert not out.exists()


def test_an_installer_without_its_chips_updater_exits_1_naming_it_and_writes_nothing(
    tree,
):
    image = radio_build(tree, "radio_installer", "esp32c5") / "c5_installer.bin"
    image.write_bytes(
        app_image(IMAGE_CHIP_IDS["esp32c5"], b"c5_installer")
        + radio_image("esp32c6", "updater")
    )
    result, out = run(tree)
    assert result.returncode == 1
    assert "c5_installer.bin" in result.stderr
    assert "esp32c5" in result.stderr
    assert not out.exists()


def test_a_p4_image_without_its_boards_radio_updater_exits_1_naming_the_target(tree):
    pair = "ESP32-P4-NANO-WIFI6-DB/ESP32-P4-rev3.0"
    (build_dir(tree, pair) / "p4.bin").write_bytes(p4_image(pair, "esp32c6"))
    result, out = run(tree)
    assert result.returncode == 1
    assert pair in result.stderr
    assert "esp32c5" in result.stderr
    assert not out.exists()
