"""The optional login: password, sessions, API tokens, and what is refused without them (docs/security.md, docs/api.md
"Login and API tokens"). Hardware-gated; run on 2026-12-24 on p4-otbr-a (ESP32-P4 rev 1.3) and on 2026-12-25 on nano-db-a
(ESP32-P4 rev 3.2, build e636e8f): 23 passed, 1 skipped each time.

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
from board_auth import (
    LOGIN_OFF_ACK,
    Secret,
    SlowPost,
    WebSocketProbe,
    basic,
    expect_answer,
    secrets_hidden,
    session_cookie,
)
from conftest import (
    BOOT_TIMEOUT_S,
    GOT_IP,
    THREAD_TEST_CHANNEL,
    require_border_router,
    start_capture,
    stop_capture,
    wait_for_mode,
    wait_reachable,
)

SWITCHING_PROTOCOLS = requests.codes.switching_protocols
ATTACKER = "http://attacker.example"
FOREIGN_ORIGIN = {"Origin": ATTACKER}
STATUS = "/device/status"
LIVE_LOG = "/device/logging/ws"
NO_SUCH_TOKEN = "/device/auth/tokens/none"  # an id has 8 hex digits: 404 at worst
FREE_FAILURES = 5
MISTYPED_TOKENS = (
    12  # more than the failures of one address, and than the 10 checks a minute of all
)
WEB_SITE_HOST = {"Host": "rebound.example"}  # a name DNS rebinding could use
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
RADIO_READY_S = 60


@pytest.fixture
def base_url(board_ip):
    return f"http://{board_ip}"


@pytest.fixture
def capture_stopped(base_url):
    """Request it before `board_auth`: it stops a capture without a credential, so the login must be off again."""
    yield
    stop_capture(base_url)


def open_live_log(address, token):
    """A live log WebSocket opened with a token; a skip when both of the board's places are taken."""
    probe = WebSocketProbe(address, LIVE_LOG, token.credential)
    if probe.status == requests.codes.service_unavailable:
        probe.close()
        pytest.skip(
            "the board has no free live log (2 at most): close the Logs pages that are open in a browser"
        )
    return probe


def capture_with(board_auth, credential):
    """A running capture, on a channel tests may use."""
    with secrets_hidden("starting a capture"):
        return start_capture(
            f"http://{board_auth.address}", THREAD_TEST_CHANNEL, 600, credential
        )


def how_stream_ends(response, seconds):
    """Read a stream: "ended" with its last chunk, "cut off" without it (or silent for its read timeout), or "open"."""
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
        board_auth.get_json(STATUS, session_cookie(response))

    def test_the_session_of_a_login_is_the_admin(self, board_auth):
        # On the right password: the session may do everything.
        assert board_auth.state(board_auth.enable()) == {
            "enabled": True,
            "authenticated": True,
            "scope": "admin",
            "problem": None,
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

    def test_mistyped_tokens_do_not_use_up_password_tries(self, board_auth):
        # On a Basic password that starts like a token, many times: always 401, and the right password still logs in.
        board_auth.enable()
        mistyped = basic(Secret(f"otbr_{secrets.token_urlsafe(16)}"))
        for _ in range(MISTYPED_TOKENS):
            answer = board_auth.request("GET", STATUS, mistyped)
            expect_answer(answer, requests.codes.unauthorized, "unauthorized")
        expect_answer(board_auth.login(board_auth.password), requests.codes.ok)

    def test_password_that_starts_like_a_token_is_refused_with_400(self, board_auth):
        # On turning the login on with such a password: 400, and the login stays off.
        password = Secret(f"otbr_{secrets.token_urlsafe(16)}")
        response = board_auth.request(
            "PUT", "/device/auth", json={"enabled": True, "password": password}
        )
        expect_answer(response, requests.codes.bad_request, "invalid_request")
        assert not board_auth.state()["enabled"]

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
            "problem": None,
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

    def test_websocket_is_refused_with_403_with_the_login_off_and_on(self, board_auth):
        # On the live log's handshake: 403 for a foreign Origin, whatever the credential; the board's own Origin opens it.
        token = board_auth.create_token("admin")
        foreign_headers = (FOREIGN_ORIGIN, token.credential.with_origin(ATTACKER))
        own_headers = token.credential.with_origin(f"http://{board_auth.address}")
        for login_on in (False, True):
            if login_on:
                board_auth.enable()
            for headers in foreign_headers:
                with contextlib.closing(
                    WebSocketProbe(board_auth.address, LIVE_LOG, headers)
                ) as foreign:
                    assert foreign.status == requests.codes.forbidden, login_on
            with contextlib.closing(
                WebSocketProbe(board_auth.address, LIVE_LOG, own_headers)
            ) as own:
                assert own.status in (
                    SWITCHING_PROTOCOLS,
                    requests.codes.service_unavailable,  # both live logs are taken
                ), login_on

    def test_firmware_is_refused_with_403_while_the_login_is_off(self, board_auth):
        # On a page's blind post of firmware: 403 bad_origin; without an Origin the request reaches its handler. The
        # bodies are empty, and the routes that would start without one are left out: nothing is ever installed.
        for path in ("/device/ota", "/device/ota/url", "/device/radio/firmware"):
            foreign = board_auth.request("POST", path, headers=FOREIGN_ORIGIN)
            expect_answer(foreign, requests.codes.forbidden, "bad_origin")
            script = board_auth.request("POST", path)
            assert script.status_code != requests.codes.forbidden, path
            assert not script.ok, path


class TestNameOfAWebSite:
    """a Host header that could be a web site's, as after DNS rebinding"""

    def test_change_of_the_access_is_refused_with_403_while_the_login_is_off(
        self, board_auth
    ):
        # On turning the login on and on a token's deletion: 403 bad_host, and nothing changes; reading goes on.
        for method, path, body in (
            ("PUT", "/device/auth", {"enabled": True, "password": board_auth.password}),
            ("DELETE", NO_SUCH_TOKEN, None),
        ):
            answer = board_auth.request(method, path, json=body, headers=WEB_SITE_HOST)
            expect_answer(answer, requests.codes.forbidden, "bad_host")
        read = board_auth.request("GET", STATUS, headers=WEB_SITE_HOST)
        expect_answer(read, requests.codes.ok)
        assert not board_auth.state()["enabled"]


class TestReplyHeaders:
    """the headers that tell a browser what it may keep and show in a frame"""

    def test_ui_cannot_be_framed_and_keeps_its_own_cache_rule(self, board_auth):
        # On /ui/: X-Frame-Options and frame-ancestors, and not no-store.
        headers = board_auth.request("GET", "/ui/").headers
        assert headers["X-Frame-Options"] == "DENY"
        assert headers["Content-Security-Policy"] == "frame-ancestors 'none'"
        assert headers["Cache-Control"] == "no-cache"

    def test_dynamic_answers_and_refusals_are_not_stored(self, board_auth):
        # On the device API, the Thread REST API, the metrics and the login: no-store, once; on a 401 too.
        paths = (STATUS, "/node/state", "/api/node", "/metrics", "/auth/state")
        for path in paths:
            answer = board_auth.request("GET", path)
            assert answer.headers["Cache-Control"] == "no-store", path
        board_auth.enable()
        for path in paths[:-1]:
            answer = board_auth.request("GET", path)
            expect_answer(answer, requests.codes.unauthorized, "unauthorized")
            assert answer.headers["Cache-Control"] == "no-store", path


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
            contextlib.closing(open_live_log(address, deleted)) as ends,
            contextlib.closing(open_live_log(address, kept)) as stays,
        ):
            assert (ends.status, stays.status) == (SWITCHING_PROTOCOLS,) * 2
            board_auth.delete_token(deleted.id, session)
            assert ends.closed_within(SOCKET_CLOSE_S)
            assert not stays.closed_within(STAYS_OPEN_S)
        response = board_auth.request("GET", STATUS, deleted.credential)
        expect_answer(response, requests.codes.unauthorized, "unauthorized")

    def test_ends_the_log_and_the_capture_of_that_token_and_the_next_capture_starts(
        self, base_url, capture_stopped, board_auth
    ):
        # On an open log WebSocket and a running capture opened with that token: the board ends both, and the next
        # capture starts.
        require_border_router(base_url)
        token = board_auth.create_token("admin")
        session = board_auth.enable()
        with (
            contextlib.closing(open_live_log(board_auth.address, token)) as log,
            capture_with(board_auth, token.credential) as capture,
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
        with secrets_hidden("waiting for the border router"):
            wait_for_mode(
                f"http://{board_auth.address}", "BR_RUNNING", RADIO_READY_S, session
            )
        with capture_with(board_auth, session):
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


class TestConsoleKdf:
    """auth kdf (test builds)"""

    def test_the_sha_engine_gives_the_keys_of_psa(self, send):
        # On several lengths and counts: PASS, with both times in the line.
        match = send("auth kdf", rb"auth kdf: (PASS|FAIL)([^\r\n]*)")
        assert match.group(1) == b"PASS", match.group(2)


class TestConsoleReset:
    """auth reset on the console"""

    def test_turns_the_login_off_and_keeps_the_tokens(self, send, board_auth):
        # On auth on: auth is off and auth show still lists the tokens.
        token = board_auth.create_token("read")
        board_auth.enable()
        with pytest.raises(AssertionError, match="401 unauthorized"):
            board_auth.get_json(STATUS)
        send("auth reset", LOGIN_OFF_ACK)
        board_auth.get_json(STATUS)
        assert not board_auth.state()["enabled"]
        send("auth show", rb"auth: off, sessions: 0, tokens: \d+")
        send(
            "auth show",
            f'auth: token {token.id} "{token.name}" read'.encode(),
        )
