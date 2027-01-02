"""Small RISC-V objects and archives for the tests of the Rust build scripts."""

import shutil
import subprocess

import pytest

GCC = "riscv32-esp-elf-gcc"
AR = "riscv32-esp-elf-ar"
HARD = ("-march=rv32imafc", "-mabi=ilp32f")
SOFT = ("-march=rv32imac", "-mabi=ilp32")
needs_riscv = pytest.mark.skipif(
    shutil.which(GCC) is None, reason=f"{GCC} not on PATH (activate ESP-IDF)"
)


def compile_object(path, source, abi=HARD):
    subprocess.run(
        [GCC, *abi, "-ffreestanding", "-x", "c", "-c", "-", "-o", path],
        input=source,
        text=True,
        check=True,
    )
    return path


def archive(path, *members):
    subprocess.run([AR, "qcs", path, *members], check=True)
    return path


def members(path):
    return subprocess.run(
        [AR, "t", path], capture_output=True, text=True, check=True
    ).stdout.split()
