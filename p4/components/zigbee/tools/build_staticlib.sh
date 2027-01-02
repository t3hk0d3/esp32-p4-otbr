#!/usr/bin/env bash
# Build ziggurat's MCU staticlib (crates/ziggurat-ot of the submodule, --features esp-idf) for the ESP32-P4 and fix it up
# for linking into the firmware. The CMake step in build_ziggurat.cmake runs this.
# Usage: tools/build_staticlib.sh <out dir>
# Writes <out dir>/libziggurat_ot.a and <out dir>/ziggurat.h (cbindgen's header); the scratch (source copy, cargo cache,
# target dir) stays in <out dir> too, so the submodule is never modified.
# Cargo runs on the host when rustup has the target installed for the pinned toolchain (p4/rust-toolchain.toml), else in the
# rust:<channel>-slim Docker image. Needs the riscv32-esp-elf binutils (on PATH with ESP-IDF activated, else from
# $IDF_TOOLS_PATH or ~/.espressif).
# Fixes applied to the archive, each checked:
#   - radium 0.7 (via bitvec) lists the RISC-V targets without 64-bit atomics by name and misses riscv32imafc: a copy
#     with the P4's target added replaces it. The build fails if the edit did not apply.
#   - The target's prebuilt compiler-rt C objects are soft-float ABI: those members are deleted (tools/rust_archive.sh).
#   - The esp-idf feature allocates through heap_caps_aligned_alloc / heap_caps_realloc / heap_caps_free; they are
#     renamed to zigbee_heap_* (implemented by the zigbee component, which owns the placement policy).
#   - The build fails if the archive still imports any other heap_caps_* or malloc, calloc, realloc, free.
#   - ziggurat's version string (GetFirmwareInfo) comes from the submodule: ZIGGURAT_GIT_VERSION is its `git describe
#     --always` (-dirty with local edits) and SOURCE_DATE_EPOCH its last commit's time, because the build-script git calls
#     would otherwise run in the copy and describe esp32-otbr (and watch every file of it).
#   - Every patches/*.patch (sorted) is applied to the source copy with patch -p1 --forward; the build fails if one does
#     not apply. patches/ziggurat-ot-log.patch adds the tracing subscriber: the archive then imports
#     ziggurat_platform_log and exports ziggurat_log_set_level, both checked.
set -euo pipefail

component="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
src="$component/ziggurat"
target=riscv32imafc-unknown-none-elf # the P4's ISA and float ABI (ilp32f), matching ESP-IDF's -mabi

die() {
    echo "build_staticlib.sh: $*" >&2
    exit 1
}

if [[ $# -ne 1 ]]; then
    echo "usage: $0 <out dir>" >&2
    exit 2
fi
out="$(mkdir -p "$1" && cd "$1" && pwd)"
[[ -f "$src/crates/ziggurat-ot/Cargo.toml" ]] || die "the ziggurat submodule is empty: git submodule update --init"

# shellcheck source=tools/rust_archive.sh
source "$component/../../../tools/rust_archive.sh"
channel="$(rust_channel)"
objcopy="$(rust_binutil objcopy)" ranlib="$(rust_binutil ranlib)"

# Runs inside the container or on the host, with WORK, CARGO_HOME and CARGO_TARGET_DIR set (and CARGO_TOOLCHAIN, e.g.
# +1.100, on the host).
build_crate() {
    local radium="$CARGO_HOME/radium-0.7.0-p4" original
    cd "$WORK/crates/ziggurat-ot"
    cargo ${CARGO_TOOLCHAIN:+"$CARGO_TOOLCHAIN"} fetch --locked
    set -- "$CARGO_HOME"/registry/src/*/radium-0.7.0
    [[ $# -eq 1 && -d "$1" ]] || { echo "radium-0.7.0 is not in the cargo registry" >&2; return 1; }
    original="$1"
    rm -rf "$radium"
    cp -R "$original" "$radium"
    sed -i 's/| "riscv32imac" |/| "riscv32imac" | "riscv32imafc" |/' "$radium/build.rs"
    grep -q '"riscv32imafc"' "$radium/build.rs" || { echo "the radium patch did not apply" >&2; return 1; }
    # The patch makes cargo rewrite that one Cargo.lock entry (of the copy), hence no --locked on the build.
    cargo ${CARGO_TOOLCHAIN:+"$CARGO_TOOLCHAIN"} build --release --target "$TARGET" --features esp-idf \
        --config "patch.crates-io.radium.path=\"$radium\""
}

# A pristine copy of the source: the build rewrites Cargo.lock and the generated header, which would dirty the submodule.
work="$out/work"
rm -rf "$work"
mkdir -p "$work" "$out/cargo-home"
tar -C "$src" --exclude=.git --exclude=target -cf - . | tar -C "$work" -xf -

# Our patches to the copy, in name order (the submodule stays at its pinned commit, clean).
shopt -s nullglob
for patch_file in "$component"/patches/*.patch; do
    patch -p1 --forward --silent -d "$work" <"$patch_file" || die "$(basename "$patch_file") does not apply to the ziggurat source"
    echo "applied $(basename "$patch_file")"
done
shopt -u nullglob

# ziggurat-protocol's build.rs takes both from the environment instead of running git (see the header).
git_version="$(git -C "$src" describe --always 2>/dev/null)" || git_version=unknown
if [[ "$git_version" != unknown && -n "$(git -C "$src" status --porcelain --untracked-files=no 2>/dev/null)" ]]; then
    git_version="$git_version-dirty"
fi
source_date_epoch="$(git -C "$src" log -1 --format=%ct 2>/dev/null)" || source_date_epoch="$(date +%s)"
echo "ziggurat version $git_version"

if rust_host_has "$target"; then
    echo "cargo on the host (toolchain $channel)"
    WORK="$work" CARGO_HOME="$out/cargo-home" CARGO_TARGET_DIR="$out/target" TARGET="$target" CARGO_TOOLCHAIN="+$channel" \
        ZIGGURAT_GIT_VERSION="$git_version" SOURCE_DATE_EPOCH="$source_date_epoch" bash -c "set -euo pipefail; $(declare -f build_crate); build_crate"
else
    echo "cargo in Docker (rust:$channel-slim)"
    command -v docker >/dev/null || die "neither rustup with the $target target nor docker is available"
    docker run --rm -v "$out:/out" -e WORK=/out/work -e CARGO_HOME=/out/cargo-home -e CARGO_TARGET_DIR=/out/target \
        -e TARGET="$target" -e ZIGGURAT_GIT_VERSION="$git_version" -e SOURCE_DATE_EPOCH="$source_date_epoch" \
        "rust:$channel-slim" \
        bash -c "set -euo pipefail; trap 'chown -R $(id -u):$(id -g) /out' EXIT; rustup target add $target >/dev/null; $(declare -f build_crate); build_crate"
fi

lib="$out/libziggurat_ot.a"
cp "$out/target/$target/release/libziggurat_ot.a" "$lib"
cp "$work/crates/ziggurat-ot/include/ziggurat.h" "$out/ziggurat.h"

rust_drop_soft_float "$lib"

"$objcopy" --redefine-sym heap_caps_aligned_alloc=zigbee_heap_aligned_alloc \
    --redefine-sym heap_caps_realloc=zigbee_heap_realloc \
    --redefine-sym heap_caps_free=zigbee_heap_free "$lib"
"$ranlib" "$lib"

imports="$(rust_imports "$lib")"
echo "imports of $lib:"
echo "$imports" | sed 's/^/  /'
rust_forbid_allocator "$imports" # other than the three renamed above
grep -qx zigbee_heap_aligned_alloc <<<"$imports" || die "the heap rename did not apply (no zigbee_heap_aligned_alloc import)"
grep -qx ziggurat_platform_log <<<"$imports" || die "the log patch did not apply (no ziggurat_platform_log import)"
grep -qx ziggurat_log_set_level <<<"$(rust_symbols --defined-only "$lib")" \
    || die "the log patch did not apply (no ziggurat_log_set_level export)"
echo "built $lib"
