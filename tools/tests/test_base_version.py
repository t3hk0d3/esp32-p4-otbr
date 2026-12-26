"""tools/base_version.cmake: the frozen updater's version is content-addressed.

Uses a throwaway git repository and CMake project in a temp directory; the real repository is never touched.
"""

import re
import shutil
import subprocess
import time
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent.parent
BASE_VERSION_CMAKE = ROOT / "tools" / "base_version.cmake"

pytestmark = pytest.mark.skipif(
    not (shutil.which("cmake") and shutil.which("git")),
    reason="needs cmake and git",
)

VERSION = re.compile(r"BASE=(\S+)")

INPUTS = {
    "IDF_VERSION": "v6.1\n",
    "radio_updater/main/updater_main.c": "int main_a;\n",
    "radio_updater/main/updater_core.c": "int core_a;\n",
    "radio_updater/sdkconfig.defaults": "CONFIG_A=y\n",
    "radio_updater/sdkconfig.defaults.esp32c5": "CONFIG_C5=y\n",
    "radio_updater/CMakeLists.txt": "project(x)\n",
    "common/rcp_sync_proto/rcp_sync_proto.c": "int proto_a;\n",
    "common/rcp_sync_proto/include/rcp_sync_proto.h": "int proto_h;\n",
    "common/radio_board/radio_board.h": "int board_a;\n",
    "common/radio_board/partitions_radio.csv": "nvs,data,nvs,0x9000,0x6000\n",
    "common/radio_board/CMakeLists.txt": "idf_component_register()\n",
    "common/radio_board/radio_esp32c6.h": "int c6_facts;\n",
    "common/radio_board/radio_esp32c5.h": "int c5_facts;\n",
}
UNRELATED = {
    "p4/main/app_main.c": "int p4;\n",
    "README.md": "readme\n",
    "common/rcp_sync_proto/test_host/main/test_proto.c": "int host_test;\n",
    "common/rcp_sync_proto/test_host/build/junk.o": "obj\n",
    "radio_updater/build/c6_updater.bin": "bin\n",
}


def run(args, cwd):
    return subprocess.run(
        args, cwd=cwd, check=True, capture_output=True, text=True
    ).stdout


def write(repo, name, text):
    path = repo / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)


def commit(repo, message):
    run(["git", "add", "-A", "-f", "."], repo)
    run(["git", "commit", "-q", "-m", message], repo)


@pytest.fixture
def repo(tmp_path):
    repo = tmp_path / "repo"
    write(repo, "tools/placeholder", "")
    shutil.copy(BASE_VERSION_CMAKE, repo / "tools" / "base_version.cmake")
    for name, text in {**INPUTS, **UNRELATED}.items():
        write(repo, name, text)
    write(
        repo,
        "CMakeLists.txt",
        "cmake_minimum_required(VERSION 3.16)\n"
        "include(${CMAKE_CURRENT_LIST_DIR}/tools/base_version.cmake)\n"
        'message(STATUS "BASE=${PROJECT_VER}")\n',
    )
    run(["git", "init", "-q", "-b", "main"], repo)
    run(["git", "config", "user.email", "t@example.com"], repo)
    run(["git", "config", "user.name", "t"], repo)
    commit(repo, "first")
    return repo


def configure(repo, radio_chip="esp32c6"):
    shutil.rmtree(repo / "build", ignore_errors=True)
    out = run(["cmake", "-S", ".", "-B", "build", f"-DIDF_TARGET={radio_chip}"], repo)
    return VERSION.search(out).group(1)


def test_version_has_the_base_prefix_and_fits_the_app_descriptor(repo):
    version = configure(repo)
    assert re.fullmatch(r"base-[0-9a-f]{8}", version)
    assert len(version) <= 30


def test_new_commit_of_an_unrelated_file_keeps_the_version(repo):
    first = configure(repo)
    write(repo, "p4/main/app_main.c", "int p4_changed;\n")
    commit(repo, "second")
    assert configure(repo) == first


def test_later_build_time_keeps_the_version(repo):
    first = configure(repo)
    time.sleep(1.1)
    assert configure(repo) == first


def test_touching_an_input_without_changing_it_keeps_the_version(repo):
    first = configure(repo)
    time.sleep(1.1)
    (repo / "radio_updater/main/updater_core.c").touch()
    assert configure(repo) == first


def test_dirty_work_tree_of_an_unrelated_file_keeps_the_version(repo):
    first = configure(repo)
    write(repo, "README.md", "edited\n")
    assert configure(repo) == first


def test_changes_below_test_host_and_build_directories_keep_the_version(repo):
    first = configure(repo)
    write(repo, "common/rcp_sync_proto/test_host/main/test_proto.c", "int other;\n")
    write(repo, "common/rcp_sync_proto/test_host/build/junk.o", "other\n")
    write(repo, "radio_updater/build/c6_updater.bin", "other\n")
    assert configure(repo) == first


@pytest.mark.parametrize(
    "name",
    [
        "radio_updater/main/updater_main.c",
        "common/rcp_sync_proto/rcp_sync_proto.c",
        "common/rcp_sync_proto/include/rcp_sync_proto.h",
        "common/radio_board/radio_board.h",
        "common/radio_board/partitions_radio.csv",
        "common/radio_board/CMakeLists.txt",
        "common/radio_board/radio_esp32c6.h",
        "radio_updater/sdkconfig.defaults",
        "radio_updater/CMakeLists.txt",
    ],
)
def test_changing_an_input_changes_the_version(repo, name):
    first = configure(repo)
    write(repo, name, "changed\n")
    assert configure(repo) != first


def test_an_idf_patch_release_keeps_the_version(repo):
    first = configure(repo)
    write(repo, "IDF_VERSION", "v6.1.1\n")
    assert configure(repo) == first


def test_an_idf_minor_release_changes_the_version(repo):
    write(repo, "IDF_VERSION", "v6.1.1\n")
    first = configure(repo)
    write(repo, "IDF_VERSION", "v6.2\n")
    assert configure(repo) != first


@pytest.mark.parametrize(
    "text", ["6.1\n", "v6\n", "v6.1-rc1\n", "release/v6.1\n", "v6.1.1.1\n", ""]
)
def test_an_idf_version_that_is_not_a_release_fails_the_configure(repo, text):
    write(repo, "IDF_VERSION", text)
    result = subprocess.run(
        ["cmake", "-S", ".", "-B", "build", "-DIDF_TARGET=esp32c6"],
        cwd=repo,
        check=False,
        capture_output=True,
        text=True,
    )
    assert result.returncode != 0
    assert "IDF_VERSION" in result.stderr


def test_adding_a_source_file_to_an_input_directory_changes_the_version(repo):
    first = configure(repo)
    write(repo, "radio_updater/main/extra.c", "int extra;\n")
    assert configure(repo) != first


def test_moving_the_checkout_keeps_the_version(repo, tmp_path):
    first = configure(repo)
    moved = tmp_path / "elsewhere"
    shutil.copytree(repo, moved, ignore=shutil.ignore_patterns("build"))
    assert configure(moved) == first


@pytest.mark.parametrize(
    "name",
    [
        "radio_updater/main/.updater_main.c.swp",
        "radio_updater/main/updater_main.c~",
        "common/radio_board/.DS_Store",
        "common/rcp_sync_proto/#rcp_sync_proto.c#",
    ],
)
def test_editor_and_os_junk_files_keep_the_version(repo, name):
    first = configure(repo)
    write(repo, name, "junk\n")
    assert configure(repo) == first


def test_a_different_radio_chip_gives_a_different_version(repo):
    assert configure(repo, "esp32c5") != configure(repo, "esp32c6")


def test_a_radio_chip_without_its_own_defaults_file_still_differs(repo):
    (repo / "radio_updater/sdkconfig.defaults.esp32c5").unlink()
    assert configure(repo, "esp32c5") != configure(repo, "esp32c6")


@pytest.mark.parametrize("radio_chip", ["esp32c6", "esp32c5"])
def test_the_same_sources_and_radio_chip_give_the_same_version_on_every_run(
    repo, radio_chip
):
    first = configure(repo, radio_chip)
    time.sleep(1.1)
    assert configure(repo, radio_chip) == first


def test_changing_the_chips_own_defaults_changes_its_version(repo):
    first = configure(repo, "esp32c5")
    write(repo, "radio_updater/sdkconfig.defaults.esp32c5", "CONFIG_C5_OTHER=y\n")
    assert configure(repo, "esp32c5") != first


def test_changing_another_chips_defaults_keeps_the_version(repo):
    first = configure(repo, "esp32c6")
    write(repo, "radio_updater/sdkconfig.defaults.esp32c5", "CONFIG_C5_OTHER=y\n")
    assert configure(repo, "esp32c6") == first


@pytest.mark.parametrize(
    ("radio_chip", "other"), [("esp32c6", "esp32c5"), ("esp32c5", "esp32c6")]
)
def test_changing_another_chips_facts_header_keeps_the_version(
    repo, radio_chip, other
):
    first = configure(repo, radio_chip)
    write(repo, f"common/radio_board/radio_{other}.h", "int other_changed;\n")
    assert configure(repo, radio_chip) == first


@pytest.mark.parametrize("radio_chip", ["esp32c6", "esp32c5"])
def test_changing_the_chips_own_facts_header_changes_its_version(repo, radio_chip):
    first = configure(repo, radio_chip)
    write(repo, f"common/radio_board/radio_{radio_chip}.h", "int own_changed;\n")
    assert configure(repo, radio_chip) != first


def test_adding_a_shared_file_to_the_radio_board_changes_the_version(repo):
    first = configure(repo)
    write(repo, "common/radio_board/radio_shared.h", "int shared;\n")
    assert configure(repo) != first


def test_adding_a_facts_header_of_a_new_chip_keeps_the_version(repo):
    first = configure(repo)
    write(repo, "common/radio_board/radio_esp32h2.h", "int h2_facts;\n")
    assert configure(repo) == first


def test_without_a_radio_chip_the_configure_fails(repo):
    result = subprocess.run(
        ["cmake", "-S", ".", "-B", "build"],
        cwd=repo,
        check=False,
        capture_output=True,
        text=True,
    )
    assert result.returncode != 0
    assert "IDF_TARGET" in result.stderr
