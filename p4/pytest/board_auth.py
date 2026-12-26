"""The board's login and API tokens for on-board tests (fixture `board_auth` in conftest.py).

Every other suite expects an open board, so `BoardAuth.restore()` turns the login off again and fails loudly when it
cannot. Passwords, tokens and session ids are `Secret`s: pytest prints the arguments of failing functions, and the
exceptions of the HTTP libraries can name the URL, so neither may hold one in plain text.
"""

import base64
import contextlib
import re
import secrets
import select
import signal
import socket
import time

import pytest
import requests
from raw_websocket import upgrade

LOGIN_OFF_ACK = rb"auth off; password cleared; tokens kept"  # what `auth reset` prints
TOKEN_PREFIX = "pytest-"
OWN_TOKEN = rb'auth: token [0-9a-f]{8} "pytest-'  # a line of `auth show`
TOKENS_MAX = 8
TOKENS_FOR_A_TEST = 2
ANSWER_WAIT_S = 20  # for a board that may be restarting
TURN_OFF_WAIT_S = 90  # the throttle refuses a password for 60 s at most
# All that runs while signals wait: conftest's test flags (45 s); three looks at the state (30 s each), the password
# (100 s), the console (50 s), the tokens (40 s); test_zigbee.py's way back of a radio (260 s, twice with a dongle).
RESTORE_MAX_MIN = 15
HTTP_PORT = 80
CLOSE_WAIT_S = 5  # for the end of a connection after its last answer
SESSION_COOKIE = re.compile(r"otbr_session=([0-9a-f]{32});")

_known_secrets = set()


class Secret:
    """A text that must not be printed: repr() and str() hide it, reveal() gives it."""

    def __init__(self, text):
        self._text = text
        _known_secrets.add(text)

    def reveal(self):
        return self._text

    def __repr__(self):
        return "<secret>"


def redact(text):
    """`text` without any secret of this run."""
    for secret in sorted(_known_secrets, key=len, reverse=True):
        text = text.replace(secret, "<secret>")
    return text


@contextlib.contextmanager
def secrets_hidden(what):
    """Around a library that gets a URL with a token: a failure is reported without a traceback and without the token."""
    try:
        yield
    except Exception as error:  # noqa: BLE001  (whatever the library raises can name the URL)
        message = redact(f"{what}: {type(error).__name__}: {error}")
        # "from None": pytest would print the original error too.
        raise pytest.fail.Exception(message, pytrace=False) from None


class Interruptions:
    """SIGINT and SIGTERM (`make test-target` ends a slow run with one) around a test that has the login on. The hooks
    in conftest.py call it: a finalizer must not raise, pytest would drop the finalizers that come after it.

    During the test the first one is a KeyboardInterrupt: pytest then runs the finalizers at the end of the session.
    Every other one waits until they have run, and so does a first one that comes after hold(). release() raises a
    waiting one, so the run still ends as interrupted. A signal that the process ignores stays ignored."""

    SIGNALS = (signal.SIGINT, signal.SIGTERM)

    def __init__(self, say):
        self._say = say
        self._raised = None  # the names of signals
        self._waiting = None
        self._held = False
        self._previous = {}

    def install(self):
        for number in self.SIGNALS:
            if signal.getsignal(number) != signal.SIG_IGN:
                self._previous[number] = signal.signal(number, self._arrived)

    def _arrived(self, number, frame):
        name = signal.Signals(number).name
        if self._held or self._raised:
            self._waiting = name
            return
        self._raised = name
        raise KeyboardInterrupt(name)

    def hold(self):
        """From now on signals wait."""
        if self._held:
            return
        self._held = True
        # Nobody may be reading any more: Ctrl-C also ends the `tee` that the output goes to.
        with contextlib.suppress(OSError, ValueError):
            self._say(
                "putting the board back (login off, test tokens deleted, radio in its old mode): a minute as a rule, "
                f"{RESTORE_MAX_MIN} at most; Ctrl-C and SIGTERM wait for it"
            )

    def uninstall(self):
        for number, handler in self._previous.items():
            signal.signal(number, handler)

    def release(self):
        """After a test that ended by itself, and all its finalizers: raise the signal that waits. One that was raised
        in the test got lost on the way then (in a destructor, say), and is due again."""
        self.uninstall()
        if name := self._waiting or self._raised:
            raise KeyboardInterrupt(name)


class Credential(dict):
    """The request header that says who is asking, as `headers` of a request. repr() hides it."""

    def __init__(self, header, value):
        super().__init__({header: Secret(value).reveal()})

    def with_origin(self, origin):
        """The same credential in a request from a browser's page at `origin`."""
        ((header, value),) = self.items()
        both = Credential(header, value)
        both["Origin"] = origin
        return both

    def __repr__(self):
        return "<credential>"


def bearer(token):
    return Credential("Authorization", f"Bearer {token.reveal()}")


def basic(password):
    pair = base64.b64encode(f"pytest:{password.reveal()}".encode()).decode()
    return Credential("Authorization", f"Basic {pair}")


def session_cookie(response):
    """The credential of the session a login answer opened."""
    match = SESSION_COOKIE.match(response.headers.get("Set-Cookie", ""))
    if match is None:
        raise AssertionError("the answer sets no otbr_session cookie")
    return Credential("Cookie", f"otbr_session={Secret(match.group(1)).reveal()}")


class Token:
    """An API token a test created."""

    def __init__(self, token_id, name, secret):
        self.id = token_id
        self.name = name
        self.secret = secret
        self.credential = bearer(secret)

    def url(self, scheme, user, address, path=""):
        """The address with the token in it, as Home Assistant stores it."""
        return Secret(f"{scheme}://{user}:{self.secret.reveal()}@{address}{path}")


class BoardError(Exception):
    """The board did not answer. Never holds a secret."""


def expect_answer(response, status, error=None):
    """Check the status, and the `error` code of the body when one is given; return the body (None if not JSON).

    The message names the error code only: a body can hold a token."""
    try:
        body = response.json()
    except ValueError:
        body = None
    code = body.get("error") if isinstance(body, dict) else None
    if response.status_code != status or (error is not None and code != error):
        request = response.request
        raise AssertionError(
            f"{request.method} {request.path_url}: got {response.status_code} {code}, "
            f"expected {status} {error or ''}"
        )
    return body


def reveal_body(body):
    return {k: v.reveal() if isinstance(v, Secret) else v for k, v in body.items()}


class BoardAuth:
    """The login of one board during one test. `password` is random; tokens carry a random tag in their names."""

    def __init__(self, address, reset_on_console, has_leftover_token):
        self.address = address
        self.password = Secret(secrets.token_urlsafe(24))
        self._reset_on_console = reset_on_console
        self._has_leftover_token = has_leftover_token
        self._tag = f"{TOKEN_PREFIX}{secrets.token_hex(4)}-"
        self._made = 0
        self._may_be_on = False  # by this test
        self._others = set()  # ids of the tokens that were there before

    # ---- requests ----

    def request(
        self, method, path, credential=None, json=None, headers=None, **options
    ):
        """An HTTP request; values of `json` may be Secrets."""
        options.setdefault("timeout", 10)
        try:
            return requests.request(
                method,
                f"http://{self.address}{path}",
                json=None if json is None else reveal_body(json),
                headers={**(headers or {}), **(credential or {})},
                **options,
            )
        except requests.RequestException as error:
            # Its traceback would show the headers and the body.
            raise BoardError(f"{method} {path}: {type(error).__name__}") from None

    def get_json(self, path, credential=None):
        return expect_answer(self.request("GET", path, credential), requests.codes.ok)

    def state(self, credential=None):
        return self.get_json("/auth/state", credential)

    def tokens(self, credential=None):
        return self.get_json("/device/auth", credential)["tokens"]

    def login(self, password):
        return self.request("POST", "/auth/login", json={"password": password})

    # ---- changes ----

    def start(self):
        """Look at the board and skip the test when it is not ours to change; fail when it looks like an earlier run
        left the login on. Changes nothing."""
        if self.state()["enabled"]:
            self._refuse_locked_board()
        self._others = {token["id"] for token in self.tokens()}
        if len(self._others) > TOKENS_MAX - TOKENS_FOR_A_TEST:
            pytest.skip(
                f"the board has {len(self._others)} API tokens; a test needs room for {TOKENS_FOR_A_TEST} more"
            )

    def _refuse_locked_board(self):
        leftover = self._has_leftover_token()
        if leftover:
            pytest.fail(
                f"the login of this board is on, and the board has API tokens named {TOKEN_PREFIX}*: an earlier run of "
                "these tests was probably killed before it put the board back. If you did not turn the login on, "
                "type `auth reset` on the serial console and delete those tokens (System > Security). Nothing was "
                "changed",
                pytrace=False,
            )
        seen = (
            "the serial console did not say whether an earlier run of these tests left it on"
            if leftover is None
            else f"no API token named {TOKEN_PREFIX}* is there, so it is probably not from these tests"
        )
        pytest.skip(
            f"NOT TESTED: the login of this board is on already ({seen}). Turn it off first (System > Security, or "
            "`auth reset` on the serial console). Nothing was changed"
        )

    def enable(self):
        """Turn the login on; return the credential of the session that comes with it."""
        if self._made == 0:
            # So that a board which this run leaves locked tells whose doing it is.
            self.create_token("read")
        self._may_be_on = True  # first: the answer can get lost
        response = self.request(
            "PUT", "/device/auth", json={"enabled": True, "password": self.password}
        )
        if response.status_code == requests.codes.conflict:
            self._may_be_on = False  # somebody else was faster
        expect_answer(response, requests.codes.ok)
        return session_cookie(response)

    def create_token(self, scope, credential=None):
        self._made += 1
        name = f"{self._tag}{self._made}"
        response = self.request(
            "POST",
            "/device/auth/tokens",
            credential,
            json={"name": name, "scope": scope},
        )
        body = expect_answer(response, requests.codes.created)
        return Token(body["id"], name, Secret(body["token"]))

    def delete_token(self, token_id, credential=None):
        expect_answer(
            self.request("DELETE", f"/device/auth/tokens/{token_id}", credential),
            requests.codes.no_content,
        )

    # ---- putting the board back ----

    def restore(self):
        """Turn the login off (the API, then the serial console) and delete this test's tokens; fail when the board
        does not confirm both. A login that this test did not turn on is left alone."""
        notes = []
        if self._may_be_on:
            for turn_off in (self._turn_off_with_password, self._reset_on_console):
                if self._confirmed_off():
                    break
                try:
                    turn_off()
                except (Exception, pytest.fail.Exception) as error:  # noqa: BLE001  (reported below)
                    first_line = str(error).partition("\n")[0]
                    notes.append(redact(f"{type(error).__name__}: {first_line}"))
        if not self._confirmed_off():
            pytest.fail(
                "THE BOARD MAY STILL BE LOCKED: GET /auth/state does not confirm that the login is off. Run "
                "`auth reset` on its serial console before any other suite, then delete the API tokens named "
                f"{self._tag}* (System > Security). What was tried: {notes or 'nothing, the test did not turn it on'}",
                pytrace=False,
            )
        try:
            left, lost = self._delete_own_tokens()
        except (AssertionError, BoardError) as error:
            pytest.fail(
                f"the login is off, but API tokens named {self._tag}* may be left on the board: {error}",
                pytrace=False,
            )
        if left or lost:
            pytest.fail(
                f"the login is off, but this test's API tokens {left} are still there, and tokens {lost} "
                "that are not this test's are gone",
                pytrace=False,
            )

    def _confirmed_off(self):
        """Whether the board says that the login is off. False also when it does not answer for ANSWER_WAIT_S."""
        deadline = time.monotonic() + ANSWER_WAIT_S
        while True:
            try:
                return self.state()["enabled"] is False
            except (AssertionError, BoardError, KeyError, TypeError):
                if time.monotonic() > deadline:
                    return False
            time.sleep(1)

    def _turn_off_with_password(self):
        deadline = time.monotonic() + TURN_OFF_WAIT_S
        while True:
            response = self.request(
                "PUT", "/device/auth", basic(self.password), json={"enabled": False}
            )
            if response.status_code != requests.codes.too_many_requests:
                break
            wait_s = int(response.headers["Retry-After"])
            if time.monotonic() + wait_s > deadline:
                break
            time.sleep(wait_s)
        expect_answer(response, requests.codes.ok)

    def _delete_own_tokens(self):
        """Found by name, so that a token whose creation was cut off is deleted too. Returns the names of its own that
        are left and the ids of others that are missing."""
        for token in self.tokens():
            if token["name"].startswith(self._tag):
                self.delete_token(token["id"])
        after = self.tokens()
        left = [t["name"] for t in after if t["name"].startswith(self._tag)]
        return left, sorted(self._others - {t["id"] for t in after})


# ---- plain sockets ----


def connect(address, timeout):
    host, _, port = address.partition(":")
    return socket.create_connection((host, int(port or HTTP_PORT)), timeout=timeout)


def answer_status(head):
    """The status code of an answer, None when there is none."""
    parts = head.split(None, 2)
    return int(parts[1]) if len(parts) > 1 and parts[1].isdigit() else None


class WebSocketProbe:
    """A WebSocket handshake on a plain socket. `status` is the answer's code (101: open), None when the board closed
    the connection without one. It answers no pings: the board closes a live log after 30 s without an answer."""

    def __init__(self, address, path, credential=None, timeout=10):
        self.sock = connect(address, timeout)
        head = b""
        with contextlib.suppress(ConnectionError):
            head, _ = upgrade(self.sock, path, address, credential)
        self.status = answer_status(head)

    def closed_within(self, seconds):
        """Read until the board closes the connection; False when it is still open after `seconds`."""
        deadline = time.monotonic() + seconds
        while (left := deadline - time.monotonic()) > 0:
            self.sock.settimeout(left)
            try:
                if not self.sock.recv(4096):
                    return True
            except TimeoutError:
                return False
            except ConnectionError:
                return True
        return False

    def close(self):
        self.sock.close()


class SlowPost:
    """A POST whose body arrives a byte at a time, until the board answers or `give_up_s` passed. `status` and `body`
    are the answer's (None and empty without one), `seconds` the time until it came, `closed` whether the board then
    closed the connection."""

    def __init__(self, address, path, length, every_s, give_up_s):
        self.closed = False
        reply = b""
        with connect(address, timeout=10) as sock:
            started = time.monotonic()
            with contextlib.suppress(ConnectionError):
                self._send(sock, address, path, length, every_s, started + give_up_s)
            self.seconds = time.monotonic() - started
            sock.settimeout(CLOSE_WAIT_S)
            try:
                while chunk := sock.recv(4096):
                    reply += chunk
                self.closed = True
            except TimeoutError:
                pass
            except ConnectionError:
                self.closed = True
        head, _, body = reply.partition(b"\r\n\r\n")
        self.status = answer_status(head)
        self.body = body.decode(errors="replace")

    @staticmethod
    def _send(sock, address, path, length, every_s, deadline):
        # With the first byte of the body: the board calls the handler only once that arrived.
        sock.sendall(
            (
                f"POST {path} HTTP/1.1\r\nHost: {address}\r\nContent-Type: application/json\r\n"
                f"Content-Length: {length}\r\n\r\n{{"
            ).encode()
        )
        for _ in range(length - 1):
            if select.select([sock], [], [], every_s)[0] or time.monotonic() > deadline:
                return
            sock.sendall(b" ")
