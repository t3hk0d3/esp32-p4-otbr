"""The upload limits of the web UI (p4/web/src/pages/firmware/logic.ts) against the device's own."""

import ast
import operator
import re

from repo_paths import REPO

LOGIC = REPO / "p4" / "web" / "src" / "pages" / "firmware" / "logic.ts"
C6_BOARD = REPO / "common" / "radio_board" / "radio_board.h"
PARTITIONS = REPO / "p4" / "partitions.csv"

OPERATORS = {ast.Add: operator.add, ast.Mult: operator.mul}


def evaluate(node):
    """An integer expression of numbers, + and * only: anything else fails."""
    if isinstance(node, ast.Expression):
        return evaluate(node.body)
    if isinstance(node, ast.Constant) and type(node.value) is int:
        return node.value
    if isinstance(node, ast.BinOp) and type(node.op) in OPERATORS:
        return OPERATORS[type(node.op)](evaluate(node.left), evaluate(node.right))
    raise AssertionError(f"unsupported expression: {ast.dump(node)}")


def ts_constant(name):
    """The value of `export const NAME = <integer expression>;` in logic.ts; the line must have that shape."""
    lines = re.findall(
        rf"^export const {name} = ([0-9a-fA-FxX +*]+);$",
        LOGIC.read_text(),
        re.MULTILINE,
    )
    assert len(lines) == 1, (
        f"{name}: expected one line 'export const {name} = <numbers, + and *>;' in {LOGIC}"
    )
    return evaluate(ast.parse(lines[0].strip(), mode="eval"))


def partition_size(name):
    row = re.search(
        rf"^{name},.*,\s*(\d+)([KMG]),", PARTITIONS.read_text(), re.MULTILINE
    )
    return int(row.group(1)) * {"K": 1 << 10, "M": 1 << 20, "G": 1 << 30}[row.group(2)]


class TestLimits:
    """Client-side size limits against the device's own"""

    def test_firmware_limit_equals_the_c6_slot_size(self):
        # On RADIO_OTA_SLOT_SIZE in radio_board.h: same number as RCP_MAX_BYTES.
        slot = int(
            re.search(
                r"define RADIO_OTA_SLOT_SIZE\s+(0x[0-9a-fA-F]+)", C6_BOARD.read_text()
            ).group(1),
            16,
        )
        assert ts_constant("RCP_MAX_BYTES") == slot

    def test_bundle_limit_is_header_plus_web_plus_app_partition(self):
        # On partitions.csv: 44 + web_0 size + ota_0 size.
        assert ts_constant("BUNDLE_MAX_BYTES") == 44 + partition_size(
            "web_0"
        ) + partition_size("ota_0")

    def test_the_constant_lines_are_found_and_evaluated(self):
        # On the two lines of logic.ts: parsed to the numbers they spell out, with arithmetic evaluated.
        assert ts_constant("RCP_MAX_BYTES") == 0x180000
        assert ts_constant("BUNDLE_MAX_BYTES") == 44 + 2 * 1024 * 1024 + 8 * 1024 * 1024
