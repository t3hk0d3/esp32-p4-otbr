"""tools/flash_outlines.py: the Flash page's live board drawings."""

import json
import re
import subprocess
import sys
from pathlib import Path

import pytest

TOOLS = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(TOOLS))
import itertools

import flash_outlines

REGISTRY = json.loads((TOOLS.parent / "p4" / "targets" / "targets.json").read_text())


class TestTheBoards:
    """flash_outlines.BOARDS: every board of the registry"""

    def test_draws_every_registry_board_and_any(self):
        drawn = [board for key in flash_outlines.BOARDS for board in key.split()]
        assert sorted(drawn) == sorted(set(REGISTRY["boards"]) | {"any"})

    def test_the_nano_and_the_nano_db_share_one_drawing(self):
        assert "ESP32-P4-NANO ESP32-P4-NANO-WIFI6-DB" in flash_outlines.BOARDS


class TestBoardSvg:
    """flash_outlines.board_svg: one board's group"""

    @pytest.mark.parametrize("board", sorted(flash_outlines.BOARDS))
    def test_stays_inside_the_view(self, board):
        svg = flash_outlines.board_svg(board, flash_outlines.BOARDS[board])
        for name, value in re.findall(r'\b(x|y|cx|cy|x1|x2|y1|y2)="(-?[\d.]+)"', svg):
            limit = 460 if name.startswith("x") or name == "cx" else 540
            assert 0 <= float(value) <= limit, (name, value)

    @pytest.mark.parametrize("board", sorted(flash_outlines.BOARDS))
    def test_runs_the_cable_from_the_usb_c_port_down(self, board):
        svg = flash_outlines.board_svg(board, flash_outlines.BOARDS[board])
        assert re.search(r'<path class="cable" d="M[\d.]+ [\d.]+ V540">', svg)

    @pytest.mark.parametrize("board", sorted(flash_outlines.BOARDS))
    def test_no_trace_runs_through_a_part(self, board):
        svg = flash_outlines.board_svg(board, flash_outlines.BOARDS[board])
        parts = [
            tuple(float(v) for v in m.groups())
            for m in re.finditer(
                r'<rect class="(?:part|chip|flash-part|dark-part)"[^>]*?x="([\d.]+)" y="([\d.]+)" '
                r'width="([\d.]+)" height="([\d.]+)"',
                svg,
            )
        ]
        for d in re.findall(r'<path class="trace"[^>]*d="([^"]+)"', svg):
            points = [tuple(map(float, p.split())) for p in d[1:].split(" L")]
            for (x0, y0), (x1, y1) in itertools.pairwise(points):
                for x, y, w, h in parts:
                    # strictly inside: a trace may end on a part's edge
                    hits = (
                        min(x0, x1) < x + w - 1
                        and max(x0, x1) > x + 1
                        and min(y0, y1) < y + h - 1
                        and max(y0, y1) > y + 1
                    )
                    assert not hits, (d, (x, y, w, h))

    @pytest.mark.parametrize("board", sorted(flash_outlines.BOARDS))
    def test_traces_are_never_filled(self, board):
        svg = flash_outlines.board_svg(board, flash_outlines.BOARDS[board])
        paths = re.findall(r'<path class="trace"[^>]*>', svg)
        assert len(paths) == 4
        assert all('fill="none"' in p for p in paths)

    @pytest.mark.parametrize("board", sorted(flash_outlines.BOARDS))
    def test_no_button_label_touches_the_usb_c_plug(self, board):
        svg = flash_outlines.board_svg(board, flash_outlines.BOARDS[board])
        ring = re.search(
            r'data-class="portRing" x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"',
            svg,
        )
        x, y, w, h = map(float, ring.groups())
        labels = re.findall(
            r'<text class="silk( mid)?" x="([\d.]+)" y="([\d.]+)"( style="text-anchor: end")?>(\w+)<',
            svg,
        )
        assert sorted(label[-1] for label in labels) == ["BOOT", "RST"]
        for mid, tx, baseline, end, text in labels:
            width = 6.7 * len(text)  # 11px mono
            left = float(tx) - (width / 2 if mid else width if end else 0)
            top = float(baseline) - 8
            clear = (
                left + width <= x
                or left >= x + w
                or float(baseline) <= y
                or top >= y + h
            )
            assert left >= 0 and clear, text

    def test_only_any_is_shown_before_the_script_runs(self):
        hidden = {
            board
            for board, facts in flash_outlines.BOARDS.items()
            if 'style="display:none"' in flash_outlines.board_svg(board, facts)
        }
        assert hidden == set(flash_outlines.BOARDS) - {"any"}


class TestReplace:
    """flash_outlines.replace: the page with its groups rewritten"""

    def test_keeps_what_is_around_the_groups(self):
        page = '<svg>\n        <g data-board="x">old</g><!-- /board -->\n</svg>'
        new = flash_outlines.replace(page)
        assert new.startswith("<svg>\n") and new.endswith("\n</svg>")
        assert "old" not in new

    def test_a_page_without_groups_is_refused(self):
        with pytest.raises(ValueError):
            flash_outlines.replace("<svg></svg>")


class TestCheck:
    """tools/flash_outlines.py --check: the committed page"""

    def test_the_page_matches_the_generator(self):
        result = subprocess.run(
            [sys.executable, str(TOOLS / "flash_outlines.py"), "--check"],
            capture_output=True,
            text=True,
            check=False,
        )
        assert result.returncode == 0, result.stderr
