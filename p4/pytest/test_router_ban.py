"""router ban list: GET/POST /device/thread/router_bans, DELETE /device/thread/router_bans/{ext_address}
(spec 2026-12-11-router-ban-design, section 8). Hardware-gated: run in the batched on-board pass, never inside a task.

Rig: the board (border router and Thread leader) and one Thread peer (ESP32 devkit running ot_cli) that joins the board's
network like the latency tests' peer, on the test channel the stored_dataset fixture sets (26). The peer's extended
address comes from its `extaddr` command. A banned OpenThread device asks for a router ID again by itself every one to
two minutes, so the refusal counter rises without any command on the peer.
"""

import time
from types import SimpleNamespace

import pytest
import requests
from conftest import BOOT_TIMEOUT_S, GOT_IP, wait_reachable

# The peer joins the board's network here (stored_dataset before board_ip: the dataset store may reboot the board).
from test_latency import thread_peer_address  # noqa: F401  (pytest fixture)

PEER_DEFAULT_WEIGHT = (
    64  # OpenThread's default; the CLI setting lives in RAM and outlasts `thread stop`
)
PEER_WEIGHT = 66  # just above the board's 65: the peer takes the leader role from it, and the board takes it back at
# 67, below the 70 test_leader.py's peer takes over with
POLL_S = 2
ROUTER_WAIT_S = 150  # a peer asking for a router ID, to its answer
LEADER_WAIT_S = 90  # the board leading again after a reboot
CHILD_AFTER_RELEASE_WAIT_S = 90
FIRST_REFUSAL_WAIT_S = 200
TAKE_OVER_WAIT_S = 30
PARTITION_WAIT_S = 90
CHILD_STAYS_S = 10  # how long a refused `state router` is watched
OTHER_ADDRESS = (
    "0011223344556677"  # a valid address that is not the peer's (nor the board's)
)
MIXED_CASE_ADDRESS = "AbCdEf0123456789"  # accepted in either case, listed in lower case
CAPACITY = 16


@pytest.fixture
def base_url(board_ip):
    return f"http://{board_ip}"


@pytest.fixture
def ban_rig(thread_peer_address, base_url, peer):  # noqa: F811  (a fixture argument; orders the rig first)
    """Yield a rig with `url` (the board's base URL; a test sets it again after a reboot, the address may change).
    Afterwards delete every listed address (failures ignored: the board may be mid-reboot), put the leader weight
    adjustment back to 0 and the peer's weight back to the default. When the peer leads (check 5), the board first takes
    the leader role back as test_leader.py does, so later modules start with the board leading."""
    rig = SimpleNamespace(url=base_url)
    yield rig
    try:
        for ban in requests.get(
            f"{rig.url}/device/thread/router_bans", timeout=10
        ).json()["bans"]:
            requests.delete(
                f"{rig.url}/device/thread/router_bans/{ban['ext_address']}", timeout=10
            )
    except (requests.RequestException, KeyError, ValueError):
        pass
    peer.command(f"leaderweight {PEER_DEFAULT_WEIGHT}")
    try:
        board_takes_leader_back(rig.url, peer)
    finally:
        try:
            requests.put(
                f"{rig.url}/device/thread",
                json={"leader_weight_adjustment": 0},
                timeout=10,
            )
        except requests.RequestException:
            pass


def board_takes_leader_back(base_url, peer):
    """When the board does not lead: raise its weight adjustment just above the partition's leader weight (OpenThread
    only takes over from a strictly lower one), PUT become_leader, and wait until the board leads and the peer has moved
    over. The caller puts the adjustment back to 0; the partition keeps the weight the board took over with."""
    if (
        wait_board_state(base_url, {"leader", "router", "child"}, PARTITION_WAIT_S)
        == "leader"
    ):
        return
    weighting = requests.get(f"{base_url}/node", timeout=10).json()["leaderData"][
        "weighting"
    ]
    base = requests.get(f"{base_url}/device/thread", timeout=10).json()[
        "leader_weight_base"
    ]
    started = requests.put(
        f"{base_url}/device/thread",
        json={"leader_weight_adjustment": weighting - base + 1, "become_leader": True},
        timeout=10,
    )
    assert started.status_code == 200, started.text
    assert started.json()["become_leader"] == "started"
    wait_board_state(base_url, {"leader"}, TAKE_OVER_WAIT_S)
    assert peer.wait_state({"router", "child"}, PARTITION_WAIT_S) in (
        "router",
        "child",
    )


def get_bans(base_url):
    response = requests.get(f"{base_url}/device/thread/router_bans", timeout=10)
    assert response.status_code == 200
    return response.json()


def post_ban(base_url, body):
    return requests.post(f"{base_url}/device/thread/router_bans", json=body, timeout=10)


def entry(body, address):
    """The list entry of `address` in a GET/POST body (None when it is not listed)."""
    return next((ban for ban in body["bans"] if ban["ext_address"] == address), None)


def board_state(base_url):
    return requests.get(f"{base_url}/node", timeout=10).json()["state"]


def board_node(base_url):
    """The board's own extended address (lower-case hex) and router ID (`rloc16 >> 10`, valid while it is router or
    leader) from the Thread REST GET /node."""
    node = requests.get(f"{base_url}/node", timeout=10).json()
    assert node["state"] in ("router", "leader"), node
    return node["extAddress"].lower(), int(node["rloc16"], 16) >> 10


def wait_board_state(base_url, states, timeout):
    deadline = time.monotonic() + timeout
    state = None
    while time.monotonic() < deadline:
        try:
            state = board_state(base_url)
        except (requests.RequestException, KeyError, ValueError):
            state = None
        if state in states:
            return state
        time.sleep(POLL_S)
    pytest.fail(f"board state is {state!r}, expected one of {states}")


def peer_ext_address(peer):
    lines = peer.command("extaddr")
    assert lines, "the peer printed no extended address"
    address = lines[-1].strip().lower()
    assert len(address) == 16 and int(address, 16) >= 0, f"bad extaddr {lines}"
    return address


def make_peer_router(peer):
    peer.command("state router")
    assert peer.wait_state({"router"}, ROUTER_WAIT_S) == "router"


def wait_refused(base_url, address, timeout=FIRST_REFUSAL_WAIT_S):
    """GET until the entry of `address` shows a refusal; return the entry."""
    deadline = time.monotonic() + timeout
    ban = None
    while time.monotonic() < deadline:
        try:
            ban = entry(get_bans(base_url), address)
        except (requests.RequestException, ValueError, AssertionError):
            ban = None
        if ban and ban["refused"] > 0:
            return ban
        time.sleep(POLL_S)
    pytest.fail(f"no refusal for {address} after {timeout} s: {ban}")


def ban_and_release(base_url, peer, address):
    """Make the peer a router, list it with `release`, and wait until it is a child."""
    make_peer_router(peer)
    reply = post_ban(base_url, {"ext_address": address, "release": True})
    assert reply.status_code == 201
    assert reply.json()["released"] is True
    assert peer.wait_state({"child"}, CHILD_AFTER_RELEASE_WAIT_S) == "child"


def peer_stays_child(peer, seconds=CHILD_STAYS_S):
    """After `state router`, which a refused peer does not turn into a role, the peer is still a child."""
    peer.command("state router")
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        lines = peer.command("state")
        assert lines and lines[-1] == "child", f"peer state {lines}"
        time.sleep(POLL_S)


class TestRouterBans:
    """device_api /device/thread/router_bans"""

    def test_an_empty_list_is_active_on_the_leader_with_the_peer_a_router(
        self, ban_rig, peer
    ):
        # Check 1: the board leads, the peer is a router; GET says active, capacity 16, no bans.
        base_url = ban_rig.url
        wait_board_state(base_url, {"leader"}, LEADER_WAIT_S)
        make_peer_router(peer)
        body = get_bans(base_url)
        assert body["active"] is True
        assert body["capacity"] == 16
        assert body["bans"] == []

    def test_a_released_peer_becomes_a_child_is_refused_and_stays_a_child(
        self, ban_rig, peer
    ):
        # Check 2: POST with release; the peer drops to child within 90 s, its own retry is refused within 200 s.
        base_url = ban_rig.url
        address = peer_ext_address(peer)
        make_peer_router(peer)
        reply = post_ban(base_url, {"ext_address": address, "release": True})
        assert reply.status_code == 201
        body = reply.json()
        assert body["released"] is True
        assert entry(body, address) is not None
        assert peer.wait_state({"child"}, CHILD_AFTER_RELEASE_WAIT_S) == "child"
        ban = wait_refused(base_url, address)
        assert ban["refused"] > 0
        assert "last_refused_s" in ban
        assert peer.wait_state({"child"}, 5) == "child"
        peer_stays_child(peer)

    def test_the_list_and_the_refusal_survive_a_reboot(
        self, ban_rig, peer, reboot, dut
    ):
        # Check 3: after a reboot the entry is still listed and the peer is a child once the board leads again.
        address = peer_ext_address(peer)
        ban_and_release(ban_rig.url, peer, address)
        reboot()
        board = dut.expect(GOT_IP, timeout=BOOT_TIMEOUT_S).group(1).decode()
        wait_reachable(board)
        ban_rig.url = f"http://{board}"  # the teardown empties the list there
        wait_board_state(ban_rig.url, {"leader"}, LEADER_WAIT_S)
        body = get_bans(ban_rig.url)
        assert entry(body, address) is not None
        assert body["active"] is True
        assert peer.wait_state({"child"}, FIRST_REFUSAL_WAIT_S) == "child"
        peer_stays_child(peer)

    def test_a_deleted_entry_lets_the_peer_become_a_router_again(self, ban_rig, peer):
        # Check 4: DELETE answers 204, the list is empty, and `state router` on the peer now succeeds.
        base_url = ban_rig.url
        address = peer_ext_address(peer)
        ban_and_release(base_url, peer, address)
        deleted = requests.delete(
            f"{base_url}/device/thread/router_bans/{address}", timeout=10
        )
        assert deleted.status_code == 204
        assert get_bans(base_url)["bans"] == []
        make_peer_router(peer)

    def test_while_another_device_leads_the_list_is_stored_but_not_active(
        self, ban_rig, peer
    ):
        # Check 5: with the peer leader and the board a router, GET says not_leader; a POST with release stores the
        # entry and answers released false, "not leader". The fixture puts the peer's weight back and has the board
        # take the leader role back.
        address = peer_ext_address(peer)
        peer.command(f"leaderweight {PEER_WEIGHT}")
        peer.command("state leader")
        assert peer.wait_state({"leader"}, TAKE_OVER_WAIT_S) == "leader"
        wait_board_state(ban_rig.url, {"router", "child"}, PARTITION_WAIT_S)
        body = get_bans(ban_rig.url)
        assert body["active"] is False
        assert body["reason"] == "not_leader"
        reply = post_ban(ban_rig.url, {"ext_address": address, "release": True})
        assert reply.status_code == 201
        assert reply.json()["released"] is False
        assert reply.json()["detail"] == "not leader"
        assert entry(get_bans(ban_rig.url), address) is not None

    @pytest.mark.parametrize(
        "method, path, body, status, error, field",
        [
            ("POST", "", {"ext_address": "abc"}, 400, "invalid_config", "ext_address"),
            (
                "POST",
                "",
                {"ext_address": "zz" * 8},
                400,
                "invalid_config",
                "ext_address",
            ),
            (
                "POST",
                "",
                {"ext_address": OTHER_ADDRESS, "release": "yes"},
                400,
                "invalid_config",
                "release",
            ),
            (
                "POST",
                "",
                {"ext_address": OTHER_ADDRESS, "release": True, "router_id": 63},
                400,
                "invalid_config",
                "router_id",
            ),
            (
                "POST",
                "",
                {"ext_address": OTHER_ADDRESS, "release": True, "router_id": "a"},
                400,
                "invalid_config",
                "router_id",
            ),
            ("POST", "", [], 400, "invalid_config", "body"),
            (
                "POST",
                "",
                {"ext_address": OTHER_ADDRESS, "pad": "a" * 150},
                413,
                "payload_too_large",
                None,
            ),
            (
                "POST",
                "",
                {"ext_address": OTHER_ADDRESS + "\x00suffix"},  # sent as \u0000
                400,
                "invalid_config",
                "body",
            ),
            ("DELETE", "/xyz", None, 400, "invalid_config", "ext_address"),
            ("DELETE", f"/{OTHER_ADDRESS}", None, 404, "unknown_ban", None),
        ],
        ids=[
            "ext_address-too-short",
            "ext_address-not-hex",
            "release-not-boolean",
            "router_id-above-62",
            "router_id-not-integer",
            "body-not-an-object",
            "body-over-128-bytes",
            "ext_address-escaped-zero",
            "delete-bad-address",
            "delete-unknown-address",
        ],
    )
    def test_a_bad_request_is_refused_with_the_code_and_the_field(
        self, ban_rig, method, path, body, status, error, field
    ):
        # Check 6: the error replies of spec section 5; none of them stores an entry.
        url = f"{ban_rig.url}/device/thread/router_bans{path}"
        reply = requests.request(method, url, json=body, timeout=10)
        assert reply.status_code == status, reply.text
        assert reply.json()["error"] == error
        if field:
            assert reply.json()["field"] == field
        assert get_bans(ban_rig.url)["bans"] == []

    @pytest.mark.parametrize(
        "with_release", [False, True], ids=["plain", "with-release-and-own-router_id"]
    )
    def test_the_boards_own_address_is_refused_as_the_address(
        self, ban_rig, with_release
    ):
        # Check 6: this board's own address answers 400 with field ext_address, also when release names its own
        # router ID too (the address is checked first).
        own_address, own_id = board_node(ban_rig.url)
        body = {"ext_address": own_address}
        if with_release:
            body.update(release=True, router_id=own_id)
        reply = post_ban(ban_rig.url, body)
        assert reply.status_code == 400, reply.text
        assert reply.json()["error"] == "invalid_config"
        assert reply.json()["field"] == "ext_address"
        assert get_bans(ban_rig.url)["bans"] == []

    def test_the_boards_own_router_id_with_release_is_refused_as_the_router_id(
        self, ban_rig
    ):
        # Check 6: release with this board's own router ID answers 400 with field router_id; nothing is stored.
        _, own_id = board_node(ban_rig.url)
        reply = post_ban(
            ban_rig.url,
            {"ext_address": OTHER_ADDRESS, "release": True, "router_id": own_id},
        )
        assert reply.status_code == 400, reply.text
        assert reply.json()["error"] == "invalid_config"
        assert reply.json()["field"] == "router_id"
        assert get_bans(ban_rig.url)["bans"] == []

    def test_a_mixed_case_address_is_accepted_and_listed_in_lower_case(self, ban_rig):
        # Check 6: the address is accepted in either case and listed in lower case.
        reply = post_ban(ban_rig.url, {"ext_address": MIXED_CASE_ADDRESS})
        assert reply.status_code == 201, reply.text
        assert entry(reply.json(), MIXED_CASE_ADDRESS.lower()) is not None
        assert [ban["ext_address"] for ban in get_bans(ban_rig.url)["bans"]] == [
            MIXED_CASE_ADDRESS.lower()
        ]

    def test_a_seventeenth_entry_is_refused_as_list_full(self, ban_rig):
        # Check 6: 16 entries fit; the 17th answers 409 list_full and is not stored. The fixture empties the list.
        assert get_bans(ban_rig.url)["bans"] == []
        addresses = [f"feedface0000{i:04x}" for i in range(CAPACITY + 1)]
        for address in addresses[:CAPACITY]:
            reply = post_ban(ban_rig.url, {"ext_address": address})
            assert reply.status_code == 201, reply.text
        full = post_ban(ban_rig.url, {"ext_address": addresses[CAPACITY]})
        assert full.status_code == 409, full.text
        assert full.json()["error"] == "list_full"
        listed = [ban["ext_address"] for ban in get_bans(ban_rig.url)["bans"]]
        assert listed == addresses[:CAPACITY]
