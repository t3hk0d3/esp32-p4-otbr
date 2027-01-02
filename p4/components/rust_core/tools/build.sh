#!/usr/bin/env bash
# Builds the Rust library of this component. The CMake step runs this.
# Usage: tools/build.sh <out dir> <linux|esp32p4> [<C header>...]
# Output: <out dir>/librust_core.a; for the P4 with this component's own code only, and checked against the headers
# (check_archive.sh).
#
# Cargo runs on the PC when rustup has the pinned toolchain (p4/rust-toolchain.toml) with the needed target, else in the
# matching rust:<channel>-slim Docker image. A cargo that is not rustup's is never used, also when it comes first on PATH:
# its version is not the pinned one.
set -euo pipefail

component="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=tools/rust_archive.sh
source "$component/../../../tools/rust_archive.sh"

die() {
    echo "build.sh: $*" >&2
    exit 1
}

case "${2:-}" in
    esp32p4) triple=riscv32imafc-unknown-none-elf ;;
    linux)
        machine="$(uname -m)"
        if [[ "$(uname -s)" == Darwin ]]; then
            triple="${machine/arm64/aarch64}-apple-darwin"
        else
            triple="$machine-unknown-linux-gnu"
        fi
        ;;
    *)
        echo "usage: $0 <out dir> <linux|esp32p4> [<C header>...]" >&2
        exit 2
        ;;
esac
out="$(mkdir -p "$1" && cd "$1" && pwd)"
idf_target="$2"
shift 2
channel="$(rust_channel)"
lib="$out/librust_core.a"
rm -f "$lib" # a failed build leaves none

cargo_args=(build --release --locked --offline --target "$triple")
if rust_host_has "$triple"; then
    echo "cargo on the PC (toolchain $channel)"
    (cd "$component" && CARGO_TARGET_DIR="$out/target" rustup run "$channel" cargo "${cargo_args[@]}")
elif ! command -v docker >/dev/null; then
    die "needs rustup with toolchain $channel and target $triple, or Docker (docs/building.md)"
elif [[ "$idf_target" == linux && "$(uname -s)" != Linux ]]; then
    die "rustup is needed to build for $triple: the Docker image only builds for Linux"
else
    echo "cargo in Docker (rust:$channel-slim)"
    network=() prepare=""
    if [[ "$idf_target" == linux ]]; then
        network=(--network none) # the image has all it needs
    else
        prepare="rustup target add $triple >/dev/null;"
    fi
    docker run --rm ${network[@]+"${network[@]}"} -v "$out:/out" -v "$component:/src:ro" -w /src -e CARGO_TARGET_DIR=/out/target \
        "rust:$channel-slim" \
        bash -c "set -euo pipefail; trap 'chown -R $(id -u):$(id -g) /out' EXIT; $prepare cargo ${cargo_args[*]}"
fi

built="$out/target/$triple/release/librust_core.a"
if [[ "$idf_target" == esp32p4 ]]; then
    cp "$built" "$lib.tmp"
    # Link-time optimisation leaves one member of our own. The others are Rust's runtime: soft-float ones that ld refuses,
    # and weak copies of memcpy, number conversions and more, which C code would pick up. libc and libgcc have them all.
    ar="$(rust_binutil ar)"
    members="$("$ar" t "$lib.tmp")"
    grep -q '^rust_core-' <<<"$members" || die "no member rust_core-* in $built"
    grep -v '^rust_core-' <<<"$members" | sort -u | xargs "$ar" d "$lib.tmp"
    "$component/tools/check_archive.sh" "$lib.tmp" "$@"
    mv "$lib.tmp" "$lib"
else
    cp "$built" "$lib"
fi
echo "built $lib"
