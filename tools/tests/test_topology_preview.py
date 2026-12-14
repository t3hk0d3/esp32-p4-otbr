"""tools/topology_preview.py: the new UI's Topology page with the committed sample as the board's scan."""

import base64
import http.client
import importlib.util
import json
import sys
import threading
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path

import pytest

TOOLS = Path(__file__).resolve().parent.parent
SAMPLE = TOOLS / "topology_preview" / "sample.json"
INDEX = b"<!doctype html><title>new ui</title>"
STATUS = {"mode": "BR_RUNNING"}


@pytest.fixture(scope="module")
def topology_preview():
    # The tool imports docs_preview from its own directory, as it does when run as a script.
    sys.path.insert(0, str(TOOLS))
    try:
        spec = importlib.util.spec_from_file_location(
            "topology_preview", TOOLS / "topology_preview.py"
        )
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
    finally:
        sys.path.remove(str(TOOLS))
    return module


@pytest.fixture
def sample():
    return json.loads(SAMPLE.read_text())


@pytest.fixture
def ui_dir(tmp_path):
    ui = tmp_path / "ui"
    (ui / "a").mkdir(parents=True)
    (ui / "index.html").write_bytes(INDEX)
    return ui


@pytest.fixture
def recording(tmp_path):
    path = tmp_path / "recording.json"
    body = base64.b64encode(json.dumps(STATUS).encode()).decode()
    path.write_text(
        json.dumps(
            {
                "/device/status": {
                    "status": 200,
                    "type": "application/json",
                    "body": body,
                }
            }
        )
    )
    return path


@pytest.fixture
def ask(topology_preview, ui_dir, recording):
    """Sends `method path` to a preview on a free port (scan of 0 steps); returns (status, headers, body)."""
    scan = topology_preview.Scan(0, topology_preview.load_sample())
    handler = partial(
        topology_preview.Handler,
        recording=topology_preview.Recording(recording),
        board="",
        ui_dir=ui_dir,
        scan=scan,
    )
    server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()

    def send(method, path, body=None):
        conn = http.client.HTTPConnection(
            "127.0.0.1", server.server_address[1], timeout=5
        )
        try:
            conn.request(method, path, body=body)
            r = conn.getresponse()
            return r.status, r.headers, r.read()
        finally:
            conn.close()

    yield send
    server.shutdown()
    server.server_close()
    thread.join()


def progress_total(state):
    p = state["progress"]
    return p["routers"] + p["queried"] + p["children"]["queried"]


class TestScanStateRunningZero:
    """topology_preview.Scan.state: on a GET with --running 0"""

    def test_is_done_with_the_sample_as_the_result(self, topology_preview, sample):
        scan = topology_preview.Scan(0, topology_preview.load_sample())
        state = scan.state(restart=False)
        assert state["state"] == "done"
        assert state["result"] == sample


class TestScanStatePostRunningThree:
    """topology_preview.Scan.state: on a POST with --running 3"""

    def test_is_running_and_the_next_three_gets_run_with_growing_progress_then_done(
        self, topology_preview
    ):
        scan = topology_preview.Scan(3, topology_preview.load_sample())
        assert scan.state(restart=True)["state"] == "running"
        gets = [scan.state(restart=False) for _ in range(3)]
        assert [g["state"] for g in gets] == ["running"] * 3
        totals = [progress_total(g) for g in gets]
        assert totals == sorted(totals) and totals[0] < totals[-1]
        assert scan.state(restart=False)["state"] == "done"


class TestScanStateSecondPost:
    """topology_preview.Scan.state: on a second POST"""

    def test_starts_over(self, topology_preview):
        scan = topology_preview.Scan(2, topology_preview.load_sample())
        scan.state(restart=True)
        for _ in range(3):
            scan.state(restart=False)
        assert scan.state(restart=True)["state"] == "running"
        assert [scan.state(restart=False)["state"] for _ in range(3)] == [
            "running",
            "running",
            "done",
        ]


class TestHandlerUiRoute:
    """topology_preview.Handler: on GET /ui/thread/topology"""

    def test_serves_the_built_uis_index(self, ask):
        status, headers, body = ask("GET", "/ui/thread/topology")
        assert (status, body) == (200, INDEX)
        assert headers["Content-Type"] == "text/html"


class TestHandlerPing:
    """topology_preview.Handler: on POST /ping"""

    def test_answers_the_canned_ping_result(self, ask, topology_preview):
        status, _, body = ask("POST", "/ping", body=b'{"address":"fd00::1"}')
        assert status == 200
        assert json.loads(body) == topology_preview.PING


class TestHandlerRecordedGet:
    """topology_preview.Handler: on another recorded GET"""

    def test_answers_from_the_docs_previews_recording(self, ask):
        status, _, body = ask("GET", "/device/status")
        assert (status, json.loads(body)) == (200, STATUS)


class TestHandlerRouterBans:
    """topology_preview.Handler: on GET /device/thread/router_bans"""

    def test_lists_one_router_of_the_sample_as_banned_and_in_force(self, ask, sample):
        status, _, body = ask("GET", "/device/thread/router_bans")
        list_ = json.loads(body)
        assert status == 200
        assert list_["active"] is True
        assert list_["capacity"] == 16
        assert len(list_["bans"]) == 1
        ban = list_["bans"][0]
        routers = {
            r["ext_address"]: r for r in sample["routers"] if "ext_address" in r
        }
        assert ban["ext_address"] in routers
        assert ban["router_id"] == routers[ban["ext_address"]]["router_id"]
        assert routers[ban["ext_address"]]["this_device"] is False
