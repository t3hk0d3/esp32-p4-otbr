"""Every HTTP route of the firmware asks the login, and the lists that must agree do.

auth_gate() refuses what it does not know, but only a handler that calls it is refused at all. Nothing in the firmware
notices a new handler without the call, a new route nobody thought about, or an old page name on one list only.
"""

import re

from repo_paths import REPO

COMPONENTS = REPO / "p4" / "components"
WEB = COMPONENTS / "esp_ot_br_server" / "src" / "esp_br_web.c"
WEB_ROUTE = COMPONENTS / "esp_ot_br_server" / "src" / "esp_br_web_route.c"
WIFI_CONFIG = COMPONENTS / "esp_ot_br_server" / "src" / "esp_br_wifi_config.c"
DEVICE_API = COMPONENTS / "device_api" / "device_api.c"
ZIGBEE_WS = COMPONENTS / "zigbee" / "ws.c"
SCOPE = COMPONENTS / "auth" / "scope.c"
SCOPE_TEST = COMPONENTS / "auth" / "test_host" / "main" / "test_scope.c"


def code(path):
    """The source without its comments; a string such as "/*" is none."""
    return re.sub(
        r'("(?:\\.|[^"\\\n])*")|/\*.*?\*/|//[^\n]*',
        lambda match: match.group(1) or "",
        path.read_text(),
        flags=re.DOTALL,
    )


def firmware_sources():
    skipped = {"test_host", "tests", "managed_components", "build"}
    for root in (COMPONENTS, REPO / "p4" / "main"):
        for path in sorted(root.rglob("*")):
            if path.suffix not in {".c", ".cc", ".cpp", ".h", ".hpp"}:
                continue
            if not skipped & set(path.relative_to(root).parts):
                yield path


def body(text, function):
    """The function's body, up to the brace at the start of a line."""
    match = re.search(
        r"^[\w \*]*\b" + function + r"\([^;{]*\)\s*\{\n(.*?)^\}",
        text,
        re.MULTILINE | re.DOTALL,
    )
    assert match, f"{function} is not defined"
    return match.group(1)


def flat(text):
    """On one line, with one space between words: a check must stand there word for word, its result used."""
    return " ".join(text.replace("\\\n", " ").split())


def table(text, name):
    match = re.search(re.escape(name) + r"\[\] = \{\n(.*?)\n\s*\};", text, re.DOTALL)
    assert match, f"no table {name}"
    return match.group(1)


def device_api_routes():
    """(method, uri) of device_api.c's table and WebSockets; the wildcard as "*"."""
    headers = "".join(p.read_text() for p in DEVICE_API.parent.glob("*.h"))
    text = code(DEVICE_API)
    prefixes = dict(re.findall(r'#define (\w+_PREFIX) "([^"]+)"', headers + text))
    routes = set()
    rows = table(text, "route_t routes")
    for macro, uri, method in re.findall(
        r'\{(?:(\w+) )?"([^"]*)", HTTP_(\w+), \w+', rows
    ):
        routes.add((method, prefixes[macro] + uri if macro else uri))
    assert len(routes) == rows.count("{"), "a row this test cannot read"
    for uri, method in re.findall(r'\.uri = "([^"]+)",\s*\.method = HTTP_(\w+)', text):
        routes.add((method, uri))
    return routes


class TestAccessChecks:
    """Handlers that are registered with the web server"""

    def test_only_known_files_register_handlers(self):
        # On the firmware's sources: a file that starts to register handlers must be added here, with a check below.
        files = {
            p for p in firmware_sources() if re.search(r"\bhttpd_register_", code(p))
        }
        assert files == {WEB, WIFI_CONFIG, DEVICE_API, ZIGBEE_WS}

    def test_the_wifi_setup_server_is_not_started(self):
        # On the vendored Wi-Fi setup pages: their handlers have no check, so nothing may start that server.
        for path in firmware_sources():
            if path.stem != WIFI_CONFIG.stem:  # itself and its header
                assert "esp_br_wifi_config_start(" not in code(path), path.name

    def test_vendored_handlers_start_with_the_check(self):
        # On every handler of esp_br_web.c: its first statement is NETCFG_GATE, which calls auth_gate.
        text = code(WEB)
        named = re.findall(r"\.handler = (\w+)\b", text)
        assert len(named) == text.count(".handler"), "a handler this test cannot read"
        for name in ("s_resource_handlers", "s_web_gui_handlers"):
            rows = table(text, name)
            assert rows.count("{") == rows.count(".handler = "), (
                f"{name}: a row without"
            )
        objects = re.findall(
            r"\bhttpd_uri_t \w+(?:\[\])? = (\{.*?\}|[^{;]*);", text, re.DOTALL
        )
        assert len(objects) == len(
            re.findall(r"\bhttpd_uri_t \w+(?:\[\w*\])?\s*[=;]", text)
        )
        for fields in objects:
            assert ".handler = " in fields or fields == "*uri", fields
        handlers = set(named) - {"ot_session_handler"}
        assert len(handlers) >= 17
        for handler in sorted(handlers):
            assert re.match(r"\s*NETCFG_GATE\(req, ", body(text, handler)), handler
        assert (
            "#define NETCFG_GATE(req, svc) do { if (!netcfg_request_allowed((req), (svc)) || "
            "auth_gate((req), AUTH_CONN_REQUEST) != ESP_OK) { return ESP_FAIL; } } while (0)"
        ) in flat(text)

    def test_the_session_wrapper_calls_the_checked_handler(self):
        # On esp_br_web.c's wrapper for OpenThread sessions: it is only set around a handler that was registered.
        assert re.findall(r"\.handler = ot_session_handler", code(WEB)) == [
            ".handler = ot_session_handler"
        ]

    def test_device_api_routes_go_through_the_gated_handler(self):
        # On device_api.c: the table's routes all get gated_handler; a WebSocket is checked before its handshake.
        text = code(DEVICE_API)
        assert flat(body(text, "gated_handler")).endswith(
            "} if (auth_gate(req, route->conn) != ESP_OK) { return ESP_FAIL; } "
            "return route->handler(req);"
        )
        assert flat(body(text, "ws_allowed")) == (
            "return netcfg_request_allowed(req, NETCFG_SVC_DEVICE_API) && "
            "auth_gate(req, AUTH_CONN_WEBSOCKET) == ESP_OK;"
        )
        registrations = re.findall(
            r"const httpd_uri_t \w+ = \{(.*?)\};", text, re.DOTALL
        )
        assert len(registrations) == text.count("httpd_register_uri_handler(")
        for fields in registrations:
            if ".is_websocket = true" not in fields:
                assert ".handler = gated_handler," in fields
                continue
            handshake = re.search(r"\.ws_pre_handshake_cb = (\w+)", fields).group(1)
            assert re.match(r"\s*if \(!ws_allowed\(req\)\)", body(text, handshake))

    def test_a_capture_ends_with_its_token(self):
        # On device_api.c's table: the capture, and nothing else, is registered as a connection that stays open.
        rows = table(code(DEVICE_API), "route_t routes")
        assert re.findall(r'\{"([^"]+)", HTTP_GET, \w+, AUTH_CONN_CAPTURE\}', rows) == [
            "/device/sniffer.pcap"
        ]
        assert rows.count("AUTH_CONN_REQUEST}") == rows.count("{") - 1

    def test_the_zigbee_websocket_is_checked_before_its_handshake(self):
        # On /zigbee: the handshake callback calls auth_gate right after the check of the network's role.
        text = code(ZIGBEE_WS)
        assert text.count("httpd_register_uri_handler(") == 1
        handshake = re.search(r"\.ws_pre_handshake_cb = (\w+)", text).group(1)
        assert flat(body(text, handshake)).startswith(
            "if (!netcfg_request_allowed(req, NETCFG_SVC_ZIGBEE)) { return ESP_FAIL; } "
            "if (auth_gate(req, AUTH_CONN_WEBSOCKET) != ESP_OK) { return ESP_FAIL; }"
        )


class TestLists:
    """What scope.c and its test repeat from other files"""

    def test_every_device_api_route_is_in_the_scope_test(self):
        # On device_api.c's routes: test_scope.c lists each with its scope and its guard, and no others.
        rows = table(code(SCOPE_TEST), "} routes")
        listed = re.findall(r'\{"([^"]+)", HTTP_(\w+), AUTH_SCOPE_', rows)
        expected = device_api_routes()
        found = set()
        for uri, method in listed:
            wildcard = uri.rsplit("/", 1)[0] + "/*"
            route = (method, uri)
            found.add(route if route in expected else (method, wildcard))
        assert found == expected

    def test_the_old_page_names_are_public(self):
        # On the redirects of esp_br_web_route.c: scope.c has the same names as public routes.
        redirects = set(
            re.findall(r'\{"([^"]+)", ', table(code(WEB_ROUTE), "REDIRECTS"))
        )
        rules = table(code(SCOPE), "RULES")
        public = set(re.findall(r'GET_EXACT\("([^"]+)", AUTH_SCOPE_NONE\)', rules))
        assert len(redirects) >= 17
        assert public - {"/favicon.ico", "/auth/state"} == redirects

    def test_the_thread_api_is_open_to_thread_tokens_and_nothing_else_is(self):
        # On the Thread REST routes of esp_br_web.c: scope.c names each family, and no family without a route.
        served = {
            (path.rstrip("/") if item == "true" else path)
            for path, item in re.findall(
                r'\{"([^"]+)", REST_[^,]+, (true|false)\}',
                table(code(WEB), "s_thread_rest_routes"),
            )
        }
        rules = table(code(SCOPE), "RULES")
        assert "AUTH_SCOPE_THREAD" not in rules, "a row without THREAD_API"
        rows = re.findall(r'THREAD_API\("([^"]+)", (EXACT|WITHIN)\)', rules)
        assert len(rows) == rules.count("THREAD_API")
        assert len(served) >= 20
        for path, match in rows:
            family = {
                p
                for p in served
                if p == path or (match == "WITHIN" and p.startswith(path + "/"))
            }
            assert family, f"{path} serves nothing"
            served -= family
        assert not served
