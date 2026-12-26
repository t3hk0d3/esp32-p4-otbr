"""tools/docs_preview.py: the new UI under /ui/ and the redirects of the old page names, with the board's route rules."""

import http.client
import importlib.util
import re
import threading
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path

import pytest

TOOLS = Path(__file__).resolve().parent.parent
COMPONENTS = TOOLS.parent / "p4" / "components"
ROUTE_C = COMPONENTS / "esp_ot_br_server" / "src" / "esp_br_web_route.c"
SCOPE_C = COMPONENTS / "auth" / "scope.c"
INDEX = b"<!doctype html><title>new ui</title>"
ASSET_CACHE = "public, max-age=31536000, immutable"


@pytest.fixture(scope="module")
def docs_preview():
    spec = importlib.util.spec_from_file_location(
        "docs_preview", TOOLS / "docs_preview.py"
    )
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def ui_dir(tmp_path):
    """A built UI as Vite writes it: index.html at the top, hashed assets under a/."""
    ui = tmp_path / "ui"
    (ui / "a").mkdir(parents=True)
    (ui / "index.html").write_bytes(INDEX)
    (ui / "a" / "3f9c2b1d.js").write_bytes(b"console.log(1)")
    (ui / "a" / "3f9c2b1d.css").write_bytes(b"body{}")
    (ui / "a" / "font.woff2").write_bytes(b"wOF2")
    (ui / "favicon.svg").write_bytes(b"<svg/>")
    return ui


@pytest.fixture
def get(docs_preview, ui_dir, tmp_path):
    """GET a raw path (no client-side normalisation) from a preview on a free port; returns (status, headers, body)."""
    handler = partial(
        docs_preview.Handler,
        recording=docs_preview.Recording(tmp_path / "recording.json"),
        board="",
        ui_dir=ui_dir,
    )
    server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()

    def fetch(path):
        conn = http.client.HTTPConnection(
            "127.0.0.1", server.server_address[1], timeout=5
        )
        try:
            conn.request("GET", path)
            r = conn.getresponse()
            return r.status, r.headers, r.read()
        finally:
            conn.close()

    yield fetch
    server.shutdown()
    server.server_close()
    thread.join()


class TestUiIndex:
    """docs_preview: on /ui/ and /ui/board"""

    @pytest.mark.parametrize(
        "path", ["/ui", "/ui/", "/ui/board", "/ui/thread/routing/", "/ui/board?x=1"]
    )
    def test_answers_200_with_ui_index_html(self, get, path):
        status, headers, body = get(path)
        assert (status, body) == (200, INDEX)
        assert headers["Content-Type"] == "text/html"
        assert headers["Cache-Control"] == "no-cache"


class TestUiAsset:
    """docs_preview: on an existing /ui/a/ asset"""

    @pytest.mark.parametrize(
        ("path", "content_type", "body"),
        [
            ("/ui/a/3f9c2b1d.js", "application/javascript", b"console.log(1)"),
            ("/ui/a/3f9c2b1d.css", "text/css", b"body{}"),
            ("/ui/a/font.woff2", "font/woff2", b"wOF2"),
        ],
    )
    def test_answers_200_with_its_content_type(self, get, path, content_type, body):
        status, headers, got = get(path)
        assert (status, got) == (200, body)
        assert headers["Content-Type"] == content_type
        assert headers["Cache-Control"] == ASSET_CACHE

    def test_a_file_outside_a_is_served_without_the_immutable_cache(self, get):
        status, headers, body = get("/ui/favicon.svg")
        assert (status, body) == (200, b"<svg/>")
        assert headers["Content-Type"] == "image/svg+xml"
        assert headers["Cache-Control"] == "no-cache"


class TestUiMissing:
    """docs_preview: on a missing /ui/a/ asset or /ui/missing.png"""

    @pytest.mark.parametrize(
        "path", ["/ui/a/deadbeef.js", "/ui/a/nothing", "/ui/missing.png"]
    )
    def test_answers_404(self, get, path):
        assert get(path)[0] == 404


class TestUiDotDot:
    """docs_preview: on /ui/../x"""

    @pytest.mark.parametrize(
        "path", ["/ui/../x", "/ui/a/../../x", "/ui/board/..", "/ui/.."]
    )
    def test_answers_404(self, get, path):
        assert get(path)[0] == 404


class TestRedirectTable:
    """docs_preview: REDIRECTS"""

    def test_equals_the_boards_table_in_esp_br_web_route_c(self, docs_preview):
        rows = re.findall(
            r'^\s*\{"(/[^"]*)", "(/ui/[^"]*)"\},$', ROUTE_C.read_text(), re.MULTILINE
        )
        assert len(rows) == 17
        assert dict(rows) == docs_preview.REDIRECTS

    def test_every_old_path_needs_no_login_in_scope_c(self, docs_preview):
        public = re.findall(
            r'^\s*GET_EXACT\("([^"]+)", AUTH_SCOPE_NONE\),$',
            SCOPE_C.read_text(),
            re.MULTILINE,
        )
        assert [old for old in docs_preview.REDIRECTS if old not in public] == []


class TestRedirect:
    """docs_preview: on / and the old page names"""

    @pytest.fixture
    def table(self, docs_preview):
        return list(docs_preview.REDIRECTS.items())

    def test_every_row_answers_302_to_its_target(self, get, table):
        for old, target in table:
            status, headers, body = get(old)
            assert (old, status, headers["Location"], body) == (old, 302, target, b"")
            assert headers["Cache-Control"] == "no-cache"

    @pytest.mark.parametrize("suffix", ["?a=1", "#frag", "?a=1#frag"])
    def test_a_query_or_fragment_is_dropped_before_matching(self, get, suffix):
        status, headers, _ = get("/network.html" + suffix)
        assert (status, headers["Location"]) == (302, "/ui/thread/network")


class TestNearMiss:
    """docs_preview: on a near miss of an old page name"""

    @pytest.mark.parametrize(
        "path",
        [
            "/index.html/",
            "/INDEX.HTML",
            "/index.htmlx",
            "//index.html",
            "/static/api.js",
            "/css/style.css",
            "/nothing",
        ],
    )
    def test_answers_404(self, get, path):
        assert get(path)[0] == 404


class TestBoardHeaders:
    """docs_preview: the headers of the replies are the board's"""

    def test_the_uis_files_cannot_be_framed(self, get, docs_preview):
        for path in ("/ui/", "/ui/security", "/ui/a/3f9c2b1d.js"):
            headers = get(path)[1]
            assert headers["X-Frame-Options"] == "DENY"
            assert headers["Content-Security-Policy"] == "frame-ancestors 'none'"

    def test_a_dynamic_reply_is_not_stored_and_the_uis_404_says_nothing(self, get):
        assert get("/device/nothing")[1].get_all("Cache-Control") == ["no-store"]
        assert get("/ui/missing.js")[1].get_all("Cache-Control") is None

    def test_equal_those_in_the_c_source(self, docs_preview):
        web = (COMPONENTS / "esp_ot_br_server" / "src" / "esp_br_web.c").read_text()
        ui = web[web.index("static esp_err_t ui_get_handler") :]
        ui = ui[: ui.index("\n}\n")]
        sent = dict(re.findall(r'httpd_resp_set_hdr\(req, "([^"]+)", "([^"]+)"\)', ui))
        assert {
            k: v for k, v in sent.items() if k != "Cache-Control"
        } == docs_preview.UI_HEADERS
        assert f'"Cache-Control", "{docs_preview.FAVICON_CACHE}"' in web
        gate = (COMPONENTS / "auth" / "gate.c").read_text()
        assert f'"Cache-Control", "{docs_preview.DYNAMIC_CACHE}"' in gate

    def test_no_handler_behind_the_gate_sets_a_second_cache_control(self):
        api = (COMPONENTS / "device_api").glob("*.c")
        assert [p.name for p in api if '"Cache-Control"' in p.read_text()] == []


class TestApiPath:
    """docs_preview: on a path of the recording"""

    def test_answers_from_the_recording(self, docs_preview, ui_dir, tmp_path):
        recording = docs_preview.Recording(tmp_path / "rec.json")
        recording.put("/device/status", 200, "application/json", b'{"a":1}')
        handler = partial(
            docs_preview.Handler, recording=recording, board="", ui_dir=ui_dir
        )
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            conn = http.client.HTTPConnection(
                "127.0.0.1", server.server_address[1], timeout=5
            )
            conn.request("GET", "/device/status")
            r = conn.getresponse()
            assert (r.status, r.read()) == (200, b'{"a":1}')
            conn.close()
        finally:
            server.shutdown()
            server.server_close()
            thread.join()
