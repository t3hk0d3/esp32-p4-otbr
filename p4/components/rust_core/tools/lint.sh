#!/usr/bin/env bash
# Format and lint checks of this component's Rust code: rustfmt, then clippy for the P4 with warnings as errors.
# Runs the pinned toolchain (p4/rust-toolchain.toml) on the PC when rustup has it with rustfmt, clippy and the P4 target,
# else in Docker, in an image made on first use from rust:<channel>-slim plus those three.
set -euo pipefail

component="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=tools/rust_archive.sh
source "$component/../../../tools/rust_archive.sh"
channel="$(rust_channel)"
triple=riscv32imafc-unknown-none-elf
cd "$component"

pc_has_lints() {
    local installed
    rust_host_has "$triple" || return 1
    installed="$(rustup component list --installed --toolchain "$channel")"
    [[ "$installed" == *clippy* && "$installed" == *rustfmt* ]]
}

# RUN_CARGO is "rustup run <channel> cargo" on the PC and "cargo" in the image.
run_lints() {
    $RUN_CARGO fmt --all --check
    $RUN_CARGO clippy --workspace --locked --offline --target "$TRIPLE" -- -D warnings
}

if pc_has_lints; then
    target_dir="$(mktemp -d)"
    trap 'rm -rf "$target_dir"' EXIT
    export RUN_CARGO="rustup run $channel cargo" TRIPLE="$triple" CARGO_TARGET_DIR="$target_dir"
    run_lints
elif command -v docker >/dev/null; then
    image="otbr-rust-lint:$channel"
    docker image inspect "$image" >/dev/null 2>&1 \
        || docker build -q -t "$image" - >/dev/null <<DOCKERFILE
FROM rust:$channel-slim
RUN rustup component add rustfmt clippy && rustup target add $triple
DOCKERFILE
    docker run --rm --network none -v "$component:/src:ro" -w /src -e RUN_CARGO=cargo -e TRIPLE="$triple" -e CARGO_TARGET_DIR=/tmp/target \
        "$image" bash -c "set -euo pipefail; $(declare -f run_lints); run_lints"
else
    echo "lint.sh: needs rustup with toolchain $channel, rustfmt, clippy and $triple, or Docker (docs/building.md)" >&2
    exit 1
fi
