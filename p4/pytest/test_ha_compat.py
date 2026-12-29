"""Home Assistant compatibility (BDD: Task 21, HA compatibility): tools/otbr_compat.py against the board.

The driver runs every python-otbr-api call of HA's `otbr` integration, ends with the destructive `factory_reset`
and re-provisions the dataset it started with. Single network mode (REST writes allowed on the only address).
Optional split-mode checks run when the environment names the addresses (see TestSplitModePolicy).
With the login on, python-otbr-api only reads (TestPythonOtbrApiWithAToken): the board keeps its network.
"""

import asyncio
import os
import subprocess
import sys
from pathlib import Path

import aiohttp
import pytest
import python_otbr_api
import requests
from board_auth import expect_answer, secrets_hidden
from conftest import require_border_router, wait_ot_state

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "tools"))

from dataset_tlvs import same_tlvs

DRIVER = REPO / "tools" / "otbr_compat.py"
DRIVER_TIMEOUT_S = 540
LEADER_TIMEOUT_S = 90


def run_driver(url, *extra):
    return subprocess.run(
        [sys.executable, str(DRIVER), "--url", url, *extra],
        capture_output=True,
        text=True,
        timeout=DRIVER_TIMEOUT_S,
        check=False,
    )


@pytest.fixture
def base_url(board_ip):
    return f"http://{board_ip}"


class TestEveryPythonOtbrApiCall:
    """tools/otbr_compat.py, single network mode"""

    def test_succeeds_against_the_board(self, dut, stored_dataset, base_url):
        # On every python-otbr-api call used by the HA otbr integration: succeeds against the board.
        wait_ot_state(dut, {"leader"}, LEADER_TIMEOUT_S)
        result = run_driver(base_url)
        assert result.returncode == 0, result.stdout + result.stderr
        assert result.stdout.rstrip().endswith("ALL OK")

    def test_leaves_the_stored_dataset_in_place(self, dut, stored_dataset, base_url):
        # The run restores the board: the dataset of the start is the active dataset afterwards and Thread runs.
        wait_ot_state(dut, {"leader"}, LEADER_TIMEOUT_S)
        result = run_driver(base_url)
        assert result.returncode == 0, result.stdout + result.stderr
        response = requests.get(
            f"{base_url}/node/dataset/active",
            headers={"Accept": "text/plain"},
            timeout=10,
        )
        assert same_tlvs(
            bytes.fromhex(response.text.strip()), bytes.fromhex(stored_dataset)
        )
        assert requests.get(f"{base_url}/node/state", timeout=10).json() in {
            "leader",
            "router",
            "child",
        }

    def test_unreachable_board_exits_non_zero_naming_the_call(self):
        # On the first call failing: exits non-zero and prints the failing call.
        result = run_driver("http://127.0.0.1:1")
        assert result.returncode != 0
        assert "FAIL get_api_version" in result.stdout


def read_everything(url):
    """The result of every read call of HA's `otbr` integration, by name. `url` is a Secret."""

    async def go():
        async with aiohttp.ClientSession() as session:
            otbr = python_otbr_api.OTBR(url.reveal(), session, timeout=20)
            return {
                call.__name__: await call()
                for call in (
                    otbr.get_api_version,
                    otbr.get_active_dataset_tlvs,
                    otbr.get_active_dataset,
                    otbr.get_pending_dataset_tlvs,
                    otbr.get_border_agent_id,
                    otbr.get_extended_address,
                    otbr.get_coprocessor_version,
                    otbr.get_ephemeral_key_enabled,
                )
            }

    with secrets_hidden("python-otbr-api"):
        return asyncio.run(go())


class TestPythonOtbrApiWithAToken:
    """python-otbr-api with http://ha:<token>@<board>, the URL Home Assistant is paired with"""

    def test_reads_the_same_after_the_login_goes_on(self, base_url, board_auth):
        # On auth turned on after pairing: reads the active dataset, and everything else it read before.
        require_border_router(base_url)
        token = board_auth.create_token("thread")
        url = token.url("http", "ha", board_auth.address)
        before = read_everything(url)
        if before["get_active_dataset_tlvs"] is None:
            pytest.skip(
                "the board has no active dataset, and this test does not make one"
            )
        board_auth.enable()
        after = read_everything(url)
        # Names only: a dataset holds the network key.
        changed = [name for name in before if before[name] != after[name]]
        assert changed == []

    def test_the_token_is_refused_on_the_device_api(self, board_auth):
        # On GET /device/status with the same token: 403.
        token = board_auth.create_token("thread")
        board_auth.enable()
        response = board_auth.request("GET", "/device/status", token.credential)
        body = expect_answer(response, requests.codes.forbidden, "forbidden")
        assert body["detail"] == "scope thread cannot read"


@pytest.mark.skipif(
    not os.environ.get("COMPAT_MGMT_URL"),
    reason="split-mode check needs COMPAT_MGMT_URL (management address of a board in split mode)",
)
class TestSplitModePolicy:
    """tools/otbr_compat.py --expect-writes-refused against the management address of a split-mode board"""

    def test_first_write_on_the_management_address_is_refused_with_403(self):
        result = run_driver(os.environ["COMPAT_MGMT_URL"], "--expect-writes-refused")
        assert result.returncode == 0, result.stdout + result.stderr
        assert "first write is refused with 403" in result.stdout


@pytest.mark.skipif(
    not os.environ.get("COMPAT_THREAD_BB_URL"),
    reason="split-mode check needs COMPAT_THREAD_BB_URL (thread_bb address of a board in split mode, reachable from the host)",
)
class TestSplitModeThreadBb:
    """tools/otbr_compat.py against the thread_bb address of a split-mode board"""

    def test_every_call_succeeds_on_thread_bb(self):
        result = run_driver(os.environ["COMPAT_THREAD_BB_URL"])
        assert result.returncode == 0, result.stdout + result.stderr
