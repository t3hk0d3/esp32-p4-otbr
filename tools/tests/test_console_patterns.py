"""p4/pytest/console_patterns.py: the on-board tests read a value from the console only once it is complete."""

import sys

import pytest
from repo_paths import REPO

sys.path.insert(0, str(REPO / "p4" / "pytest"))

import console_patterns

STATUS = (
    b"br_status: mode=RADIO_FAULT installed= known=1 compatible=0 dataset=0 channel=15 pd=0 prefix="
    b" fault="
)
STATUS_GROUPS = (b"RADIO_FAULT", b"", b"1", b"0", b"0", b"15", b"0", b"")
# id: the pattern's name, a console line and the values it gives
LINES = {
    "GOT_IP": (
        "GOT_IP",
        b"I (4210) eth: got ip 192.168.1.117",
        (b"192.168.1.117",),
    ),
    "INSTALLED_RCP": (
        "INSTALLED_RCP",
        b"I (900) builtin_rcp: installed RCP firmware 20261226T000000Z-0a1b2c3",
        (b"20261226T000000Z-0a1b2c3",),
    ),
    "BR_STATUS": (
        "BR_STATUS",
        STATUS + b"no rcp firmware",
        (*STATUS_GROUPS, b"no rcp firmware"),
    ),
    "BR_STATUS, no fault": ("BR_STATUS", STATUS, (*STATUS_GROUPS, b"")),
    "OTA_RESULT": (
        "OTA_RESULT",
        b"ota_url: ESP_ERR_INVALID_STATE",
        (b"ESP_ERR_INVALID_STATE",),
    ),
    "OTA_STATE": (
        "OTA_STATE",
        b"ota_state: running=1 state=PENDING_VERIFY",
        (b"1", b"PENDING_VERIFY"),
    ),
    "WEB_SLOT": ("WEB_SLOT", b"cat: /web/slot.txt: web_0", (b"web_0",)),
    "WEB_SLOT, no file": (
        "WEB_SLOT",
        b"cat: /web/slot.txt: not found",
        (b"not found",),
    ),
    "WEB_SLOT, empty file": ("WEB_SLOT", b"cat: /web/slot.txt: ", (b"",)),
    "MODE_LOG": ("MODE_LOG", b"I (700) netcfg: mode split", (b"split", None)),
    "MODE_LOG, trial": (
        "MODE_LOG",
        b"I (700) netcfg: mode split (trial)",
        (b"split", b" (trial)"),
    ),
}


@pytest.mark.parametrize("case", LINES)
def test_a_line_cut_off_anywhere_does_not_match(case):
    name, line, _ = LINES[case]
    pattern = getattr(console_patterns, name)
    assert [
        line[:end] for end in range(len(line) + 1) if pattern.search(line[:end])
    ] == []


@pytest.mark.parametrize("case", LINES)
@pytest.mark.parametrize("ending", [b"\r\n", b"\x1b[0m\r\n"], ids=["plain", "colour"])
def test_the_whole_line_matches_with_the_whole_value(case, ending):
    name, line, groups = LINES[case]
    assert getattr(console_patterns, name).search(line + ending).groups() == groups
