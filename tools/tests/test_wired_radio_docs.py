"""docs/wired-radios.md: the per-board header tables match p4/components/board_header/boards.c"""

import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent.parent
BOARDS_C = (ROOT / "p4/components/board_header/boards.c").read_text()
HEADER_C = (ROOT / "p4/components/board_header/board_header.c").read_text()
PAGE = (
    (ROOT / "docs/wired-radios.md").read_text()
    if (ROOT / "docs/wired-radios.md").exists()
    else ""
)

ARRAY = re.compile(
    r"static const board_header_pin_t (\w+)\[\] = \{(.*?)\n\};", re.DOTALL
)
PIN_ROW = re.compile(r'\{(\d+), "([^"]+)", BOARD_HEADER_(\w+)\}')
TABLE_ROW = re.compile(r'\{"([^"]+)", (true|false), "[^"]*", (\w+), N\(\w+\)\}')
REASON = re.compile(r'case BOARD_HEADER_(\w+):\s*return "([^"]+)";')
JUMPER_CELL = "usable when the maintenance jumper is off"  # the docs word the jumper's pins as a setting, not a bare reason
CELL = re.compile(r"^(\*\*)?([\w-]+): GPIO (\d+), (.+?)(\*\*)?$")


def boards():
    """{board_id: (mapped, [(label, gpio, use)])} in boards.c order"""
    arrays = {name: PIN_ROW.findall(body) for name, body in ARRAY.findall(BOARDS_C)}
    return {
        board_id: (
            mapped == "true",
            [(label, int(gpio), use) for gpio, label, use in arrays[name]],
        )
        for board_id, mapped, name in TABLE_ROW.findall(BOARDS_C)
    }


def sections():
    """{board_id: text of its '###' section of the page}"""
    parts = re.split(r"^###? (\S+)\n", PAGE, flags=re.MULTILINE)
    return {parts[i]: parts[i + 1] for i in range(1, len(parts), 2)}


def doc_cells(section):
    """[(label, gpio, usable, reason)] of a section's table cells, row by row, left to right"""
    cells = []
    for line in section.splitlines():
        if not line.startswith("|") or set(line) <= set("|- "):
            continue
        for cell in line.strip().strip("|").split("|"):
            m = CELL.match(cell.strip())
            if m:
                bold, label, gpio, reason, bold_end = m.groups()
                cells.append((label, int(gpio), bool(bold) and bool(bold_end), reason))
    return cells


def test_the_parser_sees_all_five_boards():
    assert len(boards()) == 5


@pytest.mark.parametrize("board_id", boards())
def test_board_has_a_section_in_the_page(board_id):
    assert board_id in sections()


@pytest.mark.parametrize("board_id", boards())
def test_mapped_board_table_lists_every_header_gpio_in_header_order(board_id):
    mapped, pins = boards()[board_id]
    if not mapped:
        pytest.skip("unmapped board")
    assert [(label, gpio) for label, gpio, _, _ in doc_cells(sections()[board_id])] == [
        (label, gpio) for label, gpio, _ in pins
    ]


@pytest.mark.parametrize("board_id", boards())
def test_mapped_board_table_marks_the_usable_gpios_of_boards_c(board_id):
    mapped, pins = boards()[board_id]
    if not mapped:
        pytest.skip("unmapped board")
    doc = {gpio: usable for _, gpio, usable, _ in doc_cells(sections()[board_id])}
    assert {g for g, usable in doc.items() if usable} == {
        gpio for _, gpio, use in pins if use == "USABLE"
    }


@pytest.mark.parametrize("board_id", boards())
def test_mapped_board_table_gives_the_reason_of_each_other_gpio(board_id):
    mapped, pins = boards()[board_id]
    if not mapped:
        pytest.skip("unmapped board")
    reasons = dict(REASON.findall(HEADER_C))
    reasons["JUMPER"] = JUMPER_CELL
    doc = {
        gpio: reason
        for _, gpio, usable, reason in doc_cells(sections()[board_id])
        if not usable
    }
    assert doc == {gpio: reasons[use] for _, gpio, use in pins if use != "USABLE"}


@pytest.mark.parametrize("board_id", boards())
def test_unmapped_board_section_says_it_is_not_mapped_yet(board_id):
    mapped, _ = boards()[board_id]
    if mapped:
        pytest.skip("mapped board")
    assert "not mapped yet" in sections()[board_id]


def test_page_has_no_section_for_a_board_boards_c_does_not_know():
    known = set(boards())
    unknown = [
        name
        for name in sections()
        if name.startswith("ESP32-P4-") and name not in known
    ]
    assert unknown == []


def test_page_exists():
    assert PAGE
