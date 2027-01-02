# Bash functions for the Rust libraries linked into the P4 firmware (rust_core and zigbee's ziggurat): source this file.
# A function that fails prints why and exits the (sub)shell.
#   rust_channel [pin file]        the compiler pinned in p4/rust-toolchain.toml
#   rust_host_has <target>         whether cargo can run on this PC: rustup has the pinned toolchain with that target
#   rust_binutil <name>            path of riscv32-esp-elf-<name>; the host's tools cannot read RISC-V objects
#   rust_drop_soft_float <lib>     deletes the soft-float members
#   rust_imports <lib>             the symbols some member needs and no member defines
#   rust_forbid_allocator <names>  fails when a list of imports has an allocator in it
RUST_PIN="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/p4/rust-toolchain.toml"

rust_die() {
    echo "rust_archive.sh: $*" >&2
    exit 1
}

rust_channel() {
    local file="${1:-$RUST_PIN}" channel
    channel="$(sed -n 's/^channel *= *"\(.*\)"/\1/p' "$file")"
    [[ -n "$channel" ]] || rust_die "no channel in $file"
    echo "$channel"
}

rust_host_has() {
    command -v rustup >/dev/null || return 1
    rustup target list --installed --toolchain "$(rust_channel)" 2>/dev/null | grep -x "$1" >/dev/null
}

# On PATH with ESP-IDF activated, else from $IDF_TOOLS_PATH or ~/.espressif.
rust_binutil() {
    local name="riscv32-esp-elf-$1" found="" cand
    if command -v "$name" >/dev/null; then
        command -v "$name"
        return
    fi
    for cand in "${IDF_TOOLS_PATH:-$HOME/.espressif}"/tools/riscv32-esp-elf/*/riscv32-esp-elf/bin/"$name"; do
        [[ -x "$cand" ]] && found="$cand" # the last, i.e. highest version
    done
    [[ -n "$found" ]] || rust_die "$name not found: activate ESP-IDF or install its toolchain"
    echo "$found"
}

# Whether member $2 of archive $1 is compiled for the soft-float ABI; $3 is a scratch file.
rust_is_soft_float() {
    local header ar readelf
    ar="$(rust_binutil ar)" && readelf="$(rust_binutil readelf)" || exit 1
    "$ar" p "$1" "$2" >"$3" || rust_die "cannot extract archive member $2"
    header="$("$readelf" -h "$3")" || rust_die "readelf cannot read archive member $2"
    grep -q "soft-float ABI" <<<"$header"
}

# The target's prebuilt compiler-rt C objects (__bswapsi2, __popcountsi2 and others) are soft-float ABI, which ld refuses
# next to ESP-IDF's single-float code; libgcc has the same functions. Scans every member again afterwards. Members are
# found by name (ar p, ar d), so a duplicate name would hide one from both: it is fatal, as is a member that is no object.
rust_drop_soft_float() {
    local lib="$1" member names same ar scratch
    ar="$(rust_binutil ar)" || exit 1
    names="$("$ar" t "$lib")" || rust_die "cannot read $lib"
    same="$(sort <<<"$names" | uniq -d | tr '\n' ' ')"
    [[ -z "$same" ]] || rust_die "archive members share a name: $same"
    scratch="$(mktemp)"
    while read -r member; do
        if rust_is_soft_float "$lib" "$member" "$scratch"; then
            "$ar" d "$lib" "$member" || rust_die "cannot delete archive member $member"
            echo "dropped soft-float $member"
        fi
    done <<<"$names"
    while read -r member; do
        ! rust_is_soft_float "$lib" "$member" "$scratch" || rust_die "soft-float member left in the archive: $member"
    done < <("$ar" t "$lib")
    rm -f "$scratch"
}

# $1 is --defined-only or --undefined-only; archive listings carry "member:" header lines.
rust_symbols() {
    local nm listing
    nm="$(rust_binutil nm)" || exit 1
    listing="$("$nm" --format=just-symbols "$1" "$2")" || rust_die "nm cannot read $2"
    sed '/:$/d; /^$/d' <<<"$listing" | sort -u
}

rust_imports() {
    local undefined defined # not comm <(...) <(...): that hides a failure
    undefined="$(rust_symbols --undefined-only "$1")" || exit 1
    defined="$(rust_symbols --defined-only "$1")" || exit 1
    comm -23 <(echo "$undefined") <(echo "$defined") | sed '/^$/d'
}

rust_forbid_allocator() {
    local found
    found="$(grep -E '^(heap_caps_.*|malloc|calloc|realloc|free)$' <<<"$1" || true)"
    [[ -z "$found" ]] || rust_die "the archive imports allocator symbols: $(tr '\n' ' ' <<<"$found")"
}
