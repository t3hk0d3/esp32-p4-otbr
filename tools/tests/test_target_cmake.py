"""tools/target.cmake: the board and chip ids of the target become C string macros.

Uses a throwaway CMake project; idf_build_set_property is replaced by a function that prints what it is given.
"""

import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent.parent
TARGET_CMAKE = ROOT / "tools" / "target.cmake"

pytestmark = pytest.mark.skipif(not shutil.which("cmake"), reason="needs cmake")


@pytest.fixture
def project(tmp_path):
    (tmp_path / "CMakeLists.txt").write_text(
        "cmake_minimum_required(VERSION 3.16)\n"
        "project(target NONE)\n"
        "function(idf_build_set_property name value)\n"
        '    message(STATUS "SET ${name} ${value}")\n'
        "endfunction()\n"
        f"include({TARGET_CMAKE.as_posix()})\n"
    )
    return tmp_path


def configure(project, *defines):
    return subprocess.run(
        ["cmake", "-S", ".", "-B", "build", *defines],
        cwd=project,
        check=False,
        capture_output=True,
        text=True,
    )


IDS = ["-DOTBR_BOARD_ID=Board-1", "-DOTBR_CHIP_ID=Chip-2.0"]
RADIO = ["-DOTBR_RADIO_CHIP=esp32c6", "-DOTBR_USB_FULL_SPEED=1"]


def test_both_ids_become_c_string_macros(project):
    result = configure(project, *IDS, *RADIO)
    assert result.returncode == 0, result.stderr
    assert 'SET COMPILE_DEFINITIONS OTBR_BOARD_ID="Board-1"' in result.stdout
    assert 'SET COMPILE_DEFINITIONS OTBR_CHIP_ID="Chip-2.0"' in result.stdout


@pytest.mark.parametrize(
    "defines, missing",
    [
        (["-DOTBR_CHIP_ID=Chip-2.0", *RADIO], "OTBR_BOARD_ID"),
        (["-DOTBR_BOARD_ID=Board-1", *RADIO], "OTBR_CHIP_ID"),
        ([], "OTBR_BOARD_ID"),
        ([*IDS, "-DOTBR_USB_FULL_SPEED=1"], "OTBR_RADIO_CHIP"),
        ([*IDS, "-DOTBR_RADIO_CHIP=esp32c6"], "OTBR_USB_FULL_SPEED"),
    ],
)
def test_a_missing_fact_fails_the_configure_step(project, defines, missing):
    result = configure(project, *defines)
    assert result.returncode != 0
    assert missing in result.stderr


def test_esp32c6_defines_both_radio_macros_and_the_usb_speed(project):
    result = configure(project, *IDS, *RADIO)
    assert result.returncode == 0, result.stderr
    assert 'SET COMPILE_DEFINITIONS OTBR_RADIO_CHIP="esp32c6"' in result.stdout
    assert "SET COMPILE_DEFINITIONS OTBR_RADIO_CHIP_ESP32C6=1" in result.stdout
    assert "SET COMPILE_DEFINITIONS OTBR_USB_FULL_SPEED=1" in result.stdout


def test_esp32c5_defines_the_c5_macro(project):
    result = configure(
        project, *IDS, "-DOTBR_RADIO_CHIP=esp32c5", "-DOTBR_USB_FULL_SPEED=0"
    )
    assert result.returncode == 0, result.stderr
    assert "SET COMPILE_DEFINITIONS OTBR_RADIO_CHIP_ESP32C5=1" in result.stdout
    assert "OTBR_RADIO_CHIP_ESP32C6" not in result.stdout
    assert "SET COMPILE_DEFINITIONS OTBR_USB_FULL_SPEED=0" in result.stdout


def test_an_unknown_radio_chip_fails_the_configure_step(project):
    result = configure(
        project, *IDS, "-DOTBR_RADIO_CHIP=esp32x", "-DOTBR_USB_FULL_SPEED=0"
    )
    assert result.returncode != 0
    assert "esp32x" in result.stderr
