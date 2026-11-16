#!/usr/bin/env python3
"""Publish a release's P4 images for the browser flasher on the documentation site.

Usage: tools/flash_manifest.py <dir of downloaded release files> <firmware dir> <version>
Unpacks each full_<board_id>_<chip_id>.zip of a target in the registry into <firmware dir>/<board_id>/<chip_id>/ and
writes a manifest.json there, with one part per image line of its flash_args, paths relative to the manifest. A release
from before targets has only p4-flash.zip, which is published as the default target. Writes <firmware dir>/targets.json,
the list of what was published, with each board's flash_mb and its radio chip (radio_chip, radio_name). The release's
radio images (<short>_rcp.bin, and <short>_installer.bin when it has one; c6 and c5) go to <firmware dir>/<short>/ with
<firmware dir>/radio.json: a `radios` object keyed by radio chip (esp32c6, esp32c5), each with its rcp and installer
versions from their app descriptions. The C6's rcp and installer are repeated at the top for pages that predate it.
"""

import json
import shutil
import struct
import sys
import zipfile
from pathlib import Path

import targets


def manifest(flash_args: str, version: str) -> dict:
    parts = []
    for line in flash_args.splitlines()[1:]:  # the first line holds the esptool options
        if line.strip():
            offset, image = line.split()
            parts.append({"path": image, "offset": int(offset, 0)})
    if not parts:
        raise ValueError("no images in flash_args")
    return {
        "name": "ESP32-P4 OpenThread Border Router",
        "version": version,
        "parts": parts,
    }


def found_zips(zips: Path, registry: dict) -> list:
    """(target, zip path) of each target the release carries, in registry order."""
    found = []
    for target in registry["targets"]:
        path = zips / f"full_{target['board']}_{target['chip']}.zip"
        if path.is_file():
            found.append((target, path))
    if not found and (zips / "p4-flash.zip").is_file():
        found.append((registry["default"], zips / "p4-flash.zip"))
    return found


def unpack(zip_path: Path, directory: Path, version: str) -> None:
    """Unpack one zip and write its manifest; ValueError names a missing image."""
    with zipfile.ZipFile(zip_path) as archive:
        archive.extractall(directory)
    data = manifest((directory / "flash_args").read_text(), version)
    for part in data["parts"]:
        if not (directory / part["path"]).is_file():
            raise ValueError(f"missing {part['path']} in {zip_path.name}")
    (directory / "manifest.json").write_text(json.dumps(data, indent=2) + "\n")


# esp_app_desc_t inside an app image: after the image header (24 bytes) and the first segment header (8 bytes).
APP_DESC_OFFSET = 32
APP_DESC_MAGIC = 0xABCD5432
IMAGE_MAGIC = 0xE9


def app_desc(path: Path) -> tuple:
    """(project name, version) from the app description of an ESP-IDF app image; ValueError naming a file that is none."""
    head = path.read_bytes()[: APP_DESC_OFFSET + 80]
    if (
        len(head) < APP_DESC_OFFSET + 80
        or head[0] != IMAGE_MAGIC
        or struct.unpack_from("<I", head, APP_DESC_OFFSET)[0] != APP_DESC_MAGIC
    ):
        raise ValueError(f"{path.name} is not an app image")

    def text(offset: int) -> str:
        field = head[APP_DESC_OFFSET + offset : APP_DESC_OFFSET + offset + 32]
        return field.split(b"\0", 1)[0].decode("ascii", "replace")

    return text(48), text(16)


def radio_entry(release: Path, firmware: Path, short: str) -> dict | None:
    """Copy the <short>_* images of the release to <firmware>/<short>/; the index entry, None without <short>_rcp.bin."""
    rcp = release / f"{short}_rcp.bin"
    if not rcp.is_file():
        return None
    entry = {"rcp": {"path": f"{short}/{rcp.name}", "version": app_desc(rcp)[1]}}
    installer = release / f"{short}_installer.bin"
    if installer.is_file():
        project, base = app_desc(installer)
        if project != f"{short}_installer":
            raise ValueError(f"{installer.name} is {project}, not {short}_installer")
        entry["installer"] = {"path": f"{short}/{installer.name}", "base_version": base}
    (firmware / short).mkdir(parents=True, exist_ok=True)
    shutil.copyfile(rcp, firmware / short / rcp.name)
    if installer.is_file():
        shutil.copyfile(installer, firmware / short / installer.name)
    return entry


def publish_radios(release: Path, firmware: Path, version: str, registry: dict) -> None:
    """The radio images of the release and radio.json: a `radios` object keyed by radio chip, and the C6's entry again
    at the top (rcp, installer) for pages from before the object. Nothing when the release has no <short>_rcp.bin."""
    radios = {}
    for chip, facts in registry["radios"].items():
        entry = radio_entry(release, firmware, facts["short"])
        if entry:
            radios[chip] = entry
    if not radios:
        return
    index = {"version": version, "radios": radios, **radios.get("esp32c6", {})}
    (firmware / "radio.json").write_text(json.dumps(index, indent=2) + "\n")


def publish(zips: Path, firmware: Path, version: str, registry: dict) -> None:
    found = found_zips(zips, registry)
    if not found:
        raise ValueError(f"no firmware in {zips}")
    index = []
    for target, zip_path in found:
        board, chip = target["board"], target["chip"]
        radio_chip = registry["boards"][board]["radio_chip"]
        unpack(zip_path, firmware / board / chip, version)
        index.append(
            {
                "board": board,
                "board_name": registry["boards"][board]["name"],
                "flash_mb": registry["boards"][board]["flash_mb"],
                "radio_chip": radio_chip,
                "radio_name": registry["radios"][radio_chip]["name"],
                "chip": chip,
                "chip_name": registry["chips"][chip]["name"],
                "min_rev": registry["chips"][chip]["min_rev"],
                "max_rev": registry["chips"][chip]["max_rev"],
                "manifest": f"{board}/{chip}/manifest.json",
                "version": version,
            }
        )
    publish_radios(zips, firmware, version, registry)
    (firmware / "targets.json").write_text(json.dumps(index, indent=2) + "\n")


def main() -> int:
    if len(sys.argv) != 4:
        print(__doc__.strip().splitlines()[2], file=sys.stderr)
        return 2
    try:
        publish(Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3], targets.load())
    except ValueError as error:
        print(f"flash_manifest.py: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
