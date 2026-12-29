"""tools/ot_radio_port.cmake: the generated openthread component, with the address solicit filter in mle_ftd.cpp.

Uses a throwaway CMake project and a fake IDF tree (IDF_PATH) whose components/openthread holds small files with the
v6.1.1 texts the script replaces, and sibling files and directories on every level of the path to mle_ftd.cpp.
"""

import hashlib
import os
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent.parent
SCRIPT = ROOT / "tools" / "ot_radio_port.cmake"

pytestmark = pytest.mark.skipif(not shutil.which("cmake"), reason="needs cmake")

FIRST_GIT = """execute_process(
    COMMAND git rev-parse --short HEAD
    WORKING_DIRECTORY ${CMAKE_CURRENT_SOURCE_DIR}
    OUTPUT_VARIABLE IDF_VERSION_FOR_OPENTHREAD_PACKAGE OUTPUT_STRIP_TRAILING_WHITESPACE
)
"""
SECOND_GIT = """execute_process(
    COMMAND git rev-parse --short HEAD
    WORKING_DIRECTORY ${CMAKE_CURRENT_SOURCE_DIR}/openthread
    OUTPUT_VARIABLE OPENTHREAD_VERSION OUTPUT_STRIP_TRAILING_WHITESPACE
)
"""
CMAKELISTS = (
    "# openthread\n" + FIRST_GIT + "\n" + SECOND_GIT + "\nidf_component_register()\n"
)

RADIO_SPINEL = """#include "esp_openthread_radio.h"
#include "esp_spi_spinel_interface.hpp"

using esp::openthread::SpiSpinelInterface;
static SpinelInterfaceAdapter<SpiSpinelInterface> s_spinel_interface;

static otRadioCaps s_radio_caps = (OT_RADIO_CAPS_ENERGY_SCAN       |
#if CONFIG_OPENTHREAD_RX_ON_WHEN_IDLE
                                   OT_RADIO_CAPS_RX_ON_WHEN_IDLE   |
#endif
                                   OT_RADIO_CAPS_TRANSMIT_SEC      |
                                   OT_RADIO_CAPS_RECEIVE_TIMING    |
                                   OT_RADIO_CAPS_TRANSMIT_TIMING   |
                                   OT_RADIO_CAPS_ACK_TIMEOUT       |
                                   OT_RADIO_CAPS_SLEEP_TO_TX       |
                                   OT_RADIO_CAPS_CSMA_BACKOFF      |
                                   OT_RADIO_CAPS_TRANSMIT_RETRIES);

otRadioCaps otPlatRadioGetCaps(otInstance *aInstance)
{
    s_radio_caps = s_radio.GetRadioCaps();
    return s_radio_caps;
}
"""

INCLUDE_LINE = '#include "mle.hpp"\n'
LOOKUP_LINE = "    aInfo.mRouter = mRouterTable.FindRouter(aInfo.mExtAddress);\n"
FILTER_CALL = "VerifyOrExit(!ot_port_address_solicit_refused(aInfo.mExtAddress.m8));"
FILTER_INCLUDE = '#include "ot_port_solicit_filter.h"'

MLE_FTD = (
    "/* mle_ftd.cpp */\n"
    + INCLUDE_LINE
    + """
#if OPENTHREAD_FTD

void Mle::HandleLinkRequest(void)
{
    router = mRouterTable.FindRouter(aInfo.mExtAddress);
}

void Mle::ProcessAddressSolicit(AddrSolicitInfo &aInfo)
{
    aInfo.mResponse = kAddrSolicitNoAddressAvailable;
    aInfo.mRouter   = nullptr;

"""
    + LOOKUP_LINE
    + """
exit:
    return;
}

#endif
"""
)

# The path from the component to mle_ftd.cpp: each level is a real directory in the generated component.
REAL_DIRS = (
    "openthread",
    "openthread/src",
    "openthread/src/core",
    "openthread/src/core/thread",
)


@pytest.fixture
def idf(tmp_path):
    ot = tmp_path / "idf" / "components" / "openthread"
    files = {
        "CMakeLists.txt": CMAKELISTS,
        "Kconfig": "# Kconfig\n",
        "lib/libopenthread.a": "lib\n",
        "include/esp_openthread.h": "/* api */\n",
        "src/esp_openthread.cpp": "/* main */\n",
        "src/spinel/spinel_driver.cpp": "/* spinel */\n",
        "src/port/esp_openthread_radio_spinel.cpp": RADIO_SPINEL,
        "src/port/esp_openthread_alarm.c": "/* alarm */\n",
        "openthread/README.md": "readme\n",
        "openthread/include/openthread/thread.h": "/* thread */\n",
        "openthread/src/CMakeLists.txt": "# src\n",
        "openthread/src/lib/spinel/spinel.h": "/* spinel */\n",
        "openthread/src/core/BUILD.gn": "# gn\n",
        "openthread/src/core/api/thread_api.cpp": "/* api */\n",
        "openthread/src/core/thread/mle.hpp": "/* mle */\n",
        "openthread/src/core/thread/mle_router.cpp": "/* router */\n",
        "openthread/src/core/thread/tmf/tmf.hpp": "/* tmf */\n",
        "openthread/src/core/thread/mle_ftd.cpp": MLE_FTD,
    }
    for name, text in files.items():
        path = ot / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
    return tmp_path / "idf"


@pytest.fixture
def project(tmp_path):
    proj = tmp_path / "proj"
    proj.mkdir()
    (proj / "CMakeLists.txt").write_text(
        "cmake_minimum_required(VERSION 3.16)\n"
        "project(port NONE)\n"
        f"include({SCRIPT.as_posix()})\n"
    )
    return proj


def configure(project, idf):
    return subprocess.run(
        ["cmake", "-S", ".", "-B", "build"],
        cwd=project,
        env={**os.environ, "IDF_PATH": str(idf)},
        check=False,
        capture_output=True,
        text=True,
    )


def configured(project, idf):
    result = configure(project, idf)
    assert result.returncode == 0, result.stderr
    return result


def idf_ot(idf):
    return idf / "components" / "openthread"


def generated(project):
    return project / "build" / "ot_port_components" / "openthread"


def snapshot(root):
    """Every entry below `root` (not following links) with its kind and, for files, a content hash."""
    entries = {}
    for directory, dirs, files in os.walk(root):
        for name in dirs + files:
            path = Path(directory) / name
            rel = path.relative_to(root).as_posix()
            if path.is_symlink():
                entries[rel] = ("link", os.readlink(path))
            elif path.is_dir():
                entries[rel] = ("dir", None)
            else:
                entries[rel] = ("file", hashlib.sha256(path.read_bytes()).hexdigest())
    return entries


def mle_ftd(project):
    return generated(project) / "openthread" / "src" / "core" / "thread" / "mle_ftd.cpp"


class TestFreshBuildDirectory:
    def test_the_path_to_mle_ftd_is_real_directories(self, project, idf):
        configured(project, idf)
        for rel in REAL_DIRS:
            path = generated(project) / rel
            assert path.is_dir(), rel
            assert not path.is_symlink(), rel

    def test_every_other_entry_on_the_path_is_a_symlink_into_idf(self, project, idf):
        configured(project, idf)
        kept = {
            "openthread": "src",
            "openthread/src": "core",
            "openthread/src/core": "thread",
            "openthread/src/core/thread": "mle_ftd.cpp",
        }
        for rel, own in kept.items():
            names = sorted(p.name for p in (idf_ot(idf) / rel).iterdir())
            assert len(names) > 1, rel
            for name in names:
                if name == own:
                    continue
                link = generated(project) / rel / name
                assert link.is_symlink(), f"{rel}/{name}"
                assert link.resolve() == (idf_ot(idf) / rel / name).resolve(), (
                    f"{rel}/{name}"
                )

    def test_mle_ftd_is_a_real_file_with_the_filter_call_before_the_lookup_and_the_include(
        self, project, idf
    ):
        configured(project, idf)
        path = mle_ftd(project)
        assert path.is_file()
        assert not path.is_symlink()
        lines = path.read_text().splitlines(keepends=True)
        lookup = lines.index(LOOKUP_LINE)
        assert FILTER_CALL in lines[lookup - 1]
        assert "".join(lines).count(FILTER_CALL) == 1
        include = lines.index(INCLUDE_LINE)
        assert lines[include + 1].startswith(FILTER_INCLUDE + " // ot_radio_port:")
        assert any(
            "// ot_radio_port:" in line for line in lines[lookup - 3 : lookup - 1]
        )

    def test_the_generated_cmakelists_runs_both_git_commands_in_idf(self, project, idf):
        configured(project, idf)
        text = (generated(project) / "CMakeLists.txt").read_text()
        assert "${CMAKE_CURRENT_SOURCE_DIR}" not in text
        assert f'WORKING_DIRECTORY "{idf_ot(idf)}"' in text
        assert f'WORKING_DIRECTORY "{idf_ot(idf)}/openthread"' in text

    def test_the_fake_idf_tree_is_unchanged(self, project, idf):
        before = snapshot(idf)
        configured(project, idf)
        assert snapshot(idf) == before


class TestBuildDirectoryWithOpenthreadStillASymlink:
    @pytest.fixture
    def stale(self, project, idf):
        link = generated(project) / "openthread"
        link.parent.mkdir(parents=True)
        link.symlink_to(idf_ot(idf) / "openthread")
        return link

    def test_the_link_is_replaced_by_a_real_directory(self, project, idf, stale):
        configured(project, idf)
        assert not stale.is_symlink()
        assert stale.is_dir()
        assert mle_ftd(project).is_file()
        assert not mle_ftd(project).is_symlink()

    def test_the_fake_idf_tree_is_unchanged(self, project, idf, stale):
        before = snapshot(idf)
        configured(project, idf)
        assert snapshot(idf) == before


class TestSecondConfigureWithNothingChanged:
    def test_the_patched_files_keep_their_mtime(self, project, idf):
        configured(project, idf)
        paths = (
            generated(project) / "CMakeLists.txt",
            generated(project) / "src" / "port" / "esp_openthread_radio_spinel.cpp",
            mle_ftd(project),
        )
        for path in paths:
            # A file reached through a link into IDF would be IDF's own (and its mtime IDF's).
            assert path.resolve().is_relative_to(generated(project).resolve()), path
            os.utime(path, (1_000_000, 1_000_000))
        configured(project, idf)
        for path in paths:
            assert path.stat().st_mtime == 1_000_000, path


class TestMleFtdWithoutTheLookedUpLine:
    def test_the_configure_fails_naming_idfs_mle_ftd(self, project, idf):
        path = idf_ot(idf) / "openthread" / "src" / "core" / "thread" / "mle_ftd.cpp"
        path.write_text(
            MLE_FTD.replace(
                LOOKUP_LINE,
                "    aInfo.mRouter = mRouterTable.Find(aInfo.mExtAddress);\n",
            )
        )
        result = configure(project, idf)
        assert result.returncode != 0
        assert "ot_radio_port: a text to replace is not in" in result.stderr
        assert str(path) in result.stderr.replace("\n", "")


class TestCmakelistsWithoutTheSecondGitCall:
    def test_the_configure_fails_naming_idfs_cmakelists(self, project, idf):
        path = idf_ot(idf) / "CMakeLists.txt"
        path.write_text(CMAKELISTS.replace(SECOND_GIT, ""))
        result = configure(project, idf)
        assert result.returncode != 0
        assert "ot_radio_port: a text to replace is not in" in result.stderr
        assert str(path) in result.stderr.replace("\n", "")
