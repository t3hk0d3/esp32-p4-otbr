#!/usr/bin/env bash
# Collect the release artifacts of a finished release build (make build-release, never make build-test) into one directory.
# Usage: tools/package_release.sh <out dir> (or make package)
# Requires an activated ESP-IDF environment (IDF_PATH, for the third-party license texts).
# Writes:
#   <board_id>_<chip_id>.ota     P4 OTA bundle (web UI and P4 app) of each firmware target, POST /device/ota
#   full_<board_id>_<chip_id>.zip full P4 USB flash of each target: images and flash_args (esptool write-flash @flash_args)
#   otbr.bundle                  copy of the default target's .ota: released firmware downloads it by this name
#   <short>_rcp.bin              radio firmware of each radio chip (c6_rcp.bin, c5_rcp.bin), POST /device/radio/firmware
#   <short>_installer.bin        one-time installer for a factory radio (ESP-Hosted), POST /device/radio/firmware before
#                                <short>_rcp.bin; its version is the base version of the chip
#   p4-flash.zip                 copy of the default target's full_*.zip
#   <short>-updater-flash.zip    base images of each radio chip for the USB-UART first install (docs/first-install.md, Path 3)
#   third-party-licenses.zip     license texts of the code linked into the images and of the web UI's bundled
#                                dependencies (from p4/web/node_modules: make web-install)
#   versions.txt, SHA256SUMS     versions.txt starts with "release: <tag>" when RELEASE_TAG is set (CI sets it on a v* tag);
#                                it has a "<short>_rcp:" and a "<short> base:" line per radio chip
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [[ $# -ne 1 ]]; then
    echo "usage: $0 <out dir>" >&2
    exit 2
fi
: "${IDF_PATH:?activate the ESP-IDF environment first}"
# The board downloads the release's files by this tag: 1 to 32 characters from [A-Za-z0-9._-], checked before any output.
release_tag="${RELEASE_TAG:-}"
if [[ -n "$release_tag" && ! "$release_tag" =~ ^[A-Za-z0-9._-]{1,32}$ ]]; then
    echo "RELEASE_TAG '$release_tag' is not 1 to 32 characters of [A-Za-z0-9._-]" >&2
    exit 1
fi

# Every firmware target of the registry, one per line: <board_id>/<chip_id>, build dir, sdkconfig, revision range (the
# ESP-IDF numbers the flasher picks an image by) and whether it is the default target. Paths are relative to the root.
mapfile -t targets < <(python3 -I - "$root" <<'PY'
import sys
sys.path.insert(0, sys.argv[1] + "/tools")
import targets

data = targets.load()
for pair in targets.pairs(data):
    board, chip = pair.split("/")
    files = targets.resolve(data, board, chip)
    default = int(data["default"] == {"board": board, "chip": chip})
    print(pair, files["build_dir"], files["sdkconfig"], data["chips"][chip]["min_rev"], data["chips"][chip]["max_rev"],
          default, sep="\t")
PY
)
[[ ${#targets[@]} -gt 0 ]] || { echo "no firmware targets in the registry" >&2; exit 1; }

# Every radio chip's builds, where tools/targets.py radio-build puts them: the short name, the build directory of each
# radio project and the bootloader offset the chip's ROM expects. A targets.py error ends the script with its own message.
radio_value() { # <project> <radio chip> <key>
    local info
    info="$("$root/tools/targets.py" radio-build "$1" "$2")" || return 1
    sed -n "s/^$3=//p" <<<"$info"
}
mapfile -t radio_chips < <("$root/tools/targets.py" radio-chips)
[[ ${#radio_chips[@]} -gt 0 ]] || { echo "no radio chips in the registry" >&2; exit 1; }
declare -A radio_short rcp_build updater_build installer_build bootloader_offset
for chip in "${radio_chips[@]}"; do
    radio_short[$chip]="$(radio_value radio_rcp "$chip" short)"
    rcp_build[$chip]="$(radio_value radio_rcp "$chip" build_dir)"
    updater_build[$chip]="$(radio_value radio_updater "$chip" build_dir)"
    installer_build[$chip]="$(radio_value radio_installer "$chip" build_dir)"
    bootloader_offset[$chip]="$(radio_value radio_updater "$chip" bootloader_offset)"
done

project_version() { # <build dir>
    python3 -c 'import json, sys; print(json.load(open(sys.argv[1]))["project_version"])' \
        "$1/project_description.json"
}

# All checks run before any output is written. A test build must never be released (build_all.sh records the choice as
# the OTBR_TEST_BUILD cache entry).
build_dirs=()
for chip in "${radio_chips[@]}"; do
    build_dirs+=("${rcp_build[$chip]}" "${updater_build[$chip]}" "${installer_build[$chip]}")
done
for entry in "${targets[@]}"; do
    IFS=$'\t' read -r pair build_dir _ <<<"$entry"
    if [[ ! -f "$root/$build_dir/project_description.json" ]]; then
        echo "$pair has no build in $build_dir; run make build-release" >&2
        exit 1
    fi
    build_dirs+=("$build_dir")
done
for build_dir in "${build_dirs[@]}"; do
    [[ -f "$root/$build_dir/CMakeCache.txt" ]] || { echo "$build_dir has no build; run make build-release" >&2; exit 1; }
    if grep -q '^OTBR_TEST_BUILD:[A-Z]*=1$' "$root/$build_dir/CMakeCache.txt"; then
        echo "$build_dir is a --test build; rebuild with make build-release" >&2
        exit 1
    fi
done

# The flasher picks an image by the chip's revision range in the registry: the sdkconfig must agree. Every P4 build of
# a release carries one version, else a board would always find the release older or newer than itself.
p4_version=""
for entry in "${targets[@]}"; do
    IFS=$'\t' read -r pair build_dir sdkconfig min_rev max_rev _ <<<"$entry"
    have_min="$(sed -n 's/^CONFIG_ESP32P4_REV_MIN_FULL=//p' "$root/$sdkconfig" 2>/dev/null)"
    have_max="$(sed -n 's/^CONFIG_ESP32P4_REV_MAX_FULL=//p' "$root/$sdkconfig" 2>/dev/null)"
    if [[ "$have_min" != "$min_rev" || "$have_max" != "$max_rev" ]]; then
        echo "$pair: $sdkconfig has revisions ${have_min:-?} to ${have_max:-?}, the registry says $min_rev to $max_rev" >&2
        exit 1
    fi
    version="$(project_version "$root/$build_dir")"
    p4_version="${p4_version:-$version}"
    if [[ "$version" != "$p4_version" ]]; then
        echo "$pair is version $version, the targets before it $p4_version; rebuild with make build-release" >&2
        exit 1
    fi
done

# Each radio file is for its chip: an app image (0xE9) whose header chip id (offset 12) is the chip's RADIO_IMAGE_CHIP_ID,
# each installer embeds its own chip's updater, and each target's p4.bin embeds the updater of its board's radio chip
# (a wrong one would have an installer or the ROM recovery write another chip's updater onto the radio).
python3 -I - "$root" <<'PY' || exit 1
import struct
import sys
from pathlib import Path

root = Path(sys.argv[1])
sys.path.insert(0, str(root / "tools"))
import targets

data = targets.load()
failed = False


def fail(text):
    global failed
    print(f"{text}; rebuild with make build-release", file=sys.stderr)
    failed = True


def image(project, chip, role):
    info = targets.radio_build(data, project, chip)
    path = root / info["build_dir"] / f"{info['short']}_{role}.bin"
    if not path.is_file():
        fail(f"{path.relative_to(root)} is missing")
        return path.name, b"", int(info["image_chip_id"], 16)
    return path.name, path.read_bytes(), int(info["image_chip_id"], 16)


updaters = {}
for chip in targets.radio_chips(data):
    for role in ("rcp", "installer", "updater"):
        name, body, want = image(f"radio_{role}", chip, role)
        if not body:
            continue  # missing: said above
        if len(body) < 14 or body[0] != 0xE9:
            fail(f"{name} ({chip}) is no app image")
        elif struct.unpack_from("<H", body, 12)[0] != want:
            have = struct.unpack_from("<H", body, 12)[0]
            fail(f"{name} has image chip id 0x{have:04X}, {chip} is 0x{want:04X}")
    updaters[chip] = image("radio_updater", chip, "updater")[1]
    name, body, _ = image("radio_installer", chip, "installer")
    if body and updaters[chip] and updaters[chip] not in body:
        fail(f"{name} does not embed the {chip} updater")
for pair in targets.pairs(data):
    info = targets.resolve(data, *pair.split("/"))
    app = root / info["build_dir"] / "p4.bin"
    if not app.is_file():
        fail(f"{pair}: {app.relative_to(root)} is missing")
    elif updaters[info["radio_chip"]] and updaters[info["radio_chip"]] not in app.read_bytes():
        fail(f"{pair}: p4.bin does not embed the {info['radio_chip']} updater of its board's radio")
sys.exit(1 if failed else 0)
PY

# The licence texts of the web UI's bundled runtime dependencies (NOTICE, p4/web): installed packages, each as
# <node_modules path>:<name in third-party-licenses.zip>.
web_licenses=(
    preact/LICENSE:preact.txt
    @preact/signals/LICENSE:preact-signals.txt
    preact-iso/LICENSE:preact-iso.txt
    @fontsource/ibm-plex-sans/LICENSE:ibm-plex-sans.txt
)
for entry in "${web_licenses[@]}"; do
    if [[ ! -f "$root/p4/web/node_modules/${entry%%:*}" ]]; then
        echo "p4/web/node_modules/${entry%%:*} is missing; run make web-install" >&2
        exit 1
    fi
done

out="$(mkdir -p "$1" && cd "$1" && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
# zip adds to an existing archive: the zips are built in the empty $tmp (no stale files on a re-run) and moved to $out
# together once all of them exist, so a failed run leaves the previous ones in place.

# Zip the images named in a build directory's flash_args, flattened, with a flash_args that uses the flat names.
flash_zip() { # <build dir> <zip name>
    local build="$1" zip_name="$2" dir="$tmp/$2"
    mkdir -p "$dir"
    {
        head -n 1 "$build/flash_args"
        tail -n +2 "$build/flash_args" | while read -r offset image; do
            cp "$build/$image" "$dir/"
            echo "$offset $(basename "$image")"
        done
    } >"$dir/flash_args"
    cp "$root/LICENSE" "$root/NOTICE" "$dir/"
    (cd "$dir" && zip -q -r "$tmp/$zip_name.zip" .)
}

# A radio chip's base images for the USB-UART install, laid out as the P4's ROM recovery writes them: the updater goes
# into the test partition. (The flash_args of the updater build would put it into ota_0, the first RCP slot.)
radio_base_zip() { # <radio chip>
    local chip="$1" short="${radio_short[$1]}" test_offset
    local dir="$tmp/$short-updater-flash" build="$root/${updater_build[$1]}"
    test_offset="$(awk -F', *' '$1 == "test" {print $4}' "$root/common/radio_board/partitions_radio.csv")"
    [[ -n "$test_offset" ]] || { echo "no test partition in partitions_radio.csv" >&2; exit 1; }
    mkdir -p "$dir"
    cp "$build/bootloader/bootloader.bin" "$build/partition_table/partition-table.bin" "$build/${short}_updater.bin" \
        "$root/LICENSE" "$root/NOTICE" "$dir/"
    {
        head -n 1 "$build/flash_args"
        echo "${bootloader_offset[$chip]} bootloader.bin"
        echo "0x8000 partition-table.bin"
        echo "$test_offset ${short}_updater.bin"
    } >"$dir/flash_args"
    (cd "$dir" && zip -q -r "$tmp/$short-updater-flash.zip" .)
}

# Each target's bundle goes into $tmp with its zip and moves into $out with them; otbr.bundle and p4-flash.zip are
# copies of the default target's.
files=()
for entry in "${targets[@]}"; do
    IFS=$'\t' read -r pair build_dir _ _ _ default <<<"$entry"
    name="${pair/\//_}"
    python3 "$root/tools/make_bundle.py" --web "$root/$build_dir/web_0.bin" --app "$root/$build_dir/p4.bin" \
        --out "$tmp/$name.ota"
    flash_zip "$root/$build_dir" "full_$name"
    files+=("$name.ota" "full_$name.zip")
    if [[ "$default" == 1 ]]; then
        cp "$tmp/$name.ota" "$tmp/otbr.bundle"
        cp "$tmp/full_$name.zip" "$tmp/p4-flash.zip"
    fi
done
[[ -f "$tmp/otbr.bundle" ]] || { echo "the registry's default target is not a listed target" >&2; exit 1; }
radio_files=() # the radio files of every chip, in registry order (the C6 first)
radio_zips=()
for chip in "${radio_chips[@]}"; do
    short="${radio_short[$chip]}"
    radio_base_zip "$chip"
    radio_files+=("${short}_rcp.bin" "${short}_installer.bin")
    radio_zips+=("$short-updater-flash.zip")
done

licenses="$tmp/third-party-licenses"
mkdir -p "$licenses"
cp "$root/LICENSE" "$root/NOTICE" "$licenses/"
for entry in \
    esp-idf:LICENSE \
    openthread:components/openthread/openthread/LICENSE \
    lwip:components/lwip/lwip/COPYING \
    mbedtls:components/mbedtls/mbedtls/LICENSE \
    esp_phy-binary-libraries:components/esp_phy/lib/LICENSE \
    esp_coex-binary-libraries:components/esp_coex/lib/LICENSE \
    esp_wifi-binary-libraries:components/esp_wifi/lib/LICENSE; do
    cp "$IDF_PATH/${entry#*:}" "$licenses/${entry%%:*}.txt"
done
cp "$root/p4/components/esp_ot_br_server/LICENSE" "$licenses/esp-thread-br.txt"
cp "$root/p4/components/zigbee/ziggurat/LICENSE.md" "$licenses/ziggurat.txt" # the submodule linked into the P4 image
for entry in "${web_licenses[@]}"; do # bundled into the web UI image
    cp "$root/p4/web/node_modules/${entry%%:*}" "$licenses/${entry#*:}"
done
for component in "$root"/p4/managed_components/*/; do
    license="$(find "$component" -maxdepth 1 \( -iname 'LICENSE*' -o -iname 'COPYING*' \) | head -n 1)"
    [[ -n "$license" ]] && cp "$license" "$licenses/$(basename "$component").txt"
done
(cd "$licenses" && zip -q -r "$tmp/third-party-licenses.zip" .)
{
    [[ -z "$release_tag" ]] || echo "release:     $release_tag"
    echo "p4 app:      $p4_version"
    # one pair of lines per radio chip, the C6's first; a board reads the lines of its own radio (the file stays under
    # SELF_UPDATE_VERSIONS_MAX, 1024 bytes)
    for chip in "${radio_chips[@]}"; do
        short="${radio_short[$chip]}"
        printf '%-13s%s\n' "${short}_rcp:" "$(project_version "$root/${rcp_build[$chip]}")"
        printf '%-13s%s\n' "$short base:" "$(project_version "$root/${updater_build[$chip]}")"
    done
    echo "ESP-IDF:     $(cd "$IDF_PATH" && git describe --tags --always 2>/dev/null || echo unknown)"
} >"$tmp/versions.txt"
if [[ "$(wc -c <"$tmp/versions.txt")" -gt 1024 ]]; then
    echo "versions.txt is over 1024 bytes (SELF_UPDATE_VERSIONS_MAX): a board would refuse it" >&2
    exit 1
fi
for file in "${files[@]}"; do mv -f "$tmp/$file" "$out/"; done
for chip in "${radio_chips[@]}"; do
    short="${radio_short[$chip]}"
    cp "$root/${rcp_build[$chip]}/${short}_rcp.bin" "$root/${installer_build[$chip]}/${short}_installer.bin" "$out/"
done
mv -f "$tmp/otbr.bundle" "$tmp/p4-flash.zip" "${radio_zips[@]/#/$tmp/}" "$tmp/third-party-licenses.zip" "$tmp/versions.txt" "$out/"

(cd "$out" && sha256sum "${files[@]}" otbr.bundle "${radio_files[@]}" p4-flash.zip "${radio_zips[@]}" \
    third-party-licenses.zip versions.txt >SHA256SUMS)
cat "$out/versions.txt"
