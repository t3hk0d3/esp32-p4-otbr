"""The network configuration the split-mode case of p4/pytest/test_multicast_ra.py switches to (review finding: the
fixture must keep the saved single-mode addressing, so the board stays reachable at the same address)."""

import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "p4" / "pytest"))

import pytest
import test_multicast_ra
from test_multicast_ra import needs_restore, split_config

STATIC = {
    "dhcp": False,
    "address": "192.168.1.50",
    "netmask": "255.255.255.0",
    "gateway": "192.168.1.1",
}


ALL_ROLES = ["admin", "thread-mgmt", "thread-backbone", "rcp-proxy", "usb-ip", "zigbee"]
MGMT_ROLES = ["admin", "rcp-proxy", "usb-ip", "zigbee"]
BACKBONE_ROLES = ["thread-mgmt", "thread-backbone", "rcp-proxy"]


def one_vlan(ipv4, trel=True):
    """`active` of GET /device/network for a board with one VLAN (new shape)."""
    return {"vlans": [{"vlan": 0, "ipv4": ipv4, "roles": ALL_ROLES}], "trel": trel}


def two_vlans(backbone_vlan, trel=True):
    """`active` for today's split roles: mgmt untagged, the backbone on `backbone_vlan`."""
    return {
        "vlans": [
            {"vlan": 0, "ipv4": {"dhcp": True}, "roles": MGMT_ROLES},
            {
                "vlan": backbone_vlan,
                "ipv4": {"dhcp": True},
                "roles": BACKBONE_ROLES,
            },
        ],
        "trel": trel,
    }


class TestFromSingleMode:
    """split_config: on a board in single mode"""

    def test_mgmt_keeps_the_saved_ipv4(self):
        saved = one_vlan(STATIC, trel=False)
        assert split_config(saved, 49)["mgmt"] == {"vlan": 0, "ipv4": STATIC}

    def test_trel_is_kept(self):
        saved = one_vlan({"dhcp": True}, trel=False)
        assert split_config(saved, 49)["trel"] is False

    def test_thread_bb_is_on_the_vlan_with_dhcp(self):
        saved = one_vlan({"dhcp": True})
        config = split_config(saved, 49)
        assert config["mode"] == "split"
        assert config["thread_bb"] == {"vlan": 49, "ipv4": {"dhcp": True}}


class TestFromSplitMode:
    """split_config: on a board already in split mode"""

    def test_the_same_vlan_needs_no_change(self):
        saved = two_vlans(49)
        assert split_config(saved, 49) is None

    def test_another_vlan_is_refused(self):
        saved = two_vlans(20)
        try:
            split_config(saved, 49)
        except ValueError as e:
            assert "20" in str(e)
        else:
            raise AssertionError("no ValueError for a split board on another VLAN")


SPLIT_49 = two_vlans(49)
SINGLE = one_vlan({"dhcp": True})


class TestNeedsRestore:
    """needs_restore: after a failed switch, whether the saved configuration must be put back (review: a confirm
    committed on the board whose response was lost left the board switched)"""

    def test_a_committed_switch_needs_a_restore(self):
        assert needs_restore({"active": SPLIT_49, "trial": None}, SINGLE) is True

    def test_the_saved_config_still_active_needs_none(self):
        assert needs_restore({"active": SINGLE, "trial": None}, SINGLE) is False

    def test_a_pending_trial_needs_none(self):
        # the board reverts an unconfirmed trial on its own; active still reports the committed config
        assert needs_restore({"active": SINGLE, "trial": SPLIT_49}, SINGLE) is False


class TestWaitPrefixGone:
    """wait_prefix_gone: before the RA, no address in the test prefix may be left from an earlier run (review: a rerun
    within the 60 s lifetime passed on the old address)"""

    def _fake(self, monkeypatch, answers):
        calls = []
        clock = [0.0]

        def addresses_in(base_url, prefix, iface_name=None):
            calls.append(iface_name)
            return answers[min(len(calls), len(answers)) - 1]

        monkeypatch.setattr(test_multicast_ra, "addresses_in", addresses_in)
        monkeypatch.setattr(test_multicast_ra.time, "monotonic", lambda: clock[0])
        monkeypatch.setattr(
            test_multicast_ra.time,
            "sleep",
            lambda s: clock.__setitem__(0, clock[0] + s),
        )
        return calls

    def test_an_absent_prefix_returns_at_once(self, monkeypatch):
        calls = self._fake(monkeypatch, [[]])
        test_multicast_ra.wait_prefix_gone("http://b", test_multicast_ra.SINGLE_PREFIX)
        assert len(calls) == 1

    def test_a_leftover_address_is_waited_out(self, monkeypatch):
        calls = self._fake(
            monkeypatch, [["fdee:8888:0:1::1"], ["fdee:8888:0:1::1"], []]
        )
        test_multicast_ra.wait_prefix_gone("http://b", test_multicast_ra.SINGLE_PREFIX)
        assert len(calls) == 3

    def test_an_address_that_never_expires_fails(self, monkeypatch):
        self._fake(monkeypatch, [["fdee:8888:0:1::1"]])
        with pytest.raises(pytest.fail.Exception, match="still has"):
            test_multicast_ra.wait_prefix_gone(
                "http://b", test_multicast_ra.SINGLE_PREFIX
            )
