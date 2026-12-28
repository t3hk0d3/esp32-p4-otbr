"""Default URL handler and device API served by the board (BDD: default_urls_get_handler, on a board; docs/superpowers/plans/2026-12-14-webui-switch-over.md).
Hardware-gated: runs in the batched hardware pass. The routing decision itself is covered on the host by
p4/components/esp_ot_br_server/test_host and tools/tests; the web UI is checked in the browser by its own tests.
"""

import json
import os
import re
from pathlib import Path

import pytest
import requests

REPO = Path(__file__).resolve().parents[2]
# The board's redirect table (REDIRECTS[] in esp_br_web_route.c), written out here: it is the check of the board.
REDIRECTS = [
    ("/", "/ui/"),
    ("/index.html", "/ui/"),
    ("/diagnostics.html", "/ui/board"),
    ("/network.html", "/ui/thread/network"),
    ("/topology.html", "/ui/thread/topology"),
    ("/routing.html", "/ui/thread/routing"),
    ("/commission.html", "/ui/thread/tools"),
    ("/addresses.html", "/ui/thread/tools"),
    ("/tools.html", "/ui/thread/tools"),
    ("/console.html", "/ui/thread/console"),
    ("/radios.html", "/ui/radios"),
    ("/ethernet.html", "/ui/ethernet"),
    ("/usbip.html", "/ui/usbip"),
    ("/firmware.html", "/ui/firmware"),
    ("/logs.html", "/ui/logs"),
    ("/capture.html", "/ui/capture"),
    ("/about.html", "/ui/about"),
]
ASSET_CACHE = "public, max-age=31536000, immutable"
GZIPPED_SUFFIXES = (
    ".html",
    ".css",
    ".js",
    ".svg",
    ".txt",
)  # tools/pack_web.py stores these as <name>.gz
UI_FILE = re.compile(r"""(?:src|href)=["'](/ui/[^"'?#]+)["']""")
REQUEST_TIMEOUT_S = 10
UPLOAD_TIMEOUT_S = 240
GARBAGE_BYTES = 8192


@pytest.fixture
def base_url(board_ip):
    return f"http://{board_ip}"


@pytest.fixture
def rcp_image():
    path = Path(
        os.environ.get("OTBR_RCP_IMAGE", REPO / "radio_rcp" / "build" / "c6_rcp.bin")
    )
    if not path.is_file():
        pytest.skip(f"no RCP image at {path}")
    return path.read_bytes()


def ui_files(base_url):
    """The files /ui/ names in its index.html (script and stylesheet URLs under /ui/), in page order."""
    response = requests.get(f"{base_url}/ui/", timeout=REQUEST_TIMEOUT_S)
    assert response.status_code == requests.codes.ok
    return list(dict.fromkeys(UI_FILE.findall(response.text)))


class TestServing:
    """default_urls_get_handler"""

    @pytest.mark.parametrize(
        ("old", "location"), REDIRECTS, ids=[r[0] for r in REDIRECTS]
    )
    def test_old_page_name_redirects_to_the_new_ui(self, base_url, old, location):
        # On GET of an old page name or "/": 302, Location the table's path (no host), no-cache, an empty body.
        response = requests.get(
            f"{base_url}{old}", allow_redirects=False, timeout=REQUEST_TIMEOUT_S
        )
        assert response.status_code == requests.codes.found
        assert response.headers["Location"] == location
        assert response.headers["Cache-Control"] == "no-cache"
        assert response.headers["Content-Length"] == "0"
        assert response.content == b""

    @pytest.mark.parametrize(
        ("old", "location"),
        [("/ethernet.html", "/ui/ethernet")],
        ids=["/ethernet.html"],
    )
    def test_redirect_drops_the_query(self, base_url, old, location):
        # On GET of an old page name with a query: 302 to the same location, without the query.
        response = requests.get(
            f"{base_url}{old}?x=1", allow_redirects=False, timeout=REQUEST_TIMEOUT_S
        )
        assert response.status_code == requests.codes.found
        assert response.headers["Location"] == location

    def test_ui_index_is_served_as_html(self, base_url):
        # On GET /ui/: 200, text/html, gzip, not cached (the app shell changes with each image).
        response = requests.get(f"{base_url}/ui/", timeout=REQUEST_TIMEOUT_S)
        assert response.status_code == requests.codes.ok
        assert response.headers["Content-Type"].startswith("text/html")
        assert response.headers["Content-Encoding"] == "gzip"
        assert response.headers["Cache-Control"] == "no-cache"
        assert "<script" in response.text

    def test_ui_index_names_a_script_and_a_stylesheet_under_assets(self, base_url):
        # On the index.html of /ui/: at least one .js and one .css under /ui/a/.
        names = [n for n in ui_files(base_url) if n.startswith("/ui/a/")]
        assert any(n.endswith(".js") for n in names), names
        assert any(n.endswith(".css") for n in names), names

    def test_every_file_the_index_names_is_served(self, base_url):
        # On GET of each /ui/ URL named in index.html: 200, gzip for text files, immutable cache for hashed assets.
        names = ui_files(base_url)
        assert names
        for name in names:
            response = requests.get(
                f"{base_url}{name}",
                headers={"Accept-Encoding": "gzip"},
                timeout=REQUEST_TIMEOUT_S,
            )
            assert response.status_code == requests.codes.ok, name
            if name.endswith(GZIPPED_SUFFIXES):
                assert response.headers["Content-Encoding"] == "gzip", name
            if name.startswith("/ui/a/"):
                assert response.headers["Cache-Control"] == ASSET_CACHE, name
            assert response.content, name

    def test_app_route_without_extension_serves_the_app(self, base_url):
        # On GET /ui/thread/network (an app route): 200 text/html, the same shell as /ui/.
        response = requests.get(
            f"{base_url}/ui/thread/network", timeout=REQUEST_TIMEOUT_S
        )
        assert response.status_code == requests.codes.ok
        assert response.headers["Content-Type"].startswith("text/html")

    @pytest.mark.parametrize(
        "path",
        [
            "/static/api.js",
            "/wifi_configuration.html",
            "/no-such-page",
            "/ui/a/deadbeef.js",
            "/ui/missing.png",
        ],
    )
    def test_unknown_path_is_a_404_status(self, base_url, path):
        # On GET of a path that is no redirect and no file of the UI: status 404 (not 200 with a "404" body).
        response = requests.get(
            f"{base_url}{path}", allow_redirects=False, timeout=REQUEST_TIMEOUT_S
        )
        assert response.status_code == requests.codes.not_found
        assert "Location" not in response.headers
        # The board's JSON 404 body (confirmed on a board for /static/api.js); /api/... answers with another body.
        body = json.loads(response.text)
        assert body["ErrorCode"] == "404"
        assert body["ErrorMessage"] == "404 Not Found"

    @pytest.mark.parametrize("path", ["/favicon.ico", "/favicon.ico?v=1"])
    def test_favicon_is_served(self, base_url, path):
        # On GET /favicon.ico with or without a query: 200, image/x-icon, a body.
        response = requests.get(f"{base_url}{path}", timeout=REQUEST_TIMEOUT_S)
        assert response.status_code == requests.codes.ok
        assert response.headers["Content-Type"] == "image/x-icon"
        assert response.content


class TestEndpointsTheSamePathsAsThePage:
    """The requests the pages send"""

    def test_status_has_the_fields_the_page_renders(self, base_url):
        # On GET /device/status: the keys the status section reads exist.
        body = requests.get(
            f"{base_url}/device/status", timeout=REQUEST_TIMEOUT_S
        ).json()
        assert {
            "mode",
            "app",
            "rcp",
            "jumper",
            "eth",
            "pd",
            "sniffer",
            "fault_reason",
        } <= body.keys()
        assert {
            "present",
            "base_expected",
            "base_installed",
            "recovery_failed",
        } <= body["jumper"].keys()

    def test_diag_has_the_fields_the_page_renders(self, base_url):
        # On GET /device/diag: cpu, tasks, memory and ot_lock exist with the sub-keys the page reads.
        body = requests.get(f"{base_url}/device/diag", timeout=REQUEST_TIMEOUT_S).json()
        assert {
            "uptime_s",
            "reset_reason",
            "cpu",
            "tasks",
            "memory",
            "ot_lock",
        } <= body.keys()
        assert {"1s", "10s", "60s"} == body["cpu"][0]["load_pct"].keys()

    def test_network_has_the_fields_the_page_renders(self, base_url):
        # On GET /device/network: mode, active, trial, interfaces and fallback exist.
        body = requests.get(
            f"{base_url}/device/network", timeout=REQUEST_TIMEOUT_S
        ).json()
        assert {
            "mode",
            "active",
            "trial",
            "interfaces",
            "fallback",
            "vlan_rx_dropped",
        } <= body.keys()

    def test_bundle_upload_with_garbage_gives_400_and_a_detail_the_page_shows(
        self, base_url
    ):
        # On a garbage body with Content-Length posted to /device/ota: 400 and JSON {error, detail}.
        response = requests.post(
            f"{base_url}/device/ota",
            data=bytes(GARBAGE_BYTES),
            headers={"Content-Type": "application/octet-stream"},
            timeout=UPLOAD_TIMEOUT_S,
        )
        assert response.status_code == requests.codes.bad_request
        assert {"error", "detail"} <= response.json().keys()

    def test_rcp_upload_reports_the_installed_version(self, base_url, rcp_image):
        # On a valid RCP image posted to /device/radio/firmware: 200 and {"installed": version}.
        response = requests.post(
            f"{base_url}/device/radio/firmware",
            data=rcp_image,
            headers={"Content-Type": "application/octet-stream"},
            timeout=UPLOAD_TIMEOUT_S,
        )
        assert response.status_code == requests.codes.ok
        assert response.json()["installed"]

    def test_recover_without_jumper_gives_412(self, base_url):
        # On POST /device/radio/recover without the jumper: 412 (the page hides the control in that case).
        status = requests.get(
            f"{base_url}/device/status", timeout=REQUEST_TIMEOUT_S
        ).json()
        if status["jumper"]["present"]:
            pytest.skip("jumper fitted")
        response = requests.post(
            f"{base_url}/device/radio/recover", timeout=REQUEST_TIMEOUT_S
        )
        assert response.status_code == requests.codes.precondition_failed
