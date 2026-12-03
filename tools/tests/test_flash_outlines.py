"""tools/flash_outlines.py: the Flash page's live board drawings."""

import json
import re
import subprocess
import sys
from pathlib import Path

import pytest

TOOLS = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(TOOLS))
import flash_outlines

REGISTRY = json.loads((TOOLS.parent / "p4" / "targets" / "targets.json").read_text())


class TestTheBoards:
    """flash_outlines.BOARDS: every board of the registry"""

    def test_draws_every_registry_board_and_any(self):
        assert set(flash_outlines.BOARDS) == set(REGISTRY["boards"]) | {"any"}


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
