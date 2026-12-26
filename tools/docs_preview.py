#!/usr/bin/env python3
"""Preview server for documentation screenshots: the web UI of this checkout with recorded board answers.

Serves the new UI (p4/web/dist/ui, as `make web-build` leaves it, unpacked) under /ui/ with the board's route rules
(esp_br_web_route.c): / and the old page names answer 302 to the new routes, and any other path outside /ui/ that is
not in the recording is 404. Every other GET is answered from a recording (tools/docs_preview/recording.json). With --record URL the GETs are first passed to that board and recorded; only GETs
reach the board, GET /device/update is passed without `check`, and the GETs that start a capture or open a
WebSocket are never passed, so recording changes nothing on the board. Other
methods answer 409 `preview` (or the canned answers below), so pressing a button changes nothing.

Secrets are scrubbed while recording: network keys and PSKc in JSON, and the network key TLV of hex datasets, become
a fixed dummy key; global IPv6 addresses move into the documentation prefix 2001:db8::/32. --scrub rewrites an
existing recording the same way.

    python3 tools/docs_preview.py --record http://192.168.1.117   # record while clicking through the pages
    python3 tools/docs_preview.py                                  # replay: http://localhost:8766/ui/
    python3 tools/docs_preview.py --port 8767                      # another port: http://localhost:8767/ui/
"""

import argparse
import base64
import json
import re
import threading
import urllib.error
import urllib.request
from functools import partial
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
RECORDING = REPO / "tools" / "docs_preview" / "recording.json"
UI_DIST = REPO / "p4" / "web" / "dist" / "ui"
DUMMY_KEY = "00112233445566778899aabbccddeeff"
SECRET_KEY = re.compile(r"(network_?key|pskc)", re.IGNORECASE)
HEX = re.compile(r"^[0-9a-fA-F]{32,}$")
# GETs that start something on the board
NEVER_FORWARD = {"/device/sniffer.pcap", "/device/console/ws", "/zigbee"}
PING = {
    "error": 0,
    "message": "OK",
    "result": {
        "replies": [
            {"seq": i, "size": 32, "hlim": 64, "rtt": 20 + i} for i in range(3)
        ],
        "statistics": {
            "sent": 3,
            "received": 3,
            "loss_percent": 0.0,
            "rtt_min": 20,
            "rtt_avg": 21,
            "rtt_max": 22,
        },
    },
}


# The old page names and where they go; the board's table is REDIRECTS[] in esp_br_web_route.c (a test compares them).
REDIRECTS = {
    "/": "/ui/",
    "/index.html": "/ui/",
    "/diagnostics.html": "/ui/board",
    "/network.html": "/ui/thread/network",
    "/topology.html": "/ui/thread/topology",
    "/routing.html": "/ui/thread/routing",
    "/commission.html": "/ui/thread/tools",
    "/addresses.html": "/ui/thread/tools",
    "/tools.html": "/ui/thread/tools",
    "/console.html": "/ui/thread/console",
    "/radios.html": "/ui/radios",
    "/ethernet.html": "/ui/ethernet",
    "/usbip.html": "/ui/usbip",
    "/firmware.html": "/ui/firmware",
    "/logs.html": "/ui/logs",
    "/capture.html": "/ui/capture",
    "/about.html": "/ui/about",
}


# The headers of the board's replies: a change there must be made here, so that the browser tests see what a browser gets
# from a board (tests compare them with the C source). Every dynamic reply and every refusal of the login has
# DYNAMIC_CACHE, from auth_gate() in p4/components/auth/gate.c; the files of /ui have UI_HEADERS, from
# ui_get_handler() in esp_br_web.c.
DYNAMIC_CACHE = "no-store"
UI_HEADERS = {
    "X-Frame-Options": "DENY",
    "Content-Security-Policy": "frame-ancestors 'none'",
}
FAVICON_CACHE = "public, max-age=3600"

# The board's /ui/ rules (p4/components/esp_ot_br_server/src/esp_br_web_route.c). The preview serves the unpacked Vite
# output, so where the board also looks for <file>.gz, the preview only looks for the file.
UI_PATH_MAX = 64  # ESP_BR_WEB_ROUTE_PATH_MAX, counting the terminating NUL
UI_CACHE_NONE = "no-cache"
UI_CACHE_ASSET = "public, max-age=31536000, immutable"
UI_TYPES = {
    ".html": "text/html",
    ".css": "text/css",
    ".js": "application/javascript",
    ".woff2": "font/woff2",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
    ".json": "application/json",
}


def ui_route(uri, exists):
    """Where a GET of `uri` goes: (file such as /ui/index.html, content type, cache control), or None for a 404.
    `exists(file)` says whether a file such as /ui/a/x.js is in the built UI."""
    path = re.split(r"[?#]", uri, maxsplit=1)[0]
    if len(path) >= UI_PATH_MAX:
        return None
    if not (path == "/ui" or path.startswith("/ui/")) or ".." in path.split("/"):
        return None
    index = ("/ui/index.html", "text/html", UI_CACHE_NONE)
    if path in ("/ui", "/ui/"):
        return index
    is_asset = path.startswith("/ui/a/")
    if exists(path):
        ctype = next(
            (t for ext, t in UI_TYPES.items() if path.endswith(ext)),
            "application/octet-stream",
        )
        return path, ctype, UI_CACHE_ASSET if is_asset else UI_CACHE_NONE
    if is_asset or "." in path.rsplit("/", 1)[1]:
        return None
    return index


def scrub_tlvs(text):
    """Replaces the network key TLV (type 5) of a hex dataset with the dummy key."""
    try:
        raw = bytearray.fromhex(text.strip())
    except ValueError:
        return text
    i = 0
    while i + 2 <= len(raw):
        kind, size = raw[i], raw[i + 1]
        if kind == 5 and size == 16:
            raw[i + 2 : i + 18] = bytes.fromhex(DUMMY_KEY)
        i += 2 + size
    return raw.hex()


GUA = re.compile(r"\b[23][0-9a-fA-F]{3}:[0-9a-fA-F]{1,4}:")


def scrub_addresses(text):
    """Puts global IPv6 addresses into the documentation prefix 2001:db8::/32."""
    return GUA.sub("2001:db8:", text)


def scrub(value, key=""):
    if isinstance(value, dict):
        return {k: scrub(v, k) for k, v in value.items()}
    if isinstance(value, list):
        return [scrub(v, key) for v in value]
    if isinstance(value, str) and SECRET_KEY.search(key):
        return DUMMY_KEY
    if isinstance(value, str) and HEX.match(value) and "dataset" in key.lower():
        return scrub_tlvs(value)
    if isinstance(value, str):
        return scrub_addresses(value)
    return value


def scrub_body(content_type, body, path):
    if "json" in content_type:
        try:
            return json.dumps(scrub(json.loads(body))).encode()
        except ValueError:
            return body
    if path.startswith("/node/dataset") and HEX.match(
        body.decode(errors="replace").strip()
    ):
        return scrub_tlvs(body.decode()).encode()
    return body


class Recording:
    def __init__(self, path):
        self.path = path
        self.lock = threading.Lock()
        self.entries = json.loads(path.read_text()) if path.exists() else {}

    def get(self, key):
        entry = self.entries.get(key)
        if entry is None:
            return None
        return entry["status"], entry["type"], base64.b64decode(entry["body"])

    def put(self, key, status, content_type, body):
        with self.lock:
            self.entries[key] = {
                "status": status,
                "type": content_type,
                "body": base64.b64encode(body).decode(),
            }
            self.path.parent.mkdir(parents=True, exist_ok=True)
            self.path.write_text(
                json.dumps(self.entries, indent=1, sort_keys=True) + "\n"
            )


def request_key(path):
    """The recording key of a GET: the path, with the query except `check` and cache busters."""
    if "?" not in path:
        return path
    base, query = path.split("?", 1)
    keep = [
        p for p in query.split("&") if p and not p.startswith(("check=", "_=", "t="))
    ]
    return base + ("?" + "&".join(keep) if keep else "")


class Handler(BaseHTTPRequestHandler):
    def __init__(self, *args, recording, board, ui_dir=UI_DIST, **kwargs):
        self.recording = recording
        self.board = board
        self.ui_dir = Path(ui_dir)
        super().__init__(*args, **kwargs)

    def log_message(self, *args):
        pass

    def send(self, status, content_type, body, cache=DYNAMIC_CACHE, headers=None):
        """`cache` None: without a Cache-Control, as the board's 404 for a path of the UI."""
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        if cache is not None:
            self.send_header("Cache-Control", cache)
        for name, value in (headers or {}).items():
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(body)

    def ui_file(self, path):
        """The file of /ui/<rest> in the built UI."""
        return self.ui_dir / path.removeprefix("/ui").lstrip("/")

    def send_ui(self):
        route = ui_route(self.path, lambda p: self.ui_file(p).is_file())
        if route is None:
            self.send(404, "text/plain", b"Not found", None)
            return
        file, ctype, cache = route
        try:
            body = self.ui_file(file).read_bytes()
        except OSError:
            self.send(404, "text/plain", b"Not found (run make web-build)", None)
            return
        self.send(200, ctype, body, cache, UI_HEADERS)

    def redirect_target(self):
        """The new route of an old page name, as the board matches it: the path of the request line as sent (the
        server's own normalisation of a leading // is undone), cut at ? or #, exact and case-sensitive."""
        parts = self.requestline.split()
        raw = parts[1] if len(parts) == 3 else self.path
        path = re.split(r"[?#]", raw, maxsplit=1)[0]
        return REDIRECTS.get(path) if len(path) < UI_PATH_MAX else None

    def do_GET(self):
        target = self.redirect_target()
        if target is not None:
            self.send_response(302)
            self.send_header("Location", target)
            self.send_header("Cache-Control", UI_CACHE_NONE)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        path = self.path.split("?", 1)[0]
        if path == "/ui" or path.startswith("/ui/"):
            self.send_ui()
            return
        key = request_key(self.path)
        if path in NEVER_FORWARD:
            self.send(
                409,
                "application/json",
                b'{"error":"preview","detail":"not available in the preview"}',
            )
            return
        if self.board:
            req = urllib.request.Request(
                self.board + key, headers={"Accept": self.headers.get("Accept", "*/*")}
            )
            try:
                with urllib.request.urlopen(req, timeout=10) as r:
                    status, ctype, body = (
                        r.status,
                        r.headers.get("Content-Type", ""),
                        r.read(),
                    )
            except urllib.error.HTTPError as e:
                status, ctype, body = (
                    e.code,
                    e.headers.get("Content-Type", ""),
                    e.read(),
                )
            except (urllib.error.URLError, TimeoutError) as e:
                detail = json.dumps({"error": "board_unreachable", "detail": str(e)})
                self.send(502, "application/json", detail.encode())
                return
            body = scrub_body(ctype, body, path)
            accept = "text" if "text/plain" in self.headers.get("Accept", "") else ""
            self.recording.put(key + ("#text" if accept else ""), status, ctype, body)
            self.send(status, ctype, body)
            return
        accept = "#text" if "text/plain" in self.headers.get("Accept", "") else ""
        hit = self.recording.get(key + accept) or self.recording.get(key)
        if hit is None:
            self.send(
                404,
                "application/json",
                b'{"error":"not_found","detail":"not in the recording"}',
            )
        else:
            self.send(*hit, FAVICON_CACHE if path == "/favicon.ico" else DYNAMIC_CACHE)

    def answer_other(self):
        self.rfile.read(int(self.headers.get("Content-Length") or 0))
        if self.path.split("?", 1)[0] == "/ping":
            self.send(200, "application/json", json.dumps(PING).encode())
            return
        self.send(
            409,
            "application/json",
            b'{"error":"preview","detail":"this is a preview without a board"}',
        )

    do_POST = do_PUT = do_DELETE = answer_other


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--port", type=int, default=8766)
    parser.add_argument(
        "--record", metavar="URL", help="pass GETs to this board and record them"
    )
    parser.add_argument(
        "--scrub", action="store_true", help="scrub the recording again and exit"
    )
    args = parser.parse_args()
    if args.record and not args.record.startswith(("http://", "https://")):
        parser.error("--record needs an http:// or https:// URL")
    if args.scrub:
        rec = Recording(RECORDING)
        for key, entry in list(rec.entries.items()):
            body = scrub_body(
                entry["type"], base64.b64decode(entry["body"]), key.split("?", 1)[0]
            )
            rec.put(key, entry["status"], entry["type"], body)
        return
    handler = partial(
        Handler, recording=Recording(RECORDING), board=(args.record or "").rstrip("/")
    )
    server = ThreadingHTTPServer(("127.0.0.1", args.port), handler)
    print(
        f"http://localhost:{args.port}/ui/"
        + (f" (recording {args.record})" if args.record else ""),
        flush=True,
    )
    server.serve_forever()


if __name__ == "__main__":
    main()
