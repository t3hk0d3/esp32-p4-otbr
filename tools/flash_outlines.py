#!/usr/bin/env python3
"""Writes the live board drawings of the Flash page (docs/overrides/flash.html): one SVG group per board.

Usage: tools/flash_outlines.py [--check]

Board outlines, connectors and buttons are to scale, in mm, from Waveshare's dimension drawings
(docs.waveshare.com/<board>, section Dimensions, read 2026-12-03); rects are (x, y, w, h) in the drawing's
orientation, and rot=180 turns a board so its flashing USB-C port faces the cable. The P4, flash and radio blocks
sit where the parts are but are drawn big enough for their text; where the board has them inside a module (POE-ETH,
Module-DEV-KIT) the module is drawn around them. "any" is a board newer than the page. --check exits 1 when the page
differs from what this writes.
"""

import sys
from pathlib import Path

PAGE = Path(__file__).resolve().parent.parent / "docs" / "overrides" / "flash.html"
END = "</g><!-- /board -->"

VIEW_W, BOTTOM = 460, 470

BOARDS = {
    "ESP32-P4-WIFI6-POE-ETH": {
        "size": (55, 68),
        "rot": 0,
        "scale": 6.5,
        "r": 3,
        "holes": [(3.4, 10.5), (51.6, 10.5), (3.4, 43.5), (51.6, 43.5)],
        "pins_h": [(2, 53, 2.2), (2, 53, 4.9)],
        "dim": [
            ("", (2, 14.5, 3.5, 22)),
            ("", (7.7, 14.5, 3.5, 22)),
            ("PoE", (33.5, 24, 13.7, 16.7)),
            ("RJ45", (21.5, 47, 16.5, 22.5)),
            ("TF", (39, 55.5, 12.2, 12.8)),
        ],
        "module": (14.7, 8.3, 17.5, 21.5),
        "p4": (15.9, 9.3, 15.1, 11),
        "flash": (17, 21.6, 13, 6.8),
        "radio": (18.4, 30.6, 12.6, 12.4),
        "routes": {
            "usb": [
                [(12.4, 52), (12.4, 13.5), (23.5, 13.5)],
                [(13.6, 52), (13.6, 16.5), (23.5, 16.5)],
            ],
            "flash": [(23.5, 14.8), (23.5, 25)],
            "radio": [(28, 14.8), (32.9, 14.8), (32.9, 36.8), (24.7, 36.8)],
        },
        "plug": (4, 52, 16, 17.5),
        "plug_text": "USB-C",
        "buttons": [("RST", (0.6, 55.6, 2.6, 3.2)), ("BOOT", (0.6, 61.2, 2.6, 3.2))],
        "button_silk": "right",
    },
    "ESP32-P4-Module-DEV-KIT": {
        "size": (85, 56),
        "rot": 0,
        "scale": 4.9,
        "r": 3,
        "holes": [(3.1, 3.3), (61.1, 3.3), (3.1, 52.7), (61.1, 52.7)],
        "pins_h": [(6, 58.6, 1.5), (6, 58.6, 4.2)],
        "dim": [
            ("", (45.6, 34.4, 4, 21.6)),
            ("", (52.6, 34.4, 4.6, 21.6)),
            ("USB-A", (70.6, 1.4, 18.6, 15)),
            ("USB-A", (70.6, 19.4, 18.6, 15)),
            ("RJ45", (67, 38, 22.2, 16.8)),
            ("USB", (23.2, 51.5, 8.4, 6)),
        ],
        "module": (15, 10.8, 26.6, 27.2),
        "p4": (16.2, 12, 24.2, 12.2),
        "flash": (16.2, 27, 11.4, 9.8),
        "radio": (28.4, 27, 12, 9.8),
        "radio_small": True,
        "routes": {
            "usb": [
                [(9.8, 51.5), (9.8, 17), (28.3, 17)],
                [(11.8, 51.5), (11.8, 20), (28.3, 20)],
            ],
            "flash": [(21.9, 18.9), (21.9, 31.9)],
            "radio": [(34.4, 18.9), (34.4, 31.9)],
        },
        "plug": (6.6, 51.5, 8.4, 6),
        "plug_text": "UART",
        "plug_small": True,
        "buttons": [("BOOT", (0.3, 37.4, 2.6, 3)), ("RST", (0.3, 42.4, 2.6, 3))],
        "button_silk": "right",
    },
    "ESP32-P4-WIFI6-DEV-KIT": {
        "size": (85, 56.5),
        "rot": 0,
        "scale": 4.9,
        "r": 3,
        "holes": [(3.2, 3.7), (61.6, 3.7), (3.2, 52.9), (61.6, 52.9)],
        "pins_h": [(6.7, 58.3, 2), (6.7, 58.3, 5)],
        "dim": [
            ("", (1.7, 16.4, 3.3, 22.4)),
            ("", (43.3, 34.7, 3.3, 21.6)),
            ("", (50.8, 43, 7.5, 14)),
            ("RJ45", (66.7, 1.7, 21.3, 16.8)),
            ("USB-A", (69.7, 21.8, 19, 15.3)),
            ("USB-A", (69.7, 40, 19, 15.3)),
            ("USB", (22.5, 50.5, 7.8, 7.5)),
        ],
        "p4": (27.6, 13, 16.4, 13.6),
        "flash": (12.2, 24, 10.6, 7.4),
        "radio": (9.8, 11.8, 14.2, 8.6),
        "radio_small": True,
        "routes": {
            "usb": [
                [(10, 50.5), (10, 34), (32, 34), (32, 19.8)],
                [(12, 50.5), (12, 36), (35, 36), (35, 19.8)],
            ],
            "flash": [(30, 25.3), (17.5, 25.3)],
            "radio": [(30, 16), (16.9, 16)],
        },
        "plug": (6.7, 50.5, 9.1, 7.5),
        "plug_text": "UART",
        "plug_small": True,
        "buttons": [("BOOT", (0, 39.6, 2.4, 4.2)), ("RST", (0, 45.5, 2.4, 4.2))],
        "button_silk": "right",
    },
    "ESP32-P4-NANO": {
        "size": (50, 50),
        "rot": 180,
        "scale": 8,
        "r": 2,
        "holes": [(2.45, 2.45), (47.55, 2.45), (2.45, 47.55), (47.55, 47.55)],
        "pins_v": [
            (1.2, 4.6, 45.4),
            (3.7, 4.6, 45.4),
            (46.3, 4.6, 45.4),
            (48.8, 4.6, 45.4),
        ],
        "dim": [
            ("", (6.3, 0.5, 4.7, 23)),
            ("", (13.5, 0.5, 4.9, 23)),
            ("RJ45", (5.9, 29, 15.7, 22.3)),
            ("USB-A", (22.4, 31, 7.8, 21)),
        ],
        "p4": (22.2, 13.8, 12.4, 11.2),
        "flash": (35.8, 21.5, 8.6, 6),
        "radio": (31.3, 33, 12.6, 16.8),
        "routes": {
            "usb": [[(24, 7), (24, 19.4)], [(26, 7), (26, 19.4)]],
            "flash": [(28.4, 23.2), (40, 23.2)],
            "radio": [(33, 19.4), (33, 41.4)],
        },
        "plug": (20.7, -1, 8.6, 8),
        "plug_text": "USB-C",
        "buttons": [("BOOT", (35.9, 0.8, 2.8, 2.6)), ("RST", (42.5, 0.8, 2.8, 2.6))],
        "button_silk": "above",
    },
    "ESP32-P4-NANO-WIFI6-DB": {
        "size": (52, 50),
        "rot": 180,
        "scale": 8,
        "r": 2,
        "holes": [(2.45, 2.45), (49.55, 2.45), (2.45, 47.55), (49.55, 47.55)],
        "pins_v": [
            (1.3, 4.6, 45.4),
            (3.8, 4.6, 45.4),
            (48.2, 4.6, 45.4),
            (50.7, 4.6, 45.4),
        ],
        "dim": [
            ("", (7.5, 0.4, 4.5, 23.3)),
            ("", (14.7, 0.4, 4.5, 23.3)),
            ("RJ45", (5.9, 29, 16.5, 22)),
            ("USB-A", (23.9, 31.2, 7.2, 20.5)),
        ],
        "p4": (24.6, 13.8, 12.2, 11.2),
        "flash": (37.8, 21.5, 8.6, 6),
        "radio": (31.4, 34, 15.2, 15.6),
        "routes": {
            "usb": [[(26, 7.5), (26, 19.4)], [(28, 7.5), (28, 19.4)]],
            "flash": [(30.7, 23.2), (42, 23.2)],
            "radio": [(34.5, 19.4), (34.5, 41.8)],
        },
        "plug": (21.5, -0.5, 9.5, 8),
        "plug_text": "USB-C",
        "buttons": [("BOOT", (37.2, 0.8, 2.8, 2.6)), ("RST", (44, 0.8, 2.8, 2.6))],
        "button_silk": "above",
    },
    # a board newer than the page: no layout claims, just the parts the steps light
    "any": {
        "size": (56, 56),
        "rot": 0,
        "scale": 7,
        "r": 4,
        "generic": True,
        "holes": [],
        "dim": [],
        "p4": (14, 8, 22, 18),
        "flash": (39, 9, 12, 8.5),
        "radio": (22, 30, 15, 11),
        "routes": {
            "usb": [[(17, 47), (17, 17)], [(19, 47), (19, 17)]],
            "flash": [(30, 13), (45, 13)],
            "radio": [(29.5, 17), (29.5, 35.5)],
        },
        "plug": (14, 47, 12, 9),
        "plug_text": "USB-C",
        "buttons": [("RST", (4, 44, 3, 3)), ("BOOT", (4, 50, 3, 3))],
        "button_silk": "above",
    },
}


def inside(point, rect) -> bool:
    x, y = point
    rx, ry, rw, rh = rect
    return rx < x < rx + rw and ry < y < ry + rh


def clip(points, rect):
    """An axis-aligned polyline that starts inside `rect`, cut to start where it leaves the rect's edge."""
    points = list(points)
    while len(points) > 1 and inside(points[1], rect):
        points.pop(0)
    if len(points) < 2 or not inside(points[0], rect):
        return points
    (x0, y0), (x1, y1) = points[0], points[1]
    rx, ry, rw, rh = rect
    if x0 == x1:
        points[0] = (x0, ry if y1 < y0 else round(ry + rh, 1))
    else:
        points[0] = (rx if x1 < x0 else round(rx + rw, 1), y0)
    return points


def board_svg(board_id, b):
    w_mm, h_mm = b["size"]
    s = b["scale"]
    ox = round((VIEW_W - w_mm * s) / 2, 1)
    oy = round(BOTTOM - h_mm * s, 1)

    def box(rect):
        x, y, w, h = rect
        if b["rot"] == 180:
            x, y = w_mm - x - w, h_mm - y - h
        return (
            round(ox + x * s, 1),
            round(oy + y * s, 1),
            round(w * s, 1),
            round(h * s, 1),
        )

    def pt(x, y):
        if b["rot"] == 180:
            x, y = w_mm - x, h_mm - y
        return (round(ox + x * s, 1), round(oy + y * s, 1))

    def rect(cls, r, extra="", rx=4):
        x, y, w, h = r
        return f'<rect class="{cls}" {extra}x="{x}" y="{y}" width="{w}" height="{h}" rx="{rx}"></rect>'

    def center(r):
        x, y, w, h = r
        return (round(x + w / 2, 1), round(y + h / 2, 1))

    def trace(binding, route, source, target):
        points = clip(clip([pt(x, y) for x, y in route], source)[::-1], target)[::-1]
        d = "M" + " L".join(f"{x} {y}" for x, y in points)
        return (
            f'  <path class="trace" fill="none" data-class="{binding}" d="{d}"></path>'
        )

    out = []
    style = "" if board_id == "any" else ' style="display:none"'
    ids = board_id
    out.append(f'<g data-board="{ids}"{style}>')
    plug = box(b["plug"])
    pc = center(plug)
    out.append(f'  <path class="cable" d="M{pc[0]} {plug[1] + plug[3]} V540"></path>')
    bx, by = pt(0, 0)
    bx2, by2 = pt(w_mm, h_mm)
    x0, y0 = min(bx, bx2), min(by, by2)
    cls = "pcb generic" if b.get("generic") else "pcb"
    out.append(
        "  "
        + rect(
            cls,
            (x0, y0, round(w_mm * s, 1), round(h_mm * s, 1)),
            rx=round(b["r"] * s, 1),
        )
    )
    for hx, hy in b["holes"]:
        cx, cy = pt(hx, hy)
        out.append(
            f'  <circle class="hole" cx="{cx}" cy="{cy}" r="{round(1.5 * s, 1)}"></circle>'
        )
    for x1, x2, y in b.get("pins_h", []):
        (ax, ay), (bx_, _) = pt(x1, y), pt(x2, y)
        out.append(
            f'  <line class="pins" x1="{min(ax, bx_)}" y1="{ay}" x2="{max(ax, bx_)}" y2="{ay}"></line>'
        )
    for x, y1, y2 in b.get("pins_v", []):
        (ax, ay), (_, by_) = pt(x, y1), pt(x, y2)
        out.append(
            f'  <line class="pins" x1="{ax}" y1="{min(ay, by_)}" x2="{ax}" y2="{max(ay, by_)}"></line>'
        )
    if b["dim"]:
        out.append('  <g class="dim">')
        for label, r in b["dim"]:
            rr = box(r)
            out.append("    " + rect("part", rr))
            if label:
                c = center(rr)
                small = " small" if min(rr[2], rr[3]) < 60 else ""
                out.append(
                    f'    <text class="ink{small}" x="{c[0]}" y="{round(c[1] + 5, 1)}">{label}</text>'
                )
        out.append("  </g>")
    p4, flash, radio = box(b["p4"]), box(b["flash"]), box(b["radio"])
    c4, cf, cr = center(p4), center(flash), center(radio)
    # the module (POE-ETH, Module-DEV-KIT) is background: under the traces
    if "module" in b:
        out.append("  " + rect("module", box(b["module"]), rx=3))
    # traces under the parts, clipped at the edges of the parts they join
    for route in b["routes"]["usb"]:
        out.append(trace("usbTraceClass", route, plug, p4))
    out.append(trace("flashTraceClass", b["routes"]["flash"], p4, flash))
    out.append(trace("radioTraceClass", b["routes"]["radio"], p4, radio))
    out.append("  " + rect("chip", p4, 'data-class="chipClass" ', rx=6))
    out.append(
        f'  <rect class="scan" data-class="scanClass" x="{p4[0] + 4}" y="{p4[1] + 2}" width="{p4[2] - 8}" '
        f'height="4" style="--scan: {round(p4[3] - 8, 1)}px"></rect>'
    )
    out.append(
        f'  <text class="ink" x="{c4[0]}" y="{round(c4[1] - 2, 1)}">ESP32-P4</text>'
    )
    out.append(
        f'  <text class="rev" x="{c4[0]}" y="{round(c4[1] + 18, 1)}" data-text="revLabel"></text>'
    )
    out.append("  " + rect("flash-part", flash, 'data-class="flashClass" '))
    out.append(
        f'  <text class="ink small" x="{cf[0]}" y="{round(cf[1] - 2, 1)}" data-text="flashText"></text>'
    )
    out.append(
        f'  <text class="ink small" x="{cf[0]}" y="{round(cf[1] + 12, 1)}">flash</text>'
    )
    rs = " small" if b.get("radio_small") else ""
    out.append('  <g class="dim" data-class="radioGroupClass">')
    out.append("    " + rect("chip", radio, 'data-class="radioChipClass" ', rx=5))
    out.append(
        f'    <text class="ink{rs}" x="{cr[0]}" y="{round(cr[1] + 5, 1)}" data-text="radioName">ESP32-C6</text>'
    )
    out.append("  </g>")
    for label, r in b["buttons"]:
        rr = box(r)
        out.append("  " + rect("dark-part", rr, rx=3))
        ring = (
            round(rr[0] - 6, 1),
            round(rr[1] - 6, 1),
            round(rr[2] + 12, 1),
            round(rr[3] + 12, 1),
        )
        out.append("  " + rect("ring", ring, 'data-class="buttonRing" ', rx=7))
        if b["button_silk"] == "right":
            out.append(
                f'  <text class="silk" x="{round(rr[0] + rr[2] + 9, 1)}" y="{round(rr[1] + rr[3] / 2 + 4, 1)}">{label}</text>'
            )
        else:
            c = center(rr)
            out.append(
                f'  <text class="silk mid" x="{c[0]}" y="{round(rr[1] - 10, 1)}">{label}</text>'
            )
    out.append("  " + rect("part", plug))
    ps = " small" if b.get("plug_small") else ""
    out.append(
        f'  <text class="ink{ps}" x="{pc[0]}" y="{round(pc[1] + 5, 1)}">{b["plug_text"]}</text>'
    )
    ring = (
        round(plug[0] - 6, 1),
        round(plug[1] - 6, 1),
        round(plug[2] + 12, 1),
        round(plug[3] + 12, 1),
    )
    out.append("  " + rect("ring", ring, 'data-class="portRing" ', rx=8))
    lx = round(pc[0] + 22, 1) if pc[0] < 260 else round(pc[0] - 22, 1)
    anchor = "" if pc[0] < 260 else ' style="text-anchor: end"'
    out.append(
        f'  <text class="lab" data-class="portLabel" x="{lx}" y="510"{anchor}>Plug the cable in here</text>'
    )
    out.append(
        f'  <text class="lab" data-class="buttonLabel" x="{lx}" y="510"{anchor}>Use RST and BOOT</text>'
    )
    out.append("</g><!-- /board -->")
    return "\n".join(out)


def groups() -> str:
    """The groups as they sit in the page, indented to their place in the SVG."""
    text = "\n".join(board_svg(board_id, facts) for board_id, facts in BOARDS.items())
    return "\n".join("        " + line for line in text.split("\n"))


def replace(page: str) -> str:
    """The page with its board groups replaced; ValueError when it has none."""
    start = page.find("        <g data-board=")
    end = page.rfind(END)
    if start < 0 or end < 0:
        raise ValueError("no board groups in the page")
    return page[:start] + groups() + page[end + len(END) :]


def main() -> int:
    page = PAGE.read_text()
    new = replace(page)
    if "--check" in sys.argv[1:]:
        if new != page:
            print(
                "flash_outlines.py: the page differs; run make flash-outlines",
                file=sys.stderr,
            )
            return 1
        return 0
    PAGE.write_text(new)
    return 0


if __name__ == "__main__":
    sys.exit(main())
