"""Every /device endpoint the web UI calls (p4/web/src) is registered by the firmware (device_api.c)."""

import re

from repo_paths import REPO

SRC = REPO / "p4" / "web" / "src"
DEVICE_API = REPO / "p4" / "components" / "device_api" / "device_api.c"
BANS_HEADER = REPO / "p4" / "components" / "device_api" / "router_bans_json.h"
AUTH_HEADER = REPO / "p4" / "components" / "device_api" / "auth_json.h"

# A quoted or template literal that starts with /device/ (or follows a ${...} host, as the WebSocket URLs do).
# The ${...} substitutions are replaced by '*' first, so quotes inside them do not end a literal.
LITERAL = re.compile(r"""(?:['"`]|\*)(/device/[^'"`]*)['"`]?""")
SUBSTITUTION = re.compile(r"\$\{[^}]*\}")


def used_paths():
    """The path of each /device literal in the sources: query cut off, ${...} replaced by '*'."""
    paths = {}
    for file in sorted(SRC.rglob("*")):
        if file.suffix not in (".ts", ".tsx"):
            continue
        for literal in LITERAL.findall(SUBSTITUTION.sub("*", file.read_text())):
            path = literal.split("?")[0]
            if path.endswith("*") and not path.endswith("/*"):
                path = path[
                    :-1
                ]  # a substitution that continues the path as a query ('/device/update${force}')
            paths.setdefault(path, file.relative_to(REPO).as_posix())
    return paths


def registered_paths():
    """The URIs of device_api.c: exact ones, and the prefix routes ('/device/channels/*') with their macros resolved."""
    text = "".join(f.read_text() for f in (DEVICE_API, BANS_HEADER, AUTH_HEADER))
    macros = dict(re.findall(r'#define (\w+_PREFIX) "([^"]+)"', text))
    exact = set(re.findall(r'\{"(/device/[^"]*)", HTTP_', text)) | set(
        re.findall(r'\.uri = "(/device/[^"]*)"', text)
    )
    for macro in re.findall(r'\{(\w+_PREFIX) "\*", HTTP_', text):
        exact.add(macros[macro] + "*")
    return exact


class TestEndpoints:
    """The /device paths of the web UI against the routes of the firmware"""

    def test_the_sources_name_the_known_endpoints(self):
        # On p4/web/src: the scan finds the paths of known pages, so an empty or broken scan cannot pass silently.
        paths = used_paths()
        for known in (
            "/device/status",
            "/device/thread/router_bans",
            "/device/channels/*",
            "/device/console/ws",
        ):
            assert known in paths, known
        assert len(paths) >= 25

    def test_each_path_the_ui_calls_is_registered(self):
        # On every /device path in the sources: an exact route, or a prefix route when it ends in a substitution.
        registered, missing = registered_paths(), []
        for path, file in used_paths().items():
            if path not in registered:
                missing.append(f"{path} ({file})")
        assert not missing, missing
