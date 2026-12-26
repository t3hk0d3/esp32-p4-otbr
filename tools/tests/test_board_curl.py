"""tools/board_curl.sh and the make targets that call a board: TOKEN goes along as a Bearer header and shows nowhere."""

import json
import os
import subprocess
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent.parent
SCRIPT = ROOT / "tools" / "board_curl.sh"
TOKEN = "otbr_" + "aB3-_" * 8 + "xyz"
STATUS = b'{"mode":"BR_RUNNING"}'
UNAUTHORIZED = b'{"error":"unauthorized","detail":"log in or send a valid token"}'
FAKE_CURL = """#!/usr/bin/env bash
printf '%s\\n' "$@" > "$CURL_LOG"
"""
# A board that closes the connection early: curl ends with $CURL_STATUS, and /auth/state says that the login is on.
EARLY_CLOSE_CURL = """#!/usr/bin/env bash
case "${!#}" in
*/auth/state) printf '{"enabled":true,"authenticated":false,"scope":null,"problem":null}' ;;
*) exit "$CURL_STATUS" ;;
esac
"""


class Board(BaseHTTPRequestHandler):
    """The answers of a board: `login` is whether its login is on; every request is noted in `seen`."""

    login = False
    seen = None

    def log_message(self, *args):
        pass

    def reply(self, status, body):
        self.send_response(status)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def handle_request(self):
        body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        sent = self.headers.get("Authorization")
        self.seen.append((self.command, self.path, sent, body))
        known = sent == f"Bearer {TOKEN}"
        if self.path == "/auth/state":
            state = {
                "enabled": self.login,
                "authenticated": known,
                "scope": None,
                "problem": None,
            }
            self.reply(200, json.dumps(state, separators=(",", ":")).encode())
        elif self.login and not known:
            self.reply(401, UNAUTHORIZED)
        elif self.path == "/busy":
            self.reply(409, b'{"error":"busy"}')
        else:
            self.reply(200, STATUS)

    do_GET = do_POST = handle_request


@pytest.fixture
def board():
    """Starts a board; `board(login)` gives its address and the list of requests it gets."""
    servers = []

    def start(login):
        seen = []
        handler = type("Handler", (Board,), {"login": login, "seen": seen})
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        servers.append(server)
        return f"127.0.0.1:{server.server_address[1]}", seen

    yield start
    for server in servers:
        server.shutdown()
        server.server_close()


def run(*command, **variables):
    # Without what the `make test-tools` around these tests sets.
    env = {
        k: v
        for k, v in os.environ.items()
        if k not in ("TOKEN", "BOARD", "MAKEFLAGS", "MFLAGS", "MAKELEVEL")
    }
    return subprocess.run(
        [str(c) for c in command],
        cwd=ROOT,
        env=env | variables,
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )


def curl(address, path, *args, **variables):
    return run(
        SCRIPT, "--fail-with-body", "-s", *args, f"http://{address}{path}", **variables
    )


class TestToken:
    """board_curl.sh: on a TOKEN in the environment"""

    def test_sends_it_as_a_bearer_header(self, board):
        address, seen = board(login=True)
        r = curl(address, "/device/ota", "--data-binary", "x", TOKEN=TOKEN)
        assert (r.returncode, r.stdout, r.stderr) == (0, STATUS.decode(), "")
        assert seen == [("POST", "/device/ota", f"Bearer {TOKEN}", b"x")]

    def test_keeps_it_out_of_curls_arguments(self, tmp_path):
        fake = tmp_path / "curl"
        fake.write_text(FAKE_CURL)
        fake.chmod(0o755)
        log = tmp_path / "log"
        r = curl(
            "board",
            "/",
            TOKEN=TOKEN,
            CURL_LOG=str(log),
            PATH=f"{tmp_path}:{os.environ['PATH']}",
        )
        assert r.returncode == 0
        assert "http://board/" in log.read_text()
        assert TOKEN not in log.read_text()

    @pytest.mark.parametrize(
        "text", ["secret", TOKEN + "x", TOKEN + "\nX-Other: 1", "$(id)"]
    )
    def test_refuses_what_is_no_token_without_a_request(self, board, text):
        address, seen = board(login=False)
        r = curl(address, "/device/status", TOKEN=text)
        assert (r.returncode, r.stdout, seen) == (2, "", [])
        assert "TOKEN is not an API token" in r.stderr
        assert text not in r.stderr


class TestNoToken:
    """board_curl.sh: on no TOKEN, or an empty one"""

    @pytest.mark.parametrize("variables", [{}, {"TOKEN": ""}])
    def test_sends_no_header(self, board, variables):
        address, seen = board(login=False)
        r = curl(address, "/device/status", **variables)
        assert (r.returncode, r.stdout, r.stderr) == (0, STATUS.decode(), "")
        assert seen == [("GET", "/device/status", None, b"")]


class TestRefused:
    """board_curl.sh: on a board that refuses the request"""

    def test_a_401_without_a_token_says_that_one_is_needed(self, board):
        address, _ = board(login=True)
        r = curl(address, "/device/status")
        assert (r.returncode, r.stdout) == (22, UNAUTHORIZED.decode())
        assert "needs a login" in r.stderr
        assert "TOKEN=<API token>" in r.stderr

    def test_a_401_with_a_token_says_that_the_board_does_not_know_it(self, board):
        address, _ = board(login=True)
        other = TOKEN[:-1] + "0"
        r = curl(address, "/device/status", TOKEN=other)
        assert r.returncode == 22
        assert "does not know this TOKEN" in r.stderr
        assert other not in r.stderr

    @pytest.mark.parametrize("status", [52, 55, 56])
    def test_a_connection_that_ends_early_gets_the_remark_too(self, tmp_path, status):
        fake = tmp_path / "curl"
        fake.write_text(EARLY_CLOSE_CURL)
        fake.chmod(0o755)
        path = f"{tmp_path}:{os.environ['PATH']}"
        r = curl("board", "/device/radio/firmware", PATH=path, CURL_STATUS=str(status))
        assert r.returncode == status
        assert "needs a login" in r.stderr

    def test_a_board_without_its_storage_is_not_told_to_make_a_token(self, tmp_path):
        # On "problem":"storage": no token works, so the way out is the console's.
        fake = tmp_path / "curl"
        fake.write_text(
            EARLY_CLOSE_CURL.replace('"problem":null', '"problem":"storage"')
        )
        fake.chmod(0o755)
        path = f"{tmp_path}:{os.environ['PATH']}"
        for token in ("", TOKEN):
            r = curl(
                "board", "/device/status", TOKEN=token, CURL_STATUS="22", PATH=path
            )
            assert r.returncode == 22
            assert "auth reset" in r.stderr
            assert "Create one" not in r.stderr

    def test_another_error_gets_no_remark(self, board):
        address, _ = board(login=True)
        r = curl(address, "/busy", TOKEN=TOKEN)
        assert (r.returncode, r.stdout, r.stderr) == (22, '{"error":"busy"}', "")

    def test_no_board_gets_no_second_try(self):
        r = curl("127.0.0.1:1", "/device/status")
        assert (r.returncode, r.stderr) == (7, "")


class TestMake:
    """make ota, radio, recover, status"""

    @pytest.mark.parametrize("goal", ["ota", "radio", "recover", "status"])
    @pytest.mark.parametrize("given", ["argument", "environment"])
    def test_the_recipe_does_not_show_the_token(self, goal, given):
        argument = [f"TOKEN={TOKEN}"] if given == "argument" else []
        variables = {} if argument else {"TOKEN": TOKEN}
        r = run("make", "-n", goal, "BOARD=192.0.2.5", *argument, **variables)
        assert r.returncode == 0, r.stderr
        assert "tools/board_curl.sh --fail-with-body" in r.stdout
        assert TOKEN not in r.stdout + r.stderr

    @pytest.mark.parametrize("given", ["argument", "environment"])
    def test_status_sends_it_and_does_not_print_it(self, board, given):
        address, seen = board(login=True)
        argument = [f"TOKEN={TOKEN}"] if given == "argument" else []
        variables = {} if argument else {"TOKEN": TOKEN}
        r = run("make", "status", f"BOARD={address}", *argument, **variables)
        assert r.returncode == 0, r.stderr
        assert seen == [("GET", "/device/status", f"Bearer {TOKEN}", b"")]
        assert TOKEN not in r.stdout + r.stderr

    def test_help_names_the_variable_and_not_its_value(self):
        r = run("make", "help", f"TOKEN={TOKEN}")
        assert "TOKEN=<API token>" in r.stdout
        assert TOKEN not in r.stdout + r.stderr
