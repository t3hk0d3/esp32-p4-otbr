"""netcfg: VLAN interfaces, isolation, per-interface policy, confirm-or-revert (spec 5.13; BDD: Task 19).

Hardware-gated: written with Task 19 as the contract, deferred to V3 (never run in Task 19). Needs a human-built rig:
a managed switch with a trunk to the board carrying the VLANs, and Linux hosts on those VLANs. Selected with
`pytest -m vlan_switch` (excluded by default).

Environment:
- VLAN_MGMT, VLAN_THREAD: the VLAN IDs of the two segments (distinct, 1..4094).
- HOST_IF_MGMT, HOST_IF_THREAD: the host interfaces on those VLANs (e.g. `mgmt0`, `thread0`). The test hosts are Docker
  `macvlan` containers on them (the networks `otbr-vlan-mgmt` / `otbr-vlan-thread` are created when missing), IPv6 with
  `accept_ra=2`, so the host itself needs no address there. The board is reached on its IPv6 link-local address, which
  both of its interfaces share: the zone of the container's interface tells them apart.
- HOST_TRUNK_IF (optional): the untagged parent interface of the trunk, for the unknown-VLAN test. Its frames come from a
  container on a macvlan network whose parent is `<HOST_TRUNK_IF>.<VLAN ID>`, so docker tags them and no root is needed.
- VLAN_UNKNOWN (optional): the VLAN ID of that test, one that the switch carries to the board and that is neither of the
  two above. Without it the test takes the lowest free ID, which a switch may drop before the board.
- MGMT_HOST_ADDR (optional): an IPv6 address of a host on the mgmt segment, the target of the thread-to-mgmt probe.
- The default single-mode board needs the usual rig (DHCP on the untagged LAN, `board_ip`).

The board starts every test in single mode and is put back with the console command `net reset`. The IPv6 mode tests
(TestIpv6Modes) also write the configuration that was stored before the test back when it was not the default one.
"""

import contextlib
import ipaddress
import json
import os
import re
import shlex
import subprocess
import textwrap
import threading
import time
import uuid
import warnings
from pathlib import Path

import pytest
import requests
from conftest import BOOT_TIMEOUT_S, CONSOLE_READY, ROM_BANNER, ot, wait_ot_state
from console_patterns import MODE_LOG
from test_br_boot import MDNS_IMAGE
from test_latency import thread_peer_address  # noqa: F401  (fixture)
from test_multicast_ra import lan_network
from test_pd import (
    DELEGATED_LENGTH,
    DELEGATION_TIMEOUT_S,
    LIFETIMES,
    POOL,
    SERVER_RUNTIME_S,
)

pytestmark = pytest.mark.vlan_switch

HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent
OTBR_COMPAT = REPO / "tools" / "otbr_compat.py"
NETWORK = {"mgmt": "otbr-vlan-mgmt", "thread": "otbr-vlan-thread"}
CONTAINER_SUBNET = {"mgmt": "fd5a:7e57:a::/64", "thread": "fd5a:7e57:b::/64"}
CONFIRM_WINDOW_S = 300
# Well above what the LAN's other VLANs add to the same counter while the container starts (about 15 frames a second).
UNKNOWN_VLAN_FRAMES = 200
SNIFF_SECONDS = 12
RENAME_WATCH_S = 60
LEADER_TIMEOUT_S = 90
PEER_ATTACH_TIMEOUT_S = 120
SYSCTLS = [
    f"net.ipv6.conf.{scope}.{key}={value}"
    for scope in ("all", "default")
    for key, value in (
        ("disable_ipv6", 0),
        ("accept_ra", 2),
        ("accept_ra_rt_info_max_plen", 64),
    )
]
# For a container that must not make the VLAN's real router advertise: Linux solicits when an interface comes up.
NO_SOLICITATION = [
    f"net.ipv6.conf.{scope}.router_solicitations=0" for scope in ("all", "default")
]
# The role names on the wire, in the order of the web UI's matrix.
ROLES = (
    "admin",
    "thread-mgmt",
    "thread-backbone",
    "rcp-proxy",
    "usb-ip",
    "zigbee",
)
USBIP_PORT = 3240
OP_REQ_DEVLIST_HEX = "0111800500000000"  # USB/IP: version 1.1.1, code 0x8005, status 0
MESHCOP = "_meshcop._udp.local"
TREL = "_trel._udp.local"
SERVICE_LIST = "_services._dns-sd._udp.local"
# The service the Thread peer registers with the board's SRP server: a record of a Thread device on the backbone.
PEER_SERVICE = "_otbrtest._udp"
PEER_INSTANCE = "otbr-test-inst"
PEER_HOST = "otbr-test-peer"
PEER_SERVICE_PORT = 12345
MDNS_READY_TIMEOUT_S = (
    60  # for a service to be probed and announced after a boot or a registration
)
LISTEN_MAX_S = 900  # the listeners are killed by the test; this only bounds a lost one
NAME_ROUND_S = 4
NAME_ROUNDS = RENAME_WATCH_S // NAME_ROUND_S
# The boot log of mDNS with VLAN A (admin, thread-mgmt) as `mgmt` and VLAN B (thread-backbone) as `thread_bb`.
ROLES_MDNS_LOG = (
    "mDNS active on mgmt",
    "mDNS on mgmt: hostname and _meshcop._udp only",
    "mDNS active on thread_bb",
    "mDNS on thread_bb: without _meshcop._udp",
)

# Runs in a container: one raw HTTP request, so that a closed connection is seen as EOF. Prints one JSON line.
HTTP_SNIPPET = textwrap.dedent("""
    import json, socket, sys
    host, method, path, body = sys.argv[1:5]
    head = f"{method} {path} HTTP/1.1\\r\\nHost: board\\r\\nContent-Length: {len(body)}\\r\\n"
    head += "Content-Type: application/json\\r\\n" if body else ""
    try:
        # A fresh container has a tentative link-local address for a second (it cannot answer the board's neighbour
        # solicitation yet), and the board gives up resolving after 3 s: connect again instead of waiting.
        for attempt in range(4):
            try:
                sock = socket.create_connection((host, 80), timeout=4)
                break
            except socket.timeout:
                if attempt == 3:
                    raise
        sock.sendall((head + "\\r\\n" + body).encode())
        sock.settimeout(3)
        data, closed = b"", False
        try:
            while True:
                chunk = sock.recv(4096)
                if not chunk:
                    closed = True
                    break
                data += chunk
        except socket.timeout:
            pass
        raw_head, _, payload = data.partition(b"\\r\\n\\r\\n")
        status = int(raw_head.split()[1]) if raw_head else None
        location = [line for line in raw_head.decode(errors="replace").split("\\r\\n") if line.lower().startswith("location:")]
        print(json.dumps({"status": status, "closed": closed, "body": payload.decode(errors="replace"), "location": location}))
    except OSError as error:
        print(json.dumps({"status": None, "closed": True, "body": str(error)}))
""")

# Runs in a container: one TCP connection (optionally with a hex payload sent first), seen from the client. Prints
# {"outcome": "refused" | "answered" | "open"}: refused is a failed connect, a reset or a close without a byte (how the
# board refuses a client by its VLAN's roles), answered is a reply, open is a connection that stays up and silent.
TCP_SNIPPET = textwrap.dedent("""
    import json, socket, sys
    host, port, payload = sys.argv[1], int(sys.argv[2]), bytes.fromhex(sys.argv[3])
    outcome = "refused"
    try:
        # A fresh container has a tentative link-local address for a second: connect again instead of waiting.
        for attempt in range(4):
            try:
                sock = socket.create_connection((host, port), timeout=4)
                break
            except socket.timeout:
                if attempt == 3:
                    raise
        if payload:
            sock.sendall(payload)
        sock.settimeout(2)
        try:
            outcome = "answered" if sock.recv(64) else "refused"
        except socket.timeout:
            outcome = "open"
        except ConnectionResetError:
            outcome = "refused"
    except OSError:
        outcome = "refused"
    print(json.dumps({"outcome": outcome}))
""")

# Runs in a container: a WebSocket upgrade request; prints {"status": <HTTP status or None>, "closed": <bool>}, and
# "error" when the request failed.
WS_UPGRADE_SNIPPET = textwrap.dedent("""
    import json, socket, sys
    host, path = sys.argv[1:3]
    head = f"GET {path} HTTP/1.1\\r\\nHost: board\\r\\nConnection: Upgrade\\r\\nUpgrade: websocket\\r\\n"
    head += "Sec-WebSocket-Version: 13\\r\\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\\r\\n\\r\\n"
    try:
        # A fresh container has a tentative link-local address for a second: connect again instead of waiting.
        for attempt in range(4):
            try:
                sock = socket.create_connection((host, 80), timeout=4)
                break
            except socket.timeout:
                if attempt == 3:
                    raise
        sock.sendall(head.encode())
        sock.settimeout(2)
        data, closed = b"", False
        try:
            while True:
                chunk = sock.recv(4096)
                if not chunk:
                    closed = True
                    break
                data += chunk
        except socket.timeout:
            pass
        print(json.dumps({"status": int(data.split()[1]) if data else None, "closed": closed}))
    except OSError as error:
        print(json.dumps({"status": None, "closed": True, "error": str(error)}))
""")

# Runs in a container: count ICMPv6 echo requests to an address seen on the wire for a while. Prints the count.
SNIFF_SNIPPET = textwrap.dedent("""
    import socket, sys, time
    target = socket.inet_pton(socket.AF_INET6, sys.argv[1])
    seconds = float(sys.argv[2])
    sock = socket.socket(socket.AF_PACKET, socket.SOCK_RAW, socket.ntohs(3))
    sock.settimeout(0.5)
    seen, end = 0, time.time() + seconds
    while time.time() < end:
        try:
            frame = sock.recv(2048)
        except socket.timeout:
            continue
        if frame[12:14] == b"\\x86\\xdd" and frame[20] == 58 and frame[38:54] == target and frame[54] == 128:
            seen += 1
    print(seen)
""")

# Runs in a container: multicast DNS query, one JSON line per packet heard: {"source": ..., "records": [[section, name, type, value]]}
# (value: address for A/AAAA, target name for PTR/SRV, hex otherwise).
# Usage: name type_number (12 = PTR, 1 = A, 28 = AAAA, 33 = SRV) full_window (1: listen the whole 8 s, 0: stop at the first answer).
MDNS_SNIPPET = textwrap.dedent("""
    import json, socket, sys, time
    sys.path.insert(0, "/t")
    import mdns_query
    name, qtype, full = sys.argv[1], int(sys.argv[2]), sys.argv[3] == "1"
    sock = socket.socket(socket.AF_INET6, socket.SOCK_DGRAM)
    sock.bind(("::", 0))
    sock.settimeout(0.5)
    interface = socket.if_nametoindex("eth0")
    end, found, last = time.monotonic() + 8, 0, 0.0
    while time.monotonic() < end and (full or not found):
        if time.monotonic() - last >= 0.5:
            sock.sendto(mdns_query.build_query(name, qtype), ("ff02::fb", 5353, 0, interface))
            last = time.monotonic()
        try:
            packet, source = sock.recvfrom(1500)
        except socket.timeout:
            continue
        records = [[s, n, t, v if isinstance(v, str) else v.hex()] for s, n, t, v in mdns_query.records(packet)]
        if records:
            found += 1
            print(json.dumps({"source": source[0].split("%")[0], "records": records}), flush=True)
""")

# Runs in a container: joins the mDNS group on port 5353 and prints "ready", then one JSON line per packet heard
# (announcements, multicast answers and queries): {"source": ..., "records": [[section, name, type, value]]}, the
# questions as section "qd"; a packet that does not parse has "error" instead of "records". Usage: seconds
LISTEN_SNIPPET = textwrap.dedent("""
    import json, socket, struct, sys, time
    sys.path.insert(0, "/t")
    import mdns_query
    seconds = float(sys.argv[1])
    sock = socket.socket(socket.AF_INET6, socket.SOCK_DGRAM)
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    sock.bind(("::", 5353))
    interface = socket.if_nametoindex("eth0")
    sock.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_JOIN_GROUP,
                    socket.inet_pton(socket.AF_INET6, "ff02::fb") + struct.pack("@I", interface))
    sock.settimeout(0.5)
    print("ready", flush=True)
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        try:
            packet, source = sock.recvfrom(9000)
        except socket.timeout:
            continue
        line = {"source": source[0].split("%")[0]}
        try:
            line["records"] = [[s, n, t, v if v is None or isinstance(v, str) else v.hex()]
                               for s, n, t, v in mdns_query.records(packet, questions=True)]
        except Exception as error:
            line["error"] = repr(error)
        print(json.dumps(line), flush=True)
""")

# Runs in a container: rounds of AAAA queries for a name, a fresh socket per round; prints 1 for a round in which one
# of the board's addresses answered for the name, else 0. Usage: name rounds round_seconds board_address...
NAME_WATCH_SNIPPET = textwrap.dedent("""
    import ipaddress, socket, sys, time
    sys.path.insert(0, "/t")
    import mdns_query
    name, rounds, length = sys.argv[1], int(sys.argv[2]), float(sys.argv[3])
    board = {ipaddress.ip_address(a) for a in sys.argv[4:]}
    interface = socket.if_nametoindex("eth0")
    for _ in range(rounds):
        sock = socket.socket(socket.AF_INET6, socket.SOCK_DGRAM)
        sock.bind(("::", 0))
        sock.settimeout(0.2)
        end, last, answered = time.monotonic() + length, 0.0, False
        while time.monotonic() < end:
            if not answered and time.monotonic() - last >= 1:
                sock.sendto(mdns_query.build_query(name, 28), ("ff02::fb", 5353, 0, interface))
                last = time.monotonic()
            try:
                packet, source = sock.recvfrom(1500)
            except socket.timeout:
                continue
            if ipaddress.ip_address(source[0].split("%")[0]) in board:
                answered = answered or any(
                    s == "an" and t == 28 and n.lower() == name.lower() for s, n, t, _ in mdns_query.records(packet))
        sock.close()
        print(int(answered), flush=True)
""")

# Runs in a container: answers multicast DNS queries for one AAAA name with a fixed address for N seconds (legacy unicast
# reply to the asker). Prints "ready" once it listens. Usage: name address seconds
RESPONDER_SNIPPET = textwrap.dedent("""
    import socket, struct, sys, time
    sys.path.insert(0, "/t")
    import mdns_query
    name, address, seconds = sys.argv[1], sys.argv[2], float(sys.argv[3])
    sock = socket.socket(socket.AF_INET6, socket.SOCK_DGRAM)
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    sock.bind(("::", 5353))
    interface = socket.if_nametoindex("eth0")
    sock.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_JOIN_GROUP,
                    socket.inet_pton(socket.AF_INET6, "ff02::fb") + struct.pack("@I", interface))
    sock.settimeout(0.5)
    labels = b"".join(bytes([len(x)]) + x.encode() for x in name.split("."))
    question = labels + b"\\x00" + struct.pack(">HH", 28, 1)
    answer = labels + b"\\x00" + struct.pack(">HHIH", 28, 0x8001, 120, 16) + socket.inet_pton(socket.AF_INET6, address)
    print("ready", flush=True)
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        try:
            packet, source = sock.recvfrom(1500)
        except socket.timeout:
            continue
        if question in packet[12:] and not packet[2] & 0x80:
            header = packet[:2] + struct.pack(">HHHHH", 0x8400, 0, 1, 0, 0)
            sock.sendto(header + answer, source)
""")


def sh(command, *args):
    return ["python", "-c", command, *map(str, args)]


def docker_run(
    side,
    argv,
    setup="",
    timeout=90,
    wait=True,
    name=None,
    stdout=None,
    solicit=True,
):
    """Run `argv` in a container on the VLAN segment of `side`; `setup` is a shell prefix (ip addr, route). Without
    `wait` the output goes to a pipe, or to the file `stdout` for output that would fill one. Without `solicit` the
    container sends no router solicitation (NO_SOLICITATION)."""
    settings = SYSCTLS if solicit else SYSCTLS + NO_SOLICITATION
    sysctls = [x for s in settings for x in ("--sysctl", s)]
    command = [
        "docker",
        "run",
        "--rm",
        *(["--name", name] if name else []),
        "--network",
        NETWORK[side],
        "--cap-add",
        "NET_ADMIN",
        "--cap-add",
        "NET_RAW",
    ]
    command += [
        *sysctls,
        "-v",
        f"{HERE}:/t:ro",
        "-v",
        f"{REPO}:/repo:ro",
        MDNS_IMAGE,
        "sh",
        "-c",
        f'{setup}"$@"',
        "sh",
        *argv,
    ]
    if not wait:
        return subprocess.Popen(command, stdout=stdout or subprocess.PIPE, text=True)
    return subprocess.run(
        command, capture_output=True, text=True, timeout=timeout, check=False
    )


def http_reply_from(side, host, method, path, body="", setup=""):
    """The reply of one request from the segment `side` to `host` (address with zone): a dict with status,
    closed (the board closed the connection), body and location (the Location header lines, normally none).
    `setup` as in docker_run."""
    result = docker_run(side, sh(HTTP_SNIPPET, host, method, path, body), setup=setup)
    assert result.returncode == 0, result.stderr
    return json.loads(result.stdout.strip().splitlines()[-1])


def http_from(side, host, method, path, body="", setup=""):
    """(status, connection_closed_by_board, body) of one request from the segment `side` to `host` (address with zone)."""
    reply = http_reply_from(side, host, method, path, body, setup)
    return reply["status"], reply["closed"], reply["body"]


def tcp_outcome(side, host, port, payload_hex="", setup=""):
    """What a TCP client on the segment `side` sees at host:port: "refused", "answered" or "open" (see TCP_SNIPPET)."""
    result = docker_run(side, sh(TCP_SNIPPET, host, port, payload_hex), setup=setup)
    assert result.returncode == 0, result.stderr
    return json.loads(result.stdout.strip().splitlines()[-1])["outcome"]


def ws_upgrade_from(side, host, path):
    """{"status", "closed"} of a WebSocket upgrade request from the segment `side` to `host` (address with zone).
    A request that failed (no connection, a reset) is an assertion with its reason."""
    result = docker_run(side, sh(WS_UPGRADE_SNIPPET, host, path))
    assert result.returncode == 0, result.stderr
    reply = json.loads(result.stdout.strip().splitlines()[-1])
    assert "error" not in reply, reply["error"]
    return reply


def json_from(side, host, path):
    """The JSON body of a GET from the segment `side` to `host`, asserted to be a 200."""
    status, _, body = http_from(side, host, "GET", path)
    assert status == requests.codes.ok, (path, status, body)
    return json.loads(body)


@pytest.fixture(scope="session")
def rig():
    """The VLAN rig from the environment; the Docker networks exist for the session."""
    names = ("VLAN_MGMT", "VLAN_THREAD", "HOST_IF_MGMT", "HOST_IF_THREAD")
    missing = [n for n in names if not os.environ.get(n)]
    if missing:
        pytest.skip(f"VLAN rig not configured, missing: {', '.join(missing)}")
    created = []
    for side, parent in (
        ("mgmt", os.environ["HOST_IF_MGMT"]),
        ("thread", os.environ["HOST_IF_THREAD"]),
    ):
        if subprocess.run(
            ["docker", "network", "inspect", NETWORK[side]],
            capture_output=True,
            check=False,
        ).returncode:
            subprocess.run(
                [
                    "docker",
                    "network",
                    "create",
                    "-d",
                    "macvlan",
                    "-o",
                    f"parent={parent}",
                    # Docker disables IPv6 on the interface of a network that has no IPv6 subnet (the board is
                    # reached on its link-local address); the subnet is unrelated to the board's prefixes.
                    "--ipv6",
                    "--subnet",
                    CONTAINER_SUBNET[side],
                    NETWORK[side],
                ],
                check=True,
            )
            created.append(NETWORK[side])
    yield {
        "mgmt": int(os.environ["VLAN_MGMT"]),
        "thread": int(os.environ["VLAN_THREAD"]),
    }
    for network in created:
        subprocess.run(["docker", "network", "rm", network], check=False)


def split_config(rig, mgmt=None):
    return {
        "mode": "split",
        "mgmt": mgmt or {"vlan": rig["mgmt"], "ipv4": {"dhcp": True}},
        "thread_bb": {"vlan": rig["thread"], "ipv4": {"dhcp": True}},
    }


def roles_config(rig, a=("admin", "thread-mgmt"), b=("thread-backbone",)):
    """Issue 83's two networks in the new shape: VLAN A (`VLAN_MGMT`, roles `a`) and VLAN B (`VLAN_THREAD`, roles `b`),
    roles in matrix order. A is `mgmt` on the board when B has the Thread backbone, B is `thread_bb`."""
    return {
        "vlans": [
            {
                "vlan": rig[side],
                "ipv4": {"dhcp": True},
                "roles": [r for r in ROLES if r in roles],
            }
            for side, roles in (("mgmt", a), ("thread", b))
        ],
        "trel": True,
    }


def net_show(send):
    """`net show` on the board's console, parsed."""
    match = send("net show", rb"net: (\{[^\r\n]*\})\r?\n")
    return json.loads(match.group(1))


def net_show_settled(send, timeout=60, ip6_off=()):
    """`net show` once every interface has its link and a link-local address (they follow the boot by a few seconds);
    the interfaces named in `ip6_off` have no IPv6, so only their link counts."""
    deadline = time.monotonic() + timeout
    while True:
        state = net_show(send)
        if state["interfaces"] and all(
            i["link"]
            and (i["name"] in ip6_off or any(a.startswith("fe80") for a in i["ipv6"]))
            for i in state["interfaces"]
        ):
            return state
        assert time.monotonic() < deadline, f"interfaces not ready: {state}"
        time.sleep(2)


def net_show_with_ipv4(send, timeout=60):
    """net_show_settled once every interface has an IPv4 address too (DHCP can take longer than the link-local address)."""
    deadline = time.monotonic() + timeout
    while True:
        state = net_show_settled(send)
        missing = [i["name"] for i in state["interfaces"] if not i["ipv4"]]
        if not missing:
            return state
        assert time.monotonic() < deadline, (
            f"no IPv4 address on {', '.join(missing)} after {timeout} s: {state}"
        )
        time.sleep(2)


def backbone_name(state):
    """The name of the interface that carries the Thread backbone: `thread_bb`, or `eth` with one VLAN."""
    return next(
        i["name"] for i in state["interfaces"] if "thread-backbone" in i["roles"]
    )


def board_mac(state):
    """The board's MAC address (`aa:bb:cc:dd:ee:ff`), from the EUI-64 link-local address of the backbone's interface."""
    address = link_local(state, backbone_name(state)).split("%")[0]
    eui64 = ipaddress.IPv6Address(address).packed[8:]
    return bytes([eui64[0] ^ 0x02, *eui64[1:3], *eui64[5:]]).hex(":")


def hostname_of(state):
    """`esp-otbr-<last three MAC bytes>`: the log line that names it is gone by now, the EUI-64 link-local address has the MAC."""
    return "esp-otbr-" + "".join(board_mac(state).split(":")[3:])


def link_local(state, name):
    """Link-local address of the interface `name` with the zone of the container's interface."""
    for iface in state["interfaces"]:
        if iface["name"] == name:
            address = next((a for a in iface["ipv6"] if a.startswith("fe80")), None)
            assert address, f"{name} has no link-local address: {state}"
            return address + "%eth0"
    raise AssertionError(f"no interface {name}: {state}")


def same_addr(a, b):
    """Whether two address texts are the same address (`interfaces[].ipv6` is uncompressed, the config is RFC 5952)."""
    return ipaddress.ip_address(a) == ipaddress.ip_address(b)


def wait_mode(dut, mode, trial):
    """Wait for the boot log of `mode`; `trial` is whether the trial marker must be there."""
    match = dut.expect(MODE_LOG, timeout=BOOT_TIMEOUT_S)
    assert match.group(1).decode() == mode
    assert bool(match.group(2)) == trial


@pytest.fixture
def to_split_trial(dut, board_ip, rig, send):
    """to_split_trial(config=None, url=None): PUT a split config on the single-mode board (at `url`, or at board_ip)
    and wait for the trial boot."""

    def apply(config=None, url=None):
        reply = requests.put(
            f"{url or f'http://{board_ip}'}/device/network",
            json=config or split_config(rig),
            timeout=10,
        )
        assert reply.status_code == requests.codes.ok, reply.text
        dut.expect(ROM_BANNER, timeout=BOOT_TIMEOUT_S)
        wait_mode(dut, "split", True)
        dut.expect(CONSOLE_READY, timeout=BOOT_TIMEOUT_S)

    yield apply
    send("net reset", rb"net: defaults restored")
    dut.expect(ROM_BANNER, timeout=BOOT_TIMEOUT_S)


@pytest.fixture
def split_board(to_split_trial, send, rig):
    """The board in a confirmed split config; yields the parsed `net show`."""
    to_split_trial()
    state = net_show_settled(send)
    status, _, body = http_from(
        "mgmt", link_local(state, "mgmt"), "POST", "/device/network/confirm"
    )
    assert status == requests.codes.ok, body
    return net_show(send)


@pytest.fixture
def roles_board(to_split_trial, send):
    """roles_board(config): put `config` (new shape, VLAN A on `mgmt`, VLAN B on `thread_bb`) into a trial, confirm it
    from A; returns the parsed `net show`. The board goes back to its defaults with `net reset` afterwards (the
    teardown of to_split_trial), also when the confirm failed."""

    def apply(config):
        to_split_trial(config)
        state = net_show_settled(send)
        status, _, body = http_from(
            "mgmt", link_local(state, "mgmt"), "POST", "/device/network/confirm"
        )
        assert status == requests.codes.ok, body
        return net_show(send)

    return apply


@pytest.fixture
def roles_with_peer(thread_peer_address, roles_board, rig, dut, peer):  # noqa: F811
    """VLAN A (admin, thread-mgmt) and VLAN B (thread-backbone) with the Thread peer attached; yields (`net show`,
    peer address). The peer fixture chain runs first (it erases and reboots the board)."""
    state = roles_board(roles_config(rig))
    wait_ot_state(dut, {"leader", "router"}, LEADER_TIMEOUT_S)
    peer.wait_state({"child", "router", "leader"}, PEER_ATTACH_TIMEOUT_S)
    return state, thread_peer_address


@pytest.fixture
def split_with_peer(thread_peer_address, split_board, dut, peer):  # noqa: F811
    """Split mode with the Thread peer attached (the peer fixture chain runs first: it erases and reboots the board).

    Yields (parsed `net show`, global address of the peer)."""
    wait_ot_state(dut, {"leader", "router"}, LEADER_TIMEOUT_S)
    peer.wait_state({"child", "router", "leader"}, PEER_ATTACH_TIMEOUT_S)
    return split_board, thread_peer_address


class TestSingleModeInterface:
    """netcfg, interfaces, single mode untagged"""

    def test_one_interface_receives_untagged_frames(self, http, send):
        # On single mode untagged: one interface receives untagged frames.
        state = net_show(send)
        assert state["mode"] == "single"
        assert [(i["name"], i["vlan"]) for i in state["interfaces"]] == [("eth", 0)]
        assert http.get("/device/status").status_code == requests.codes.ok


class TestSplitInterfaces:
    """netcfg, interfaces, split mode"""

    def test_each_interface_answers_on_its_own_vlan(self, split_board):
        # On split mode: mgmt and thread_bb receive frames with their VLAN ID.
        for side, name in (("mgmt", "mgmt"), ("thread", "thread_bb")):
            host = link_local(split_board, name)
            status, _, _ = http_from(side, host, "GET", "/node/state")
            assert status is not None and status != requests.codes.forbidden, (
                name,
                status,
            )

    def test_an_interface_does_not_answer_on_the_other_vlan(self, split_board):
        # On split mode: each interface receives only frames with its VLAN ID (the IPv4 address of the other one is silent here;
        # the link-local address cannot tell, both interfaces share it).
        ipv4 = {i["name"]: i["ipv4"] for i in split_board["interfaces"]}
        for side, other in (("mgmt", "thread_bb"), ("thread", "mgmt")):
            if not ipv4[other]:
                pytest.skip(f"{other} got no IPv4 address")
            status, _, _ = http_from(side, ipv4[other], "GET", "/node/state")
            assert status is None, (side, other, status)

    def test_frames_with_an_unknown_vlan_id_are_dropped(self, split_board, send):
        # On split mode: frames with an unknown VLAN ID are dropped (counted in vlan_rx_dropped).
        trunk = os.environ.get("HOST_TRUNK_IF")
        if not trunk:
            pytest.skip("HOST_TRUNK_IF (untagged trunk parent) not set")
        known = split_board_vlans(split_board)
        unknown = int(os.environ.get("VLAN_UNKNOWN") or 0) or next(
            v for v in range(2, 4094) if v not in known
        )
        assert unknown not in known, "VLAN_UNKNOWN is a VLAN of the board"
        before = net_show(send)["vlan_rx_dropped"]
        send_tagged_frames(trunk, unknown, UNKNOWN_VLAN_FRAMES)
        assert net_show(send)["vlan_rx_dropped"] >= before + UNKNOWN_VLAN_FRAMES

    def test_openthread_backbone_is_thread_bb(self, split_with_peer):
        # On split mode: the OpenThread backbone netif is thread_bb (router advertisements with route information only there).
        assert ra_seen("thread") and not ra_seen("mgmt")

    def test_hostname_answers_on_thread_bb(self, split_board):
        # On split mode: the mDNS hostname answers on thread_bb.
        assert mdns_answers("thread", hostname_of(split_board) + ".local", 28) > 0

    def test_hostname_is_not_served_on_mgmt(self, split_board):
        # On split mode: the mDNS hostname is never answered by the mgmt interface (no record from or about a mgmt address).
        name = hostname_of(split_board) + ".local"
        addresses = mgmt_addresses(split_board)
        for qtype in (1, 28):
            records = mdns_records("mgmt", name, qtype, full_window=True)
            assert not [r for r in records if comes_from_mgmt(r, addresses)], records

    def test_meshcop_service_is_advertised_on_thread_bb(self, split_with_peer):
        # On split mode: _meshcop._udp is answered on thread_bb.
        assert mdns_answers("thread", "_meshcop._udp.local", 12) > 0

    def test_no_service_is_advertised_on_mgmt(self, split_with_peer):
        # On split mode: no service (_meshcop._udp or any other, found through the service type list) is answered by mgmt.
        state = split_with_peer[0]
        addresses = mgmt_addresses(state)
        for name in ("_meshcop._udp.local", "_services._dns-sd._udp.local"):
            records = mdns_records("mgmt", name, 12, full_window=True)
            assert not [r for r in records if comes_from_mgmt(r, addresses)], (
                name,
                records,
            )

    def test_service_answers_never_carry_a_mgmt_address(self, split_with_peer):
        # On split mode: the SRV target and every address record of the _meshcop._udp answers, on either VLAN, are never a
        # mgmt address (a PTR answer carries only a name, so the source address alone would not show a leak).
        state = split_with_peer[0]
        addresses = mgmt_addresses(state)
        assert addresses, state
        records, targets = service_targets("thread", "_meshcop._udp.local")
        assert targets, f"no _meshcop._udp service seen on thread_bb: {records}"
        for side in ("thread", "mgmt"):
            side_records, side_targets = service_targets(side, "_meshcop._udp.local")
            leaked = [
                r
                for r in side_records
                if r[2] in (1, 28) and is_mgmt_address(r[3], addresses)
            ]
            assert not leaked, (side, leaked)
            for target in side_targets:
                assert not host_addresses(side, target) & addresses, (side, target)
        thread_side = host_addresses("thread", next(iter(targets)))
        assert thread_side, "the service target has no address on thread_bb"
        thread_bb = next(i for i in state["interfaces"] if i["name"] == "thread_bb")
        board_addresses = {a.split("%")[0] for a in thread_bb["ipv6"]} | {
            thread_bb["ipv4"]
        }
        assert thread_side & board_addresses

    def test_boot_log_names_the_mdns_interfaces(self, split_board, dut):
        # On split mode: the boot log says mDNS is active on thread_bb and not on mgmt.
        log = console_log(dut)
        assert "mDNS active on thread_bb" in log
        assert "mDNS not on mgmt" in log
        assert "mDNS active on mgmt" not in log

    def test_a_name_on_the_querying_segment_is_answered(self, split_board, rig):
        # Control for the mgmt-silence tests: the query path on mgmt does return answers that exist there.
        assert control_answer("mgmt", "mgmt") == [CONTROL_ADDRESS]

    def test_a_name_announced_on_thread_bb_is_reflected_to_mgmt(self, split_board, rig):
        # Control for the reflector: a record announced on the thread VLAN is visible from the mgmt VLAN, so the
        # gateway reflects and the empty mgmt results of the other tests mean "not announced by the board".
        answer = control_answer("thread", "mgmt")
        if not answer:
            pytest.skip("this gateway does not reflect mDNS between the VLANs")
        assert answer == [CONTROL_ADDRESS]

    def test_a_conflicting_announcement_from_another_host_renames_the_host(
        self, split_board, dut
    ):
        # Control for the next test: the spoofed announcement does conflict (a bigger address for our host name).
        name = hostname_of(split_board)
        spoof_announcement("thread", "fd5a:7e57:b::77", name)
        assert mdns_answers("thread", f"{name}-2.local", 28) > 0, (
            "the control announcement did not conflict"
        )

    def test_an_announcement_sourced_from_the_other_interface_is_ignored(
        self, split_board, dut
    ):
        # On split mode: a conflicting announcement of our host name that arrives on thread_bb with a source address of mgmt
        # (a reflector echoing mgmt's own announcement) is ignored: no rename.
        name = hostname_of(split_board)
        state = split_board
        mgmt_global = next(
            a.split("%")[0]
            for a in next(i for i in state["interfaces"] if i["name"] == "mgmt")["ipv6"]
            if not a.startswith("fe80")
        )
        spoof_announcement("thread", str(ipaddress.ip_address(mgmt_global)), name)
        assert not mdns_answers("thread", f"{name}-2.local", 28)
        assert mdns_answers("thread", f"{name}.local", 28) > 0

    def test_an_announcement_from_the_shared_link_local_address_is_ignored(
        self, split_board, dut
    ):
        # On split mode: both interfaces share the link-local address; a conflicting announcement from it is suppressed by the
        # library's own-source check, so no rename.
        name = hostname_of(split_board)
        link_local_address = link_local(split_board, "mgmt").split("%")[0]
        spoof_announcement(
            "thread", str(ipaddress.ip_address(link_local_address)), name
        )
        assert not mdns_answers("thread", f"{name}-2.local", 28)
        assert mdns_answers("thread", f"{name}.local", 28) > 0

    def test_host_is_not_renamed_while_mdns_is_reflected(self, split_board, dut):
        # On split mode (also behind a gateway that reflects mDNS between the VLANs): the host keeps its name for 60 s.
        name = hostname_of(split_board)
        deadline = time.monotonic() + RENAME_WATCH_S
        while time.monotonic() < deadline:
            assert not mdns_records("thread", f"{name}-2.local", 28), (
                "the host was renamed"
            )
        assert mdns_answers("thread", f"{name}.local", 28) > 0
        log = console_log(dut)
        assert f"{name}-" not in log
        # GPIO setup logs "conflict found for GPIO[n]" at every boot
        assert not re.search(r"(?i)conflict(?! found for GPIO)|renam", log), (
            "the board logged a name conflict"
        )


def split_board_vlans(state):
    return {i["vlan"] for i in state["interfaces"]}


def send_tagged_frames(trunk, vlan, count):
    """Send `count` broadcast ARP-sized frames on the VLAN `vlan` of the trunk parent interface, from a container on a
    macvlan network of that VLAN: docker creates the tagged sub-interface with the network and removes it with it."""
    code = textwrap.dedent(f"""
        import socket, time
        sock = socket.socket(socket.AF_PACKET, socket.SOCK_RAW)
        sock.bind(("eth0", 0))
        frame = b"\\xff" * 6 + b"\\x02\\x00\\x00\\x00\\x00\\x01" + b"\\x08\\x06" + bytes(46)
        for _ in range({count}):
            sock.send(frame)
            time.sleep(0.002)  # in one burst most of them never reach the board's counter
    """)
    network = lan_network(f"{trunk}.{vlan}", name="otbr-vlan-unknown")
    try:
        subprocess.run(
            ["docker", "run", "--rm", "--network", network, "--cap-add", "NET_RAW", MDNS_IMAGE, *sh(code)],
            check=True,
            timeout=90,
        )  # fmt: skip
    finally:
        subprocess.run(["docker", "network", "rm", network], check=False)


def ra_seen(side, seconds=SNIFF_SECONDS, mac=""):
    """Did a router advertisement with a route information option arrive on the segment within `seconds` (from the MAC
    address `mac` when given)?"""
    code = textwrap.dedent(f"""
        import socket, time
        sock = socket.socket(socket.AF_PACKET, socket.SOCK_RAW, socket.ntohs(3))
        sock.settimeout(0.5)
        end, found = time.time() + {seconds}, False
        while time.time() < end and not found:
            try:
                frame = sock.recv(2048)
            except socket.timeout:
                continue
            found = frame[12:14] == b"\\x86\\xdd" and frame[20] == 58 and frame[54] == 134 and 24 in frame[70:]
            found = found and frame[6:12].hex(":").endswith("{mac}")
        print(found)
    """)
    result = docker_run(side, sh(code), timeout=seconds + 60)
    return result.stdout.strip().endswith("True")


def mdns_packets(side, name, qtype, full_window=False):
    """Packets heard for a multicast DNS query on `side`: [(source address, [(section, name, type, value)])]. A query
    that could not run fails here: its silence is not "no answer"."""
    result = docker_run(
        side, sh(MDNS_SNIPPET, name, qtype, int(full_window)), timeout=90
    )
    assert result.returncode == 0, (
        f"the mDNS query for {name} on {side} failed: {result.stderr}"
    )
    packets = []
    for line in result.stdout.strip().splitlines():
        if line.startswith("{"):
            packet = json.loads(line)
            packets.append(
                (packet["source"], [tuple(record) for record in packet["records"]])
            )
    return packets


def mdns_records(side, name, qtype, full_window=False):
    """Answer-section records heard for a query on `side`: (source address, record type, value)."""
    return [
        (source, rtype, value)
        for source, records in mdns_packets(side, name, qtype, full_window)
        for section, _, rtype, value in records
        if section == "an"
    ]


def mdns_answers(side, name, qtype):
    return len(mdns_records(side, name, qtype))


def mgmt_addresses(state):
    """Addresses of the mgmt interface (IPv4 and global IPv6) as an mDNS answer would carry them.

    The link-local address is left out: both interfaces share the MAC and so the interface identifier."""
    mgmt = next(i for i in state["interfaces"] if i["name"] == "mgmt")
    addresses = [mgmt["ipv4"]] if mgmt["ipv4"] else []
    addresses += [a.split("%")[0] for a in mgmt["ipv6"] if not a.startswith("fe80")]
    return {str(ipaddress.ip_address(a)) for a in addresses}


def is_mgmt_address(value, addresses):
    try:
        return str(ipaddress.ip_address(value)) in addresses
    except ValueError:
        return False


def comes_from_mgmt(record, addresses):
    """Was the record sent by the board's mgmt interface, or does it announce a mgmt address?

    Behind an mDNS reflector the thread_bb answer is also heard on the mgmt VLAN; it has thread_bb's source and addresses."""
    source, rtype, value = record
    return is_mgmt_address(source, addresses) or (
        rtype in (1, 28) and is_mgmt_address(value, addresses)
    )


def service_targets(side, service):
    """(all records, SRV target host names) of a PTR query for `service` on `side`, following the PTR to its SRV.

    The PTR answer carries a name only; the SRV and the address records of the target are in the additional section or need
    their own query."""
    records, targets = [], set()
    for _, packet_records in mdns_packets(side, service, 12, full_window=True):
        records += packet_records
    for instance in {v for s, _, t, v in records if t == 12}:
        for _, packet_records in mdns_packets(side, instance, 33, full_window=False):
            records += packet_records
    targets = {v for _, _, t, v in records if t == 33}
    return records, targets


def host_addresses(side, host):
    """Addresses (A and AAAA, from any source) that queries for `host` get answered with on `side`."""
    return {
        value
        for qtype in (1, 28)
        for _, rtype, value in mdns_records(side, host, qtype, full_window=True)
        if rtype in (1, 28)
    }


def board_addresses(state, name):
    """Every address of the board's interface `name`, the link-local one included (both VLANs share it)."""
    iface = next(i for i in state["interfaces"] if i["name"] == name)
    addresses = ([iface["ipv4"]] if iface["ipv4"] else []) + iface["ipv6"]
    return {str(ipaddress.ip_address(a.split("%")[0])) for a in addresses}


def from_board(packets, addresses):
    """The packets the board sent itself, by their source. A reflector sends the board's records again from the
    gateway's address; those are not the board's."""
    return [
        (source, records)
        for source, records in packets
        if str(ipaddress.ip_address(source)) in addresses
    ]


def entries(packets):
    """Every (section, name, type, value) of `packets`."""
    return [record for _, records in packets for record in records]


def is_meshcop_entry(entry):
    """Is the question or record of the _meshcop._udp service (the service list's entry for it included)?"""
    _, name, rtype, value = entry
    name = name.lower()
    if name == MESHCOP or name.endswith("." + MESHCOP):
        return True
    return name == SERVICE_LIST and rtype == 12 and str(value).lower() == MESHCOP


def heard_lines(path):
    """The complete lines a listener has written so far."""
    return path.read_text(errors="replace").split("\n")[:-1]


def heard_packets(path):
    """[(source, records)] a listener has heard so far; a packet that did not parse has its error as the record."""
    packets = []
    for line in heard_lines(path):
        if line.startswith("{"):
            packet = json.loads(line)
            records = packet.get("records", [("error", packet.get("error"), 0, None)])
            packets.append((packet["source"], [tuple(record) for record in records]))
    return packets


@contextlib.contextmanager
def mdns_listener(side, path):
    """A listener on the segment `side` (LISTEN_SNIPPET) that writes to `path` while the block runs."""
    container = f"otbr-listen-{side}-{os.getpid()}"
    with path.open("w") as output:
        listener = docker_run(
            side,
            sh(LISTEN_SNIPPET, LISTEN_MAX_S),
            wait=False,
            name=container,
            stdout=output,
        )
        try:
            deadline = time.monotonic() + 30
            while "ready" not in heard_lines(path):
                assert listener.poll() is None and time.monotonic() < deadline, (
                    f"the mDNS listener on {side} did not start"
                )
                time.sleep(0.2)
            yield
        finally:
            subprocess.run(
                ["docker", "kill", container], capture_output=True, check=False
            )
            listener.wait()


def eventually(actual, holds=bool, timeout=MDNS_READY_TIMEOUT_S):
    """The first result of `actual` for which `holds` is true, or the last one when `timeout` passes."""
    deadline = time.monotonic() + timeout
    while True:
        got = actual()
        if holds(got) or time.monotonic() >= deadline:
            return got


def name_watch(name, addresses):
    """Ask for `name` on both VLANs at once for RENAME_WATCH_S; per side, one 1 or 0 per round (NAME_WATCH_SNIPPET).
    `addresses` are the board's, per side."""
    watchers = {
        side: docker_run(
            side,
            sh(NAME_WATCH_SNIPPET, name, NAME_ROUNDS, NAME_ROUND_S, *sorted(own)),
            wait=False,
        )
        for side, own in addresses.items()
    }
    return {
        side: [
            int(line)
            for line in watcher.communicate(timeout=RENAME_WATCH_S + 60)[0].split()
        ]
        for side, watcher in watchers.items()
    }


def kept_answering(watched):
    """Did the name of a name_watch answer on every side to the end? One lost round per side is allowed, so
    never two in a row; the last round must answer."""
    return all(
        len(rounds) == NAME_ROUNDS and rounds.count(0) <= 1 and rounds[-1] == 1
        for rounds in watched.values()
    )


CONTROL_NAME = "v3b-control.local"
CONTROL_ADDRESS = "fd5a:7e57:c::1"


def console_log(dut):
    """Everything the board has printed in this test so far."""
    return Path(dut.logfile).read_text(errors="replace")


def control_answer(announce_on, ask_on):
    """AAAA values answered to a query on `ask_on` for a name that a throwaway responder serves on `announce_on`."""
    container = f"otbr-control-{announce_on}-{ask_on}-{os.getpid()}"
    responder = docker_run(
        announce_on,
        sh(RESPONDER_SNIPPET, CONTROL_NAME, CONTROL_ADDRESS, 60),
        wait=False,
        name=container,
    )
    try:
        assert responder.stdout.readline().strip() == "ready"
        time.sleep(1)
        return sorted(
            {
                value
                for _, rtype, value in mdns_records(ask_on, CONTROL_NAME, 28, True)
                if rtype == 28
            }
        )
    finally:
        subprocess.run(["docker", "kill", container], capture_output=True, check=False)
        responder.wait()


# One A record that gives a name of the board the board's own address on its other VLAN. Usage: shape host address
OTHER_VLAN_RECORD_SNIPPET = textwrap.dedent("""
    import socket, struct, sys, time
    shape, host, address = sys.argv[1:4]
    def wire(name):
        return b"".join(bytes([len(x)]) + x.encode() for x in name.split(".")) + b"\\0"
    def record(name):
        return wire(name) + struct.pack(">HHIH", 1, 0x8001, 120, 4) + socket.inet_aton(address)
    if shape == "service":  # well-formed, a record of a service instead of the host
        count, records = 1, record("_trel._udp.local")
    else:  # "cut": the second record ends early, so the packet does not parse as a whole
        count, records = 2, record(host) + record(host)[:-6]
    packet = struct.pack(">HHHHHH", 0, 0x8400, 0, count, 0, 0) + records
    sock = socket.socket(socket.AF_INET6, socket.SOCK_DGRAM)
    sock.bind(("::", 5353))
    time.sleep(2)  # a new container's address is tentative for a second
    for _ in range(5):
        sock.sendto(packet, ("ff02::fb", 5353, 0, socket.if_nametoindex("eth0")))
        time.sleep(0.3)
""")


def spoof_announcement(side, source, host):
    """Send a response that gives `host` an IPv4 and IPv6 address bigger than the board's, from the IPv6 `source`, then wait for it to act."""
    result = docker_run(
        side,
        [
            "python",
            "/t/mdns_spoof.py",
            source,
            f"{host}.local",
            "255.255.255.254",
            "fe80::ffff:ffff:ffff:ffff",
            "12",
        ],
        timeout=60,
    )
    assert result.returncode == 0, result.stderr
    time.sleep(4)


def omr_route_setup(board_link_local, omr_address):
    return f"ip -6 route add {omr_address}/128 via {board_link_local.split('%')[0]} dev eth0 && "


class TestIsolation:
    """netcfg, isolation (split mode)"""

    def test_packet_on_mgmt_for_the_thread_network_is_not_forwarded(
        self, split_with_peer
    ):
        # On packet arriving on mgmt not addressed to the device: is dropped, not forwarded.
        state, peer_address = split_with_peer
        sniffer = docker_run(
            "thread", sh(SNIFF_SNIPPET, peer_address, SNIFF_SECONDS), wait=False
        )
        time.sleep(2)
        setup = omr_route_setup(link_local(state, "mgmt"), peer_address)
        docker_run("mgmt", ["ping6", "-c", "5", "-W", "1", peer_address], setup=setup)
        assert sniffer.communicate(timeout=60)[0].strip() == "0"

    def test_packet_from_the_thread_side_for_mgmt_is_not_forwarded(self, split_board):
        # On packet from thread_bb or Thread whose route resolves to mgmt: is dropped, not forwarded.
        target = os.environ.get("MGMT_HOST_ADDR")
        if not target:
            pytest.skip(
                "MGMT_HOST_ADDR (an IPv6 address of a host on the mgmt segment) not set"
            )
        sniffer = docker_run(
            "mgmt", sh(SNIFF_SNIPPET, target, SNIFF_SECONDS), wait=False
        )
        time.sleep(2)
        setup = omr_route_setup(link_local(split_board, "thread_bb"), target)
        docker_run("thread", ["ping6", "-c", "5", "-W", "1", target], setup=setup)
        assert sniffer.communicate(timeout=60)[0].strip() == "0"

    def test_reply_to_an_off_subnet_management_client_leaves_via_mgmt(
        self, to_split_trial, send, rig
    ):
        # On reply to an off-subnet management client: leaves via mgmt. mgmt is static with the container as its gateway;
        # a client address outside the subnet connects (so the SYN-ACK went to the gateway on mgmt, not to the backbone).
        mgmt = {
            "vlan": rig["mgmt"],
            "ipv4": {
                "dhcp": False,
                "addr": "192.0.2.2",
                "mask": "255.255.255.0",
                "gw": "192.0.2.1",
                "dns": "192.0.2.1",
            },
        }
        to_split_trial(split_config(rig, mgmt))
        net_show_settled(send)
        code = textwrap.dedent("""
            import socket, time
            start = time.monotonic()
            for attempt in range(15):
                sock = socket.socket()
                sock.settimeout(4)
                sock.bind(("198.51.100.7", 0))
                try:
                    sock.connect(("192.0.2.2", 80))
                    print("connected", attempt, round(time.monotonic() - start, 1))
                    break
                except OSError as error:
                    print("attempt", attempt, error)
                    sock.close()
                    time.sleep(2)
        """)
        setup = "ip addr add 192.0.2.1/24 dev eth0 && ip addr add 198.51.100.7/32 dev eth0 && "
        result = docker_run("mgmt", sh(code), setup=setup)
        assert "connected" in result.stdout, (result.stdout, result.stderr)


class TestSplitPolicy:
    """netcfg, request policy (split mode)"""

    def test_device_api_and_gui_are_allowed_on_mgmt(self, split_board):
        # On /device/* or Web GUI request arriving on mgmt: is allowed.
        host = link_local(split_board, "mgmt")
        assert http_from("mgmt", host, "GET", "/device/status")[0] == requests.codes.ok
        assert http_from("mgmt", host, "GET", "/ui/")[0] == requests.codes.ok

    def test_device_api_and_gui_are_refused_on_thread_bb_and_the_connection_closes(
        self, split_board
    ):
        # On /device/* or Web GUI request arriving on thread_bb: returns 403 and closes the connection.
        host = link_local(split_board, "thread_bb")
        # The UI paths are refused, not redirected: "/" must not answer 302 on an interface that does not serve the UI.
        for path in ("/device/status", "/", "/ui/"):
            reply = http_reply_from("thread", host, "GET", path)
            assert (reply["status"], reply["closed"]) == (
                requests.codes.forbidden,
                True,
            ), path
            assert reply["location"] == [], path

    def test_dataset_write_is_refused_on_mgmt(self, split_board):
        # On PUT /node/dataset/active arriving on mgmt: returns 403.
        host = link_local(split_board, "mgmt")
        assert (
            http_from("mgmt", host, "PUT", "/node/dataset/active", "{}")[0]
            == requests.codes.forbidden
        )

    def test_node_state_read_is_allowed_on_mgmt(self, split_board):
        # On GET /node/state arriving on mgmt: is allowed.
        host = link_local(split_board, "mgmt")
        status = http_from("mgmt", host, "GET", "/node/state")[0]
        assert status is not None and status != requests.codes.forbidden

    def test_node_and_api_requests_are_allowed_on_thread_bb(self, split_board):
        # On any /node/* or /api/* request arriving on thread_bb: is allowed.
        host = link_local(split_board, "thread_bb")
        for method, path, body in (
            ("GET", "/node/state", ""),
            ("GET", "/api/node", ""),
            ("PUT", "/node/dataset/active", "{}"),
        ):
            status = http_from("thread", host, method, path, body)[0]
            assert status is not None and status != requests.codes.forbidden, (
                method,
                path,
                status,
            )

    @pytest.mark.skipif(
        not OTBR_COMPAT.exists(), reason="tools/otbr_compat.py is missing"
    )
    def test_home_assistant_rest_works_on_thread_bb_and_is_refused_on_mgmt(
        self, split_board
    ):
        # HA REST: otbr_compat passes against the thread_bb address; against the mgmt address the first write gets 403.
        thread_url = f"http://[{link_local(split_board, 'thread_bb')}]"
        mgmt_url = f"http://[{link_local(split_board, 'mgmt')}]"
        install = "pip install -q python-otbr-api && "
        run = ["python", "/repo/tools/otbr_compat.py", "--url"]
        ok = docker_run("thread", [*run, thread_url], setup=install, timeout=300)
        assert ok.returncode == 0, ok.stdout + ok.stderr
        refused = docker_run("mgmt", [*run, mgmt_url], setup=install, timeout=300)
        assert refused.returncode != 0 and "403" in refused.stdout + refused.stderr


class TestSingleModePolicy:
    """netcfg, request policy (single mode)"""

    def test_any_request_is_allowed(self, http):
        # On any request: is allowed.
        assert http.get("/device/status").status_code == requests.codes.ok
        assert http.get("/ui/").status_code == requests.codes.ok
        assert http.get("/", allow_redirects=False).status_code == requests.codes.found
        assert http.get("/node/state").status_code != requests.codes.forbidden
        assert (
            http.put("/node/dataset/active", data="{}").status_code
            != requests.codes.forbidden
        )


class TestConfirmOrRevert:
    """netcfg, confirm-or-revert"""

    def test_put_with_a_valid_config_reboots_into_the_trial(self, to_split_trial, send):
        # On PUT /device/network with valid config: stores it as pending trial and reboots into it.
        to_split_trial()
        state = net_show(send)
        assert state["mode"] == "split"
        assert len(state["trial"]["vlans"]) == 2
        assert 0 < state["trial"]["remaining_s"] <= CONFIRM_WINDOW_S
        assert len(state["active"]["vlans"]) == 1

    def test_put_with_an_invalid_config_names_the_field_and_stores_nothing(
        self, dut, board_ip, send
    ):
        # On PUT /device/network with invalid config: returns 400 naming the field and stores nothing.
        equal = {"vlan": 20, "ipv4": {"dhcp": True}}
        reply = requests.put(
            f"http://{board_ip}/device/network",
            json={"mode": "split", "mgmt": equal, "thread_bb": equal},
            timeout=10,
        )
        assert reply.status_code == requests.codes.bad_request
        assert reply.json() == {"error": "invalid_config", "detail": "vlan"}
        state = net_show(send)
        assert state["trial"] is None and state["mode"] == "single"

    def test_put_with_a_new_shape_body_that_breaks_a_rule_names_the_field_and_stores_nothing(
        self, dut, board_ip, send
    ):
        # On PUT /device/network with a new-shape body that breaks a rule: returns 400 naming the field and stores nothing.
        body = {
            "vlans": [
                {"vlan": 0, "ipv4": {"dhcp": True}, "roles": list(ROLES)},
                {"vlan": 20, "ipv4": {"dhcp": True}, "roles": []},
            ],
            "trel": True,
        }
        reply = requests.put(f"http://{board_ip}/device/network", json=body, timeout=10)
        assert reply.status_code == requests.codes.bad_request
        assert reply.json() == {"error": "invalid_config", "detail": "vlans[1].roles"}
        state = net_show(send)
        assert state["trial"] is None and len(state["active"]["vlans"]) == 1

    def test_confirm_on_the_mgmt_interface_makes_the_trial_active(
        self, to_split_trial, send
    ):
        # On POST /device/network/confirm on the trial's management interface within 5 min: makes the trial the active config.
        to_split_trial()
        state = net_show_settled(send)
        status, _, body = http_from(
            "mgmt", link_local(state, "mgmt"), "POST", "/device/network/confirm"
        )
        assert status == requests.codes.ok, body
        state = net_show(send)
        assert state["trial"] is None and len(state["active"]["vlans"]) == 2

    def test_confirm_on_the_wrong_interface_is_refused_and_the_trial_stays(
        self, to_split_trial, send
    ):
        # On POST /device/network/confirm on the wrong interface: returns 403 and the trial stays pending.
        to_split_trial()
        state = net_show_settled(send)
        status, _, _ = http_from(
            "thread", link_local(state, "thread_bb"), "POST", "/device/network/confirm"
        )
        assert status == requests.codes.forbidden
        assert net_show(send)["trial"] is not None

    def test_no_confirm_within_five_minutes_reboots_into_the_previous_config(
        self, dut, to_split_trial
    ):
        # On no confirm within 5 min: reboots into the previous active config.
        to_split_trial()
        dut.expect(ROM_BANNER, timeout=CONFIRM_WINDOW_S + 60)
        wait_mode(dut, "single", False)

    def test_reset_during_the_trial_boots_the_previous_config(
        self, dut, to_split_trial, reboot
    ):
        # On reset during the trial: next boot uses the previous active config.
        to_split_trial()
        reboot()
        wait_mode(dut, "single", False)

    def test_console_net_reset_restores_the_defaults(self, dut, split_board, send):
        # On console "net reset": restores defaults (single, untagged, DHCPv4) and reboots.
        assert len(split_board["active"]["vlans"]) == 2
        send("net reset", rb"net: defaults restored")
        dut.expect(ROM_BANNER, timeout=BOOT_TIMEOUT_S)
        wait_mode(dut, "single", False)
        dut.expect(CONSOLE_READY, timeout=BOOT_TIMEOUT_S)
        state = net_show(send)
        assert state["active"]["vlans"] == [
            {
                "vlan": 0,
                "ipv4": {"dhcp": True},
                "ipv6": {"mode": "slaac"},
                "roles": list(ROLES),
            }
        ]


def usbip_enabled(http):
    """Whether USB/IP is stored on (the roles decide who may connect to a listener that exists)."""
    return bool(http.get("/device/usbip").json()["enabled"])


def rcp_proxy_port(http):
    """The TCP port of a channel in `rcp-proxy` mode that listens; None when no channel does."""
    for channel in http.get("/device/channels").json()["channels"]:
        proxy = channel["rcp_proxy"]
        if (
            channel["mode"] == "rcp-proxy"
            and proxy["direction"] == "listen"
            and proxy["adapter"] == "tcp"
        ):
            return proxy["port"]
    return None


def zigbee_running(http):
    """Whether a radio runs in `ziggurat` mode (the /zigbee WebSocket exists only then)."""
    return http.get("/device/status").json()["zigbee_channel"] is not None


def state_vlan(state, name):
    """The log's VLAN text of the interface `name`: its tag, or `untagged`."""
    vlan = next(i["vlan"] for i in state["interfaces"] if i["name"] == name)
    return vlan or "untagged"


def check_effects(effects):
    """Run every (effect, actual, expected) of one trial; `actual` is a function, `expected` a value or a predicate.
    A failed effect does not stop the others: the one failure lists each effect that did not hold."""
    failed = {}
    for effect, actual, expected in effects:
        try:
            got = actual()
            holds = expected(got) if callable(expected) else got == expected
        except Exception as error:  # noqa: BLE001  (any error is that effect's failure; the others still run)
            got, holds = repr(error), False
        if not holds:
            failed[effect] = repr(got) if isinstance(got, Exception) else got
    assert not failed, failed


def not_forbidden(status):
    return status is not None and status != requests.codes.forbidden


def forwarded_count(sniff_side, target, probe_side, route_via):
    """Echo requests for `target` seen on `sniff_side` while `probe_side` pings it through the board at `route_via`."""
    sniffer = docker_run(
        sniff_side, sh(SNIFF_SNIPPET, target, SNIFF_SECONDS), wait=False
    )
    time.sleep(2)
    docker_run(
        probe_side,
        ["ping6", "-c", "5", "-W", "1", target],
        setup=omr_route_setup(route_via, target),
    )
    return sniffer.communicate(timeout=60)[0].strip()


# Each class is one board configuration: the board does a trial boot, a confirm and a `net reset` reboot per test, and
# `dut` is function-scoped, so tests of one configuration cannot share a trial. One test per configuration therefore
# checks the effects of its scenario one after the other (`check_effects`), each named.
class TestRolesIssue83:
    """HTTP on a board with VLAN A (admin, thread-mgmt) and VLAN B (thread-backbone), issue 83"""

    def test_a_and_b_serve_what_their_roles_allow(
        self, http, to_split_trial, send, rig, dut
    ):
        # One trial, confirm refused on B first, then confirmed on A; the effects of the scenario listed in the spec.
        usbip = usbip_enabled(http)
        proxy_port = rcp_proxy_port(http)
        target = os.environ.get("MGMT_HOST_ADDR")
        to_split_trial(roles_config(rig))
        state = net_show_settled(send)
        a_host, b_host = link_local(state, "mgmt"), link_local(state, "thread_bb")
        # Errors here are those effects' failures, not the test's: the confirm on A below must still happen.
        try:
            refused_on_b = http_from(
                "thread", b_host, "POST", "/device/network/confirm"
            )
        except Exception as error:  # noqa: BLE001
            refused_on_b = error
        try:
            pending = net_show(send)["trial"] is not None
        except Exception as error:  # noqa: BLE001
            pending = error
        status, _, body = http_from("mgmt", a_host, "POST", "/device/network/confirm")
        assert status == requests.codes.ok, body
        log = console_log(dut)
        a_json = lambda path: json_from("mgmt", a_host, path)
        effects = [
            (
                "confirm on B answers 403 wrong_interface",
                lambda: (
                    refused_on_b
                    if isinstance(refused_on_b, Exception)
                    else (refused_on_b[0], json.loads(refused_on_b[2])["error"])
                ),
                (requests.codes.forbidden, "wrong_interface"),
            ),
            ("the trial stays pending after the confirm on B", lambda: pending, True),
            (
                "GET /device/network: mode split",
                lambda: a_json("/device/network")["mode"],
                "split",
            ),
            (
                "GET /device/network: interfaces with their roles",
                lambda: {
                    i["name"]: i["roles"]
                    for i in a_json("/device/network")["interfaces"]
                },
                {"mgmt": ["admin", "thread-mgmt"], "thread_bb": ["thread-backbone"]},
            ),
            (
                "GET /device/network: active has both VLANs with roles",
                lambda: [
                    v["roles"] for v in a_json("/device/network")["active"]["vlans"]
                ],
                [["admin", "thread-mgmt"], ["thread-backbone"]],
            ),
            (
                "A: the web UI answers",
                lambda: http_from("mgmt", a_host, "GET", "/ui/")[0],
                requests.codes.ok,
            ),
            (
                "A: /device/* answers",
                lambda: http_from("mgmt", a_host, "GET", "/device/status")[0],
                requests.codes.ok,
            ),
            (
                "A: Thread REST read answers",
                lambda: http_from("mgmt", a_host, "GET", "/node/state")[0],
                not_forbidden,
            ),
            (
                "A: Thread REST write answers (invalid body, not 403)",
                lambda: http_from("mgmt", a_host, "PUT", "/node/dataset/pending", "{}")[
                    0
                ],
                not_forbidden,
            ),
            (
                "GET /device/names: http_advert_available false",
                lambda: a_json("/device/names")["http_advert_available"],
                False,
            ),
            (
                "boot log: a line per VLAN with its roles",
                lambda: bool(
                    re.search(
                        rf"netcfg: mgmt vlan {state_vlan(state, 'mgmt')} roles admin,thread-mgmt\b",
                        log,
                    )
                    and re.search(
                        rf"netcfg: thread_bb vlan {state_vlan(state, 'thread_bb')} roles thread-backbone\b",
                        log,
                    )
                ),
                True,
            ),
            (
                "boot log: mDNS on both VLANs, each with what it carries",
                lambda: [line for line in ROLES_MDNS_LOG if line not in log],
                [],
            ),
        ]
        for method, path, body in (
            ("GET", "/device/status", ""),
            ("GET", "/ui/", ""),
            ("GET", "/node/state", ""),
            ("GET", "/api/node", ""),
            ("PUT", "/node/dataset/pending", "{}"),
        ):
            effects.append(
                (
                    f"B: {method} {path} gets 403 and the connection closes",
                    lambda m=method, p=path, b=body: (
                        (r := http_reply_from("thread", b_host, m, p, b))["status"],
                        r["closed"],
                    ),
                    (requests.codes.forbidden, True),
                )
            )
        if usbip:
            for side, host, name in (("mgmt", a_host, "A"), ("thread", b_host, "B")):
                effects.append(
                    (
                        f"{name}: USB/IP connections are refused",
                        lambda s=side, h=host: tcp_outcome(
                            s, h, USBIP_PORT, OP_REQ_DEVLIST_HEX
                        ),
                        "refused",
                    )
                )
        if proxy_port:
            for side, host, name in (("mgmt", a_host, "A"), ("thread", b_host, "B")):
                effects.append(
                    (
                        f"{name}: RCP proxy connections are refused",
                        lambda s=side, h=host: tcp_outcome(s, h, proxy_port),
                        "refused",
                    )
                )
        if target:
            effects.append(
                (
                    "between B and A: nothing is forwarded",
                    lambda: forwarded_count("mgmt", target, "thread", b_host),
                    "0",
                )
            )
        for missing, what in (
            (not usbip, "USB/IP is not enabled (PUT /device/usbip {enabled: true})"),
            (proxy_port is None, "no channel is in rcp-proxy mode with a TCP listener"),
            (not target, "MGMT_HOST_ADDR is not set"),
        ):
            if missing:
                warnings.warn(f"effects not checked: {what}", stacklevel=1)
        check_effects(effects)

    def test_packet_on_a_for_the_thread_network_is_not_forwarded(self, roles_with_peer):
        # Between A and B: a packet on A for the Thread network is dropped, not forwarded.
        state, peer_address = roles_with_peer
        count = forwarded_count(
            "thread", peer_address, "mgmt", link_local(state, "mgmt")
        )
        assert count == "0"

    @pytest.mark.skip(
        reason="the rig cannot send HTTP from a Thread mesh address of the board (it has no Thread host with a "
        "route to the board's mesh address); not invented here"
    )
    def test_http_from_a_mesh_address_gets_403(self):
        # From a Thread device to a mesh address of the board: every HTTP request gets 403.
        raise AssertionError("skipped")

    @pytest.mark.skip(
        reason="the rig cannot send HTTP from a Thread mesh address of the board; a confirm from one needs that"
    )
    def test_confirm_from_a_mesh_address_during_a_one_vlan_trial_is_refused(self):
        # During a one-VLAN trial, a confirm sent from a Thread mesh address answers 403 wrong_interface.
        raise AssertionError("skipped")


class TestRolesIssue83Mdns:
    """mDNS on the wire with VLAN A (admin, thread-mgmt) and VLAN B (thread-backbone), issue 83

    manual, no script does these:
    - Home Assistant on VLAN A: the Thread panel lists the board.
    - A phone commissioner on VLAN A does not reach the border agent.
    """

    def test_a_and_b_announce_what_their_roles_allow(
        self,
        thread_peer_address,  # noqa: F811
        peer,
        roles_board,
        rig,
        dut,
        send,
        tmp_path,
    ):
        # A carries the hostname and _meshcop._udp, B everything except _meshcop._udp, and the name is kept.
        heard_path = {side: tmp_path / f"mdns-{side}.jsonl" for side in NETWORK}
        with (
            mdns_listener("mgmt", heard_path["mgmt"]),
            mdns_listener("thread", heard_path["thread"]),
        ):
            # the listeners run before the trial boot, so they hear the announcements that follow it
            roles_board(roles_config(rig))
            wait_ot_state(dut, {"leader", "router"}, LEADER_TIMEOUT_S)
            peer.wait_state({"child", "router", "leader"}, PEER_ATTACH_TIMEOUT_S)
            for command in (
                f"srp client host name {PEER_HOST}",
                "srp client host address auto",
                f"srp client service add {PEER_INSTANCE} {PEER_SERVICE} {PEER_SERVICE_PORT}",
                "srp client autostart enable",
            ):
                peer.command(command)
            try:
                self.check_the_wire(send, dut, heard_path)
            finally:
                peer.command("srp client autostart disable")
                peer.command("srp client stop")
                peer.command("srp client host clear")

    def check_the_wire(self, send, dut, heard_path):
        state = net_show_with_ipv4(send)
        name = hostname_of(state)
        host = f"{name}.local"
        own = {
            "mgmt": board_addresses(state, "mgmt"),
            "thread": board_addresses(state, "thread_bb"),
        }
        ipv4 = {
            side: next(i for i in state["interfaces"] if i["name"] == iface)["ipv4"]
            for side, iface in (("mgmt", "mgmt"), ("thread", "thread_bb"))
        }
        answered = {"mgmt": [], "thread": []}  # the board's replies to this test

        def ask(side, qname, qtype):
            packets = from_board(
                mdns_packets(side, qname, qtype, full_window=True), own[side]
            )
            answered[side] += packets
            return entries(packets)

        def answers(side, qname, qtype):
            return [e for e in ask(side, qname, qtype) if e[0] == "an"]

        def all_from_board(side):
            return entries(
                from_board(heard_packets(heard_path[side]), own[side]) + answered[side]
            )

        def host_values(side):
            return {
                value
                for qtype in (1, 28)
                for _, rname, rtype, value in eventually(
                    lambda q=qtype: answers(side, host, q)
                )
                if rtype in (1, 28) and rname.lower() == host.lower()
            }

        def own_addresses_only(side):
            def holds(values):
                return (
                    ipv4[side] in values
                    and any(":" in v for v in values)
                    and values <= own[side]
                )

            return holds

        def pointers(side, service):
            return {
                value
                for _, _, rtype, value in eventually(lambda: answers(side, service, 12))
                if rtype == 12
            }

        def meshcop_on_a():
            instances = pointers("mgmt", MESHCOP)
            for instance in instances:
                for qtype in (33, 16):
                    ask("mgmt", instance, qtype)
            records = entries(answered["mgmt"])
            return {
                "types": sorted(
                    {t for _, n, t, _ in records if n in instances and t in (16, 33)}
                    | ({12} if instances else set())
                ),
                "srv_targets": sorted(
                    {v.lower() for _, n, t, v in records if n in instances and t == 33}
                ),
            }

        def announced(side, wanted):
            def missing():
                records = [
                    e
                    for e in entries(
                        from_board(heard_packets(heard_path[side]), own[side])
                    )
                    if e[0] == "an"
                ]
                return [
                    label
                    for label, matches in wanted.items()
                    if not any(matches(e) for e in records)
                ]

            def poll():
                time.sleep(1)
                return missing()

            return eventually(poll, holds=lambda got: not got)

        def is_host(entry):
            return entry[1].lower() == host.lower()

        def not_for_a():
            return sorted(
                {
                    str(e)
                    for e in all_from_board("mgmt")
                    if not (is_host(e) or is_meshcop_entry(e))
                }
            )

        def meshcop_on_b():
            ask("thread", MESHCOP, 12)
            ask("thread", SERVICE_LIST, 12)
            return sorted(
                {str(e) for e in all_from_board("thread") if is_meshcop_entry(e)}
            )

        def renamed():
            pattern = re.compile(rf"{re.escape(name)}-\d", re.IGNORECASE)
            return sorted(
                {
                    str(e)
                    for side in own
                    for e in all_from_board(side)
                    if pattern.search(f"{e[1]} {e[3]}")
                }
            ) + pattern.findall(console_log(dut))

        def watch_behind_a_reflector():
            # The control of TestSplitInterfaces, in both directions: a name served on one VLAN is answered on the other.
            if control_answer("thread", "mgmt") and control_answer("mgmt", "thread"):
                return name_watch(host, own)
            warnings.warn(
                "effects not checked: this gateway does not reflect mDNS between the VLANs, so that the name is kept "
                "behind a reflector is not shown",
                stacklevel=1,
            )
            return None

        peer_instance = f"{PEER_INSTANCE}.{PEER_SERVICE}.local"
        # The order matters: what must be there is waited for first, so that the silences checked after it mean something.
        effects = [
            (
                "A: the hostname answers from the board with A's addresses only",
                lambda: host_values("mgmt"),
                own_addresses_only("mgmt"),
            ),
            (
                "A: _meshcop._udp PTR, SRV and TXT from the board",
                meshcop_on_a,
                {"types": [12, 16, 33], "srv_targets": [host.lower()]},
            ),
            (
                "A: the service list from the board names _meshcop._udp only",
                lambda: pointers("mgmt", SERVICE_LIST),
                {MESHCOP},
            ),
            (
                "B: the hostname answers from the board with B's addresses only",
                lambda: host_values("thread"),
                own_addresses_only("thread"),
            ),
            (
                "B: _trel._udp from the board",
                lambda: pointers("thread", TREL),
                bool,
            ),
            (
                "B: the Thread device's service from the board",
                lambda: pointers("thread", f"{PEER_SERVICE}.local"),
                lambda got: peer_instance in got,
            ),
            (
                "A: announcements of the hostname and _meshcop._udp were heard",
                lambda: announced(
                    "mgmt", {"hostname": is_host, "_meshcop._udp": is_meshcop_entry}
                ),
                [],
            ),
            (
                "B: announcements of the hostname and _trel._udp were heard",
                lambda: announced(
                    "thread",
                    {"hostname": is_host, "_trel._udp": lambda e: e[1].lower() == TREL},
                ),
                [],
            ),
            (
                "A: a query for _trel._udp gets no answer from the board",
                lambda: ask("mgmt", TREL, 12),
                [],
            ),
            (
                "A: a query for the Thread device's service gets no answer from the board",
                lambda: ask("mgmt", f"{PEER_SERVICE}.local", 12),
                [],
            ),
            ("B: no _meshcop._udp from the board", meshcop_on_b, []),
            (
                "behind a reflector: the hostname answers on A and on B for 60 s",
                watch_behind_a_reflector,
                lambda watched: watched is None or kept_answering(watched),
            ),
            # Last: these look at everything heard and counted up to here.
            (
                "A: every question and record from the board is of the hostname or _meshcop._udp",
                not_for_a,
                [],
            ),
            ("the board keeps its name", renamed, []),
            (
                "every packet from the board parses",
                lambda: [
                    e[1]
                    for side in own
                    for e in all_from_board(side)
                    if e[0] == "error"
                ],
                [],
            ),
            (
                "boot log: mDNS on both VLANs, each with what it carries",
                lambda: [
                    line for line in ROLES_MDNS_LOG if line not in console_log(dut)
                ],
                [],
            ),
            (
                "net show: packets re-written, none malformed",
                lambda: (
                    (s := net_show(send))["mdns_tx"]["rewritten"] > 0,
                    s["mdns_tx"]["malformed"],
                    s["mdns_rx"]["malformed"],
                ),
                (True, 0, 0),
            ),
        ]
        check_effects(effects)

    @pytest.mark.parametrize("shape", ["service", "cut"])
    def test_b_keeps_answering_after_a_record_with_an_address_of_a(
        self, roles_board, rig, send, shape
    ):
        # On B, a record that gives a name of the board A's address and that the receive filter leaves in: B still
        # answers. The library shows the fault only when A's address is the higher one of the two.
        roles_board(roles_config(rig))
        state = net_show_with_ipv4(send)
        host = f"{hostname_of(state)}.local"
        address = {
            i["name"]: ipaddress.ip_address(i["ipv4"]) for i in state["interfaces"]
        }
        if address["mgmt"] < address["thread_bb"]:
            pytest.skip("needs a higher IPv4 address on A than on B")
        own = board_addresses(state, "thread_bb")

        def silent():
            # a reflector or another border router can answer too: only the board's own packets count
            return [
                qname
                for qname, qtype in ((host, 28), (TREL, 12))
                if not from_board(
                    mdns_packets("thread", qname, qtype, full_window=True), own
                )
            ]

        assert eventually(silent, holds=lambda got: not got) == []
        result = docker_run(
            "thread", sh(OTHER_VLAN_RECORD_SNIPPET, shape, host, address["mgmt"])
        )
        assert result.returncode == 0, result.stderr
        time.sleep(4)
        assert silent() == []


class TestRolesIssue83Services:
    """USB/IP and the RCP proxy follow the roles of the VLAN a client arrives on (issue 83)"""

    def test_usb_ip_on_a_and_rcp_proxy_on_b_are_accepted_only_there(
        self, http, roles_board, rig
    ):
        # With usb-ip added to A and rcp-proxy added to B (one trial): USB/IP is accepted on A and refused on B; the
        # RCP proxy is accepted on B and refused on A.
        usbip = usbip_enabled(http)
        port = rcp_proxy_port(http)
        if not usbip and port is None:
            pytest.skip(
                "USB/IP is not enabled and no channel is in rcp-proxy mode with a TCP listener"
            )
        state = roles_board(
            roles_config(
                rig,
                a=("admin", "thread-mgmt", "usb-ip"),
                b=("thread-backbone", "rcp-proxy"),
            )
        )
        a_host, b_host = link_local(state, "mgmt"), link_local(state, "thread_bb")
        effects = []
        if usbip:
            effects += [
                (
                    f"USB/IP on {name}",
                    lambda s=side, h=host: tcp_outcome(
                        s, h, USBIP_PORT, OP_REQ_DEVLIST_HEX
                    ),
                    expected,
                )
                for name, side, host, expected in (
                    ("A is accepted", "mgmt", a_host, "answered"),
                    ("B is refused", "thread", b_host, "refused"),
                )
            ]
        if port is not None:
            effects += [
                (
                    f"RCP proxy on {name}",
                    lambda s=side, h=host: tcp_outcome(s, h, port),
                    expected,
                )
                for name, side, host, expected in (
                    ("B is accepted", "thread", b_host, "open"),
                    ("A is refused", "mgmt", a_host, "refused"),
                )
            ]
        check_effects(effects)


class TestRolesIssue83Zigbee:
    """The /zigbee WebSocket follows the zigbee role (issue 83; needs a radio in ziggurat mode)"""

    def test_zigbee_on_b_is_upgraded_there_and_refused_on_a(
        self, http, roles_board, rig
    ):
        # With zigbee on B only (admin on A): the upgrade succeeds on B (101; ZHA's own connection is test_zigbee.py's
        # job), and on A, which has admin but not zigbee, it answers 403 and the connection closes.
        if not zigbee_running(http):
            pytest.skip("no radio channel runs in ziggurat mode (see test_zigbee.py)")
        state = roles_board(roles_config(rig, b=("thread-backbone", "zigbee")))
        a_host, b_host = link_local(state, "mgmt"), link_local(state, "thread_bb")
        check_effects(
            [
                (
                    "B (zigbee): the upgrade succeeds",
                    lambda: ws_upgrade_from("thread", b_host, "/zigbee")["status"],
                    requests.codes.switching_protocols,
                ),
                (
                    "A (admin, no zigbee): 403 and the connection closes",
                    lambda: (
                        (r := ws_upgrade_from("mgmt", a_host, "/zigbee"))["status"],
                        r["closed"],
                    ),
                    (requests.codes.forbidden, True),
                ),
            ]
        )

    def test_todays_split_roles_answer_on_mgmt_and_are_refused_on_thread_bb(
        self, http, roles_board, rig
    ):
        # With today's split roles: /zigbee answers on mgmt and is refused on thread_bb, as today.
        if not zigbee_running(http):
            pytest.skip("no radio channel runs in ziggurat mode (see test_zigbee.py)")
        # Only now: http asks the single-mode address.
        state = roles_board(split_config(rig))
        check_effects(
            [
                (
                    "mgmt: the upgrade succeeds",
                    lambda: ws_upgrade_from(
                        "mgmt", link_local(state, "mgmt"), "/zigbee"
                    )["status"],
                    requests.codes.switching_protocols,
                ),
                (
                    "thread_bb: 403",
                    lambda: ws_upgrade_from(
                        "thread", link_local(state, "thread_bb"), "/zigbee"
                    )["status"],
                    requests.codes.forbidden,
                ),
            ]
        )


# --- IPv6 mode per VLAN (stage 3) ---
# The router of a real VLAN may advertise a DNS server of its own, which takes the last slot from the test's. It does so
# when it is asked: at the board's boot, by each new container (so send_ra and running_container do not solicit) and by
# OpenThread while Thread runs (so the tests that need the slot for themselves call stop_thread).
# VLAN A is `mgmt` (admin, thread-mgmt), VLAN B is `thread_bb` (thread-backbone). A has a static IPv4 address without a DNS
# server in all these tests: it is reached the same way in every IPv6 mode, and slots 0 and 1 are B's DNS servers alone.
A_ADDR = "192.0.2.2"
A_IPV4 = {"dhcp": False, "addr": A_ADDR, "mask": "255.255.255.0"}
A_HOST_SETUP = "ip addr add 192.0.2.10/24 dev eth0 && "
B_IPV4 = {"dhcp": False, "addr": "198.51.100.2", "mask": "255.255.255.0"}
B_UNUSED_ADDR = "198.51.100.250"  # nobody on the rig has it
B_DENIER_ADDR = "198.51.100.53"
SLAAC = {"mode": "slaac"}
OFF = {"mode": "off"}
STATIC_ADDR = "2001:db8:20::2"  # in no prefix that the rig or its router advertises
STATIC_HOST_ADDR = "2001:db8:20::10"
STATIC = {"mode": "static", "addr": STATIC_ADDR}
THREAD_LOOKUP_ADDR = "203.0.113.44"  # what the IPv4 server answers a Thread device
THREAD_LOOKUP_TRIES = 6
PEER_LOOKUP_TIMEOUT_S = 25  # the peer asks three times, 7 s apart
RA_PREFIX = {"mgmt": "fdee:8888:0:3::/64", "thread": "fdee:8888:0:4::/64"}
LINK_LOCAL_SERVER = "fe80::53:1"
ON_LINK_SERVER = "fdee:8888:0:4::53"  # in RA_PREFIX["thread"]
MGMT_ON_LINK_SERVER = str(ipaddress.ip_network(RA_PREFIX["mgmt"])[0x53])
# The options of ra_sender.py that advertise each kind of server; without --no-prefix the RA carries the prefix as on-link.
RDNSS = {
    LINK_LOCAL_SERVER: ("--rdnss", LINK_LOCAL_SERVER, "--no-prefix"),
    ON_LINK_SERVER: ("--rdnss", ON_LINK_SERVER),
}
LOOKUP_ADDR = "203.0.113.7"  # what the advertised DNS server answers
LOOKUP_WAIT_S = 25  # net_lookup itself gives up after 20 s
NET_WAIT_S = 20
QUIET_S = 5  # an address or a DNS server that must not appear would be there by then (DAD takes 1 to 2 s)
LEASE_WAIT_S = 60
ROUTER_ANSWER_S = 2
PORT_FORWARDS_WAIT_S = 30
CONTAINER_START_S = 60
PD_STATE_WAIT_S = 30

# Runs in a container: a permanent neighbour entry on eth0 (BusyBox's `ip neigh` cannot add one). Usage: address mac
NEIGHBOUR_SNIPPET = textwrap.dedent("""
    import socket, struct, sys
    address, mac = socket.inet_pton(socket.AF_INET6, sys.argv[1]), bytes.fromhex(sys.argv[2].replace(":", ""))
    NUD_PERMANENT, RTM_NEWNEIGH, REQUEST_ACK_CREATE_REPLACE = 0x80, 28, 0x505
    body = struct.pack("=BxxxiHBB", socket.AF_INET6, socket.if_nametoindex("eth0"), NUD_PERMANENT, 0, 0)
    body += struct.pack("=HH", 20, 1) + address
    body += struct.pack("=HH", 10, 2) + mac + bytes(2)
    sock = socket.socket(socket.AF_NETLINK, socket.SOCK_RAW, socket.NETLINK_ROUTE)
    sock.sendto(struct.pack("=IHHII", 16 + len(body), RTM_NEWNEIGH, REQUEST_ACK_CREATE_REPLACE, 1, 0) + body, (0, 0))
    error = struct.unpack("=i", sock.recv(4096)[16:20])[0]
    sys.exit(f"adding the neighbour failed: {error}" if error else 0)
""")

# Runs in a container: every frame from one MAC address, "ipv6" or "other" per line, after a first line "ready". All
# multicast frames are asked for: a macvlan interface otherwise passes only the groups its own host joined, which leaves
# out the board's neighbour solicitations. Usage: mac
FRAMES_SNIPPET = textwrap.dedent("""
    import socket, struct, sys
    SOL_PACKET, PACKET_ADD_MEMBERSHIP, PACKET_MR_ALLMULTI = 263, 1, 2
    mac = bytes.fromhex(sys.argv[1].replace(":", ""))
    sock = socket.socket(socket.AF_PACKET, socket.SOCK_RAW, socket.ntohs(3))
    sock.bind(("eth0", 3))
    request = struct.pack("iHH8s", socket.if_nametoindex("eth0"), PACKET_MR_ALLMULTI, 0, b"")
    sock.setsockopt(SOL_PACKET, PACKET_ADD_MEMBERSHIP, request)
    print("ready", flush=True)
    while True:
        frame = sock.recv(2048)
        if frame[6:12] == mac:
            print("ipv6" if frame[12:14] == b"\\x86\\xdd" else "other", frame[:64].hex(), flush=True)
""")


@contextlib.contextmanager
def running_container(side, argv, setup=""):
    """A container on `side` that runs until the block ends; the block starts once it has printed its first line (it is
    ready then). Yields a list that holds the other lines it printed, filled when the block has ended."""
    name = f"otbr-ipv6-{uuid.uuid4().hex[:12]}"
    process = docker_run(side, argv, setup=setup, wait=False, name=name, solicit=False)
    lines = []
    # Killing the container ends its output, and with it a readline() that would otherwise wait for ever.
    silent = threading.Event()

    def give_up():
        silent.set()
        subprocess.run(["docker", "kill", name], capture_output=True, check=False)
        process.kill()

    watchdog = threading.Timer(CONTAINER_START_S, give_up)
    watchdog.start()
    try:
        first = process.stdout.readline().strip()
        watchdog.cancel()
        assert not silent.is_set(), f"{argv} printed nothing in {CONTAINER_START_S} s"
        assert first, f"{argv} did not start"
        yield lines
    finally:
        watchdog.cancel()
        subprocess.run(["docker", "kill", name], capture_output=True, check=False)
        # Not communicate(): with a timeout it skips what readline() has already buffered.
        lines += process.stdout.read().splitlines()
        process.wait(timeout=30)


def dns_responder(side, listen, name, address=None):
    """dns_responder.py on `side` at the address `listen` while the block runs: answers `name` with `address`, or
    "no such name" without one. Yields the list of its `query <type> <name>` lines, filled when the block has ended."""
    length = 64 if ":" in listen else 24
    argv = ["python", "-I", "/t/dns_responder.py", listen, name, address or "--deny"]
    return running_container(side, argv, f"ip addr add {listen}/{length} dev eth0 && ")


def queries_for(name, lines):
    """The queries for `name` among a responder's lines (the board also looks up names of its own, a time server's)."""
    return [line for line in lines if line.split()[-1].lower() == name]


def interface_of(state, name):
    return next(i for i in state["interfaces"] if i["name"] == name)


def addresses_in(state, name, prefix):
    """The addresses of the interface `name` inside `prefix`."""
    network = ipaddress.ip_network(prefix)
    return [
        a
        for a in interface_of(state, name)["ipv6"]
        if ipaddress.ip_address(a) in network
    ]


def is_link_local(address):
    return ipaddress.ip_address(address).is_link_local


def wait_net(send, predicate, timeout=NET_WAIT_S):
    """`net show` once `predicate(state)` holds, or the last one after `timeout`: the caller asserts what it needs."""
    deadline = time.monotonic() + timeout
    while True:
        state = net_show(send)
        if predicate(state) or time.monotonic() > deadline:
            return state
        time.sleep(1)


def same_servers(servers, expected):
    """Whether `dns_servers` holds the `expected` servers, slot by slot (None: an empty slot)."""
    return len(servers) == len(expected) and all(
        a == b if a is None or b is None else same_addr(a, b)
        for a, b in zip(servers, expected)
    )


def expect_servers(send, expected):
    """Wait until the board's DNS servers are `expected`, all slots, and assert it."""
    state = wait_net(send, lambda s: same_servers(s["dns_servers"], expected))
    assert same_servers(state["dns_servers"], expected), (
        state["dns_servers"],
        expected,
    )


def neighbour_setup(state):
    """Shell prefix for docker_run: the board's MAC as the permanent neighbour of its link-local address, so that packets
    also reach it on a VLAN without IPv6, where nobody answers for that address. Both VLANs share the MAC, so the address is the one of the backbone."""
    address = link_local(state, "thread_bb").split("%")[0]
    code = shlex.quote(NEIGHBOUR_SNIPPET)
    return f"python -c {code} {address} {board_mac(state)} && "


def send_ra(side, state, *options):
    """Send the test router advertisement (RA_PREFIX[side], `options` of ra_sender.py) three times, 1 s apart, from one
    container on `side` to the board's link-local address, or the one it would have there without IPv6. Always through
    neighbour_setup: the tests in which the board takes the RA then prove the delivery that the `off` tests rely on."""
    board = link_local(state, "thread_bb").split("%")[0]
    script = (
        'for i in 1 2 3; do python -I /t/ra_sender.py "$@" || exit 1; sleep 1; done'
    )
    argv = ["sh", "-c", script, "sh", board, RA_PREFIX[side], *options]
    result = docker_run(side, argv, setup=neighbour_setup(state), solicit=False)
    assert result.returncode == 0, result.stdout + result.stderr


def stop_thread(send):
    """Until the next boot OpenThread sends no router solicitation, which the VLAN's real router would answer with its own
    DNS server (`br disable` is not enough: its tracker of advertisements still solicits when the board becomes leader).
    The wait is for an answer that is already on its way."""
    send("ot thread stop", rb"Done")
    time.sleep(ROUTER_ANSWER_S)


def advertise_dns(send, state, server, ipv4_servers):
    """Advertise `server` on the backbone's VLAN and wait until the board's DNS servers are `ipv4_servers` and it. For a
    server in the advertised prefix also wait for the board's address there, which its queries come from."""
    send_ra("thread", state, *RDNSS[server])
    expect_servers(send, [*ipv4_servers, server])
    if server == ON_LINK_SERVER:
        prefix = RA_PREFIX["thread"]
        state = wait_net(send, lambda s: addresses_in(s, "thread_bb", prefix))
        assert addresses_in(state, "thread_bb", prefix), state


def eth_link(send, direction):
    """Pull ("down") or put back ("up") the Ethernet cable as far as the board's software can tell; the switch port keeps
    forwarding. Returns `net show` once every interface has the new link state."""
    send(f"eth_link {direction}", rb"eth_link \w+: ESP_OK")

    def is_there(state):
        return all(i["link"] == (direction == "up") for i in state["interfaces"])

    state = wait_net(send, is_there)
    assert is_there(state), state
    return state


def net_lookup(dut, name):
    """What the board's `net_lookup` prints for `name`: the address, or `failed (<code>)`. Sent once: a repeated command
    would be answered from the resolver's cache."""
    dut.write(f"net_lookup {name}")
    pattern = rb"net_lookup " + re.escape(name.encode()) + rb": ([^\r\n]+)\r*\n"
    return dut.expect(re.compile(pattern), timeout=LOOKUP_WAIT_S).group(1).decode()


def admin_http(method, path, body=""):
    """(status, connection closed, body) of one request from VLAN A to the board's static IPv4 address there."""
    return http_from("mgmt", A_ADDR, method, path, body, setup=A_HOST_SETUP)


def admin_http_after_boot(method, path):
    """admin_http, sent again while it does not connect: the switch port forwards nothing for some 14 s after a board
    reset, and with static IPv4 the board is ready before that."""
    deadline = time.monotonic() + PORT_FORWARDS_WAIT_S
    while True:
        reply = admin_http(method, path)
        if reply[0] is not None or time.monotonic() > deadline:
            return reply


def ipv6_config(rig, ipv6, b_ipv4=None):
    """roles_config with `ipv6` on VLAN A, A_IPV4 there and `b_ipv4` (B_IPV4 when None) on VLAN B."""
    config = roles_config(rig)
    config["vlans"][0].update(ipv4=A_IPV4, ipv6=ipv6)
    config["vlans"][1].update(ipv4=b_ipv4 or B_IPV4)
    return config


def board_url(send):
    """`http://<IPv4 address>` of the board in single mode, once it has an address."""

    def has_address(state):
        return state["interfaces"] and state["interfaces"][0]["ipv4"]

    state = wait_net(send, has_address, LEASE_WAIT_S)
    assert has_address(state), state
    return f"http://{state['interfaces'][0]['ipv4']}"


@pytest.fixture
def saved_network(dut, board_ip, send):
    """The board's stored network config, put back when the test's `net reset` (to_split_trial, which must be set up
    after this fixture) left another one: the defaults are the usual stored config, then there is nothing to do. A test
    that also uses stored_dataset, which erases the settings, must name this fixture before it."""
    reply = requests.get(f"http://{board_ip}/device/network", timeout=10)
    assert reply.status_code == requests.codes.ok, reply.text
    saved = reply.json()["active"]
    yield saved
    dut.expect(CONSOLE_READY, timeout=BOOT_TIMEOUT_S)
    if net_show(send)["active"] == saved:
        return
    reply = requests.put(f"{board_url(send)}/device/network", json=saved, timeout=10)
    assert reply.status_code == requests.codes.ok, reply.text
    if (
        reply.json()["status"] != "trial"
    ):  # only TREL differed: applied without a reboot
        return
    dut.expect(ROM_BANNER, timeout=BOOT_TIMEOUT_S)
    dut.expect(CONSOLE_READY, timeout=BOOT_TIMEOUT_S)
    reply = requests.post(f"{board_url(send)}/device/network/confirm", timeout=10)
    assert reply.status_code == requests.codes.ok, reply.text


def wait_http(url):
    """Wait until the board answers HTTP at `url`."""
    deadline = time.monotonic() + BOOT_TIMEOUT_S
    while True:
        try:
            requests.get(f"{url}/device/network", timeout=5)
            return
        except requests.RequestException:
            if time.monotonic() > deadline:
                raise
            time.sleep(1)


@pytest.fixture
def ipv6_board(saved_network, to_split_trial, send, rig):
    """ipv6_board(ipv6, b_ipv4=None, a_roles=None): put ipv6_config into a trial (`a_roles` in place of A's roles) and
    confirm it from A; returns the parsed `net show`."""

    def apply(ipv6, b_ipv4=None, a_roles=None):
        config = ipv6_config(rig, ipv6, b_ipv4)
        if a_roles:
            config["vlans"][0]["roles"] = [r for r in ROLES if r in a_roles]
        # Not board_ip: stored_dataset erases the settings after it was read, so the board may have another address now.
        url = board_url(send)
        wait_http(url)
        to_split_trial(config, url)
        net_show_settled(send, ip6_off=("mgmt",) if ipv6 == OFF else ())
        status, _, body = admin_http_after_boot("POST", "/device/network/confirm")
        assert status == requests.codes.ok, body
        return net_show(send)

    return apply


def check_rdnss_on_a_is_ignored(send, state):
    """Advertise a link-local and a global DNS server on VLAN A: the board's DNS servers stay as they are."""
    before = net_show(send)["dns_servers"]
    for server in (LINK_LOCAL_SERVER, MGMT_ON_LINK_SERVER):
        send_ra("mgmt", state, "--rdnss", server)
        time.sleep(QUIET_S)
        after = net_show(send)["dns_servers"]
        assert same_servers(after, before), (server, before, after)


def lease_servers(send):
    """Slots 0 and 1 once VLAN B has its IPv4 lease: the lease's DNS servers (A has a static address without one)."""
    state = wait_net(send, lambda s: s["dns_servers"][0], LEASE_WAIT_S)
    assert interface_of(state, "thread_bb")["ipv4"], f"no IPv4 lease on VLAN B: {state}"
    servers = state["dns_servers"][:2]
    assert servers[0], f"the lease on VLAN B has no DNS server: {state}"
    assert ipaddress.ip_address(servers[0]).version == 4, servers
    return servers


def delegated_prefix():
    """The prefix the board was delegated, from /device/status; None without one."""
    status, _, body = admin_http("GET", "/device/status")
    assert status == requests.codes.ok, body
    return json.loads(body)["pd"]["prefix"]


def peer_resolve4(peer, name, server):
    """What the Thread peer prints for an A lookup of `name` at the DNS server `server`; the address comes NAT64-mapped."""
    peer.serial.reset_input_buffer()
    peer.serial.write(f"ot dns resolve4 {name} {server}\n".encode())
    deadline = time.monotonic() + PEER_LOOKUP_TIMEOUT_S
    text = b""
    while time.monotonic() < deadline and b"Done" not in text and b"Error" not in text:
        text += peer.serial.read(2048)
    return text.decode(errors="replace")


def has_static_address(state):
    return any(same_addr(a, STATIC_ADDR) for a in interface_of(state, "mgmt")["ipv6"])


def wait_static_address(send):
    """`net show` once VLAN A has STATIC_ADDR (duplicate address detection is over); fails without it."""
    state = wait_net(send, has_static_address)
    assert has_static_address(state), state
    return state


def probes_for(address, frames):
    """The duplicate address detection probes for `address` among the lines of FRAMES_SNIPPET: IPv6 from the unspecified
    address to the solicited-node group."""
    group = (
        "ff0200000000000000000001ff" + ipaddress.ip_address(address).packed[-3:].hex()
    )
    ipv6 = [line.split()[1] for line in frames if line.startswith("ipv6 ")]
    return [f for f in ipv6 if f[44:76] == "0" * 32 and f[76:108] == group]


def check_static_addresses(state):
    """VLAN A has its link-local address and STATIC_ADDR, nothing else."""
    addresses = interface_of(state, "mgmt")["ipv6"]
    assert has_static_address(state) and len(addresses) == 2, addresses
    assert len([a for a in addresses if is_link_local(a)]) == 1, addresses


class TestIpv6Modes:
    """netcfg, IPv6 on a VLAN: slaac, static and off (stage 3)"""

    def test_openthread_uses_the_backbone_and_it_is_running(
        self, dut, saved_network, stored_dataset, ipv6_board
    ):
        # On boot with the stage 3 build options: OpenThread's infrastructure interface is the backbone VLAN's and running
        # (its router advertisements, asked for by the solicitation of a new container, are on B only).
        state = ipv6_board(SLAAC)
        wait_ot_state(dut, {"leader"}, LEADER_TIMEOUT_S)
        infrastructure = ot(dut, "br infraif")
        assert any("is-running:yes" in line for line in infrastructure), infrastructure
        mac = board_mac(state)
        # Longer than usual: the first ones can take a while right after the board became the leader.
        assert ra_seen("thread", seconds=30, mac=mac)
        assert not ra_seen("mgmt", mac=mac)

    # mode slaac, on the backbone

    def test_slaac_gives_a_link_local_address_and_one_per_advertised_prefix(
        self, ipv6_board, send
    ):
        # On mode slaac, a router advertisement with RDNSS on the VLAN: a link-local address and one per advertised prefix.
        state = ipv6_board(SLAAC)
        send_ra("thread", state, *RDNSS[ON_LINK_SERVER])
        prefix = RA_PREFIX["thread"]
        state = wait_net(send, lambda s: addresses_in(s, "thread_bb", prefix))
        assert len(addresses_in(state, "thread_bb", prefix)) == 1, state
        addresses = interface_of(state, "thread_bb")["ipv6"]
        assert len([a for a in addresses if is_link_local(a)]) == 1, addresses
        prefixes = {ipaddress.ip_network(f"{a}/64", strict=False) for a in addresses}
        assert len(prefixes) == len(addresses), addresses

    def test_the_lease_keeps_its_slots_and_the_advertised_server_is_last(
        self, ipv6_board, send
    ):
        # On mode slaac, an IPv4 lease, RDNSS on the VLAN: slot 0 is the lease's server, the last slot the advertised one.
        state = ipv6_board(SLAAC, {"dhcp": True})
        lease = lease_servers(send)
        advertise_dns(send, state, LINK_LOCAL_SERVER, lease)

    def test_a_lookup_uses_the_server_of_the_lease(self, dut, ipv6_board, send):
        # On mode slaac, an IPv4 lease with one DNS server, RDNSS on the VLAN: a name lookup uses the lease's server. It
        # knows no such name, so the advertised server, which does, must see no query (fact 5 of the stage 3 plan).
        name = "lease.vlan-ipv6.test"
        state = ipv6_board(SLAAC, {"dhcp": True})
        stop_thread(send)
        lease = lease_servers(send)
        if lease[1] is not None:
            pytest.skip(
                f"the lease has two DNS servers ({lease}): a denied name then goes on to the advertised one by design"
            )
        with dns_responder("thread", LINK_LOCAL_SERVER, name, LOOKUP_ADDR) as lines:
            advertise_dns(send, state, LINK_LOCAL_SERVER, lease)
            answer = net_lookup(dut, name)
        assert not queries_for(name, lines), lines
        assert answer.startswith("failed"), answer

    def test_the_advertised_server_answers_when_the_ipv4_server_does_not(
        self, dut, ipv6_board, send
    ):
        # On mode slaac, the IPv4 server does not answer: a name lookup is answered through the advertised server.
        name = "silent.vlan-ipv6.test"
        state = ipv6_board(SLAAC, {**B_IPV4, "dns": B_UNUSED_ADDR})
        stop_thread(send)
        with dns_responder("thread", LINK_LOCAL_SERVER, name, LOOKUP_ADDR) as lines:
            advertise_dns(send, state, LINK_LOCAL_SERVER, [B_UNUSED_ADDR, None])
            answer = net_lookup(dut, name)
        assert answer == LOOKUP_ADDR, lines
        assert queries_for(name, lines), lines

    @pytest.mark.parametrize(
        "server",
        [
            pytest.param(LINK_LOCAL_SERVER, id="link_local"),
            pytest.param(ON_LINK_SERVER, id="on_link_prefix"),
        ],
    )
    def test_the_advertised_server_answers_without_an_ipv4_server(
        self, dut, ipv6_board, send, server
    ):
        # On mode slaac, no IPv4 DNS server, RDNSS with a link-local server or one in an on-link prefix: it is in the last
        # slot, and a name lookup is answered through it.
        name = "only.vlan-ipv6.test"
        state = ipv6_board(SLAAC)
        stop_thread(send)
        with dns_responder("thread", server, name, LOOKUP_ADDR) as lines:
            advertise_dns(send, state, server, [None, None])
            answer = net_lookup(dut, name)
        assert answer == LOOKUP_ADDR, lines
        assert queries_for(name, lines), lines

    def test_a_name_the_only_ipv4_server_denies_is_not_asked_of_the_advertised_one(
        self, dut, ipv6_board, send
    ):
        # On one IPv4 server that answers "no such name": the lookup fails and the advertised server sees no query.
        name = "denied.vlan-ipv6.test"
        state = ipv6_board(SLAAC, {**B_IPV4, "dns": B_DENIER_ADDR})
        stop_thread(send)
        with (
            dns_responder("thread", B_DENIER_ADDR, name) as denier_lines,
            dns_responder("thread", LINK_LOCAL_SERVER, name, LOOKUP_ADDR) as lines,
        ):
            advertise_dns(send, state, LINK_LOCAL_SERVER, [B_DENIER_ADDR, None])
            answer = net_lookup(dut, name)
        assert queries_for(name, denier_lines), denier_lines
        assert answer.startswith("failed"), answer
        assert not queries_for(name, lines), lines

    @pytest.mark.parametrize("ipv4_server", [True, False], ids=["next_to", "without"])
    def test_a_thread_device_uses_the_advertised_server_only_without_an_ipv4_one(
        self,
        dut,
        saved_network,
        thread_peer_address,  # noqa: F811
        peer,
        ipv6_board,
        send,
        ipv4_server,
    ):
        # On a lookup of a Thread device, forwarded by OpenThread, which asks all servers it is given at once: next to an
        # IPv4 server the advertised one sees no query; without one it gives the answer. The addresses tell who answered.
        name = "thread.vlan-ipv6.test"
        dns = {"dns": B_DENIER_ADDR} if ipv4_server else {}
        state = ipv6_board(SLAAC, {**B_IPV4, **dns})
        wait_ot_state(dut, {"leader"}, LEADER_TIMEOUT_S)
        peer.wait_state({"child", "router", "leader"}, PEER_ATTACH_TIMEOUT_S)
        ot(dut, "dns server upstream enable")
        mesh_local = next(  # among log lines
            a for a in ot(dut, "ipaddr mleid") if re.fullmatch(r"[0-9a-f:]+", a)
        )
        with (
            dns_responder("thread", B_DENIER_ADDR, name, THREAD_LOOKUP_ADDR) as lines4,
            dns_responder("thread", LINK_LOCAL_SERVER, name, LOOKUP_ADDR) as lines6,
        ):
            # The rig's router advertises its own server when OpenThread solicits it: try again until the slot is the test's.
            expected = [dns.get("dns"), None, LINK_LOCAL_SERVER]
            for _ in range(THREAD_LOOKUP_TRIES):
                send_ra("thread", state, *RDNSS[LINK_LOCAL_SERVER])
                before = net_show(send)["dns_servers"]
                answer = peer_resolve4(peer, name, mesh_local)
                after = net_show(send)["dns_servers"]
                if same_servers(before, expected) and same_servers(after, expected):
                    break
            else:
                pytest.fail(f"another router took the last DNS slot: {before}, {after}")
        wanted, unused = (lines4, lines6) if ipv4_server else (lines6, lines4)
        assert queries_for(name, wanted), answer
        assert not queries_for(name, unused), unused
        address = THREAD_LOOKUP_ADDR if ipv4_server else LOOKUP_ADDR
        assert f"{int(ipaddress.ip_address(address)) & 0xFFFF:x} TTL" in answer, answer

    def test_lifetime_0_empties_the_last_slot_only(self, ipv6_board, send):
        # On an advertisement with lifetime 0 for the server in the last slot: it is empty, the IPv4 servers are unchanged.
        state = ipv6_board(SLAAC, {**B_IPV4, "dns": B_UNUSED_ADDR})
        stop_thread(send)
        advertise_dns(send, state, LINK_LOCAL_SERVER, [B_UNUSED_ADDR, None])
        send_ra("thread", state, *RDNSS[LINK_LOCAL_SERVER], "--rdnss-lifetime", "0")
        expect_servers(send, [B_UNUSED_ADDR, None, None])

    def test_a_link_drop_empties_the_last_slot_only(self, ipv6_board, send):
        # On the backbone's link-down: the advertised server is gone, the IPv4 servers are unchanged.
        state = ipv6_board(SLAAC, {**B_IPV4, "dns": B_UNUSED_ADDR})
        stop_thread(send)
        advertise_dns(send, state, LINK_LOCAL_SERVER, [B_UNUSED_ADDR, None])
        eth_link(send, "down")
        expect_servers(send, [B_UNUSED_ADDR, None, None])

    def test_prefix_delegation_works_next_to_rdnss(
        self, dut, saved_network, stored_dataset, ipv6_board, send
    ):
        # On prefix delegation on the backbone VLAN and RDNSS there: a prefix is delegated and the advertised server is in
        # the last slot. The delegating router is the one of test_pd.py, on VLAN B.
        pd_server = [
            *("python", "-u", "/repo/tools/phase0/pdserver.py", POOL, DELEGATED_LENGTH),
            *(SERVER_RUNTIME_S, LIFETIMES),
        ]
        with running_container("thread", [str(a) for a in pd_server]):
            state = ipv6_board(SLAAC)
            wait_ot_state(dut, {"leader"}, LEADER_TIMEOUT_S)
            deadline = time.monotonic() + PD_STATE_WAIT_S
            while "running" not in (pd_state := ot(dut, "br pd state")):
                assert time.monotonic() < deadline, (
                    f"prefix delegation does not run: {pd_state}"
                )
                time.sleep(2)
            deadline = time.monotonic() + DELEGATION_TIMEOUT_S
            while not (prefix := delegated_prefix()) and time.monotonic() < deadline:
                time.sleep(3)
            assert prefix, "no prefix was delegated"
            advertise_dns(send, state, LINK_LOCAL_SERVER, [None, None])
            assert delegated_prefix() == prefix

    # mode slaac, on the other VLAN

    def test_rdnss_on_the_other_slaac_vlan_is_ignored(self, ipv6_board, send):
        # On mode slaac on the other VLAN, RDNSS advertised there: dns_servers is unchanged (the address in the advertised
        # prefix shows that the board took the advertisement).
        state = ipv6_board(SLAAC)
        check_rdnss_on_a_is_ignored(send, state)
        state = net_show(send)
        assert addresses_in(state, "mgmt", RA_PREFIX["mgmt"]), state

    def test_lifetime_0_on_the_other_vlan_leaves_the_advertised_server(
        self, ipv6_board, send
    ):
        # On lifetime 0 for the backbone's server, sent on the other VLAN: dns_servers[2] is unchanged. A global server: it
        # has no zone, so lwIP does find it in the slot.
        state = ipv6_board(SLAAC)
        stop_thread(send)
        advertise_dns(send, state, ON_LINK_SERVER, [None, None])
        send_ra("mgmt", state, "--rdnss", ON_LINK_SERVER, "--rdnss-lifetime", "0")
        prefix = RA_PREFIX["mgmt"]
        state = wait_net(send, lambda s: addresses_in(s, "mgmt", prefix))
        assert addresses_in(state, "mgmt", prefix), state
        assert same_servers(state["dns_servers"], [None, None, ON_LINK_SERVER]), state

    # mode static

    def test_static_has_the_link_local_and_the_configured_address(
        self, ipv6_board, send
    ):
        # On mode static on the other VLAN: the VLAN has its link-local address and the configured address.
        ipv6_board(STATIC)
        check_static_addresses(wait_static_address(send))

    def test_an_advertised_prefix_gives_a_static_vlan_no_address(
        self, ipv6_board, send
    ):
        # On mode static, a router advertisement there: the advertised prefix gives no further address.
        state = ipv6_board(STATIC)
        wait_static_address(send)
        send_ra("mgmt", state)
        time.sleep(QUIET_S)
        check_static_addresses(net_show(send))

    def test_rdnss_on_a_static_vlan_is_ignored(self, ipv6_board, send):
        # On mode static, RDNSS advertised there: the board's DNS servers are unchanged.
        check_rdnss_on_a_is_ignored(send, ipv6_board(STATIC))

    def test_static_address_answers_a_host_in_its_prefix_without_a_router(
        self, ipv6_board, send
    ):
        # On mode static, an address outside every advertised prefix: a host in its /64 on that VLAN gets an answer.
        ipv6_board(STATIC)
        wait_static_address(send)
        setup = f"ip addr add {STATIC_HOST_ADDR}/64 dev eth0 && sleep 3 && "
        reply = http_from("mgmt", STATIC_ADDR, "GET", "/device/status", setup=setup)
        assert reply[0] == requests.codes.ok, reply

    def test_a_static_address_is_back_after_a_link_drop(self, ipv6_board, send):
        # On mode static, the link drops and returns: the VLAN has no IPv6 address in between, then the same two again.
        ipv6_board(STATIC)
        wait_static_address(send)
        assert interface_of(eth_link(send, "down"), "mgmt")["ipv6"] == []
        eth_link(send, "up")
        check_static_addresses(wait_static_address(send))

    def test_a_static_address_taken_while_the_link_was_down_is_not_used(
        self, ipv6_board, send
    ):
        # On mode static, a rig host takes the address while the board's link is down: after link-up the board asks for it,
        # hears the holder and lists its link-local address only. The switch port forwards all along (eth_link).
        state = ipv6_board(STATIC)
        wait_static_address(send)
        eth_link(send, "down")
        setup = f"ip addr add {STATIC_ADDR}/64 dev eth0 && sleep 3 && "
        sniffer = sh(FRAMES_SNIPPET, board_mac(state))
        with running_container("mgmt", sniffer, setup) as frames:
            eth_link(send, "up")
            time.sleep(QUIET_S)
            addresses = interface_of(net_show(send), "mgmt")["ipv6"]
        assert probes_for(STATIC_ADDR, frames), frames
        assert len(addresses) == 1 and is_link_local(addresses[0]), addresses

    def test_usb_ip_accepts_a_host_in_the_static_prefix(self, http, ipv6_board, send):
        # On mode static, usb-ip on A only: a client of the static /64 is judged by A's roles, not by the backbone's.
        if not usbip_enabled(http):
            pytest.skip("USB/IP is not enabled")
        ipv6_board(STATIC, a_roles=("admin", "thread-mgmt", "usb-ip"))
        wait_static_address(send)
        setup = f"ip addr add {STATIC_HOST_ADDR}/64 dev eth0 && sleep 3 && "
        outcome = tcp_outcome(
            "mgmt", STATIC_ADDR, USBIP_PORT, OP_REQ_DEVLIST_HEX, setup
        )
        assert outcome == "answered"

    # mode off

    def test_off_has_no_ipv6_address_also_after_a_router_advertisement(
        self, ipv6_board, send
    ):
        # On mode off: the VLAN has no IPv6 address, also after a router advertisement sent to the board's MAC there.
        state = ipv6_board(OFF)
        assert interface_of(state, "mgmt")["ipv6"] == []
        send_ra("mgmt", state)
        time.sleep(QUIET_S)
        assert interface_of(net_show(send), "mgmt")["ipv6"] == []

    def test_off_answers_neither_ping_nor_http_over_ipv6(self, ipv6_board, send):
        # On mode off: an IPv6 ping or HTTP request to the board on that VLAN gets no answer. The neighbour entry makes the
        # packets reach the board's MAC, and the counter of `net show` shows that the board dropped them; HTTP over IPv4
        # shows that the board is there.
        state = ipv6_board(OFF)
        setup = f"{neighbour_setup(state)}sleep 3 && "  # the container's own address
        target = link_local(state, "thread_bb")
        dropped = net_show(send)["ip6_off"]["dropped"]
        # More than a new container sends by itself, which the counter has too.
        argv = ["ping6", "-c", "30", "-i", "0.2", "-W", "1", target]
        ping = docker_run("mgmt", argv, setup=setup)
        assert re.search(
            r"30 packets transmitted, 0 (packets )?received", ping.stdout
        ), (
            ping.stdout,
            ping.stderr,
        )
        assert net_show(send)["ip6_off"]["dropped"] >= dropped + 30
        reply = http_from("mgmt", target, "GET", "/device/status", setup=setup)
        assert reply[0] is None, reply
        assert admin_http("GET", "/device/status")[0] == requests.codes.ok

    def test_rdnss_on_an_off_vlan_is_ignored(self, ipv6_board, send):
        # On mode off, RDNSS advertised there: the board's DNS servers are unchanged.
        check_rdnss_on_a_is_ignored(send, ipv6_board(OFF))

    def test_off_leaves_ipv4_as_it_was(self, ipv6_board):
        # On mode off: IPv4 on that VLAN works as before (web UI, REST API).
        ipv6_board(OFF)
        assert admin_http("GET", "/ui/")[0] == requests.codes.ok
        assert admin_http("GET", "/device/status")[0] == requests.codes.ok
        assert not_forbidden(admin_http("GET", "/node/state")[0])

    def test_off_sends_no_ipv6_frame_from_link_up_on(
        self, dut, ipv6_board, reboot, send
    ):
        # On mode off, from link-up for 12 s: no IPv6 frame with the board's MAC as source is seen on that VLAN. The sniffer
        # starts before a reboot into the confirmed config; the board's replies to its IPv4 pings show that it hears the
        # board. What the board sends before its switch port forwards (some 14 s on the rig) is not seen here.
        state = ipv6_board(OFF)
        ping = f"while :; do ping -c 1 -W 1 {A_ADDR}; sleep 1; done >/dev/null 2>&1"
        setup = f"ip addr add 192.0.2.11/24 dev eth0 && {{ {ping} & }} && "
        sniffer = running_container("mgmt", sh(FRAMES_SNIPPET, board_mac(state)), setup)
        with sniffer as frames:
            reboot()
            wait_mode(dut, "split", False)
            dut.expect(CONSOLE_READY, timeout=BOOT_TIMEOUT_S)
            net_show_settled(send, ip6_off=("mgmt",))
            assert (
                admin_http_after_boot("GET", "/device/status")[0] == requests.codes.ok
            )
            time.sleep(SNIFF_SECONDS)
        assert not [f for f in frames if f.startswith("ipv6")], frames
        assert [f for f in frames if f.startswith("other")], "no frame of the board"

    def test_off_stays_off_after_a_link_drop(self, ipv6_board, send):
        # On mode off, the link drops and returns: no address, no IPv6 frame of the board on that VLAN, IPv4 works again.
        state = ipv6_board(OFF)
        sniffer = sh(FRAMES_SNIPPET, board_mac(state))
        with running_container("mgmt", sniffer) as frames:
            eth_link(send, "down")
            eth_link(send, "up")
            assert admin_http("GET", "/device/status")[0] == requests.codes.ok
            time.sleep(SNIFF_SECONDS)
            assert interface_of(net_show(send), "mgmt")["ipv6"] == []
        assert not [f for f in frames if f.startswith("ipv6")], frames
        assert [f for f in frames if f.startswith("other")], "no frame of the board"

    # the API

    def test_a_put_that_changes_only_ipv6_is_a_trial_and_reverts_unconfirmed(
        self, dut, ipv6_board, send, rig
    ):
        # On a PUT that changes only ipv6: starts a trial; without confirm the old settings come back.
        ipv6_board(SLAAC)
        body = json.dumps(ipv6_config(rig, OFF))
        status, _, reply = admin_http("PUT", "/device/network", body)
        assert status == requests.codes.ok, reply
        assert json.loads(reply)["status"] == "trial"
        dut.expect(ROM_BANNER, timeout=BOOT_TIMEOUT_S)
        wait_mode(dut, "split", True)
        dut.expect(CONSOLE_READY, timeout=BOOT_TIMEOUT_S)
        state = net_show_settled(send, ip6_off=("mgmt",))
        assert state["trial"]["vlans"][0]["ipv6"] == OFF
        assert state["active"]["vlans"][0]["ipv6"] == SLAAC
        assert interface_of(state, "mgmt")["ipv6"] == []
        dut.expect(ROM_BANNER, timeout=CONFIRM_WINDOW_S + 60)
        wait_mode(dut, "split", False)
        dut.expect(CONSOLE_READY, timeout=BOOT_TIMEOUT_S)
        state = net_show_settled(send)  # A has its link-local address again
        assert state["trial"] is None
        assert state["active"]["vlans"][0]["ipv6"] == SLAAC

    def test_put_with_a_link_local_static_address_names_the_field_and_stores_nothing(
        self, board_ip, send, rig
    ):
        # On PUT with ipv6 static and a link-local address: 400 invalid_config, detail "vlans[0].ipv6.addr", nothing stored.
        before = net_show(send)["active"]
        config = ipv6_config(rig, {"mode": "static", "addr": "fe80::1"})
        reply = requests.put(
            f"http://{board_ip}/device/network", json=config, timeout=10
        )
        assert reply.status_code == requests.codes.bad_request
        assert reply.json() == {
            "error": "invalid_config",
            "detail": "vlans[0].ipv6.addr",
        }
        state = net_show(send)
        assert state["trial"] is None and state["active"] == before
