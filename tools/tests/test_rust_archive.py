"""tools/rust_archive.sh: the steps both Rust libraries of the P4 share. Needs the riscv32-esp-elf tools for the archives."""

import os
import shutil
import stat
import subprocess
from pathlib import Path

import pytest
from rust_objects import SOFT, archive, compile_object, members, needs_riscv

ROOT = Path(__file__).resolve().parent.parent.parent
SCRIPT = ROOT / "tools/rust_archive.sh"


def call(command, *args, env=None):
    return subprocess.run(
        [
            "bash",
            "-c",
            f'set -euo pipefail; source "{SCRIPT}"; {command} "$@"',
            "_",
            *map(str, args),
        ],
        capture_output=True,
        text=True,
        check=False,
        env=env,
    )


class TestChannel:
    """rust_channel"""

    def test_on_the_pin_file_prints_the_channel(self, tmp_path):
        pin = tmp_path / "rust-toolchain.toml"
        pin.write_text('# a comment\n[toolchain]\nchannel = "1.42"\n')
        assert call("rust_channel", pin).stdout == "1.42\n"

    def test_by_default_reads_the_repository_pin(self):
        assert (
            f'channel = "{call("rust_channel").stdout.strip()}"'
            in (ROOT / "p4/rust-toolchain.toml").read_text()
        )

    def test_on_a_file_without_a_channel_fails_and_names_the_file(self, tmp_path):
        pin = tmp_path / "rust-toolchain.toml"
        pin.write_text("[toolchain]\n")
        result = call("rust_channel", pin)
        assert result.returncode != 0
        assert str(pin) in result.stderr


def fake_tool(path):
    path.parent.mkdir(parents=True)
    path.write_text("#!/bin/sh\n")
    path.chmod(path.stat().st_mode | stat.S_IXUSR)
    return path


class TestBinutil:
    """rust_binutil"""

    def environment(self, tmp_path, path=""):
        return {
            "PATH": f"{path}:/usr/bin:/bin",
            "HOME": str(tmp_path),
            "IDF_TOOLS_PATH": str(tmp_path / "tools-path"),
        }

    def installed(self, tmp_path, version):
        return fake_tool(
            tmp_path
            / "tools-path/tools/riscv32-esp-elf"
            / version
            / "riscv32-esp-elf/bin/riscv32-esp-elf-ar"
        )

    def test_on_a_tool_on_path_prints_that_path(self, tmp_path):
        tool = fake_tool(tmp_path / "bin/riscv32-esp-elf-ar")
        self.installed(tmp_path, "esp-15")
        env = self.environment(tmp_path, tool.parent)
        assert call("rust_binutil", "ar", env=env).stdout == f"{tool}\n"

    def test_on_a_tool_in_the_idf_directory_prints_the_highest_version(self, tmp_path):
        self.installed(tmp_path, "esp-14")
        newest = self.installed(tmp_path, "esp-15")
        env = self.environment(tmp_path)
        assert call("rust_binutil", "ar", env=env).stdout == f"{newest}\n"

    def test_on_no_such_tool_fails_and_says_to_activate_esp_idf(self, tmp_path):
        result = call("rust_binutil", "ar", env=self.environment(tmp_path))
        assert result.returncode != 0
        assert "activate ESP-IDF" in result.stderr


@needs_riscv
class TestDropSoftFloat:
    """rust_drop_soft_float"""

    def test_on_soft_float_members_removes_only_them(self, tmp_path):
        lib = archive(
            tmp_path / "lib.a",
            compile_object(tmp_path / "hard.o", "int a;"),
            compile_object(tmp_path / "soft.o", "int b;", SOFT),
        )
        result = call("rust_drop_soft_float", lib)
        assert result.returncode == 0, result.stderr
        assert members(lib) == ["hard.o"]
        assert "soft.o" in result.stdout

    def test_on_two_members_of_the_same_name_fails_and_names_them(self, tmp_path):
        one = compile_object(tmp_path / "same.o", "int a;")
        lib = archive(tmp_path / "lib.a", one, one)
        result = call("rust_drop_soft_float", lib)
        assert result.returncode != 0
        assert "same.o" in result.stderr

    def test_on_a_member_that_is_no_object_fails_and_names_it(self, tmp_path):
        text = tmp_path / "readme.txt"
        text.write_text("not an object")
        result = call("rust_drop_soft_float", archive(tmp_path / "lib.a", text))
        assert result.returncode != 0
        assert "readme.txt" in result.stderr


@needs_riscv
class TestImports:
    """rust_imports"""

    def test_prints_once_what_no_member_defines(self, tmp_path):
        lib = archive(
            tmp_path / "lib.a",
            compile_object(
                tmp_path / "a.o",
                "void in(void); void out(void); void f(void) { in(); out(); }",
            ),
            compile_object(
                tmp_path / "b.o",
                "void out(void); void in(void) { out(); }",
            ),
        )
        assert call("rust_imports", lib).stdout == "out\n"

    def test_on_a_file_that_nm_cannot_read_fails(self, tmp_path):
        lib = tmp_path / "lib.a"
        lib.write_text("not a library")
        result = call("rust_imports", lib)
        assert result.returncode != 0
        assert str(lib) in result.stderr


class TestForbidAllocator:
    """rust_forbid_allocator"""

    @pytest.mark.parametrize(
        "name",
        ["malloc", "calloc", "realloc", "free", "heap_caps_malloc", "heap_caps_x"],
    )
    def test_on_an_allocator_import_fails_and_names_it(self, name):
        result = call("rust_forbid_allocator", f"abort\n{name}\nmemcpy")
        assert result.returncode != 0
        assert name in result.stderr

    def test_on_none_of_them_succeeds(self):
        imports = "abort\nzigbee_heap_free\nfreeze"
        assert call("rust_forbid_allocator", imports).returncode == 0


class TestHostHasTarget:
    """rust_host_has: may cargo run on this PC?"""

    def run(self, tmp_path, rustup=None):
        bin_dir = tmp_path / "bin"
        bin_dir.mkdir()
        if rustup is not None:
            tool = bin_dir / "rustup"
            tool.write_text(f'#!/bin/sh\necho "$*" >>{tmp_path}/args\n{rustup}\n')
            tool.chmod(0o755)
        bash = shutil.which("bash")
        for name in ("sed", "grep", "dirname"):
            os.symlink(shutil.which(name), bin_dir / name)
        return subprocess.run(
            [bash, "-c", f'source "{SCRIPT}"; rust_host_has the-target'],
            env={"PATH": str(bin_dir)},
            check=False,
            capture_output=True,
            text=True,
        ).returncode

    def test_with_the_target_in_the_pinned_toolchain_says_yes(self, tmp_path):
        assert self.run(tmp_path, "echo other; echo the-target") == 0
        channel = call("rust_channel").stdout.strip()
        assert channel in (tmp_path / "args").read_text()

    def test_without_the_target_says_no(self, tmp_path):
        assert self.run(tmp_path, "echo the-target-2") != 0

    def test_without_the_toolchain_says_no(self, tmp_path):
        assert self.run(tmp_path, "exit 1") != 0

    def test_without_rustup_says_no(self, tmp_path):
        assert self.run(tmp_path) != 0
