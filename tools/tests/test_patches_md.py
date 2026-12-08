"""p4/components/PATCHES.md: the list of changes to the vendored components."""

import re
from collections import Counter
from pathlib import Path

PATCHES = Path(__file__).resolve().parents[2] / "p4" / "components" / "PATCHES.md"


class TestThePatchList:
    """PATCHES.md, as committed"""

    def test_gives_every_patch_a_number_of_its_own(self):
        numbers = Counter(re.findall(r"^(\d+)\. ", PATCHES.read_text(), re.MULTILINE))
        assert not [number for number, count in numbers.items() if count > 1]
