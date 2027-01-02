#!/usr/bin/env bash
# Compares a module's old C version with its new version on generated input, in four processes with different seeds.
# The C code runs under the address and undefined-behaviour sanitizers. Needs clang.
# Usage: compare/run.sh <module> [<inputs>]   (make rust-compare MODULE=<module> COUNT=<inputs>)
#   <module>: a folder here, or a path. It holds module.c (compare.h) and module.conf, a Bash file that sets
#     OLD_SOURCES  the old version's C files      RENAMES   its functions, which get the prefix old_
#     SOURCES      more C files for module.c      INCLUDES  include folders
#     RUST         1 (default): link librust_core.a; 0: module.c brings the new version itself
#   and can use $MODULE_DIR and $COMPONENTS (p4/components).
# COMPARE_SEED is the first seed (default 1).
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMPONENTS="$(cd "$here/../.." && pwd)"
jobs=4

die() {
    echo "compare/run.sh: $*" >&2
    exit 1
}

[[ $# -ge 1 ]] || die "usage: $0 <module> [<inputs>]"
MODULE_DIR="$1"
[[ "$MODULE_DIR" == */* ]] || MODULE_DIR="$here/$1"
inputs="${2:-10000000}"
seed="${COMPARE_SEED:-1}"
[[ -f "$MODULE_DIR/module.conf" ]] || die "no such module: $1"
OLD_SOURCES=() RENAMES=() SOURCES=() INCLUDES=() RUST=1
# shellcheck source=/dev/null
source "$MODULE_DIR/module.conf"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
flags=(-std=gnu17 -O1 -g -Wall -Wextra -Wno-unused-parameter -Wno-sign-compare -fsanitize=address,undefined
    -fno-sanitize-recover=all -I"$here")
for dir in ${INCLUDES[@]+"${INCLUDES[@]}"}; do
    flags+=(-I"$dir")
done
renames=()
for name in ${RENAMES[@]+"${RENAMES[@]}"}; do
    renames+=("-D$name=old_$name")
done
objects=()
compile() {
    local source="$1" object="$work/${#objects[@]}.o"
    shift
    clang "${flags[@]}" "$@" -c "$source" -o "$object"
    objects+=("$object")
}
for source in ${OLD_SOURCES[@]+"${OLD_SOURCES[@]}"}; do
    compile "$source" ${renames[@]+"${renames[@]}"}
done
for source in ${SOURCES[@]+"${SOURCES[@]}"} "$MODULE_DIR/module.c" "$here/compare.c"; do
    compile "$source"
done
libraries=()
if [[ "$RUST" == 1 ]]; then
    "$COMPONENTS/rust_core/tools/build.sh" "$work/rust" linux
    libraries=("$work/rust/librust_core.a")
fi
clang "${flags[@]}" "${objects[@]}" ${libraries[@]+"${libraries[@]}"} -o "$work/compare"

pids=()
for ((i = 0; i < jobs; i++)); do
    "$work/compare" $(((inputs + jobs - 1) / jobs)) $((seed + i)) >"$work/$i.log" 2>&1 &
    pids+=($!)
done
status=0
for ((i = 0; i < jobs; i++)); do
    wait "${pids[$i]}" || status=1
    cat "$work/$i.log"
done
exit "$status"
