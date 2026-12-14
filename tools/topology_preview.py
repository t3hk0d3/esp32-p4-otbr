#!/usr/bin/env python3
"""Dev preview of the new UI's Topology page without a board.

Serves the built UI (p4/web/dist/ui, after `make web-build`) under /ui/ and answers the board's API as
tools/docs_preview.py does (its route rules and recording), except: GET and POST /device/topology answer the committed
sample scan (tools/topology_preview/sample.json), POST /ping a canned ping result, GET /device/names the host name
"otbr-preview" and GET /device/thread/router_bans a list with one router of the sample banned. With --running N the scan answers `running`, with growing progress, to the POST and the next N GETs,
then `done`; the last GETs show the child address step. Every POST starts it over.

    python3 tools/topology_preview.py --port 8765               # then open http://localhost:8765/ui/thread/topology
    python3 tools/topology_preview.py --port 8765 --running 8   # to see the loading view
"""

import argparse
import json
import threading
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path

from docs_preview import RECORDING, UI_DIST, Recording
from docs_preview import Handler as DocsHandler

SAMPLE = Path(__file__).resolve().parent / "topology_preview" / "sample.json"
NAMES = {"hostname": "otbr-preview", "hostname_live": "otbr-preview"}
# The router ban list: one router of the sample (r23, not this board) is banned and holds its router ID.
BANS = {
    "active": True,
    "capacity": 16,
    "bans": [
        {
            "ext_address": "aa00000000005c00",
            "router_id": 23,
            "refused": 3,
            "last_refused_s": 95,
        }
    ],
}
PING = {
    "error": 0,
    "message": "OK",
    "result": {
        "replies": [
            {"seq": i, "size": 32, "hlim": 64, "rtt": 20 + i} for i in range(3)
        ],
        "statistics": {
            "sent": 4,
            "received": 3,
            "loss_percent": 25.0,
            "rtt_min": 20,
            "rtt_avg": 21,
            "rtt_max": 22,
        },
    },
}


def load_sample():
    """The sample scan result."""
    return json.loads(SAMPLE.read_text())


def asked_children(result):
    """The children the scan asks for their addresses: rx-on ones with no addresses."""
    return [
        c
        for r in result["routers"]
        for c in r.get("children", [])
        if c.get("mode", {}).get("rx_on_when_idle") and not c.get("addresses")
    ]


class Scan:
    """The canned scan: `running` for the POST and the next `steps` GETs (routers found after the first quarter,
    then queried one by one, then the rx-on children with no addresses asked in the last quarter), then `done`."""

    def __init__(self, steps, result):
        self.steps = steps
        self.left = steps
        self.result = result
        self.lock = threading.Lock()

    def state(self, restart):
        with self.lock:
            if restart:
                self.left = self.steps
            if self.left <= 0:
                return {"state": "done", "age_s": 5, "result": self.result}
            step = self.steps - self.left
            if not restart:
                self.left -= 1
        routers = len(self.result["routers"])
        found = self.steps // 4
        asking = self.steps - max(1, self.steps // 4)
        kids = max(1, len(asked_children(self.result)))
        children = {"total": 0, "queried": 0}
        if step < found:
            queried = 0
        elif step < asking:
            queried = min(routers, (step - found) * routers // max(1, asking - found))
        else:
            queried = routers
            children = {
                "total": kids,
                "queried": (step - asking) * kids // max(1, self.steps - asking),
            }
        progress = {
            "routers": 0 if step < found else routers,
            "queried": queried,
            "children": children,
        }
        return {"state": "running", "progress": progress}


class Handler(DocsHandler):
    """The docs preview's handler with the scan, the ping and the board's name answered here."""

    def __init__(self, *args, scan, **kwargs):
        self.scan = scan
        super().__init__(*args, **kwargs)

    def reply(self, status, body):
        self.send(status, "application/json", json.dumps(body).encode())

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path == "/device/topology":
            self.reply(200, self.scan.state(restart=False))
        elif path == "/device/names":
            self.reply(200, NAMES)
        elif path == "/device/thread/router_bans":
            self.reply(200, BANS)
        else:
            super().do_GET()

    def do_POST(self):
        path = self.path.split("?", 1)[0]
        if path not in ("/device/topology", "/ping"):
            self.answer_other()
            return
        self.rfile.read(int(self.headers.get("Content-Length") or 0))
        if path == "/device/topology":
            self.reply(202, self.scan.state(restart=True))
        else:
            self.reply(200, PING)


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument(
        "--running",
        type=int,
        default=0,
        metavar="N",
        help="answer `running` to the POST and the next N GETs before `done`",
    )
    args = parser.parse_args()
    handler = partial(
        Handler,
        recording=Recording(RECORDING),
        board="",
        ui_dir=UI_DIST,
        scan=Scan(args.running, load_sample()),
    )
    server = ThreadingHTTPServer(("127.0.0.1", args.port), handler)
    print(f"http://localhost:{args.port}/ui/thread/topology", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
