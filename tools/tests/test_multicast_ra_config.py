"""The network configuration the split-mode case of p4/pytest/test_multicast_ra.py switches to (review finding: the
fixture must keep the saved single-mode addressing, so the board stays reachable at the same address)."""

import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "p4" / "pytest"))

from test_multicast_ra import split_config  # noqa: E402

STATIC = {
    "dhcp": False,
    "address": "192.168.1.50",
    "netmask": "255.255.255.0",
    "gateway": "192.168.1.1",
}


class TestFromSingleMode:
    """split_config: on a board in single mode"""

    def test_mgmt_keeps_the_saved_ipv4(self):
        saved = {"mode": "single", "single": {"vlan": 0, "ipv4": STATIC}, "trel": False}
        assert split_config(saved, 49)["mgmt"] == {"vlan": 0, "ipv4": STATIC}

    def test_trel_is_kept(self):
        saved = {
            "mode": "single",
            "single": {"vlan": 0, "ipv4": {"dhcp": True}},
            "trel": False,
        }
        assert split_config(saved, 49)["trel"] is False

    def test_thread_bb_is_on_the_vlan_with_dhcp(self):
        saved = {
            "mode": "single",
            "single": {"vlan": 0, "ipv4": {"dhcp": True}},
            "trel": True,
        }
        config = split_config(saved, 49)
        assert config["mode"] == "split"
        assert config["thread_bb"] == {"vlan": 49, "ipv4": {"dhcp": True}}


class TestFromSplitMode:
    """split_config: on a board already in split mode"""

    def test_the_same_vlan_needs_no_change(self):
        saved = {
            "mode": "split",
            "mgmt": {"vlan": 0, "ipv4": {"dhcp": True}},
            "thread_bb": {"vlan": 49, "ipv4": {"dhcp": True}},
            "trel": True,
        }
        assert split_config(saved, 49) is None

    def test_another_vlan_is_refused(self):
        saved = {
            "mode": "split",
            "mgmt": {"vlan": 0, "ipv4": {"dhcp": True}},
            "thread_bb": {"vlan": 20, "ipv4": {"dhcp": True}},
            "trel": True,
        }
        try:
            split_config(saved, 49)
        except ValueError as e:
            assert "20" in str(e)
        else:
            raise AssertionError("no ValueError for a split board on another VLAN")
