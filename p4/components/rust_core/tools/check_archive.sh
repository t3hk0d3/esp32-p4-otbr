#!/usr/bin/env bash
# Checks the P4 build of librust_core.a: no panic function, no allocator, no export that no C header declares, no
# soft-float member. Prints the library's imports.
# Usage: tools/check_archive.sh <library> [<C header>...]
set -euo pipefail

# shellcheck source=tools/rust_archive.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)/tools/rust_archive.sh"

die() {
    echo "check_archive.sh: $*" >&2
    exit 1
}

[[ $# -ge 1 ]] || die "usage: $0 <library> [<C header>...]"
lib="$1"
shift
[[ -f "$lib" ]] || die "no such library: $lib"
gcc="$(rust_binutil gcc)" nm="$(rust_binutil nm)" readelf="$(rust_binutil readelf)"
"$(rust_binutil ar)" t "$lib" >/dev/null || die "not a library: $lib"

# A call that can panic leaves the panic function in the library, as a definition or as an import.
symbols="$("$nm" --format=just-symbols "$lib")" || die "nm cannot read $lib"
panics="$(grep -E 'core9panicking|rust_begin_unwind|panic_fmt' <<<"$symbols" | sort -u || true)"
[[ -z "$panics" ]] || die "the library can panic: $(tr '\n' ' ' <<<"$panics")"

imports="$(rust_imports "$lib")"
rust_forbid_allocator "$imports"

# Strong symbols that C could name. Rust's own runtime has weak ones, names that begin with an underscore (mangled or
# reserved) and names with dots.
exports="$("$nm" --extern-only --defined-only "$lib" | awk 'NF == 3 && $2 !~ /[WVwv]/ && $3 ~ /^[A-Za-z][A-Za-z0-9_]*$/ { print $3 }' | sort -u)"
# The headers without comments (the compiler strips them and does nothing else): a function that is only mentioned is not
# declared.
declared=""
for header in "$@"; do
    declared+="$("$gcc" -w -fpreprocessed -dD -E -P -x c "$header")"$'\n' || die "cannot read $header"
done
for name in $exports; do
    grep -qE "(^|[^A-Za-z0-9_])$name *\(" <<<"$declared" || die "exports $name, which no C header given here declares"
done

soft="$("$readelf" -h "$lib" | awk '/^File: / { file = $0 } /soft-float ABI/ { print file }')"
[[ -z "$soft" ]] || die "soft-float members left: $soft"

echo "imports:"
sed 's/^/  /' <<<"$imports"
