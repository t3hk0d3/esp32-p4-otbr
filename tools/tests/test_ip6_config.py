"""Build options and the test command the per-VLAN IPv6 design relies on (VLAN roles design, section 6.5)."""

import re

import pytest
from repo_paths import REPO

DEFAULTS = REPO / "p4/sdkconfig.defaults"
OPTION_FILES = [
    DEFAULTS,
    REPO / "p4/sdkconfig.defaults.test",
    *sorted((REPO / "p4/targets").rglob("*.defaults")),
]
SOURCE_SUFFIXES = {".c", ".h", ".cpp", ".hpp"}


def option_value(path, option):
    """The value `path` gives `option` (the last one counts, as in Kconfig), or None when it does not set it."""
    values = re.findall(rf"^{option}=(.*)$", path.read_text(), re.MULTILINE)
    return values[-1] if values else None


def component_sources():
    components = REPO / "p4/components"
    for path in components.rglob("*"):
        if path.suffix in SOURCE_SUFFIXES and "build" not in path.parts:
            yield path


class TestRequiredOptions:
    """sdkconfig.defaults: the options netcfg's DNS glue is built on"""

    @pytest.mark.parametrize(
        "option, value",
        [
            ("CONFIG_LWIP_IPV6_RDNSS_MAX_DNS_SERVERS", "2"),
            ("CONFIG_LWIP_DNS_SETSERVER_WITH_NETIF", "y"),
            ("CONFIG_LWIP_IPV6_AUTOCONFIG", "y"),
        ],
    )
    def test_is_set(self, option, value):
        assert option_value(DEFAULTS, option) == value


class TestNetifLayout:
    """sdkconfig.defaults: struct netif as the prebuilt border router library reads it"""

    @pytest.mark.parametrize(
        "option, value",
        [
            ("CONFIG_LWIP_PPP_SUPPORT", "y"),
            ("CONFIG_LWIP_NUM_NETIF_CLIENT_DATA", "0"),
        ],
    )
    def test_is_kept(self, option, value):
        assert option_value(DEFAULTS, option) == value


class TestForbiddenOptions:
    """every defaults file of the P4 build: options that change struct netif, take lwIP's one DNS callback or move
    the DNS slots"""

    @pytest.mark.parametrize("path", OPTION_FILES, ids=lambda path: path.name)
    @pytest.mark.parametrize(
        "option",
        [
            "CONFIG_LWIP_IPV6_DHCP6",
            "CONFIG_ESP_NETIF_SET_DNS_PER_DEFAULT_NETIF",
            "CONFIG_LWIP_FALLBACK_DNS_SERVER_SUPPORT",
            "CONFIG_LWIP_DNS_MAX_SERVERS",
        ],
    )
    def test_is_not_set(self, path, option):
        assert option_value(path, option) is None


class TestNetLookupCommand:
    """net_lookup: a console command of test builds only"""

    def test_is_registered_in_the_test_commands(self):
        text = (REPO / "p4/main/test_cmds.c").read_text()
        assert re.search(r'register_command\(\s*"net_lookup"', text)

    def test_is_named_in_no_component(self):
        named = [
            str(path.relative_to(REPO))
            for path in component_sources()
            if "net_lookup" in path.read_text(errors="replace")
        ]
        assert named == []
