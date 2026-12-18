"""tools/docs_preview.py: the new UI under /ui/ with the board's route rules, the old frontend at /."""

import http.client
import importlib.util
import threading
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path

import pytest

TOOLS = Path(__file__).resolve().parent.parent
FRONTEND = TOOLS.parent / "p4" / "components" / "esp_ot_br_server" / "frontend"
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


class TestOldFrontend:
    """docs_preview: on / and /index.html"""

    @pytest.mark.parametrize("path", ["/", "/index.html"])
    def test_answers_the_old_frontend_as_today(self, get, path):
        status, headers, body = get(path)
        assert (status, body) == (200, (FRONTEND / "index.html").read_bytes())
        assert headers["Content-Type"] == "text/html"
