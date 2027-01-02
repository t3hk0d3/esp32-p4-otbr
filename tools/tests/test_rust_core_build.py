"""p4/components/rust_core/tools/build.sh: where cargo runs and with what. cargo, rustup, docker and uname are fakes; the
fake cargo and docker leave a library where the real ones would."""

import os
import shutil
import subprocess
from pathlib import Path

import pytest
from rust_objects import GCC, SOFT, archive, compile_object, members, needs_riscv

ROOT = Path(__file__).resolve().parent.parent.parent
CHANNEL = "1.42"
P4_TRIPLE = "riscv32imafc-unknown-none-elf"
PC_TRIPLE = "x86_64-unknown-linux-gnu"
TOOLS = [
    "awk",
    "bash",
    "cat",
    "chmod",
    "comm",
    "cp",
    "dirname",
    "env",
    "grep",
    "id",
    "mkdir",
    "mktemp",
    "mv",
    "rm",
    "sed",
    "sort",
    "tr",
    "uniq",
    "xargs",
]
FAKES = {
    "rustup": 'echo "rustup $*" >>"$LOG"\n'
    'if [[ "$1" != run ]]; then printf "%s\\n" $RUSTUP_TARGETS; exit; fi\n'
    'mkdir -p "$CARGO_TARGET_DIR/$TRIPLE/release"\n'
    'cp "$FAKE_LIB" "$CARGO_TARGET_DIR/$TRIPLE/release/librust_core.a"',
    "cargo": 'echo "cargo $*" >>"$LOG"; exit 1',  # a distribution's: must not run
    "docker": 'echo "docker $*" >>"$LOG"\n'
    'for arg; do case "$arg" in *:/out) out="${arg%:/out}" ;; esac; done\n'
    'mkdir -p "$out/target/$TRIPLE/release"\n'
    'cp "$FAKE_LIB" "$out/target/$TRIPLE/release/librust_core.a"',
}


@pytest.fixture
def build(tmp_path):
    tree = tmp_path / "tree"
    for name in ("tools/rust_archive.sh", "p4/components/rust_core/tools"):
        source, target = ROOT / name, tree / name
        target.parent.mkdir(parents=True, exist_ok=True)
        (shutil.copytree if source.is_dir() else shutil.copy)(source, target)
    (tree / "p4/rust-toolchain.toml").write_text(f'channel = "{CHANNEL}"\n')
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    for name in TOOLS:
        (bin_dir / name).symlink_to(shutil.which(name))
    library = tmp_path / "fake.a"
    library.write_text("for the PC\n")

    def run(
        target,
        fakes=("docker",),
        rustup_targets="",
        system="Linux",
        lib=library,
        args=(),
    ):
        for name in fakes:
            (bin_dir / name).write_text(f"#!/usr/bin/env bash\n{FAKES[name]}\n")
        (bin_dir / "uname").write_text(
            f'#!/usr/bin/env bash\n[[ "$1" == -m ]] && echo x86_64 || echo {system}\n'
        )
        for name in (*fakes, "uname"):
            (bin_dir / name).chmod(0o755)
        riscv = f":{Path(shutil.which(GCC)).parent}" if shutil.which(GCC) else ""
        log = tmp_path / "log"
        log.write_text("")
        result = subprocess.run(
            [tree / "p4/components/rust_core/tools/build.sh", tmp_path / "out", target]
            + list(args),
            capture_output=True,
            text=True,
            check=False,
            env={
                "PATH": f"{bin_dir}{riscv}",
                "HOME": str(tmp_path),
                "LOG": str(log),
                "FAKE_LIB": str(lib),
                "RUSTUP_TARGETS": rustup_targets,
                "TRIPLE": P4_TRIPLE if target == "esp32p4" else PC_TRIPLE,
            },
        )
        return result, log.read_text(), tmp_path / "out/librust_core.a"

    return run


@pytest.fixture
def p4_library(tmp_path):
    return archive(
        tmp_path / "p4.a",
        compile_object(tmp_path / "rust_core-1.o", "void some_export(void) {}"),
        compile_object(tmp_path / "compiler_builtins-2.o", "int __a;"),
        compile_object(tmp_path / "3-bswapsi2.o", "int __b;", SOFT),
    )


class TestLinuxTarget:
    """build.sh <out> linux"""

    def test_writes_the_library(self, build):
        result, _, lib = build("linux")
        assert result.returncode == 0, result.stderr
        assert lib.read_text() == "for the PC\n"

    def test_in_docker_has_no_network(self, build):
        _, log, _ = build("linux")
        assert "--network none" in log


@needs_riscv
class TestP4Target:
    """build.sh <out> esp32p4"""

    def test_keeps_only_our_own_code_and_checks_the_exports(
        self, build, p4_library, tmp_path
    ):
        header = tmp_path / "some.h"
        header.write_text("void some_export(void);\n")
        result, _, lib = build("esp32p4", lib=p4_library, args=[header])
        assert result.returncode == 0, result.stderr
        assert members(lib) == ["rust_core-1.o"]

    def test_on_a_library_without_our_own_code_fails(self, build, tmp_path):
        lib = archive(
            tmp_path / "odd.a", compile_object(tmp_path / "other.o", "int __a;")
        )
        result, _, built = build("esp32p4", lib=lib)
        assert result.returncode != 0
        assert "rust_core-" in result.stderr
        assert not built.exists()

    def test_on_a_failed_check_fails_and_leaves_no_library(self, build, p4_library):
        result, _, lib = build("esp32p4", lib=p4_library)
        assert result.returncode != 0
        assert "some_export" in result.stderr
        assert not lib.exists()


class TestWhereCargoRuns:
    """build.sh: the PC or Docker"""

    def test_with_the_pinned_toolchain_runs_it_on_the_pc(self, build):
        result, log, _ = build("linux", ("rustup", "docker"), PC_TRIPLE)
        assert result.returncode == 0, result.stderr
        assert f"rustup run {CHANNEL} cargo build" in log
        assert f"--target {PC_TRIPLE}" in log
        assert "docker" not in log

    def test_with_another_cargo_first_on_path_uses_rustups(self, build):
        result, log, _ = build("linux", ("rustup", "cargo", "docker"), PC_TRIPLE)
        assert result.returncode == 0, result.stderr
        assert not any(line.startswith("cargo") for line in log.splitlines())

    def test_with_a_cargo_that_is_not_rustups_builds_in_docker(self, build):
        _, log, _ = build("linux", ("cargo", "docker"))
        assert not any(line.startswith("cargo") for line in log.splitlines())
        assert f"rust:{CHANNEL}-slim" in log

    def test_with_rustup_but_another_target_builds_in_docker(self, build):
        _, log, _ = build("linux", ("rustup", "cargo", "docker"), P4_TRIPLE)
        assert f"rust:{CHANNEL}-slim" in log

    def test_without_rustup_and_docker_fails_and_names_both(self, build):
        result, _, lib = build("linux", ())
        assert result.returncode != 0
        assert "rustup" in result.stderr
        assert "Docker" in result.stderr
        assert not lib.exists()

    def test_linux_target_in_docker_on_another_system_says_rustup_is_needed(
        self, build
    ):
        result, log, _ = build("linux", system="Darwin")
        assert result.returncode != 0
        assert "rustup is needed" in result.stderr
        assert log == ""

    def test_in_docker_gives_the_files_to_the_calling_user(self, build):
        _, log, _ = build("linux")
        assert f"chown -R {os.getuid()}:{os.getgid()} /out" in log


def test_on_an_unknown_target_fails_with_the_usage(build):
    result, _, _ = build("esp32c6")
    assert result.returncode != 0
    assert "usage" in result.stderr
