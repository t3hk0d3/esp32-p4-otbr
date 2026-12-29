"""mDNS library configuration the netcfg design relies on (spec 5.13)."""

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
OPTION = "CONFIG_MDNS_SKIP_SUPPRESSING_OWN_QUERIES"
# Split mode: both VLAN netifs have the same EUI-64 link-local address, a reflected packet from the other
# netif's link-local source is only dropped by the library's own-source check, which this option removes.


def enabled(path):
    return re.search(rf"^{OPTION}=y", path.read_text(), re.MULTILINE) is not None


def test_own_source_check_is_not_disabled_in_the_defaults():
    assert not enabled(ROOT / "p4/sdkconfig.defaults")


def test_own_source_check_is_not_disabled_in_the_generated_sdkconfig():
    generated = ROOT / "p4/sdkconfig"
    if not generated.exists():
        return  # not configured yet: the defaults test covers the source
    assert not enabled(generated)


# Patch 13 and R31 depend on this version's internals: --wrap=udp_recv, --wrap=mdns_priv_if_write,
# --wrap=mdns_priv_netif_get_other_interface, --wrap=mdns_priv_pcb_set_duplicate and the private symbols
# mdns_priv_if_write, mdns_priv_netif_get_other_interface, mdns_priv_pcb_set_duplicate, mdns_priv_get_esp_netif and
# mdns_priv_get_global_hostname. Patch 63 (--wrap=mdns_browse_new) depends on its locking: a browse notifier runs without
# the service lock, and mdns_browse_delete does not wait for it.
PINNED_VERSION = "1.16.1"
# The link options for the interpositions above. -u pulls in the archive member that nothing else references.
MDNS_LINK_OPTIONS = {
    "-Wl,--wrap=udp_recv",
    "-Wl,-u,__wrap_udp_recv",
    "-Wl,--wrap=mdns_priv_if_write",
    "-Wl,-u,__wrap_mdns_priv_if_write",
    "-Wl,--wrap=mdns_priv_netif_get_other_interface",
    "-Wl,--wrap=mdns_priv_pcb_set_duplicate",
}


def mdns_link_options(component):
    cmake = (ROOT / "p4/components" / component / "CMakeLists.txt").read_text()
    code = "\n".join(
        line for line in cmake.splitlines() if not line.lstrip().startswith("#")
    )
    options = set(re.findall(r'"(-Wl,[^"]+)"', code))
    return {o for o in options if "udp_recv" in o or "mdns_" in o}


def test_netcfg_links_every_mdns_interposition():
    """A lost flag still builds and passes the host tests: the library's own function is linked instead."""
    assert mdns_link_options("netcfg") == MDNS_LINK_OPTIONS


def test_br_core_links_the_trel_browse_gate():
    """Without the flag TREL registers its notifier with the library itself and the gate (patch 63) guards nothing."""
    assert mdns_link_options("br_core") == {"-Wl,--wrap=mdns_browse_new"}


def test_mdns_is_pinned_to_the_exact_version_in_the_manifest():
    manifest = (ROOT / "p4/main/idf_component.yml").read_text()
    assert re.search(
        rf'^\s*espressif/mdns:\s*"==\s*{re.escape(PINNED_VERSION)}"',
        manifest,
        re.MULTILINE,
    )


def test_mdns_is_locked_to_the_pinned_version():
    lock = (ROOT / "p4/dependencies.lock").read_text()
    entry = re.search(r"^  espressif/mdns:\n(?:    .*\n)+", lock, re.MULTILINE)
    assert entry is not None
    assert f"version: {PINNED_VERSION}" in entry.group(0)


def define_value(path, name):
    found = re.search(rf"^#define {name} (\d+)\b", path.read_text(), re.MULTILINE)
    assert found is not None, f"{name} not defined in {path}"
    return int(found.group(1))


def option_value(path, option):
    found = re.search(rf"^{option}=(\d+)$", path.read_text(), re.MULTILINE)
    assert found is not None, f"{option} not set in {path}"
    return int(found.group(1))


class TestMdnsInterfaceCount:
    """sdkconfig.defaults: CONFIG_MDNS_MAX_INTERFACES against netcfg's VLAN limit"""

    def test_equals_netcfg_vlans_max(self):
        vlans_max = define_value(
            ROOT / "p4/components/netcfg/include/netcfg_config.h", "NETCFG_VLANS_MAX"
        )
        assert (
            option_value(ROOT / "p4/sdkconfig.defaults", "CONFIG_MDNS_MAX_INTERFACES")
            == vlans_max
        )
