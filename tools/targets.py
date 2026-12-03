#!/usr/bin/env python3
"""The registry of firmware targets (board_id x chip_id): p4/targets/targets.json.

Usage: tools/targets.py [--registry FILE] resolve [<board_id> <chip_id>]
       tools/targets.py [--registry FILE] list
       tools/targets.py [--registry FILE] radio-chips
       tools/targets.py [--registry FILE] radio-build [--test] <project> <radio_chip>
resolve  prints key=value lines for a target (the default target without ids): board_id, chip_id, build_dir, sdkconfig
         and defaults (';'-separated, in the order they are applied), paths relative to the repository root, then the
         board's facts: radio_chip, flash_mb and usb_full_speed (0|1). The default
         target builds into p4/build and p4/sdkconfig, every other one into p4/build_<board_id>_<chip_id> and
         p4/sdkconfig_<board_id>_<chip_id>. Exits 2 for an unknown id or a pair that is not a listed target.
list     prints every target as <board_id>/<chip_id>, one per line.
radio-chips  prints each radio chip used by a listed target once, one per line, in the order of the target list.
radio-build  prints key=value lines for one radio project (radio_rcp, radio_updater, radio_installer) built for a radio
         chip: build_dir and sdkconfig (esp32c6: <project>/build and <project>/sdkconfig; any other chip:
         <project>/build_<radio_chip> and <project>/sdkconfig_<radio_chip>; --test appends .test to the sdkconfig),
         the chip's short name, and bootloader_offset and image_chip_id (the chip id in an app image header), read
         from the radio facts header common/radio_board/radio_<radio_chip>.h. Every build of a radio project names its target and paths from here:
         without -DIDF_TARGET, ESP-IDF would build it for the esp32. Exits 2 for a radio chip that is not in radios.
"""

import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
REGISTRY = ROOT / "p4" / "targets" / "targets.json"
COMMON_DEFAULTS = "p4/sdkconfig.defaults"
RADIO_BOARD = ROOT / "common" / "radio_board"
RADIO_BUILD_DEFAULT = "esp32c6"  # the radio chip whose builds keep the plain <project>/build and <project>/sdkconfig
BOOTLOADER_OFFSET = re.compile(
    r"^#define\s+RADIO_FLASH_BOOTLOADER_OFFSET\s+(0x[0-9a-fA-F]+)", re.MULTILINE
)
IMAGE_CHIP_ID = re.compile(
    r"^#define\s+RADIO_IMAGE_CHIP_ID\s+(0x[0-9a-fA-F]+)", re.MULTILINE
)
FLASH_SIZE = re.compile(r"^CONFIG_ESPTOOLPY_FLASHSIZE_(\d+)MB=y$", re.MULTILINE)
FILE_NAME_MAX = (
    64  # the longest release file name a board accepts: FILE_MAX in self_update_core.c
)


class FactError(ValueError):
    """A board fact that is missing or disagrees with its overlay; the command line exits 2 for it."""


def check_board_facts(data, boards_dir):
    for ident, board in data["boards"].items():
        for key in ("flash_mb", "radio_chip", "usb_full_speed"):
            if key not in board:
                raise FactError(f"board '{ident}' has no {key}")
        if board["radio_chip"] not in data["radios"]:
            raise FactError(
                f"board '{ident}' has radio_chip '{board['radio_chip']}', "
                f"which is not in radios: {' '.join(data['radios'])}"
            )
        overlay = Path(boards_dir) / f"{ident}.defaults"
        if not overlay.is_file():
            raise FactError(f"board '{ident}' has no overlay {overlay}")
        sizes = FLASH_SIZE.findall(overlay.read_text())
        if len(sizes) != 1:
            raise FactError(
                f"{overlay.name} does not set exactly one CONFIG_ESPTOOLPY_FLASHSIZE_<n>MB"
            )
        if int(sizes[0]) != board["flash_mb"]:
            raise FactError(
                f"board '{ident}': {overlay.name} says {sizes[0]} MB, "
                f"flash_mb says {board['flash_mb']}"
            )


def load(path=REGISTRY):
    """Read and check the registry; ValueError names what is wrong (FactError for a board fact)."""
    data = json.loads(Path(path).read_text())
    for kind in ("boards", "chips"):
        for ident in data[kind]:
            if "_" in ident:
                raise ValueError(f"{kind[:-1]} id '{ident}' contains '_'")
    for target in data["targets"] + [data["default"]]:
        if target["board"] not in data["boards"] or target["chip"] not in data["chips"]:
            raise ValueError(
                f"target {target['board']}/{target['chip']} uses an unknown id"
            )
        file_name = f"{target['board']}_{target['chip']}.ota"
        if len(file_name) > FILE_NAME_MAX:
            raise ValueError(
                f"release file name '{file_name}' is longer than {FILE_NAME_MAX} characters"
            )
    if data["default"] not in data["targets"]:
        raise ValueError("the default target is not in the target list")
    check_board_facts(data, Path(path).parent / "boards")
    return data


def pairs(data):
    return [f"{t['board']}/{t['chip']}" for t in data["targets"]]


def refuse(message):
    print(f"targets.py: {message}", file=sys.stderr)
    sys.exit(2)


def resolve(data, board, chip):
    """The files of one target; SystemExit(2) when the ids are unknown or not a listed pair."""
    if board not in data["boards"] or chip not in data["chips"]:
        refuse(
            f"unknown board or chip '{board}/{chip}'\n"
            f"boards: {' '.join(data['boards'])}\n"
            f"chips: {' '.join(data['chips'])}"
        )
    if f"{board}/{chip}" not in pairs(data):
        refuse(f"'{board}/{chip}' is not a target; targets: {' '.join(pairs(data))}")
    if data["default"] == {"board": board, "chip": chip}:
        suffix = ""
    else:
        suffix = f"_{board}_{chip}"
    return {
        "board_id": board,
        "chip_id": chip,
        "build_dir": f"p4/build{suffix}",
        "sdkconfig": f"p4/sdkconfig{suffix}",
        "radio_chip": data["boards"][board]["radio_chip"],
        "flash_mb": data["boards"][board]["flash_mb"],
        "usb_full_speed": int(data["boards"][board]["usb_full_speed"]),
        "defaults": ";".join(
            [
                COMMON_DEFAULTS,
                f"p4/targets/boards/{board}.defaults",
                f"p4/targets/chips/{chip}.defaults",
            ]
        ),
    }


def radio_chips(data):
    """Each radio chip of a listed target, once, in the order of the target list."""
    chips = [data["boards"][t["board"]]["radio_chip"] for t in data["targets"]]
    return list(dict.fromkeys(chips))


def radio_build(data, project, radio_chip, test=False):
    """Build dir, sdkconfig, short name, bootloader offset and image chip id of a radio project; SystemExit(2) for an
    unknown chip."""
    if radio_chip not in data["radios"]:
        refuse(f"unknown radio chip '{radio_chip}'; radios: {' '.join(data['radios'])}")
    suffix = "" if radio_chip == RADIO_BUILD_DEFAULT else f"_{radio_chip}"
    header = RADIO_BOARD / f"radio_{radio_chip}.h"
    if not header.is_file():
        refuse(f"radio chip '{radio_chip}' has no facts header {header}")
    facts = header.read_text()
    offset = BOOTLOADER_OFFSET.search(facts)
    if offset is None:
        refuse(f"{header.name} defines no RADIO_FLASH_BOOTLOADER_OFFSET")
    chip_id = IMAGE_CHIP_ID.search(facts)
    if chip_id is None:
        refuse(f"{header.name} defines no RADIO_IMAGE_CHIP_ID")
    return {
        "build_dir": f"{project}/build{suffix}",
        "sdkconfig": f"{project}/sdkconfig{suffix}" + (".test" if test else ""),
        "short": data["radios"][radio_chip]["short"],
        "bootloader_offset": offset.group(1),
        "image_chip_id": chip_id.group(1),
    }


def main(argv):
    parser = argparse.ArgumentParser(
        prog="targets.py",
        usage="targets.py [--registry FILE] {resolve [<board_id> <chip_id>] | list | radio-chips | "
        "radio-build [--test] <project> <radio_chip>}",
        description=__doc__,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument("--registry", default=REGISTRY)
    sub = parser.add_subparsers(dest="command", required=True)
    resolve_parser = sub.add_parser("resolve")
    resolve_parser.add_argument("ids", nargs="*")
    sub.add_parser("list")
    sub.add_parser("radio-chips")
    radio_parser = sub.add_parser("radio-build")
    radio_parser.add_argument("--test", action="store_true")
    radio_parser.add_argument("project")
    radio_parser.add_argument("radio_chip")
    args = parser.parse_args(argv)
    try:
        data = load(args.registry)
    except ValueError as error:
        print(f"targets.py: {error}", file=sys.stderr)
        return 2 if isinstance(error, FactError) else 1
    if args.command == "list":
        print("\n".join(pairs(data)))
        return 0
    if args.command == "radio-chips":
        print("\n".join(radio_chips(data)))
        return 0
    if args.command == "radio-build":
        info = radio_build(data, args.project, args.radio_chip, args.test)
        for key, value in info.items():
            print(f"{key}={value}")
        return 0
    if len(args.ids) not in (0, 2):
        parser.error("resolve takes <board_id> <chip_id> or nothing")
    ids = args.ids or [data["default"]["board"], data["default"]["chip"]]
    for key, value in resolve(data, *ids).items():
        print(f"{key}={value}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
