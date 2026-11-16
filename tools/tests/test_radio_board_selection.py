"""common/radio_board/radio_board.h picks exactly one radio chip: neither or both OTBR_RADIO_CHIP_* macros fail to compile.

Builds a one-file fixture project on the ESP-IDF linux target; skipped when idf.py is not on PATH.
"""

import os
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent.parent
RADIO_BOARD = ROOT / "common" / "radio_board"

pytestmark = pytest.mark.skipif(
    not shutil.which("idf.py"), reason="needs idf.py (activated ESP-IDF)"
)


def idf_environment():
    """The environment idf.py needs: ESP-IDF's own Python first on PATH, not the one pytest runs in (uvx)."""
    env = dict(os.environ)
    env.pop("VIRTUAL_ENV", None)
    idf_python = env.get("IDF_PYTHON_ENV_PATH")
    if idf_python:
        env["PATH"] = os.pathsep.join([str(Path(idf_python) / "bin"), env["PATH"]])
    return env


@pytest.fixture(scope="module")
def project(tmp_path_factory):
    path = tmp_path_factory.mktemp("radio_board_fixture")
    (path / "CMakeLists.txt").write_text(
        "cmake_minimum_required(VERSION 3.16)\n"
        f'set(EXTRA_COMPONENT_DIRS "{RADIO_BOARD.as_posix()}")\n'
        "set(COMPONENTS main)\n"
        "include($ENV{IDF_PATH}/tools/cmake/project.cmake)\n"
        "foreach(_define IN LISTS FIXTURE_DEFINES)\n"
        '    idf_build_set_property(COMPILE_DEFINITIONS "${_define}=1" APPEND)\n'
        "endforeach()\n"
        "project(radio_board_fixture)\n"
    )
    (path / "main").mkdir()
    (path / "main" / "CMakeLists.txt").write_text(
        'idf_component_register(SRCS "main.c" REQUIRES radio_board)\n'
    )
    (path / "main" / "main.c").write_text(
        '#include "radio_board.h"\nvoid app_main(void) { (void)RADIO_PIN_CS; }\n'
    )
    return path


def build(project, name, defines):
    """Configure and build on linux with the given macros; returns the finished process (stdout and stderr merged)."""
    build_dir = project / f"build_{name}"
    return subprocess.run(
        [
            "idf.py",
            "--preview",
            "-B",
            str(build_dir),
            f"-DSDKCONFIG={project / ('sdkconfig_' + name)}",
            "-DIDF_TARGET=linux",
            f"-DFIXTURE_DEFINES={';'.join(defines)}",
            "build",
        ],
        cwd=project,
        env=idf_environment(),
        check=False,
        capture_output=True,
        text=True,
    )


def test_neither_chip_macro_fails_to_compile(project):
    result = build(project, "neither", [])
    assert result.returncode != 0
    assert "radio_board.h" in result.stdout + result.stderr
    assert "exactly one radio chip" in result.stdout + result.stderr


def test_both_chip_macros_fail_to_compile(project):
    result = build(
        project, "both", ["OTBR_RADIO_CHIP_ESP32C6", "OTBR_RADIO_CHIP_ESP32C5"]
    )
    assert result.returncode != 0
    assert "exactly one radio chip" in result.stdout + result.stderr


def test_one_chip_macro_compiles(project):
    result = build(project, "one", ["OTBR_RADIO_CHIP_ESP32C5"])
    assert result.returncode == 0, result.stdout + result.stderr
