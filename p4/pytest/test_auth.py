"""The optional login: password, sessions, API tokens, and what is refused without them (docs/security.md, docs/api.md
"Login and API tokens"). Hardware-gated: written for the batched on-board pass, never run where it was written.

Rig: the board alone on the LAN, with its login OFF; it is skipped, and left as it is, when the login is on. The
fixture `board_auth` turns the login off again after every test and deletes the test's tokens. If it reports that the
board may still be locked, or the run was killed with SIGKILL, type `auth reset` on the serial console.

Nothing here erases NVS or changes a network or a radio's mode. The capture test pauses Thread for some seconds and
only listens, on channel 26. One case needs a radio that runs Zigbee already and skips without one. Python clients with
the login on: test_ha_compat.py (Thread) and test_zigbee.py (ZHA's library).
"""

import contextlib
import json
import re
import secrets
import time
from concurrent.futures import ThreadPoolExecutor

import pytest
import requests
from board_auth import Secret, SlowPost, WebSocketProbe, expect_answer
from conftest import (
    BOOT_TIMEOUT_S,
    GOT_IP,
    THREAD_TEST_CHANNEL,
    stop_capture,
    wait_reachable,
)

SWITCHING_PROTOCOLS = requests.codes.switching_protocols
FOREIGN_ORIGIN = {"Origin": "http://attacker.example"}
STATUS = "/device/status"
LIVE_LOG = "/device/logging/ws"
CAPTURE = "/device/sniffer.pcap"
NO_SUCH_TOKEN = "/device/auth/tokens/none"  # an id has 8 hex digits: 404 at worst
FREE_FAILURES = 5
LONG_WAIT_S = 3  # a refusal this long outlasts the requests made during it
WRONG_LOGINS_MAX = (
    8  # the board checks 10 passwords a minute; the right one still has to fit
)
THROTTLE_CLEARS_S = 90  # the longest wait is 60 s
BODY_DEADLINE_S = 2  # the board's, for a whole body on the login's routes
BODY_TIMING = (1.5, 5)
SLOW_BODY = {"length": 512, "every_s": 0.25, "give_up_s": 20}  # 2 minutes in all
SOCKET_CLOSE_S = 10  # well before the 30 s after which the board closes a live log that answers no ping
STAYS_OPEN_S = 3
CAPTURE_READ_S = 30
RADIO_READY_S = 60


@pytest.fixture
def base_url(board_ip):
    return f"http://{board_ip}"


@pytest.fixture
def capture_stopped(base_url):
    """Request it before `board_auth`: it stops a capture without a credential, so the login must be off again."""
    yield
    stop_capture(base_url)


def wait_for_mode(board_auth, credential, mode, timeout):
    """Poll GET /device/status until the board is in `mode`; return the last mode."""
    deadline = time.monotonic() + timeout
    while True:
        current = board_auth.get_json(STATUS, credential)["mode"]
        if current == mode or time.monotonic() > deadline:
            return current
        time.sleep(0.5)


def start_capture(board_auth, credential):
    """Open a capture as a stream; the answer comes once it runs."""
    response = board_auth.request(
        "GET",
        CAPTURE,
        credential,
        params={"channel": THREAD_TEST_CHANNEL, "duration": 600},
        stream=True,
        timeout=(10, CAPTURE_READ_S),
    )
    if response.status_code != requests.codes.ok:
        expect_answer(response, requests.codes.ok)
    return response


def how_stream_ends(response, seconds):
    """Read a stream: "ended" with its last chunk, "cut off" without it (or silent for CAPTURE_READ_S), or "open"."""
    deadline = time.monotonic() + seconds
    try:
        for _ in response.iter_content(chunk_size=None):
            if time.monotonic() > deadline:
                return "open"
    except requests.RequestException:
        return "cut off"
    return "ended"


def wait_until_throttled_for(board_auth, seconds):
    """Send wrong passwords until the board refuses one for at least `seconds`. Returns the answers to the logins."""
    wrong = Secret(secrets.token_urlsafe(16))
    answers = []
    wrong_logins = 0
    while wrong_logins < WRONG_LOGINS_MAX:
        answer = board_auth.login(wrong)
        answers.append(answer)
        if answer.status_code != requests.codes.too_many_requests:
            wrong_logins += 1
            continue
        wait_s = int(answer.headers["Retry-After"])
        if wait_s >= seconds:
            return answers
        time.sleep(wait_s)
    pytest.fail(f"never refused for {seconds} s: {[a.status_code for a in answers]}")


class TestLogin:
    """device_api POST /auth/login"""

    def test_right_password_answers_200_with_the_exact_cookie_flags(self, board_auth):
        # On the right password: 200 with the exact cookie flags; the cookie opens everything.
        board_auth.enable()
        response = board_auth.login(board_auth.password)
        assert expect_answer(response, requests.codes.ok) == {"status": "ok"}
        flags = re.sub(r"[0-9a-f]{32}", "<id>", response.headers["Set-Cookie"])
        assert flags == "otbr_session=<id>; HttpOnly; SameSite=Strict; Path=/"

    def test_the_session_of_a_login_is_the_admin(self, board_auth):
        # On the right password: the session may do everything.
        assert board_auth.state(board_auth.enable()) == {
            "enabled": True,
            "authenticated": True,
            "scope": "admin",
        }

    def test_text_plain_is_refused_with_415(self, board_auth):
        # On text/plain: 415.
        board_auth.enable()
        response = board_auth.request(
            "POST",
            "/auth/login",
            json={"password": board_auth.password},
            headers={"Content-Type": "text/plain"},
        )
        expect_answer(
            response, requests.codes.unsupported_media_type, "unsupported_type"
        )

    def test_repeated_wrong_passwords_are_refused_for_a_while_and_a_token_still_works(
        self, board_auth
    ):
        # On 5 wrong passwords in a row: 429 with Retry-After, for the right password too; a token goes on working;
        # after the wait the right password logs in. Leaves no throttle behind.
        token = board_auth.create_token("read")
        board_auth.enable()
        answers = wait_until_throttled_for(board_auth, LONG_WAIT_S)
        codes = [answer.status_code for answer in answers]
        assert codes[:FREE_FAILURES] == [requests.codes.unauthorized] * FREE_FAILURES
        expect_answer(answers[0], requests.codes.unauthorized, "unauthorized")
        expect_answer(
            answers[-1], requests.codes.too_many_requests, "too_many_attempts"
        )
        # The token's request lies between two refusals: the throttle was on.
        board_auth.get_json(STATUS, token.credential)
        answer = board_auth.login(board_auth.password)
        expect_answer(answer, requests.codes.too_many_requests, "too_many_attempts")
        deadline = time.monotonic() + THROTTLE_CLEARS_S
        while (
            answer.status_code == requests.codes.too_many_requests
            and time.monotonic() < deadline
        ):
            time.sleep(int(answer.headers["Retry-After"]))
            answer = board_auth.login(board_auth.password)
        expect_answer(answer, requests.codes.ok)

    def test_slow_body_is_cut_off_and_others_are_answered(self, board_auth):
        # On a body that arrives in pieces: ended after about 2 s with a 400, and other clients get their answers.
        board_auth.enable()
        with ThreadPoolExecutor(max_workers=1) as pool:
            slow = pool.submit(SlowPost, board_auth.address, "/auth/login", **SLOW_BODY)
            time.sleep(BODY_DEADLINE_S / 4)  # the slow one is first
            during = board_auth.request("GET", "/auth/state", timeout=BODY_TIMING[1])
            slow = slow.result()
        expect_answer(during, requests.codes.ok)
        assert slow.status == requests.codes.bad_request, slow.seconds
        assert json.loads(slow.body)["error"] == "invalid_request"
        assert BODY_TIMING[0] <= slow.seconds <= BODY_TIMING[1]
        assert slow.closed
        assert board_auth.state()["enabled"]


class TestWithoutACredential:
    """a request without a credential, auth on"""

    def test_one_route_of_each_service_is_refused_with_401(self, board_auth):
        # On one route of each service, /device/network/confirm included: 401 without WWW-Authenticate.
        board_auth.enable()
        for method, path in (
            ("GET", STATUS),
            ("POST", "/device/network/confirm"),
            ("GET", "/metrics"),
            ("GET", "/node/state"),
            ("GET", "/api/actions"),
            ("GET", "/get_properties"),  # the Thread web GUI
        ):
            response = board_auth.request(method, path)
            expect_answer(response, requests.codes.unauthorized, "unauthorized")
            assert "WWW-Authenticate" not in response.headers, path

    def test_live_log_websocket_is_refused_with_401(self, board_auth):
        # On a WebSocket of the device API: 401 instead of the upgrade.
        board_auth.enable()
        with contextlib.closing(
            WebSocketProbe(board_auth.address, LIVE_LOG)
        ) as refused:
            assert refused.status == requests.codes.unauthorized

    def test_public_routes_answer_200(self, board_auth):
        # On /ui/ and /auth/state: 200.
        board_auth.enable()
        assert board_auth.request("GET", "/ui/").status_code == requests.codes.ok
        assert board_auth.state() == {
            "enabled": True,
            "authenticated": False,
            "scope": None,
        }


class TestForeignOrigin:
    """a request with a session cookie from another site's page"""

    def test_write_is_refused_with_403_bad_origin(self, board_auth):
        # On a write: 403 bad_origin; from the board's own pages the same write reaches its handler.
        session = board_auth.enable()
        foreign = board_auth.request(
            "DELETE", NO_SUCH_TOKEN, session, headers=FOREIGN_ORIGIN
        )
        expect_answer(foreign, requests.codes.forbidden, "bad_origin")
        own = board_auth.request(
            "DELETE",
            NO_SUCH_TOKEN,
            session,
            headers={"Origin": f"http://{board_auth.address}"},
        )
        expect_answer(own, requests.codes.not_found, "not_found")

    def test_logout_is_refused_with_403_bad_origin(self, board_auth):
        # On a logout: 403 bad_origin and the session stays; without the foreign Origin it ends.
        session = board_auth.enable()
        foreign = board_auth.request(
            "POST", "/auth/logout", session, headers=FOREIGN_ORIGIN
        )
        expect_answer(foreign, requests.codes.forbidden, "bad_origin")
        assert board_auth.state(session)["authenticated"]
        own = board_auth.request("POST", "/auth/logout", session)
        expect_answer(own, requests.codes.no_content)
        assert not board_auth.state(session)["authenticated"]


class TestReboot:
    """a reboot"""

    def test_session_from_before_it_is_still_valid(self, dut, reboot, board_auth):
        # On a session from before it: still valid (and the login is still on).
        session = board_auth.enable()
        reboot()
        board_auth.address = (
            dut.expect(GOT_IP, timeout=BOOT_TIMEOUT_S).group(1).decode()
        )
        wait_reachable(board_auth.address)
        expect_answer(
            board_auth.request("GET", STATUS),
            requests.codes.unauthorized,
            "unauthorized",
        )
        board_auth.get_json(STATUS, session)


class TestTokenDelete:
    """device_api DELETE /device/auth/tokens/{id}"""

    def test_closes_the_open_websocket_of_that_token_only(self, board_auth):
        # On an open log WebSocket: the board closes it; one opened with another token stays, and the deleted token
        # opens nothing any more.
        deleted, kept = (board_auth.create_token("admin") for _ in range(2))
        session = board_auth.enable()
        address = board_auth.address
        with (
            contextlib.closing(
                WebSocketProbe(address, LIVE_LOG, deleted.credential)
            ) as ends,
            contextlib.closing(
                WebSocketProbe(address, LIVE_LOG, kept.credential)
            ) as stays,
        ):
            assert (ends.status, stays.status) == (SWITCHING_PROTOCOLS,) * 2
            board_auth.delete_token(deleted.id, session)
            assert ends.closed_within(SOCKET_CLOSE_S)
            assert not stays.closed_within(STAYS_OPEN_S)
        response = board_auth.request("GET", STATUS, deleted.credential)
        expect_answer(response, requests.codes.unauthorized, "unauthorized")

    def test_ends_the_log_and_the_capture_of_that_token_and_the_next_capture_starts(
        self, capture_stopped, board_auth
    ):
        # On an open log WebSocket and a running capture opened with that token: the board ends both, and the next
        # capture starts.
        mode = wait_for_mode(board_auth, None, "BR_RUNNING", RADIO_READY_S)
        if mode != "BR_RUNNING":
            pytest.skip(f"a capture needs a running border router, the mode is {mode}")
        token = board_auth.create_token("admin")
        session = board_auth.enable()
        with (
            contextlib.closing(
                WebSocketProbe(board_auth.address, LIVE_LOG, token.credential)
            ) as log,
            start_capture(board_auth, token.credential) as capture,
        ):
            assert log.status == SWITCHING_PROTOCOLS
            assert [
                t["connected"]
                for t in board_auth.tokens(session)
                if t["id"] == token.id
            ] == [True]
            board_auth.delete_token(token.id, session)
            assert log.closed_within(SOCKET_CLOSE_S)
            assert how_stream_ends(capture, SOCKET_CLOSE_S) == "ended"
        assert (
            wait_for_mode(board_auth, session, "BR_RUNNING", RADIO_READY_S)
            == "BR_RUNNING"
        )
        with start_capture(board_auth, session):
            assert board_auth.get_json(STATUS, session)["sniffer"]["active"]
            stopped = board_auth.request(
                "DELETE", "/device/sniffer", session, timeout=30
            )
            expect_answer(stopped, requests.codes.ok)


@pytest.fixture
def zigbee_running(board_auth):
    """A radio runs Zigbee and no client uses it (a new one would push it out); else a skip. Never changes a mode."""
    if board_auth.get_json(STATUS)["zigbee_channel"] is None:
        pytest.skip(
            "no radio runs Zigbee: the board accepts no /zigbee WebSocket then (test_zigbee.py switches the radio)"
        )
    deadline = time.monotonic() + RADIO_READY_S
    while (status := board_auth.get_json("/device/zigbee"))["state"] != "running":
        if time.monotonic() > deadline:
            pytest.skip(f"Zigbee does not run, its state is {status['state']}")
        time.sleep(1)
    if status["client"] is not None:
        pytest.skip("a Zigbee client (ZHA?) is connected, this test would push it out")


class TestZigbeeSocket:
    """the WebSocket handshake on /zigbee, auth on (a plain GET answers 400 whoever asks)"""

    def test_is_refused_without_a_zigbee_token(self, board_auth):
        # On no credential: 401; on a token of another scope: 403. Before the board looks for a radio, so none is
        # needed.
        thread = board_auth.create_token("thread")
        board_auth.enable()
        for credential, status in (
            (None, requests.codes.unauthorized),
            (thread.credential, requests.codes.forbidden),
        ):
            with contextlib.closing(
                WebSocketProbe(board_auth.address, "/zigbee", credential)
            ) as probe:
                assert probe.status == status

    def test_is_accepted_with_a_zigbee_token(self, board_auth, zigbee_running):
        # On a zigbee token: 101, and the socket stays open.
        token = board_auth.create_token("zigbee")
        board_auth.enable()
        with contextlib.closing(
            WebSocketProbe(board_auth.address, "/zigbee", token.credential)
        ) as probe:
            assert probe.status == SWITCHING_PROTOCOLS
            assert not probe.closed_within(STAYS_OPEN_S)


class TestConsoleReset:
    """auth reset on the console"""

    def test_turns_the_login_off_and_keeps_the_tokens(self, send, board_auth):
        # On auth on: auth is off and auth show still lists the tokens.
        token = board_auth.create_token("read")
        board_auth.enable()
        with pytest.raises(AssertionError, match="401 unauthorized"):
            board_auth.get_json(STATUS)
        send("auth reset", rb"auth off; password cleared; tokens kept")
        board_auth.get_json(STATUS)
        assert not board_auth.state()["enabled"]
        send("auth show", rb"auth: off, sessions: 0, tokens: \d+")
        send(
            "auth show",
            f'auth: token {token.id} "{token.name}" read'.encode(),
        )
