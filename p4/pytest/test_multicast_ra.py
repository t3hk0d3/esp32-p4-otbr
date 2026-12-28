"""All-nodes multicast reception (issue 88; plan docs/superpowers/plans/2026-12-18-all-nodes-multicast.md, Task 3).
Marked lan_ra: excluded unless selected.

A Router Advertisement sent to ff02::1 with a short-lived test prefix (router lifetime 0, PIO with L and A set, 60 s)
comes from a container on a Docker macvlan network on the host interface RA_HOST_IF (default mgmt0, untagged like the
board in single mode). The board must form an address in that prefix: before the fix it received only unicast RAs.
The split-mode case sends the same RA on the Thread backbone VLAN's host interface RA_SPLIT_HOST_IF and skips without
it; it puts the board's network configuration back afterwards. Other hosts on the LAN see the test prefix for 60 s.

RA_SPLIT_HOST_IF may be a dotted VLAN parent (mgmt0.49): docker then adds and removes the tagged sub-interface itself.

Run: RA_HOST_IF=mgmt0 RA_SPLIT_HOST_IF=mgmt0.49 pytest p4/pytest/test_multicast_ra.py -m lan_ra --port /dev/ttyACM0
"""

import ipaddress
import os
import subprocess
import time
from pathlib import Path

import pytest
import requests

pytestmark = pytest.mark.lan_ra

HERE = Path(__file__).resolve().parent
IMAGE = "python:3.14-alpine"
NETWORK = "otbr-ra-lan"
CONTAINER_SUBNET = "fd5a:7e57:d::/64"  # unrelated to the board's prefixes; docker needs one to keep IPv6 on
SINGLE_PREFIX = ipaddress.ip_network("fdee:8888:0:1::/64")
SPLIT_PREFIX = ipaddress.ip_network("fdee:8888:0:2::/64")
RA_REPEAT_GAP_S = 3
ADDRESS_WAIT_S = 10
PREFIX_EXPIRY_WAIT_S = 75  # the test PIO's 60 s valid lifetime plus margin
MODE_SWITCH_TIMEOUT_S = 180
REQUEST_TIMEOUT_S = 10


def docker(*args, check=True, timeout=120):
    return subprocess.run(
        ["docker", *args], capture_output=True, text=True, timeout=timeout, check=check
    )


def lan_network(parent, name=NETWORK):
    """Docker macvlan network on `parent`; the caller removes it. A dotted parent (mgmt0.49) is a VLAN that docker
    tags itself: it creates that sub-interface with the network and removes it with it."""
    base = parent.split(".")[0]
    if not Path("/sys/class/net", base).exists():
        pytest.skip(f"host interface {base} does not exist")
    docker("network", "rm", name, check=False)
    created = docker(
        "network",
        "create",
        "-d",
        "macvlan",
        "-o",
        f"parent={parent}",
        "--ipv6",
        "--subnet",
        CONTAINER_SUBNET,
        name,
        check=False,
    )
    if created.returncode:
        pytest.skip(f"cannot create the macvlan network: {created.stderr.strip()}")
    return name


def send_ra(network, prefix):
    """Send the test RA to ff02::1 from a container on `network`, twice, RA_REPEAT_GAP_S apart."""
    for attempt in range(2):
        if attempt:
            time.sleep(RA_REPEAT_GAP_S)
        docker(
            "run", "--rm", "--network", network, "--cap-add", "NET_RAW", "-v", f"{HERE}:/t:ro",
            IMAGE, "python", "-I", "/t/ra_sender.py", "ff02::1", str(prefix),
        )  # fmt: skip


def addresses_in(base_url, prefix, iface_name=None):
    """IPv6 addresses of the board's interfaces (only `iface_name` when given) inside `prefix`."""
    interfaces = requests.get(
        f"{base_url}/device/network", timeout=REQUEST_TIMEOUT_S
    ).json()["interfaces"]
    found = []
    for iface in interfaces:
        if iface_name and iface["name"] != iface_name:
            continue
        found += [a for a in iface["ipv6"] if ipaddress.ip_address(a) in prefix]
    return found


def wait_address(base_url, prefix, iface_name=None):
    deadline = time.monotonic() + ADDRESS_WAIT_S
    while True:
        found = addresses_in(base_url, prefix, iface_name)
        if found or time.monotonic() > deadline:
            return found
        time.sleep(1)


def wait_prefix_gone(base_url, prefix):
    """Wait until no interface has an address in `prefix` (one left by an earlier run within its 60 s lifetime would
    pass the check without this run's RA); fail when it outlives PREFIX_EXPIRY_WAIT_S."""
    deadline = time.monotonic() + PREFIX_EXPIRY_WAIT_S
    while addresses_in(base_url, prefix):
        if time.monotonic() > deadline:
            pytest.fail(
                f"the board still has an address in {prefix} after {PREFIX_EXPIRY_WAIT_S} s"
            )
        time.sleep(3)


def needs_restore(state, saved):
    """Whether the saved configuration must be put back after a failed switch, given GET /device/network `state`: a
    confirmed switch whose response was lost is committed (no trial, active differs). An unconfirmed trial is
    reverted by the board itself, and active still reports the committed configuration meanwhile."""
    return state["trial"] is None and state["active"] != saved


def config_mode(config):
    """The `mode` GET /device/network reports for `config`, an old-shape body (has `mode`) or a new-shape one (`vlans`)."""
    if "vlans" in config:
        return "split" if len(config["vlans"]) == 2 else "single"
    return config["mode"]


def put_network(base_url, config):
    """PUT /device/network, wait for the trial to come up after the reboot, confirm it."""
    r = requests.put(
        f"{base_url}/device/network", json=config, timeout=REQUEST_TIMEOUT_S
    )
    assert r.status_code == 200, r.text
    time.sleep(15)  # the board reboots into the trial
    deadline = time.monotonic() + MODE_SWITCH_TIMEOUT_S
    while time.monotonic() < deadline:
        try:
            state = requests.get(
                f"{base_url}/device/network", timeout=REQUEST_TIMEOUT_S
            ).json()
            if state.get("trial") and state["mode"] == config_mode(config):
                break
        except (requests.RequestException, ValueError):
            pass
        time.sleep(3)
    else:
        pytest.fail(f"no {config_mode(config)} trial within {MODE_SWITCH_TIMEOUT_S} s")
    r = requests.post(f"{base_url}/device/network/confirm", timeout=REQUEST_TIMEOUT_S)
    assert r.status_code == 200, r.text


def split_config(saved, vlan):
    """The split config to switch a board with the active config `saved` (new shape: `vlans`) to, thread_bb on `vlan`:
    mgmt keeps the single-mode addressing (so the board stays at the same address) and TREL its setting. None when the
    board is already split on `vlan`; ValueError when it is split on another VLAN."""
    if len(saved["vlans"]) == 2:
        backbone = next(v for v in saved["vlans"] if "thread-backbone" in v["roles"])
        if backbone["vlan"] != vlan:
            raise ValueError(
                f"the board is split with thread_bb on VLAN {backbone['vlan']}, not {vlan}"
            )
        return None
    only = saved["vlans"][0]
    return {
        "mode": "split",
        "mgmt": {"vlan": only["vlan"], "ipv4": only["ipv4"]},
        "thread_bb": {"vlan": vlan, "ipv4": {"dhcp": True}},
        "trel": saved["trel"],
    }


@pytest.fixture
def base_url(board_ip):
    return f"http://{board_ip}"


@pytest.fixture
def single_mode(base_url):
    if (
        requests.get(f"{base_url}/device/network", timeout=REQUEST_TIMEOUT_S).json()[
            "mode"
        ]
        != "single"
    ):
        pytest.skip("the board is not in single mode")


@pytest.fixture
def split_mode(base_url):
    """Split mode for the test (thread_bb on RA_SPLIT_VLAN, default 49), the saved configuration put back afterwards."""
    parent = os.environ.get("RA_SPLIT_HOST_IF")
    if not parent:
        pytest.skip("RA_SPLIT_HOST_IF is not set")
    saved = requests.get(
        f"{base_url}/device/network", timeout=REQUEST_TIMEOUT_S
    ).json()["active"]
    try:
        config = split_config(saved, int(os.environ.get("RA_SPLIT_VLAN", "49")))
    except ValueError as e:
        pytest.skip(str(e))
    if config:
        try:
            put_network(base_url, config)
        except BaseException:
            state = requests.get(
                f"{base_url}/device/network", timeout=REQUEST_TIMEOUT_S
            ).json()
            if needs_restore(state, saved):
                put_network(base_url, saved)
            raise
    yield parent
    if config:
        put_network(base_url, saved)


def test_single_mode_multicast_ra_gives_an_address_in_its_prefix(base_url, single_mode):
    # On single mode, a multicast RA with a 60 s test PIO from a LAN container: the board forms an address in the
    # test prefix within 10 s.
    network = lan_network(os.environ.get("RA_HOST_IF", "mgmt0"))
    try:
        wait_prefix_gone(base_url, SINGLE_PREFIX)
        send_ra(network, SINGLE_PREFIX)
        assert wait_address(base_url, SINGLE_PREFIX), f"no address in {SINGLE_PREFIX}"
    finally:
        docker("network", "rm", network, check=False)


def test_split_mode_multicast_ra_on_the_backbone_gives_thread_bb_an_address(
    base_url, split_mode
):
    # On split mode, the same RA on the Thread backbone VLAN: thread_bb forms an address in the test prefix within 10 s.
    network = lan_network(split_mode)
    try:
        wait_prefix_gone(base_url, SPLIT_PREFIX)
        send_ra(network, SPLIT_PREFIX)
        assert wait_address(base_url, SPLIT_PREFIX, "thread_bb"), (
            f"no thread_bb address in {SPLIT_PREFIX}"
        )
    finally:
        docker("network", "rm", network, check=False)
