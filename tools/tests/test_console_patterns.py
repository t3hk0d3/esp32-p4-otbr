"""p4/pytest/console_patterns.py: the on-board tests read a value from the console only once it is complete."""

import sys

import pytest
from repo_paths import REPO

sys.path.insert(0, str(REPO / "p4" / "pytest"))

import console_patterns  # noqa: I001

STATUS = (
    b"br_status: mode=RADIO_FAULT installed= known=1 compatible=0 dataset=0 channel=15 pd=0 prefix="
    b" fault=no rcp firmware"
)
LINES = {
    "GOT_IP": (b"I (4210) eth: got ip 192.168.1.117", (b"192.168.1.117",)),
    "INSTALLED_RCP": (
        b"I (900) builtin_rcp: installed RCP firmware 20261226T000000Z-0a1b2c3",
        (b"20261226T000000Z-0a1b2c3",),
    ),
    "BR_STATUS": (
        STATUS,
        (b"RADIO_FAULT", b"", b"1", b"0", b"0", b"15", b"0", b"", b"no rcp firmware"),
    ),
    "OTA_RESULT": (b"ota_url: ESP_ERR_INVALID_STATE", (b"ESP_ERR_INVALID_STATE",)),
    "OTA_STATE": (b"ota_state: running=1 state=PENDING_VERIFY", (b"1", b"PENDING_VERIFY")),
    "WEB_SLOT": (b"cat: /web/slot.txt: web_0", (b"web_0",)),
}


@pytest.mark.parametrize("name", LINES)
def test_a_line_cut_off_anywhere_does_not_match(name):
    line, _ = LINES[name]
    pattern = getattr(console_patterns, name)
    assert [line[:end] for end in range(len(line) + 1) if pattern.search(line[:end])] == []


@pytest.mark.parametrize("name", LINES)
@pytest.mark.parametrize("ending", [b"\r\n", b"\x1b[0m\r\n"], ids=["plain", "colour"])
def test_the_whole_line_matches_with_the_whole_value(name, ending):
    line, groups = LINES[name]
    assert getattr(console_patterns, name).search(line + ending).groups() == groups
