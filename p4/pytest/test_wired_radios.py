"""Wired UART radios: POST /device/channels, GET /device/pins, PUT and DELETE of a `uart-N` channel. Hardware-gated:
written with Task 7 of the wired UART radios plan as the contract (its BDD skeleton, `radio_mux (owner task; target
tests)` and `HTTP (target)`), run in the batched on-board pass, never inside a task.

Rig: the board alone, nothing wired to the header pins the tests pick. They are read from GET /device/pins (usable
and not used), never hard-coded. Every test deletes the wired radios it added (mode off, then DELETE), also when it
fails. A board that already has a wired radio makes these tests skip: they must not touch it.

Tests that need a real radio module are marked `wired_module` and skip unless WIRED_RADIO_TX and WIRED_RADIO_RX (GPIO
numbers of the board's header pins the module is wired to; WIRED_RADIO_RESET optional) are set.
"""

import os
import re
import socket
import threading
import time

import pytest
import requests
from conftest import BOOT_TIMEOUT_S, GOT_IP, wait_reachable
from test_channels import (
    MAX_BODY,
    STATUS_TIMEOUT_S,
    get_channel,
    get_channels,
    get_status,
    put_channel,
    set_mode,
    wait_mode,
)

# RADIO_MUX_UART_NO_ANSWER_REASON (radio_mux_core.h): what a wired radio that never answered shows.
NO_ANSWER_REASON = (
    "no answer: check board TX goes to radio RX and RX to TX, and the baud"
)
LABEL_MAX = 47  # RADIO_MUX_LABEL_MAX - 1
DETECT_TIMEOUT_S = 60
SETTLE_S = 60
QUIET_WINDOW_S = 12
STATUS_ANSWER_MAX_S = 3
PROXY_TEST_PORT = 6711  # away from the C6's default 6638
PARALLEL_TIMEOUT_S = 30
GPIO_MAX = 54
NEEDED_PINS = 6  # two radios (tx, rx each) and two more for RTS/CTS or reset


# --- helpers -----------------------------------------------------------------------------------------------------


@pytest.fixture
def base_url(board_ip):
    return f"http://{board_ip}"


def post_channel(base_url, body):
    return requests.post(f"{base_url}/device/channels", json=body, timeout=30)


def delete_channel(base_url, channel_id):
    return requests.delete(f"{base_url}/device/channels/{channel_id}", timeout=30)


def get_pins(base_url):
    reply = requests.get(f"{base_url}/device/pins", timeout=10)
    assert reply.status_code == 200, reply.text
    return reply.json()


def pin_entry(base_url, gpio):
    for entry in get_pins(base_url)["pins"]:
        if entry["gpio"] == gpio:
            return entry
    pytest.fail(f"GPIO {gpio} is not in the pins table")


def wired_channels(base_url):
    return [c for c in get_channels(base_url)["channels"] if c["kind"] == "uart"]


def pins_body(tx, rx, **extra):
    return {"tx": tx, "rx": rx, **extra}


def wait_detected(base_url, channel_id, timeout=DETECT_TIMEOUT_S):
    """Poll until the wired radio left `starting` (the firmware detection ended); return the channel."""
    deadline = time.monotonic() + timeout
    channel = get_channel(base_url, channel_id)
    while channel["state"] == "starting" and time.monotonic() < deadline:
        time.sleep(1)
        channel = get_channel(base_url, channel_id)
    assert channel["state"] != "starting", f"{channel_id} never finished detection"
    return channel


def assert_refused(reply, status, code, detail_part=None):
    assert reply.status_code == status, reply.text
    body = reply.json()
    assert body["error"] == code, body
    if detail_part is not None:
        assert detail_part in body["detail"], body


def set_off_and_delete(base_url, channel_id):
    """Best-effort cleanup of one wired radio: mode off, wait until it is stored, DELETE (retried while 409)."""
    try:
        if get_channel_or_none(base_url, channel_id) is None:
            return
        put_channel(base_url, {"mode": "off"}, channel_id)
        deadline = time.monotonic() + SETTLE_S
        while time.monotonic() < deadline:
            channel = get_channel_or_none(base_url, channel_id)
            if channel is None or channel["stored_mode"] == "off":
                break
            time.sleep(1)
        deadline = time.monotonic() + SETTLE_S
        while time.monotonic() < deadline:
            reply = delete_channel(base_url, channel_id)
            if reply.status_code in (204, 404):
                return
            time.sleep(1)
    except requests.RequestException:
        pass


def get_channel_or_none(base_url, channel_id):
    for channel in get_channels(base_url)["channels"]:
        if channel["id"] == channel_id:
            return channel
    return None


# --- fixtures ----------------------------------------------------------------------------------------------------


@pytest.fixture
def gpios(base_url):
    """Header GPIOs of this board that are usable and not used by any radio (read from GET /device/pins)."""
    table = get_pins(base_url)
    if not table["mapped"]:
        pytest.skip("this board has no mapped header")
    # Never 4, 5 or 22 (the maintenance jumper's pins, ruling R21): the board may have the jumper wires fitted, and with
    # the setting off at the start they would otherwise be free. The jumper tests pick 4 as rx and 5 as tx themselves.
    free = [
        p["gpio"]
        for p in table["pins"]
        if p["usable"] and p["used_by"] is None and p["gpio"] not in JUMPER_GPIOS
    ]
    if len(free) < NEEDED_PINS:
        pytest.skip(f"fewer than {NEEDED_PINS} free usable header pins: {free}")
    return free


@pytest.fixture
def wired(base_url, gpios):
    """add(label, tx, rx, **extra): POST a wired radio; return the reply. Every radio a test added is switched off and
    deleted afterwards, also when the test failed. Skips when the board already has a wired radio."""
    if wired_channels(base_url):
        pytest.skip("the board already has a wired radio; these tests do not touch it")
    added = []

    def add(label, tx, rx, **extra):
        body = {"kind": "uart", "label": label, "pins": pins_body(tx, rx), **extra}
        reply = post_channel(add.target["url"], body)
        if reply.status_code == 201:
            added.append(reply.json()["id"])
        return reply

    add.target = {
        "url": base_url
    }  # a test that reboots the board points this at its new address
    yield add
    sweep_wired_radios(add.target, added)


def sweep_wired_radios(target, added):
    """Teardown: switch off and delete every wired radio, reaching the board at its current address. A connection
    error (the board may be rebooting) is retried for SETTLE_S; a radio still stored then fails the test loudly."""
    deadline = time.monotonic() + SETTLE_S
    left = list(added)
    while True:
        try:
            for channel_id in added:
                set_off_and_delete(target["url"], channel_id)
            left = [
                c["id"] for c in wired_channels(target["url"])
            ]  # also a radio whose reply was lost
            for channel_id in left:
                set_off_and_delete(target["url"], channel_id)
            left = [c["id"] for c in wired_channels(target["url"])]
            if not left:
                return
        except requests.RequestException:
            pass
        if time.monotonic() > deadline:
            pytest.fail(f"wired radio(s) left stored on the board: {left or added}")
        time.sleep(2)


@pytest.fixture
def module_pins():
    """(tx, rx, reset or None) of the real radio module; skips unless WIRED_RADIO_TX and WIRED_RADIO_RX are set."""
    tx, rx = os.environ.get("WIRED_RADIO_TX"), os.environ.get("WIRED_RADIO_RX")
    if not tx or not rx:
        pytest.skip("no radio module wired: set WIRED_RADIO_TX and WIRED_RADIO_RX")
    reset = os.environ.get("WIRED_RADIO_RESET")
    return int(tx), int(rx), int(reset) if reset else None


@pytest.fixture
def c6_back(base_url):
    """After a test that moved Thread onto a wired radio: Thread runs on the built-in C6 again."""
    yield
    if get_channel(base_url)["stored_mode"] != "otbr":
        set_mode(base_url, "otbr")
    wait_mode(base_url, "BR_RUNNING")


# --- radio_mux_uart_add --------------------------------------------------------------------------------------------


def test_add_valid_creates_the_radio_stored_off(base_url, wired, gpios):
    # Valid label and pins: 201, uart-1 on UART 2, stored in mode off, starting; pins echoed; not a USB channel.
    reply = wired("t7 one", gpios[0], gpios[1])
    assert reply.status_code == 201, reply.text
    channel = reply.json()
    assert channel["id"] == "uart-1"
    assert channel["kind"] == "uart"
    assert channel["usb"] is None
    assert channel["label"] == "t7 one"
    assert channel["uart"]["port"] == 2
    pins = channel["uart"]["pins"]
    assert (pins["tx"], pins["rx"]) == (gpios[0], gpios[1])
    assert (pins["rts"], pins["cts"], pins["reset"]) == (None, None, None)
    assert channel["state"] == "starting"
    assert channel["stored_mode"] == "off"
    assert get_channel(base_url, "uart-1")["stored_mode"] == "off"


def test_add_lowest_free_index_is_reused(base_url, wired, gpios):
    # Two radios, the first deleted, a new one: it takes the freed uart-1 (lowest free index), port 2.
    assert wired("a", gpios[0], gpios[1]).status_code == 201
    assert wired("b", gpios[2], gpios[3]).json()["id"] == "uart-2"
    wait_detected(base_url, "uart-1")
    assert delete_channel(base_url, "uart-1").status_code == 204
    again = wired("c", gpios[0], gpios[1])
    assert again.status_code == 201, again.text
    assert again.json()["id"] == "uart-1"
    assert again.json()["uart"]["port"] == 2


def test_add_runs_detection_and_leaves_starting(base_url, wired, gpios):
    # Valid label and pins: the UART opens and firmware detection runs; the radio leaves `starting` by itself.
    assert wired("t7 one", gpios[0], gpios[1]).status_code == 201
    channel = wait_detected(base_url, "uart-1")
    assert channel["state"] != "starting"


def test_add_pin_unavailable_stores_nothing(base_url, wired, gpios):
    # A pin the board's header does not offer: 409 pin_unavailable, nothing stored.
    table = get_pins(base_url)["pins"]
    listed = {p["gpio"] for p in table}
    unusable = [p["gpio"] for p in table if not p["usable"]]
    outside = [g for g in range(GPIO_MAX + 1) if g not in listed]
    bad = (unusable or outside or [None])[0]
    if bad is None:
        pytest.skip("every GPIO is a usable header pin on this board")
    reply = wired("t7 bad", bad, gpios[1])
    assert_refused(reply, 409, "pin_unavailable")
    assert wired_channels(base_url) == []


def test_add_pin_taken_stores_nothing(base_url, wired, gpios):
    # A pin the other wired radio uses: 409 pin_taken; the second radio is not stored.
    assert wired("a", gpios[0], gpios[1]).status_code == 201
    reply = wired("b", gpios[0], gpios[2])
    assert_refused(reply, 409, "pin_taken")
    assert [c["id"] for c in wired_channels(base_url)] == ["uart-1"]


def test_add_both_indexes_used_refuses_a_third(base_url, wired, gpios):
    # Both wired indexes used: 409 no_free_port; the two radios stay.
    assert wired("a", gpios[0], gpios[1]).status_code == 201
    assert wired("b", gpios[2], gpios[3]).status_code == 201
    reply = wired("c", gpios[4], gpios[5])
    assert_refused(reply, 409, "no_free_port")
    assert len(wired_channels(base_url)) == 2


@pytest.mark.parametrize(
    ("changes", "field"),
    [
        ({"label": ""}, "label"),
        ({"label": "x" * (LABEL_MAX + 1)}, "label"),
        ({"baud": 9600}, "baud"),
        ({"flow_control": True}, None),
    ],
    ids=["empty_label", "long_label", "bad_baud", "flow_without_rts_cts"],
)
def test_add_bad_values_are_refused(base_url, wired, gpios, changes, field):
    # Empty or too long label, bad baud, flow on without RTS/CTS: 400 bad_value, nothing stored.
    body = {
        "kind": "uart",
        "label": "t7 bad",
        "pins": pins_body(gpios[0], gpios[1]),
        **changes,
    }
    reply = post_channel(base_url, body)
    assert_refused(reply, 400, "bad_value", field)
    assert wired_channels(base_url) == []


@pytest.mark.parametrize(
    ("pins", "name"),
    [
        ({"rx": 0}, "missing_tx"),
        ({"tx": 0}, "missing_rx"),
        ({"tx": 0, "rx": 0}, "same_gpio_twice"),
        ({"tx": 0, "rx": 1, "rts": 2}, "half_rts_cts"),
    ],
)
def test_add_mux_bad_values_are_refused(base_url, wired, gpios, pins, name):
    # A missing tx/rx, a GPIO used twice, half of RTS/CTS (the mux refuses): 400 bad_value, nothing stored.
    real = {
        key: gpios[value] for key, value in pins.items()
    }  # the small numbers index the free pins
    reply = post_channel(base_url, {"kind": "uart", "label": "t7 bad", "pins": real})
    assert_refused(reply, 400, "bad_value")
    assert wired_channels(base_url) == []


# --- HTTP: POST /device/channels -----------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("body", "field"),
    [
        ({"label": "t7", "pins": {"tx": 1, "rx": 2}}, "kind"),
        ({"kind": "usb", "label": "t7", "pins": {"tx": 1, "rx": 2}}, "kind"),
        ({"kind": "uart", "pins": {"tx": 1, "rx": 2}}, "label"),
        ({"kind": "uart", "label": "t7"}, "pins"),
        ({"kind": "uart", "label": "t7", "pins": 5}, "pins"),
        ({"kind": "uart", "label": "t7", "pins": {"tx": 4.5, "rx": 2}}, "pins.tx"),
        ({"kind": "uart", "label": "t7", "pins": {"tx": 1, "rx": 55}}, "pins.rx"),
        ({"kind": "uart", "label": "t7", "pins": {"tx": 1, "rx": "2"}}, "pins.rx"),
        (
            {"kind": "uart", "label": "t7", "pins": {"tx": 1, "rx": 2, "rtss": 3}},
            "pins.rtss",
        ),
        (
            {"kind": "uart", "label": "t7", "pins": {"tx": 1, "rx": 2}, "baud": "fast"},
            "baud",
        ),
        (
            {
                "kind": "uart",
                "label": "t7",
                "pins": {"tx": 1, "rx": 2},
                "flow_control": "yes",
            },
            "flow_control",
        ),
    ],
)
def test_post_bad_body_names_the_field(base_url, wired, body, field):
    # A body the parser refuses: 400 bad_value with the field in the detail (an unknown key inside pins: "pins.<key>").
    reply = post_channel(base_url, body)
    assert_refused(reply, 400, "bad_value", field)
    assert wired_channels(base_url) == []


def test_post_unknown_top_level_keys_are_ignored(base_url, wired, gpios):
    # An unknown key next to the known ones: ignored, the radio is added.
    body = {
        "kind": "uart",
        "label": "t7 extra",
        "pins": pins_body(gpios[0], gpios[1]),
        "colour": "red",
    }
    reply = post_channel(base_url, body)
    assert reply.status_code == 201, reply.text
    assert reply.json()["id"] == "uart-1"


def test_post_not_json_is_a_bad_body(base_url, wired):
    # A body that is not a JSON object: 400 bad_value naming the body.
    reply = requests.post(
        f"{base_url}/device/channels",
        data=b"[1, 2]",
        headers={"Content-Type": "application/json"},
        timeout=10,
    )
    assert_refused(reply, 400, "bad_value", "body")


def test_post_without_content_length_is_refused(board_ip, wired):
    # No Content-Length: 400 length_required (not 411), nothing stored.
    request = (
        f"POST /device/channels HTTP/1.1\r\nHost: {board_ip}\r\nConnection: close\r\n\r\n"
    ).encode()
    # The server answers at once but may keep the socket open despite "Connection: close" (PUT /device/console does
    # the same): read the head and its Content-Length body instead of waiting for the close.
    with socket.create_connection((board_ip, 80), timeout=10) as sock:
        sock.sendall(request)
        sock.settimeout(10)
        raw = b""
        while b"\r\n\r\n" not in raw:
            chunk = sock.recv(4096)
            if not chunk:
                break
            raw += chunk
        head, _, body = raw.partition(b"\r\n\r\n")
        length = re.search(rb"(?im)^content-length:\s*(\d+)", head)
        while length and len(body) < int(length.group(1)):
            chunk = sock.recv(4096)
            if not chunk:
                break
            body += chunk
    assert head.startswith(b"HTTP/1.1 400"), raw
    assert b"length_required" in body, raw


def test_post_body_over_the_limit_is_refused(base_url, wired, gpios):
    # A body over 512 bytes: 413 payload_too_large, nothing stored.
    body = {
        "kind": "uart",
        "label": "t7",
        "pins": pins_body(gpios[0], gpios[1]),
        "pad": "x" * MAX_BODY,
    }
    reply = post_channel(base_url, body)
    assert_refused(reply, 413, "payload_too_large")
    assert wired_channels(base_url) == []


def test_parallel_adds_get_distinct_ids(base_url, wired, gpios):
    # Two POSTs at once: both 201, ids uart-1 and uart-2 on UART 2 and 3, never the same id or UART twice.
    barrier = threading.Barrier(2)
    replies = {}

    def run(name, tx, rx):
        barrier.wait(timeout=PARALLEL_TIMEOUT_S)
        replies[name] = post_channel(
            base_url, {"kind": "uart", "label": name, "pins": pins_body(tx, rx)}
        )

    threads = [
        threading.Thread(target=run, args=("p1", gpios[0], gpios[1])),
        threading.Thread(target=run, args=("p2", gpios[2], gpios[3])),
    ]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=PARALLEL_TIMEOUT_S * 2)
    assert {r.status_code for r in replies.values()} == {201}, [
        r.text for r in replies.values()
    ]
    channels = [r.json() for r in replies.values()]
    assert {c["id"] for c in channels} == {"uart-1", "uart-2"}
    assert {c["uart"]["port"] for c in channels} == {2, 3}


# --- radio_mux_get_snapshot ----------------------------------------------------------------------------------------


def test_snapshot_of_a_wired_radio_without_flow_or_reset(base_url, wired, gpios):
    # A wired radio with only TX/RX: kind uart, uart pins, no hw_reset, no flow_control, no firmware_update; usb null;
    # the top-level uart_max is 2.
    assert wired("t7 one", gpios[0], gpios[1]).status_code == 201
    listing = get_channels(base_url)
    channel = get_channel(base_url, "uart-1")
    assert channel["kind"] == "uart"
    assert channel["uart"]["pins"] == {
        "tx": gpios[0],
        "rx": gpios[1],
        "rts": None,
        "cts": None,
        "reset": None,
    }
    assert channel["caps"] == {
        "firmware_update": False,
        "hw_reset": False,
        "flow_control": False,
    }
    assert channel["usb"] is None
    assert listing["uart_max"] == 2
    assert get_channel(base_url)["uart"] is None  # the built-in C6 has no uart object


def test_snapshot_flow_control_follows_rts_cts(base_url, wired, gpios):
    # RTS and CTS wired: caps.flow_control true; the pins are listed.
    body = {
        "kind": "uart",
        "label": "t7 flow",
        "pins": pins_body(gpios[0], gpios[1], rts=gpios[4], cts=gpios[5]),
    }
    reply = post_channel(base_url, body)
    assert reply.status_code == 201, reply.text
    channel = reply.json()
    try:
        assert channel["caps"]["flow_control"] is True
        assert channel["caps"]["hw_reset"] is False
        assert channel["uart"]["pins"]["rts"] == gpios[4]
        assert channel["uart"]["pins"]["cts"] == gpios[5]
    finally:
        set_off_and_delete(base_url, channel["id"])


def test_snapshot_hw_reset_follows_the_reset_pin(base_url, wired, gpios):
    # A reset pin wired: caps.hw_reset true; flow_control stays false.
    body = {
        "kind": "uart",
        "label": "t7 reset",
        "pins": pins_body(gpios[0], gpios[1], reset=gpios[4]),
    }
    reply = post_channel(base_url, body)
    assert reply.status_code == 201, reply.text
    channel = reply.json()
    try:
        assert channel["caps"]["hw_reset"] is True
        assert channel["caps"]["flow_control"] is False
        assert channel["uart"]["pins"]["reset"] == gpios[4]
    finally:
        set_off_and_delete(base_url, channel["id"])


# --- nothing wired -------------------------------------------------------------------------------------------------


def test_unwired_radio_stays_idle(base_url, wired, gpios):
    # Nothing wired (or TX/RX swapped): firmware unknown, the reason hints at the TX/RX crossing, the counters' resets
    # do not grow, the board does not fault the radio, and /device/status keeps answering at its usual time.
    assert wired("t7 one", gpios[0], gpios[1]).status_code == 201
    channel = wait_detected(base_url, "uart-1")
    assert channel["state"] != "fault"
    assert channel["error"] == NO_ANSWER_REASON
    assert "TX goes to radio RX" in channel["error"]
    assert channel["firmware"] is None or channel["firmware"]["type"] == "unknown"
    resets_before = channel["counters"]["resets"]
    time.sleep(QUIET_WINDOW_S)
    started = time.monotonic()
    status = get_status(base_url)
    assert time.monotonic() - started < STATUS_ANSWER_MAX_S
    assert status["mode"] == "BR_RUNNING"
    later = get_channel(base_url, "uart-1")
    assert later["counters"]["resets"] == resets_before
    assert later["state"] != "fault"
    assert later["error"] == NO_ANSWER_REASON


# The radio mux's log line for a wired radio whose TX FIFO did not drain before a line change (uart_transport_line).
TX_DRAIN_LOG = re.compile(
    rb"radio_mux: (uart-\d): TX did not drain at \d+ baud: ESP_ERR_TIMEOUT"
)


def test_flow_control_with_cts_not_clear_closes_instead_of_changing_the_line(
    base_url, wired, gpios, dut
):
    # Flow control on, RTS and CTS on free pins with nothing wired: CTS reads not clear (pulled up), so the detection's
    # probe stays in the TX FIFO. At the detection's first baud change the FIFO does not drain: the line is not changed
    # (its bytes would leave at the new baud), the UART closes with "TX did not drain" (logged), the detection ends,
    # and the board does not reboot. The reopen at the radio's own line settings that follows the detection clears
    # that fault, so the log is where it shows.
    mark = uptime_mark(base_url)
    body = {
        "kind": "uart",
        "label": "t7 cts held",
        "pins": pins_body(gpios[0], gpios[1], rts=gpios[4], cts=gpios[5]),
        "flow_control": True,
    }
    reply = post_channel(base_url, body)
    assert reply.status_code == 201, reply.text
    channel_id = reply.json()["id"]
    try:
        match = dut.expect(TX_DRAIN_LOG, timeout=DETECT_TIMEOUT_S)
        assert match.group(1).decode() == channel_id
        wait_detected(base_url, channel_id)
        assert_no_reboot_since(base_url, mark)
    finally:
        set_off_and_delete(base_url, channel_id)


# --- radio_mux_set (wired radio) -----------------------------------------------------------------------------------


def test_set_pins_while_off_rewires_and_detects_again(base_url, wired, gpios):
    # Pins while the stored mode is off: 200 with the channel on the new pins, the old pins free, the new ones used,
    # detection runs again (starting).
    assert wired("t7 one", gpios[0], gpios[1]).status_code == 201
    wait_detected(base_url, "uart-1")
    reply = put_channel(base_url, {"pins": pins_body(gpios[2], gpios[3])}, "uart-1")
    assert reply.status_code == 200, reply.text
    channel = reply.json()
    assert (channel["uart"]["pins"]["tx"], channel["uart"]["pins"]["rx"]) == (
        gpios[2],
        gpios[3],
    )
    assert channel["state"] == "starting"
    assert pin_entry(base_url, gpios[0])["used_by"] is None
    assert pin_entry(base_url, gpios[2])["used_by"] == "uart-1"
    wait_detected(base_url, "uart-1")


def test_set_identical_pins_is_no_change(base_url, wired, gpios):
    # The same pins again: 200 with the channel, no detection run again (it stays out of `starting`).
    assert wired("t7 one", gpios[0], gpios[1]).status_code == 201
    before = wait_detected(base_url, "uart-1")
    reply = put_channel(base_url, {"pins": pins_body(gpios[0], gpios[1])}, "uart-1")
    assert reply.status_code == 200, reply.text
    assert reply.json()["state"] != "starting"
    assert reply.json()["uart"] == before["uart"]
    time.sleep(2)
    assert get_channel(base_url, "uart-1")["state"] != "starting"


def test_set_pins_while_not_off_is_in_use(base_url, wired, gpios):
    # Pins while the stored mode is not off: 409 in_use, nothing changes. (rcp-proxy on its own port is the mode.)
    assert wired("t7 one", gpios[0], gpios[1]).status_code == 201
    wait_detected(base_url, "uart-1")
    assert (
        put_channel(
            base_url, {"rcp_proxy": {"port": PROXY_TEST_PORT}}, "uart-1"
        ).status_code
        == 200
    )
    set_mode(base_url, "rcp-proxy", "uart-1")
    reply = put_channel(base_url, {"pins": pins_body(gpios[2], gpios[3])}, "uart-1")
    assert_refused(reply, 409, "in_use")
    channel = get_channel(base_url, "uart-1")
    assert channel["uart"]["pins"]["tx"] == gpios[0]
    assert channel["stored_mode"] == "rcp-proxy"
    assert pin_entry(base_url, gpios[2])["used_by"] is None


def test_set_pins_refused_by_the_header_is_unchanged(base_url, wired, gpios):
    # New pins that another wired radio uses: 409 pin_taken, the radio stays on its pins.
    assert wired("a", gpios[0], gpios[1]).status_code == 201
    assert wired("b", gpios[2], gpios[3]).status_code == 201
    wait_detected(base_url, "uart-1")
    reply = put_channel(base_url, {"pins": pins_body(gpios[2], gpios[4])}, "uart-1")
    assert_refused(reply, 409, "pin_taken")
    assert get_channel(base_url, "uart-1")["uart"]["pins"]["tx"] == gpios[0]


def test_set_label_is_stored_and_shown(base_url, wired, gpios):
    # A label alone: 200 with the new label; GET shows it; the pins stay.
    assert wired("t7 one", gpios[0], gpios[1]).status_code == 201
    reply = put_channel(base_url, {"label": "t7 renamed"}, "uart-1")
    assert reply.status_code == 200, reply.text
    assert reply.json()["label"] == "t7 renamed"
    channel = get_channel(base_url, "uart-1")
    assert channel["label"] == "t7 renamed"
    assert channel["uart"]["pins"]["tx"] == gpios[0]


@pytest.mark.parametrize("change", ["label", "pins"])
def test_set_label_or_pins_with_a_thread_move_goes_alone(
    base_url, wired, gpios, change
):
    # A label or new pins together with an otbr change: 400 bad_value naming them (a Thread start or move goes alone),
    # before the mux's firmware check (a mode-only PUT on this undetected radio is 409 incompatible); nothing changes.
    assert wired("t7 one", gpios[0], gpios[1]).status_code == 201
    extra = (
        {"label": "t7 renamed"}
        if change == "label"
        else {"pins": pins_body(gpios[2], gpios[3])}
    )
    reply = put_channel(base_url, {"mode": "otbr", **extra}, "uart-1")
    assert_refused(reply, 400, "bad_value", "the label or new pins")
    channel = get_channel(base_url, "uart-1")
    assert channel["label"] == "t7 one"
    assert channel["uart"]["pins"]["tx"] == gpios[0]
    assert channel["stored_mode"] == "off"


@pytest.mark.parametrize("mode", ["otbr", "ziggurat"])
def test_set_thread_or_zigbee_on_an_undetected_radio_is_incompatible(
    base_url, wired, gpios, mode
):
    # otbr or ziggurat on a wired radio whose firmware was not detected: 409 incompatible; it stays off.
    available = get_channels(base_url).get("available_modes")
    if available is not None and mode not in available:
        pytest.skip(f"{mode} is not offered by this build")
    assert wired("t7 one", gpios[0], gpios[1]).status_code == 201
    wait_detected(base_url, "uart-1")
    reply = put_channel(base_url, {"mode": mode}, "uart-1")
    assert_refused(reply, 409, "incompatible")
    assert get_channel(base_url, "uart-1")["stored_mode"] == "off"


def test_set_rcp_proxy_attaches_the_radio(base_url, wired, gpios):
    # rcp-proxy on a wired radio (raw bytes, no detection needed): 200, stored, running.
    assert wired("t7 one", gpios[0], gpios[1]).status_code == 201
    wait_detected(base_url, "uart-1")
    put_channel(base_url, {"rcp_proxy": {"port": PROXY_TEST_PORT}}, "uart-1")
    set_mode(base_url, "rcp-proxy", "uart-1")
    channel = get_channel(base_url, "uart-1")
    assert channel["stored_mode"] == "rcp-proxy"
    assert channel["mode"] == "rcp-proxy"
    assert channel["state"] == "running"


def test_set_label_on_a_non_wired_channel_is_bad_value(base_url):
    # label on the built-in C6 (a USB channel is refused the same way): 400 bad_value, the label is unchanged.
    before = get_channel(base_url)["label"]
    reply = put_channel(base_url, {"label": "t7 renamed"})
    assert_refused(reply, 400, "bad_value")
    assert get_channel(base_url)["label"] == before


def test_set_pins_on_a_non_wired_channel_is_bad_value(base_url):
    # pins on the built-in C6: 400 bad_value.
    reply = put_channel(base_url, {"pins": {"tx": 1, "rx": 2}})
    assert_refused(reply, 400, "bad_value")


def test_set_unknown_pins_key_is_bad_value(base_url, wired, gpios):
    # An unknown key inside pins: 400 bad_value "pins.<key>"; the radio stays on its pins.
    assert wired("t7 one", gpios[0], gpios[1]).status_code == 201
    reply = put_channel(
        base_url, {"pins": {"tx": gpios[2], "rx": gpios[3], "rtss": 1}}, "uart-1"
    )
    assert_refused(reply, 400, "bad_value", "pins.rtss")
    assert get_channel(base_url, "uart-1")["uart"]["pins"]["tx"] == gpios[0]


def test_set_mode_change_applies_while_usbip_owns_the_usb_port(base_url, wired, gpios):
    # Any mode change while USB/IP owns the USB port applies on a wired radio (never usb_external).
    reply = requests.get(f"{base_url}/device/usbip", timeout=10)
    if reply.status_code != 200 or not reply.json().get("enabled"):
        pytest.skip(
            "USB/IP is off: switching it on takes a reboot, left to the usbip tests"
        )
    assert wired("t7 one", gpios[0], gpios[1]).status_code == 201
    wait_detected(base_url, "uart-1")
    put_channel(base_url, {"rcp_proxy": {"port": PROXY_TEST_PORT}}, "uart-1")
    reply = put_channel(base_url, {"mode": "rcp-proxy"}, "uart-1")
    assert reply.status_code in (200, 202), reply.text
    assert "usb_external" not in reply.text


# --- radio_mux_forget (wired radio) / DELETE -----------------------------------------------------------------------


def test_forget_while_off_deletes_and_releases_the_pins(base_url, wired, gpios):
    # DELETE of a wired radio stored off: 204, gone from the list, its pins free again.
    assert wired("t7 one", gpios[0], gpios[1]).status_code == 201
    wait_detected(base_url, "uart-1")
    assert delete_channel(base_url, "uart-1").status_code == 204
    assert get_channel_or_none(base_url, "uart-1") is None
    assert pin_entry(base_url, gpios[0])["used_by"] is None
    assert pin_entry(base_url, gpios[1])["used_by"] is None


def test_forget_while_not_off_is_in_use(base_url, wired, gpios):
    # DELETE while the stored mode is not off: 409 in_use; the radio stays.
    assert wired("t7 one", gpios[0], gpios[1]).status_code == 201
    wait_detected(base_url, "uart-1")
    put_channel(base_url, {"rcp_proxy": {"port": PROXY_TEST_PORT}}, "uart-1")
    set_mode(base_url, "rcp-proxy", "uart-1")
    assert_refused(delete_channel(base_url, "uart-1"), 409, "in_use")
    assert get_channel(base_url, "uart-1")["stored_mode"] == "rcp-proxy"


def test_forget_unknown_id_is_404(base_url):
    # DELETE of an id that does not exist: 404 unknown_channel.
    assert_refused(delete_channel(base_url, "uart-9"), 404, "unknown_channel")


@pytest.mark.wired_module
def test_leased_wired_radio_refuses_delete_and_rewire(
    base_url, wired, gpios, module_pins, c6_back
):
    # A Thread move onto a spinel module holds the radio (lease) while its stored mode is still off: DELETE is 409
    # in_use and PUT pins (other pins) is 409 busy. Skips when the move committed before or between the checks ran (the
    # pins PUT is then 409 in_use: otbr is stored).
    tx, rx, reset = module_pins
    body = {
        "kind": "uart",
        "label": "t7 module",
        "pins": pins_body(tx, rx, reset=reset),
    }
    reply = post_channel(base_url, body)
    assert reply.status_code == 201, reply.text
    channel_id = reply.json()["id"]
    try:
        channel = wait_detected(base_url, channel_id)
        if channel["firmware"] is None or channel["firmware"]["type"] != "spinel":
            pytest.skip(
                "the wired module does not run OpenThread RCP (spinel) firmware"
            )
        others = [g for g in gpios if g not in (tx, rx, reset)]
        moved = put_channel(base_url, {"mode": "otbr"}, channel_id)
        assert moved.status_code in (200, 202), moved.text
        if get_channel(base_url, channel_id)["stored_mode"] != "off":
            pytest.skip("the Thread move committed before the lease could be checked")
        assert_refused(delete_channel(base_url, channel_id), 409, "in_use")
        busy = put_channel(
            base_url, {"pins": pins_body(others[0], others[1])}, channel_id
        )
        if (
            busy.status_code == 409
            and busy.json()["error"] == "in_use"
            and get_channel(base_url, channel_id)["stored_mode"] == "otbr"
        ):
            pytest.skip("the Thread move committed between the lease checks")
        assert_refused(busy, 409, "busy")
        wait_mode(base_url, "BR_RUNNING")
    finally:
        set_off_and_delete(base_url, channel_id)


# --- GET /device/pins ------------------------------------------------------------------------------------------------


def test_pins_table_of_this_board(base_url):
    # GET /device/pins: 200 with this board's table: board id, mapped true, every entry with its keys.
    table = get_pins(base_url)
    update = requests.get(f"{base_url}/device/update", timeout=10)
    assert update.status_code == 200, update.text
    assert (
        table["board"] == update.json()["board_id"]
    )  # the id GET /device/update reports
    assert table["mapped"] is True
    assert table["pins"]
    for entry in table["pins"]:
        assert {"gpio", "header", "usable", "reason", "used_by"} <= set(entry)


def test_pins_used_by_follows_the_radio(base_url, wired, gpios):
    # A pin a wired radio uses names it in used_by; DELETE clears it again.
    assert wired("t7 one", gpios[0], gpios[1]).status_code == 201
    assert pin_entry(base_url, gpios[0])["used_by"] == "uart-1"
    assert pin_entry(base_url, gpios[1])["used_by"] == "uart-1"
    wait_detected(base_url, "uart-1")
    assert delete_channel(base_url, "uart-1").status_code == 204
    assert pin_entry(base_url, gpios[0])["used_by"] is None


# --- radio_mux_start --------------------------------------------------------------------------------------------------


def test_wired_radio_survives_reboot(base_url, wired, gpios, reboot, dut):
    # Stored wired radios are listed right after the built-in, opened and detected: after a reboot uart-1 is back with
    # its label and pins, stored off, listed right after builtin-c6, and finishes detection.
    assert wired("t7 one", gpios[0], gpios[1]).status_code == 201
    wait_detected(base_url, "uart-1")
    reboot()
    address = dut.expect(GOT_IP, timeout=BOOT_TIMEOUT_S).group(1).decode()
    wait_reachable(address)
    wired.target["url"] = (
        f"http://{address}"  # teardown reaches the board at its new address
    )
    after = get_channels(f"http://{address}")["channels"]
    ids = [c["id"] for c in after]
    assert ids.index("uart-1") == ids.index("builtin-c6") + 1
    channel = next(c for c in after if c["id"] == "uart-1")
    assert channel["label"] == "t7 one"
    assert channel["stored_mode"] == "off"
    assert (channel["uart"]["pins"]["tx"], channel["uart"]["pins"]["rx"]) == (
        gpios[0],
        gpios[1],
    )
    wait_detected(f"http://{address}", "uart-1")


# --- with a real module (WIRED_RADIO_TX, WIRED_RADIO_RX, optional WIRED_RADIO_RESET) ------------------------------------


@pytest.mark.wired_module
def test_module_detection_finds_firmware(base_url, wired, module_pins):
    # A module wired to the pins: detection ends with a known firmware type and no error reason.
    tx, rx, reset = module_pins
    body = {
        "kind": "uart",
        "label": "t7 module",
        "pins": pins_body(tx, rx, reset=reset),
    }
    reply = post_channel(base_url, body)
    assert reply.status_code == 201, reply.text
    try:
        channel = wait_detected(base_url, reply.json()["id"])
        assert channel["firmware"] is not None
        assert channel["firmware"]["type"] != "unknown"
        assert channel["error"] is None
    finally:
        set_off_and_delete(base_url, reply.json()["id"])


@pytest.mark.wired_module
def test_module_thread_moves_onto_the_radio_and_back(
    base_url, wired, module_pins, c6_back
):
    # With a spinel module (and its reset pin, when wired: the start pulses it): Thread moves onto the wired radio
    # (otbr_channel is its id, BR_RUNNING) and back onto the built-in C6.
    tx, rx, reset = module_pins
    body = {
        "kind": "uart",
        "label": "t7 module",
        "pins": pins_body(tx, rx, reset=reset),
    }
    reply = post_channel(base_url, body)
    assert reply.status_code == 201, reply.text
    channel_id = reply.json()["id"]
    try:
        channel = wait_detected(base_url, channel_id)
        if channel["firmware"] is None or channel["firmware"]["type"] != "spinel":
            pytest.skip(
                "the wired module does not run OpenThread RCP (spinel) firmware"
            )
        set_mode(base_url, "otbr", channel_id, timeout=STATUS_TIMEOUT_S * 2)
        status = wait_mode(base_url, "BR_RUNNING")
        assert status["otbr_channel"] == channel_id
        if reset is not None:
            assert get_channel(base_url, channel_id)["caps"]["hw_reset"] is True
        set_mode(base_url, "otbr", "builtin-c6", timeout=STATUS_TIMEOUT_S * 2)
        assert get_status(base_url)["otbr_channel"] == "builtin-c6"
    finally:
        set_off_and_delete(base_url, channel_id)


# --- the maintenance jumper setting (marker jumper_setting; spec 5.12, Task 12) --------------------------------------
#
# PIN SAFETY (ruling R21): the board under test may have the jumper wires fitted. A wired radio put on the jumper's pins
# here uses GPIO 4 only as `rx` and GPIO 5 only as `tx` (the jumper's own direction), never GPIO 22 in any role and
# never GPIO 4 as `tx`. No module is wired: nothing drives the pins (the radios only open their UARTs).
#
# Restarts: test_jumper_default_on, test_jumper_put_reply_and_bad_bodies and test_jumper_toggle_back_needs_no_restart
# need none; test_jumper_on_locks_radio_after_restart and test_locked_radio_rewire_and_mode need two each (off, then on
# with a radio on 4/5). Every test ends with the setting on and no wired radio, whatever fails (the `jumper_rig` fixture).

JUMPER_GPIOS = (4, 5, 22)
JUMPER_OFF_DETAIL = "the maintenance jumper is off in settings"
JUMPER_REASON = "maintenance jumper"
JUMPER_BODY_MAX = 512
NO_REBOOT_WAIT_S = 20
UPTIME_SLACK_S = 2  # integer seconds and request latency


def put_jumper(base_url, enabled):
    return requests.put(
        f"{base_url}/device/radio/jumper", json={"enabled": enabled}, timeout=10
    )


def jumper_status(base_url):
    return get_status(base_url)["jumper"]


def uptime_s(base_url):
    reply = requests.get(f"{base_url}/device/diag", timeout=10)
    assert reply.status_code == 200, reply.text
    return reply.json()["uptime_s"]


def uptime_mark(base_url):
    """(the board's uptime, the host's monotonic time) now: the start of a no-reboot check."""
    return uptime_s(base_url), time.monotonic()


def assert_no_reboot_since(base_url, mark):
    """The board's uptime grew by the host time since `mark` (less UPTIME_SLACK_S): a reboot in between shows even when
    the new uptime is above the first reading."""
    first_uptime, started = mark
    grown = uptime_s(base_url) - first_uptime
    elapsed = time.monotonic() - started
    assert grown >= elapsed - UPTIME_SLACK_S, (
        f"the board rebooted: uptime grew {grown} s in {elapsed:.1f} s"
    )


def channel_reason(channel):
    return f"{channel['error']} {channel['channel_reason']}"


def assert_jumper_pins(base_url, usable):
    for gpio in JUMPER_GPIOS:
        entry = pin_entry(base_url, gpio)
        assert entry["usable"] is usable, entry
        assert entry["reason"] == (None if usable else JUMPER_REASON), entry


def get_jumper_running(base_url):
    """Whether the jumper is on for this boot: the stored setting, flipped when a restart is pending."""
    state = jumper_status(base_url)
    return state["enabled"] != state["restart_required"]


class JumperRig:
    """The board across restarts: `url` is where it answers now."""

    def __init__(self, wired, dut, reboot):
        self.wired = wired
        self.dut = dut
        self.reboot = reboot

    @property
    def url(self):
        return self.wired.target["url"]

    def restart(self):
        """Hard-reset the board and wait until it answers, in mode BR_RUNNING, at its (possibly new) address."""
        self.reboot()
        address = self.dut.expect(GOT_IP, timeout=BOOT_TIMEOUT_S).group(1).decode()
        wait_reachable(address)
        self.wired.target["url"] = f"http://{address}"
        wait_mode(self.url, "BR_RUNNING")
        return self.url


@pytest.fixture
def jumper_rig(base_url, wired, dut, reboot):
    """A JumperRig. Teardown: delete the wired radios, then put the setting back on (a restart when the running state is
    off), so the board ends as it started. Skips with the `wired` fixture's reasons."""
    rig = JumperRig(wired, dut, reboot)
    yield rig
    restore_failure = None
    try:
        restore_jumper_on(rig)
    except (
        Exception,  # noqa: BLE001
        pytest.fail.Exception,
    ) as error:  # a restart failure is Failed or pexpect.TIMEOUT
        restore_failure = error
    try:
        sweep_wired_radios(wired.target, [])
    finally:
        if restore_failure is not None:
            pytest.fail(
                "THE BOARD'S MAINTENANCE JUMPER SETTING MAY BE LEFT OFF (or a restart failed): check "
                f"GET /device/status jumper and PUT /device/radio/jumper before the next run. Cause: {restore_failure!r}",
                pytrace=False,
            )


def restore_jumper_on(rig):
    """Put the setting back on, with a restart when the running state is off. Retried for SETTLE_S, then raises."""
    deadline = time.monotonic() + SETTLE_S
    while True:
        try:
            if not jumper_status(rig.url)["enabled"]:
                assert put_jumper(rig.url, True).status_code == 200
            if not get_jumper_running(rig.url):
                rig.restart()
            return
        except (requests.RequestException, AssertionError, pytest.fail.Exception):
            if time.monotonic() > deadline:
                raise
            time.sleep(2)


def jumper_off_and_restart(rig):
    """PUT the setting off, restart; the board runs with the jumper off. Returns the PUT reply's body."""
    reply = put_jumper(rig.url, False)
    assert reply.status_code == 200, reply.text
    body = reply.json()
    rig.restart()
    return body


@pytest.mark.jumper_setting
def test_jumper_default_on(base_url, jumper_rig):
    # The suite starts with the setting on (the key is absent after an update: decode is host-tested) and nothing
    # pending; the radio log is not refused with the off detail. POST /device/radio/recover is not sent here: with the
    # jumper fitted it would rewrite the C6's base image; it is checked with the jumper off.
    state = jumper_status(base_url)
    assert state["enabled"] is True
    assert state["restart_required"] is False
    reply = requests.get(f"{base_url}/device/radio/log", timeout=10)
    if reply.status_code == 412:
        assert reply.json()["error"] == "no_jumper"
        assert reply.json()["detail"] != JUMPER_OFF_DETAIL
    else:
        assert reply.status_code == 200, reply.text
    assert_jumper_pins(base_url, usable=False)


@pytest.mark.jumper_setting
def test_jumper_put_reply_and_bad_bodies(base_url, jumper_rig):
    # PUT off: 200 with restart_required true and nothing to disable; the status shows the stored value and the
    # pending restart; the pins stay reserved until the restart. PUT back on: restart_required false.
    reply = put_jumper(base_url, False)
    assert reply.status_code == 200, reply.text
    assert reply.json() == {"enabled": False, "restart_required": True, "disables": []}
    state = jumper_status(base_url)
    assert (state["enabled"], state["restart_required"]) == (False, True)
    assert_jumper_pins(base_url, usable=False)
    reply = put_jumper(base_url, True)
    assert reply.status_code == 200, reply.text
    assert reply.json() == {"enabled": True, "restart_required": False, "disables": []}
    # Bad bodies: 400 invalid_request, nothing stored.
    for bad in (
        b"{}",
        b'{"enabled": 1}',
        b'{"enabled": "true"}',
        b'{"enabled": true, "x": 1}',
        b"not json",
    ):
        reply = requests.put(
            f"{base_url}/device/radio/jumper",
            data=bad,
            headers={"Content-Type": "application/json"},
            timeout=10,
        )
        assert_refused(reply, 400, "invalid_request")
    assert jumper_status(base_url)["enabled"] is True
    # Over 512 bytes: 413 payload_too_large.
    reply = requests.put(
        f"{base_url}/device/radio/jumper",
        data=b'{"enabled": true, "pad": "' + b"x" * JUMPER_BODY_MAX + b'"}',
        headers={"Content-Type": "application/json"},
        timeout=10,
    )
    assert_refused(reply, 413, "payload_too_large")
    assert jumper_status(base_url)["enabled"] is True


@pytest.mark.jumper_setting
def test_jumper_toggle_back_needs_no_restart(base_url, jumper_rig, wired, gpios):
    # Off, then on again before any restart: restart_required false, the pins as before, a wired radio on the jumper's
    # RX pin (GPIO 4, as rx) is still refused 409 pin_unavailable with the jumper's reason, nothing is locked.
    assert put_jumper(base_url, False).json()["restart_required"] is True
    assert put_jumper(base_url, True).json()["restart_required"] is False
    state = jumper_status(base_url)
    assert (state["enabled"], state["restart_required"]) == (True, False)
    assert_jumper_pins(base_url, usable=False)
    reply = wired("jumper", gpios[0], 4)
    assert_refused(reply, 409, "pin_unavailable", JUMPER_REASON)
    assert wired_channels(base_url) == []
    assert not any(
        c["uart"]["locked"] for c in get_channels(base_url)["channels"] if c["uart"]
    )


def add_jumper_radios(wired, gpios):
    """uart-1 on GPIO 5 as tx, uart-2 on GPIO 4 as rx (R21), the other roles on free pins; both must be accepted."""
    first = wired("jumper tx", 5, gpios[0])
    assert first.status_code == 201, first.text
    second = wired("jumper rx", gpios[1], 4)
    assert second.status_code == 201, second.text


def lock_a_radio(rig, base_url, gpios):
    """Jumper off and restart; uart-1 (tx 5) with rcp-proxy stored and uart-2 (rx 4) added; the setting on again (the
    radios are listed in `disables`); restart. Returns the PUT-on reply's body. Two restarts."""
    jumper_off_and_restart(rig)
    url = rig.url
    add_jumper_radios(rig.wired, gpios)
    wait_detected(url, "uart-1")
    wait_detected(url, "uart-2")
    assert (
        put_channel(url, {"rcp_proxy": {"port": PROXY_TEST_PORT}}, "uart-1").status_code
        == 200
    )
    set_mode(url, "rcp-proxy", "uart-1")
    reply = put_jumper(url, True)
    assert reply.status_code == 200, reply.text
    rig.restart()
    return reply.json()


@pytest.mark.jumper_setting
def test_jumper_on_locks_radio_after_restart(base_url, jumper_rig, gpios):
    rig = jumper_rig
    c6_before = get_channel(base_url)
    # Off, with the old reserved pins until the restart; a radio on 4/5 is refused meanwhile.
    reply = put_jumper(base_url, False)
    assert reply.json() == {"enabled": False, "restart_required": True, "disables": []}
    assert_refused(
        rig.wired("early", 5, gpios[0]), 409, "pin_unavailable", JUMPER_REASON
    )
    rig.restart()
    url = rig.url
    # After a restart with the jumper off: pins usable, radios on 4/5 added and rewired, recover and log answer 412.
    state = jumper_status(url)
    assert (state["enabled"], state["restart_required"], state["present"]) == (
        False,
        False,
        False,
    )
    assert_jumper_pins(url, usable=True)
    add_jumper_radios(rig.wired, gpios)
    wait_detected(url, "uart-1")
    wait_detected(url, "uart-2")
    assert pin_entry(url, 5)["used_by"] == "uart-1"
    assert pin_entry(url, 4)["used_by"] == "uart-2"
    reply = put_channel(url, {"pins": pins_body(gpios[1], gpios[2])}, "uart-2")
    assert reply.status_code == 200, reply.text
    reply = put_channel(url, {"pins": pins_body(gpios[1], 4)}, "uart-2")
    assert reply.status_code == 200, reply.text
    for reply in (
        requests.post(f"{url}/device/radio/recover", timeout=30),
        requests.get(f"{url}/device/radio/log", timeout=10),
    ):
        assert_refused(reply, 412, "no_jumper", JUMPER_OFF_DETAIL)
    # Turned on at runtime with uart-1 running rcp-proxy on GPIO 5: accepted, both radios listed, nothing is knocked out.
    assert (
        put_channel(url, {"rcp_proxy": {"port": PROXY_TEST_PORT}}, "uart-1").status_code
        == 200
    )
    set_mode(url, "rcp-proxy", "uart-1")
    reply = put_jumper(url, True)
    assert reply.status_code == 200, reply.text
    assert reply.json() == {
        "enabled": True,
        "restart_required": True,
        "disables": ["uart-1", "uart-2"],
    }
    running = get_channel(url, "uart-1")
    assert (running["mode"], running["state"]) == ("rcp-proxy", "running")
    assert running["uart"]["locked"] is False
    # A reopen before the restart (mode off, then rcp-proxy again) is not refused: the running state decides.
    set_mode(url, "off", "uart-1")
    set_mode(url, "rcp-proxy", "uart-1")
    assert get_channel(url, "uart-1")["state"] == "running"
    # New pins on a jumper pin are refused now (the setting is on after the restart): rewire uart-2 clear, then back.
    reply = put_channel(url, {"pins": pins_body(gpios[1], gpios[2])}, "uart-2")
    assert reply.status_code == 200, reply.text
    reply = put_channel(url, {"pins": pins_body(gpios[1], 4)}, "uart-2")
    assert_refused(reply, 409, "pin_unavailable", JUMPER_REASON)
    # Restart with the jumper on: uart-1 is off, locked, listed in fault with the jumper's reason; uart-2 (moved) is not.
    rig.restart()
    url = rig.url
    state = jumper_status(url)
    assert (state["enabled"], state["restart_required"]) == (True, False)
    locked = get_channel(url, "uart-1")
    assert (locked["mode"], locked["stored_mode"]) == ("off", "off")
    assert locked["uart"]["locked"] is True
    assert locked["open"] is False, "the locked radio's UART was opened"
    assert locked["state"] == "fault"
    assert JUMPER_REASON in channel_reason(locked)
    assert get_channel(url, "uart-2")["uart"]["locked"] is False
    # The built-in radio is untouched, no other channel is locked (a built-in or USB channel has no uart object), Thread
    # is not on the locked radio, and the board does not reboot again.
    c6 = get_channel(url)
    assert (c6["mode"], c6["stored_mode"]) == (
        c6_before["mode"],
        c6_before["stored_mode"],
    )
    assert all(
        c["uart"] is None for c in get_channels(url)["channels"] if c["kind"] != "uart"
    )
    assert get_status(url)["otbr_channel"] != "uart-1"
    mark = uptime_mark(url)
    time.sleep(NO_REBOOT_WAIT_S)
    assert_no_reboot_since(url, mark)
    # Locked: a mode other than off is refused, nothing stored; off and a label apply and it stays locked; pins still on
    # a jumper pin are refused; a delete works.
    reply = put_channel(url, {"mode": "rcp-proxy"}, "uart-1")
    assert_refused(reply, 409, "pin_unavailable", JUMPER_REASON)
    assert get_channel(url, "uart-1")["stored_mode"] == "off"
    reply = put_channel(url, {"mode": "off", "label": "locked one"}, "uart-1")
    assert reply.status_code == 200, reply.text
    again = get_channel(url, "uart-1")
    assert again["label"] == "locked one"
    assert again["uart"]["locked"] is True
    reply = put_channel(url, {"pins": pins_body(5, gpios[3])}, "uart-1")
    assert_refused(reply, 409, "pin_unavailable", JUMPER_REASON)
    assert delete_channel(url, "uart-1").status_code == 204
    assert get_channel_or_none(url, "uart-1") is None


@pytest.mark.jumper_setting
def test_locked_radio_rewire_and_mode(base_url, jumper_rig, gpios):
    # One PUT on a locked radio with new pins clear of the jumper's and a mode: judged on the new pins, so it unlocks, the
    # pins change and the mode applies (rcp-proxy runs on the new pins).
    rig = jumper_rig
    lock_a_radio(rig, base_url, gpios)
    url = rig.url
    locked = get_channel(url, "uart-1")
    assert locked["uart"]["locked"] is True
    assert locked["stored_mode"] == "off"
    reply = put_channel(
        url,
        {"pins": pins_body(gpios[4], gpios[5]), "mode": "rcp-proxy"},
        "uart-1",
    )
    assert reply.status_code in (200, 202), reply.text
    # The combined PUT itself applies the mode: no second PUT, just wait for it to settle.
    deadline = time.monotonic() + SETTLE_S
    while (
        get_channel(url, "uart-1")["state"] != "running" and time.monotonic() < deadline
    ):
        time.sleep(1)
    after = get_channel(url, "uart-1")
    assert after["stored_mode"] == "rcp-proxy"
    assert after["uart"]["locked"] is False
    assert (after["uart"]["pins"]["tx"], after["uart"]["pins"]["rx"]) == (
        gpios[4],
        gpios[5],
    )
    assert (after["stored_mode"], after["state"]) == ("rcp-proxy", "running")
    assert pin_entry(url, 5)["used_by"] is None
    # uart-2 (rx 4) is locked too, and a delete of a locked radio works (204).
    assert get_channel(url, "uart-2")["uart"]["locked"] is True
    assert delete_channel(url, "uart-2").status_code == 204
