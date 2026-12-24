#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "unity.h"
#include "unity_test_runner.h"
#include "netcfg_config.h"
#include "ip6_vectors.h"

#define ROLES_SPLIT_MGMT (NETCFG_ROLE_ADMIN | NETCFG_ROLE_RCP_PROXY | NETCFG_ROLE_USB_IP | NETCFG_ROLE_ZIGBEE)
#define ROLES_SPLIT_BB (NETCFG_ROLE_THREAD_MGMT | NETCFG_ROLE_THREAD_BACKBONE | NETCFG_ROLE_RCP_PROXY)
#define ROLES_ISSUE83_A (NETCFG_ROLE_ADMIN | NETCFG_ROLE_THREAD_MGMT)
#define ROLES_ISSUE83_B NETCFG_ROLE_THREAD_BACKBONE
#define ROLES_OPTIONAL (NETCFG_ROLE_RCP_PROXY | NETCFG_ROLE_USB_IP | NETCFG_ROLE_ZIGBEE)
#define COUNT_OF(a) (sizeof(a) / sizeof((a)[0]))

// Today's writer (before the VLAN list) for the defaults and for a split config: VLAN 20 static 10.0.20.5/24 gw and
// dns 10.0.20.1 (mgmt), VLAN 49 DHCP (thread_bb), TREL off. Captured from that writer; released firmware reads these.
static const char STORED_SINGLE_DEFAULTS[] = "{\"mode\":\"single\",\"single\":{\"vlan\":0,\"ipv4\":{\"dhcp\":true}},\"trel\":true}";
static const char STORED_SPLIT[] =
    "{\"mode\":\"split\",\"mgmt\":{\"vlan\":20,\"ipv4\":{\"dhcp\":false,\"addr\":\"10.0.20.5\",\"mask\":\"255.255.255.0\","
    "\"gw\":\"10.0.20.1\",\"dns\":\"10.0.20.1\"}},\"thread_bb\":{\"vlan\":49,\"ipv4\":{\"dhcp\":true}},\"trel\":false}";

static esp_ip4_addr_t ip(uint8_t a, uint8_t b, uint8_t c, uint8_t d)
{
    esp_ip4_addr_t addr;
    uint8_t *bytes = (uint8_t *)&addr.addr;

    bytes[0] = a;
    bytes[1] = b;
    bytes[2] = c;
    bytes[3] = d;
    return addr;
}

static netcfg_vlan_cfg_t dhcp_vlan(uint16_t vlan, netcfg_roles_t roles)
{
    return (netcfg_vlan_cfg_t) {
        .vlan = vlan, .dhcp = true, .roles = roles
    };
}

static netcfg_vlan_cfg_t static_vlan(uint16_t vlan, esp_ip4_addr_t addr, esp_ip4_addr_t mask, netcfg_roles_t roles)
{
    return (netcfg_vlan_cfg_t) {
        .vlan = vlan, .dhcp = false, .addr = addr, .mask = mask, .roles = roles
    };
}

static netcfg_config_t two_vlans(netcfg_vlan_cfg_t first, netcfg_vlan_cfg_t second)
{
    netcfg_config_t cfg;

    netcfg_defaults(&cfg);
    cfg.count = 2;
    cfg.vlans[0] = first;
    cfg.vlans[1] = second;
    return cfg;
}

// Today's split mode: mgmt first, thread_bb second, both DHCP.
static netcfg_config_t split_config(uint16_t mgmt_vlan, uint16_t bb_vlan)
{
    return two_vlans(dhcp_vlan(mgmt_vlan, ROLES_SPLIT_MGMT), dhcp_vlan(bb_vlan, ROLES_SPLIT_BB));
}

// The split config of STORED_SPLIT; `backbone_first` puts thread_bb first in the list.
static netcfg_config_t stored_split_config(bool backbone_first)
{
    netcfg_vlan_cfg_t mgmt = static_vlan(20, ip(10, 0, 20, 5), ip(255, 255, 255, 0), ROLES_SPLIT_MGMT);
    const netcfg_vlan_cfg_t bb = dhcp_vlan(49, ROLES_SPLIT_BB);
    netcfg_config_t cfg;

    mgmt.gw = ip(10, 0, 20, 1);
    mgmt.dns = ip(10, 0, 20, 1);
    cfg = backbone_first ? two_vlans(bb, mgmt) : two_vlans(mgmt, bb);
    cfg.trel = false;
    return cfg;
}

static netcfg_config_t issue83_config(void)
{
    return two_vlans(dhcp_vlan(20, ROLES_ISSUE83_A), dhcp_vlan(49, ROLES_ISSUE83_B));
}

static void assert_invalid(const netcfg_config_t *cfg, const char *field)
{
    const char *bad = NULL;

    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, netcfg_validate(cfg, &bad));
    TEST_ASSERT_EQUAL_STRING(field, bad);
}

/* ---- netcfg_defaults ---- */

TEST_CASE("On the defaults: one untagged DHCPv4 VLAN with every role, valid", "[netcfg]")
{
    netcfg_config_t cfg;
    const char *bad = NULL;

    netcfg_defaults(&cfg);
    TEST_ASSERT_EQUAL(1, cfg.count);
    TEST_ASSERT_EQUAL(0, cfg.vlans[0].vlan);
    TEST_ASSERT_TRUE(cfg.vlans[0].dhcp);
    TEST_ASSERT_EQUAL_HEX8(NETCFG_ROLES_ALL, cfg.vlans[0].roles);
    TEST_ASSERT_EQUAL(ESP_OK, netcfg_validate(&cfg, &bad));
}

TEST_CASE("On the defaults: TREL is on", "[netcfg]")
{
    netcfg_config_t cfg;

    netcfg_defaults(&cfg);
    TEST_ASSERT_TRUE(cfg.trel);
}

TEST_CASE("On the defaults: the VLAN's IPv6 mode is slaac", "[netcfg]")
{
    netcfg_config_t cfg;

    memset(&cfg, 0xff, sizeof(cfg));
    netcfg_defaults(&cfg);
    TEST_ASSERT_EQUAL(NETCFG_IP6_SLAAC, cfg.vlans[0].ip6.mode);
}

/* ---- netcfg_validate ---- */

TEST_CASE("On one VLAN with all six roles: valid", "[netcfg]")
{
    netcfg_config_t cfg;

    netcfg_defaults(&cfg);
    cfg.vlans[0] = dhcp_vlan(7, NETCFG_ROLES_ALL);
    TEST_ASSERT_EQUAL(ESP_OK, netcfg_validate(&cfg, NULL));
}

TEST_CASE("On one VLAN missing any role: rejects with field vlans[0].roles", "[netcfg]")
{
    for (unsigned bit = 0; bit < 6; bit++) {
        netcfg_config_t cfg;

        netcfg_defaults(&cfg);
        cfg.vlans[0].roles = NETCFG_ROLES_ALL & (netcfg_roles_t)~(1u << bit);
        assert_invalid(&cfg, "vlans[0].roles");
    }
}

TEST_CASE("On two VLANs with one thread-backbone, an admin and no empty VLAN: valid", "[netcfg]")
{
    const netcfg_config_t split = split_config(10, 20), issue83 = issue83_config();
    const netcfg_config_t backbone_with_admin =
        two_vlans(dhcp_vlan(10, NETCFG_ROLE_THREAD_MGMT), dhcp_vlan(20, NETCFG_ROLE_ADMIN | NETCFG_ROLE_THREAD_BACKBONE));

    TEST_ASSERT_EQUAL(ESP_OK, netcfg_validate(&split, NULL));
    TEST_ASSERT_EQUAL(ESP_OK, netcfg_validate(&issue83, NULL));
    TEST_ASSERT_EQUAL(ESP_OK, netcfg_validate(&backbone_with_admin, NULL));
}

TEST_CASE("On two VLANs with rcp-proxy, usb-ip or zigbee on both, on one or on none: valid", "[netcfg]")
{
    const netcfg_roles_t optional[] = {NETCFG_ROLE_RCP_PROXY, NETCFG_ROLE_USB_IP, NETCFG_ROLE_ZIGBEE};

    for (size_t r = 0; r < sizeof(optional) / sizeof(optional[0]); r++) {
        for (unsigned place = 0; place < 4; place++) { /* bit 0: on the first VLAN, bit 1: on the second */
            const netcfg_config_t cfg = two_vlans(dhcp_vlan(10, NETCFG_ROLE_ADMIN | ((place & 1) ? optional[r] : 0)),
                                                  dhcp_vlan(20, NETCFG_ROLE_THREAD_BACKBONE | ((place & 2) ? optional[r] : 0)));

            TEST_ASSERT_EQUAL(ESP_OK, netcfg_validate(&cfg, NULL));
        }
    }
}

TEST_CASE("On no VLAN or more than NETCFG_VLANS_MAX: rejects with field vlans", "[netcfg]")
{
    netcfg_config_t cfg;

    netcfg_defaults(&cfg);
    cfg.count = 0;
    assert_invalid(&cfg, "vlans");
    cfg = split_config(10, 20);
    cfg.count = NETCFG_VLANS_MAX + 1;
    assert_invalid(&cfg, "vlans");
}

TEST_CASE("On two VLANs with no thread-backbone or two: rejects with field vlans", "[netcfg]")
{
    const netcfg_config_t none = two_vlans(dhcp_vlan(10, NETCFG_ROLE_ADMIN), dhcp_vlan(20, NETCFG_ROLE_THREAD_MGMT));
    const netcfg_config_t two = two_vlans(dhcp_vlan(10, NETCFG_ROLE_ADMIN | NETCFG_ROLE_THREAD_BACKBONE),
                                          dhcp_vlan(20, NETCFG_ROLE_THREAD_BACKBONE));

    assert_invalid(&none, "vlans");
    assert_invalid(&two, "vlans");
}

TEST_CASE("On two VLANs with no admin: rejects with field vlans", "[netcfg]")
{
    const netcfg_config_t cfg = two_vlans(dhcp_vlan(10, NETCFG_ROLE_THREAD_MGMT | ROLES_OPTIONAL),
                                          dhcp_vlan(20, NETCFG_ROLE_THREAD_BACKBONE));

    assert_invalid(&cfg, "vlans");
}

TEST_CASE("On a VLAN without roles: rejects naming that VLAN's roles", "[netcfg]")
{
    netcfg_config_t cfg = two_vlans(dhcp_vlan(10, NETCFG_ROLES_ALL), dhcp_vlan(20, 0));

    assert_invalid(&cfg, "vlans[1].roles");
    cfg = two_vlans(dhcp_vlan(10, 0), dhcp_vlan(20, NETCFG_ROLES_ALL));
    assert_invalid(&cfg, "vlans[0].roles");
}

TEST_CASE("On a role bit that is none of the six: rejects naming that VLAN's roles", "[netcfg]")
{
    netcfg_config_t cfg = split_config(10, 20);

    cfg.vlans[1].roles |= 0x40;
    assert_invalid(&cfg, "vlans[1].roles");
}

TEST_CASE("On two untagged VLANs or equal IDs: rejects naming the second VLAN's vlan", "[netcfg]")
{
    netcfg_config_t cfg = split_config(0, 0);

    assert_invalid(&cfg, "vlans[1].vlan");
    cfg = split_config(20, 20);
    assert_invalid(&cfg, "vlans[1].vlan");
}

TEST_CASE("On VLAN ID 0 (untagged) or 1..4094: accepts", "[netcfg]")
{
    const uint16_t ids[] = {0, 1, 2, 100, 4093, 4094};

    for (size_t i = 0; i < sizeof(ids) / sizeof(ids[0]); i++) {
        netcfg_config_t one;
        netcfg_defaults(&one);
        one.vlans[0].vlan = ids[i];
        TEST_ASSERT_EQUAL_MESSAGE(ESP_OK, netcfg_validate(&one, NULL), "one VLAN");
        netcfg_config_t two = split_config(ids[i], ids[i] == 7 ? 8 : 7);
        TEST_ASSERT_EQUAL_MESSAGE(ESP_OK, netcfg_validate(&two, NULL), "two VLANs");
    }
}

TEST_CASE("On VLAN ID 4095 or above: rejects naming that VLAN's vlan", "[netcfg]")
{
    const uint16_t ids[] = {4095, 4096, 65535};

    for (size_t i = 0; i < sizeof(ids) / sizeof(ids[0]); i++) {
        netcfg_config_t cfg;

        netcfg_defaults(&cfg);
        cfg.vlans[0].vlan = ids[i];
        assert_invalid(&cfg, "vlans[0].vlan");
        cfg = split_config(10, ids[i]);
        assert_invalid(&cfg, "vlans[1].vlan");
    }
}

TEST_CASE("On static IPv4 with non-contiguous mask: rejects naming that VLAN's ipv4.mask", "[netcfg]")
{
    netcfg_config_t cfg;

    netcfg_defaults(&cfg);
    cfg.vlans[0] = static_vlan(0, ip(192, 168, 1, 5), ip(255, 0, 255, 0), NETCFG_ROLES_ALL);
    assert_invalid(&cfg, "vlans[0].ipv4.mask");
    cfg.vlans[0].mask = ip(0, 0, 0, 0);
    assert_invalid(&cfg, "vlans[0].ipv4.mask");
    cfg.vlans[0].mask = ip(255, 255, 255, 0);
    TEST_ASSERT_EQUAL(ESP_OK, netcfg_validate(&cfg, NULL));
}

TEST_CASE("On static IPv4 with an unusable address: rejects naming that VLAN's ipv4.addr", "[netcfg]")
{
    const esp_ip4_addr_t bad_addrs[] = {ip(0, 0, 0, 0), ip(127, 0, 0, 1), ip(224, 0, 0, 5), ip(255, 255, 255, 255),
                                        ip(192, 168, 1, 0), ip(192, 168, 1, 255)
                                       };

    for (size_t i = 0; i < sizeof(bad_addrs) / sizeof(bad_addrs[0]); i++) {
        netcfg_config_t cfg;

        netcfg_defaults(&cfg);
        cfg.vlans[0] = static_vlan(0, bad_addrs[i], ip(255, 255, 255, 0), NETCFG_ROLES_ALL);
        assert_invalid(&cfg, "vlans[0].ipv4.addr");
        cfg = split_config(10, 20);
        cfg.vlans[1] = static_vlan(20, bad_addrs[i], ip(255, 255, 255, 0), ROLES_SPLIT_BB);
        assert_invalid(&cfg, "vlans[1].ipv4.addr");
    }
}

TEST_CASE("On static IPv4 with a gateway outside the subnet or a multicast DNS: rejects naming that VLAN's field", "[netcfg]")
{
    netcfg_config_t cfg = split_config(10, 20);

    cfg.vlans[1] = static_vlan(20, ip(192, 168, 1, 5), ip(255, 255, 255, 0), ROLES_SPLIT_BB);
    cfg.vlans[1].gw = ip(192, 168, 2, 1);
    assert_invalid(&cfg, "vlans[1].ipv4.gw");
    cfg.vlans[1].gw = ip(192, 168, 1, 1);
    cfg.vlans[1].dns = ip(224, 0, 0, 251);
    assert_invalid(&cfg, "vlans[1].ipv4.dns");
    cfg.vlans[1].dns = ip(192, 168, 1, 2);
    TEST_ASSERT_EQUAL(ESP_OK, netcfg_validate(&cfg, NULL));
}

TEST_CASE("On two static IPv4 VLANs in one subnet: rejects naming the second VLAN's ipv4.addr", "[netcfg]")
{
    netcfg_config_t cfg = two_vlans(static_vlan(10, ip(192, 168, 1, 5), ip(255, 255, 255, 0), ROLES_SPLIT_MGMT),
                                    static_vlan(20, ip(192, 168, 1, 6), ip(255, 255, 255, 0), ROLES_SPLIT_BB));

    assert_invalid(&cfg, "vlans[1].ipv4.addr");
    cfg.vlans[1].addr = ip(192, 168, 2, 6);
    TEST_ASSERT_EQUAL(ESP_OK, netcfg_validate(&cfg, NULL));
}

/* ---- netcfg_validate: IPv6 ---- */

static netcfg_ip6_cfg_t ip6_cfg(netcfg_ip6_mode_t mode, const char *text)
{
    netcfg_ip6_cfg_t ip6 = {.mode = mode};

    if (text) {
        TEST_ASSERT_TRUE_MESSAGE(netcfg_ip6_addr_parse(text, &ip6.addr), text);
    }
    return ip6;
}

// Today's split roles with `ip6` on the VLAN without thread-backbone (index 0).
static netcfg_config_t other_ip6_config(netcfg_ip6_cfg_t ip6)
{
    netcfg_config_t cfg = split_config(10, 20);

    cfg.vlans[0].ip6 = ip6;
    return cfg;
}

TEST_CASE("On a static address of each kind (ip6_vectors.json): valid, or rejects naming that VLAN's ipv6.addr", "[netcfg]")
{
    for (size_t i = 0; i < COUNT_OF(IP6_STATIC_VECTORS); i++) {
        const ip6_static_vector_t *v = &IP6_STATIC_VECTORS[i];
        const netcfg_config_t cfg = other_ip6_config(ip6_cfg(NETCFG_IP6_STATIC, v->text));
        const char *field = NULL;

        TEST_ASSERT_EQUAL_MESSAGE(v->ok ? ESP_OK : ESP_ERR_INVALID_ARG, netcfg_validate(&cfg, &field), v->text);
        if (!v->ok) {
            TEST_ASSERT_EQUAL_STRING_MESSAGE("vlans[0].ipv6.addr", field, v->text);
        }
    }
}

TEST_CASE("On an IPv6 mode that is none of the three: rejects naming that VLAN's ipv6.mode", "[netcfg]")
{
    const netcfg_config_t cfg = other_ip6_config((netcfg_ip6_cfg_t) {
        .mode = (netcfg_ip6_mode_t)3
    });

    assert_invalid(&cfg, "vlans[0].ipv6.mode");
}

TEST_CASE("On static or off on the thread-backbone VLAN: rejects naming that VLAN's ipv6.mode", "[netcfg]")
{
    const netcfg_ip6_cfg_t modes[] = {ip6_cfg(NETCFG_IP6_STATIC, "fd00::1"), ip6_cfg(NETCFG_IP6_OFF, NULL)};

    for (size_t i = 0; i < COUNT_OF(modes); i++) {
        netcfg_config_t cfg = split_config(10, 20);

        cfg.vlans[1].ip6 = modes[i];
        assert_invalid(&cfg, "vlans[1].ipv6.mode");
        cfg = two_vlans(dhcp_vlan(20, ROLES_SPLIT_BB), dhcp_vlan(10, ROLES_SPLIT_MGMT));
        cfg.vlans[0].ip6 = modes[i];
        assert_invalid(&cfg, "vlans[0].ipv6.mode");
        netcfg_defaults(&cfg);
        cfg.vlans[0].ip6 = modes[i];
        assert_invalid(&cfg, "vlans[0].ipv6.mode");
    }
}

TEST_CASE("On a refused static address on the thread-backbone VLAN: the backbone rule is named first", "[netcfg]")
{
    netcfg_config_t cfg = split_config(10, 20);

    cfg.vlans[1].ip6 = ip6_cfg(NETCFG_IP6_STATIC, "fe80::1");
    assert_invalid(&cfg, "vlans[1].ipv6.mode");
}

TEST_CASE("On a bad IPv4 mask and a refused static IPv6 address in one VLAN: the IPv4 field is named", "[netcfg]")
{
    netcfg_config_t cfg = split_config(10, 20);

    cfg.vlans[0] = static_vlan(10, ip(10, 0, 0, 2), ip(255, 0, 255, 0), ROLES_SPLIT_MGMT);
    cfg.vlans[0].ip6 = ip6_cfg(NETCFG_IP6_STATIC, "fe80::1");
    assert_invalid(&cfg, "vlans[0].ipv4.mask");
}

TEST_CASE("On a VLAN without roles and a refused static IPv6 address in it: the roles are named", "[netcfg]")
{
    netcfg_config_t cfg = other_ip6_config(ip6_cfg(NETCFG_IP6_STATIC, "fe80::1"));

    cfg.vlans[0].roles = 0;
    assert_invalid(&cfg, "vlans[0].roles");
}

TEST_CASE("On slaac or off with any bytes in addr: valid", "[netcfg]")
{
    const netcfg_ip6_mode_t modes[] = {NETCFG_IP6_SLAAC, NETCFG_IP6_OFF};

    for (size_t i = 0; i < COUNT_OF(modes); i++) {
        netcfg_config_t cfg = other_ip6_config((netcfg_ip6_cfg_t) {
            .mode = modes[i]
        });

        memset(cfg.vlans[0].ip6.addr.addr, 0xff, sizeof(cfg.vlans[0].ip6.addr.addr));
        TEST_ASSERT_EQUAL(ESP_OK, netcfg_validate(&cfg, NULL));
    }
}

/* ---- netcfg_to_json, netcfg_from_json (new shape) ---- */

static void assert_round_trip(const netcfg_config_t *cfg)
{
    char *json = netcfg_to_json(cfg);
    netcfg_config_t back;
    const char *bad = NULL;

    TEST_ASSERT_NOT_NULL(json);
    /* The new shape: it opens with "vlans", and netcfg_from_json refuses a text that also has a top-level "mode". */
    TEST_ASSERT_EQUAL_STRING_LEN_MESSAGE("{\"vlans\":[", json, strlen("{\"vlans\":["), json);
    TEST_ASSERT_EQUAL_MESSAGE(ESP_OK, netcfg_from_json(json, &back, &bad), json);
    TEST_ASSERT_TRUE_MESSAGE(netcfg_equal(cfg, &back), json);
    free(json);
}

TEST_CASE("On netcfg_to_json of the defaults: the new shape with every role in matrix order", "[netcfg]")
{
    netcfg_config_t cfg;

    netcfg_defaults(&cfg);
    char *json = netcfg_to_json(&cfg);

    TEST_ASSERT_EQUAL_STRING("{\"vlans\":[{\"vlan\":0,\"ipv4\":{\"dhcp\":true},\"ipv6\":{\"mode\":\"slaac\"},"
                             "\"roles\":[\"admin\",\"thread-mgmt\","
                             "\"thread-backbone\",\"rcp-proxy\",\"usb-ip\",\"zigbee\"]}],\"trel\":true}",
                             json);
    free(json);
}

TEST_CASE("On netcfg_to_json of any valid config: the new shape only, which netcfg_from_json reads back to the config", "[netcfg]")
{
    netcfg_config_t cfg;

    netcfg_defaults(&cfg);
    assert_round_trip(&cfg); // one VLAN, untagged, DHCP
    cfg.vlans[0] = static_vlan(30, ip(10, 1, 2, 3), ip(255, 255, 0, 0), NETCFG_ROLES_ALL);
    cfg.vlans[0].gw = ip(10, 1, 0, 1);
    cfg.vlans[0].dns = ip(10, 1, 0, 2);
    assert_round_trip(&cfg); // one VLAN, tagged, static
    cfg = split_config(0, 20);
    cfg.vlans[1] = static_vlan(20, ip(172, 16, 0, 9), ip(255, 255, 255, 128), ROLES_SPLIT_BB);
    assert_round_trip(&cfg); // split roles, untagged DHCP mgmt, tagged static backbone
    cfg.trel = false;
    assert_round_trip(&cfg); // TREL off
    cfg = issue83_config();
    assert_round_trip(&cfg);
    cfg = stored_split_config(true);
    assert_round_trip(&cfg); // backbone first
}

TEST_CASE("On JSON of the new shape: fills the VLANs in the given order with their roles", "[netcfg]")
{
    static const char json[] =
        "{\"vlans\":[{\"vlan\":49,\"ipv4\":{\"dhcp\":true},\"roles\":[\"thread-backbone\"]},"
        "{\"vlan\":20,\"ipv4\":{\"dhcp\":false,\"addr\":\"10.0.20.5\",\"mask\":\"255.255.255.0\",\"gw\":\"10.0.20.1\"},"
        "\"roles\":[\"admin\",\"thread-mgmt\",\"zigbee\"]}],\"trel\":false}";
    netcfg_config_t cfg;

    TEST_ASSERT_EQUAL(ESP_OK, netcfg_from_json(json, &cfg, NULL));
    TEST_ASSERT_EQUAL(2, cfg.count);
    TEST_ASSERT_EQUAL(49, cfg.vlans[0].vlan);
    TEST_ASSERT_TRUE(cfg.vlans[0].dhcp);
    TEST_ASSERT_EQUAL_HEX8(NETCFG_ROLE_THREAD_BACKBONE, cfg.vlans[0].roles);
    TEST_ASSERT_EQUAL(20, cfg.vlans[1].vlan);
    TEST_ASSERT_FALSE(cfg.vlans[1].dhcp);
    TEST_ASSERT_TRUE(ip(10, 0, 20, 5).addr == cfg.vlans[1].addr.addr);
    TEST_ASSERT_TRUE(ip(255, 255, 255, 0).addr == cfg.vlans[1].mask.addr);
    TEST_ASSERT_TRUE(ip(10, 0, 20, 1).addr == cfg.vlans[1].gw.addr);
    TEST_ASSERT_EQUAL(0, cfg.vlans[1].dns.addr);
    TEST_ASSERT_EQUAL_HEX8(NETCFG_ROLE_ADMIN | NETCFG_ROLE_THREAD_MGMT | NETCFG_ROLE_ZIGBEE, cfg.vlans[1].roles);
    TEST_ASSERT_FALSE(cfg.trel);
}

TEST_CASE("On JSON of the new shape with roles in another order: the same set", "[netcfg]")
{
    netcfg_config_t a, b;

    TEST_ASSERT_EQUAL(ESP_OK, netcfg_from_json("{\"vlans\":[{\"vlan\":0,\"ipv4\":{\"dhcp\":true},\"roles\":[\"zigbee\",\"usb-ip\","
                                               "\"rcp-proxy\",\"thread-backbone\",\"thread-mgmt\",\"admin\"]}]}",
                                               &a, NULL));
    TEST_ASSERT_EQUAL(ESP_OK, netcfg_from_json("{\"vlans\":[{\"vlan\":0,\"ipv4\":{\"dhcp\":true},\"roles\":[\"thread-mgmt\","
                                               "\"admin\",\"usb-ip\",\"thread-backbone\",\"zigbee\",\"rcp-proxy\"]}]}",
                                               &b, NULL));
    TEST_ASSERT_EQUAL_HEX8(NETCFG_ROLES_ALL, a.vlans[0].roles);
    TEST_ASSERT_TRUE(netcfg_equal(&a, &b));
}

static void assert_rejected(const char *json, const char *field)
{
    netcfg_config_t cfg;
    const char *bad = NULL;

    TEST_ASSERT_EQUAL_MESSAGE(ESP_ERR_INVALID_ARG, netcfg_from_json(json, &cfg, &bad), json);
    TEST_ASSERT_EQUAL_STRING_MESSAGE(field, bad, json);
}

#define ENTRY_BB "{\"vlan\":49,\"ipv4\":{\"dhcp\":true},\"roles\":[\"thread-backbone\",\"thread-mgmt\"]}"

TEST_CASE("On \"vlans\" an object, empty or with three entries: rejects with field vlans", "[netcfg]")
{
    assert_rejected("{\"vlans\":{\"vlan\":0,\"ipv4\":{\"dhcp\":true},\"roles\":[\"admin\"]}}", "vlans");
    assert_rejected("{\"vlans\":[]}", "vlans");
    assert_rejected("{\"vlans\":[" ENTRY_BB "," ENTRY_BB "," ENTRY_BB "]}", "vlans");
    assert_rejected("{\"vlans\":\"eth\"}", "vlans");
}

TEST_CASE("On a VLAN entry that is not an object: rejects naming that entry", "[netcfg]")
{
    assert_rejected("{\"vlans\":[7]}", "vlans[0]");
    assert_rejected("{\"vlans\":[" ENTRY_BB ",\"mgmt\"]}", "vlans[1]");
}

TEST_CASE("On a VLAN entry with an unknown key: rejects naming that entry", "[netcfg]")
{
    assert_rejected("{\"vlans\":[" ENTRY_BB ",{\"vlan\":20,\"ipv4\":{\"dhcp\":true},\"roles\":[\"admin\"],"
                    "\"dhcpv6\":{\"mode\":\"slaac\"}}]}",
                    "vlans[1]");
    assert_rejected("{\"vlans\":[{\"vlan\":0,\"ipv4\":{\"dhcp\":true},\"roles\":[\"admin\"],\"name\":\"eth\"}]}", "vlans[0]");
}

TEST_CASE("On a VLAN entry with a bad vlan: rejects naming that VLAN's vlan", "[netcfg]")
{
    assert_rejected("{\"vlans\":[" ENTRY_BB ",{\"vlan\":\"20\",\"ipv4\":{\"dhcp\":true},\"roles\":[\"admin\"]}]}", "vlans[1].vlan");
    assert_rejected("{\"vlans\":[" ENTRY_BB ",{\"ipv4\":{\"dhcp\":true},\"roles\":[\"admin\"]}]}", "vlans[1].vlan");
    assert_rejected("{\"vlans\":[" ENTRY_BB ",{\"vlan\":4095,\"ipv4\":{\"dhcp\":true},\"roles\":[\"admin\"]}]}", "vlans[1].vlan");
    assert_rejected("{\"vlans\":[" ENTRY_BB ",{\"vlan\":1.5,\"ipv4\":{\"dhcp\":true},\"roles\":[\"admin\"]}]}", "vlans[1].vlan");
}

TEST_CASE("On a VLAN entry with a bad ipv4: rejects naming that VLAN's ipv4 field", "[netcfg]")
{
    assert_rejected("{\"vlans\":[" ENTRY_BB ",{\"vlan\":20,\"roles\":[\"admin\"]}]}", "vlans[1].ipv4");
    assert_rejected("{\"vlans\":[" ENTRY_BB ",{\"vlan\":20,\"ipv4\":{\"dhcp\":false,\"mask\":\"255.255.255.0\"},"
                    "\"roles\":[\"admin\"]}]}",
                    "vlans[1].ipv4.addr");
    assert_rejected("{\"vlans\":[" ENTRY_BB ",{\"vlan\":20,\"ipv4\":{\"dhcp\":false,\"addr\":\"10.0.0.2\"},"
                    "\"roles\":[\"admin\"]}]}",
                    "vlans[1].ipv4.mask");
    assert_rejected("{\"vlans\":[" ENTRY_BB ",{\"vlan\":20,\"ipv4\":{\"dhcp\":false,\"addr\":\"10.0.0.2\","
                    "\"mask\":\"255.255.255.0\",\"gw\":\"10.0.0\"},\"roles\":[\"admin\"]}]}",
                    "vlans[1].ipv4.gw");
    assert_rejected("{\"vlans\":[" ENTRY_BB ",{\"vlan\":20,\"ipv4\":{\"dhcp\":false,\"addr\":\"10.0.0.2\","
                    "\"mask\":\"255.255.255.0\",\"dns\":7},\"roles\":[\"admin\"]}]}",
                    "vlans[1].ipv4.dns");
}

TEST_CASE("On roles missing, not an array, with a number, repeated, unknown or in another case: rejects naming that VLAN's roles", "[netcfg]")
{
    assert_rejected("{\"vlans\":[" ENTRY_BB ",{\"vlan\":20,\"ipv4\":{\"dhcp\":true}}]}", "vlans[1].roles");
    assert_rejected("{\"vlans\":[" ENTRY_BB ",{\"vlan\":20,\"ipv4\":{\"dhcp\":true},\"roles\":\"admin\"}]}", "vlans[1].roles");
    assert_rejected("{\"vlans\":[" ENTRY_BB ",{\"vlan\":20,\"ipv4\":{\"dhcp\":true},\"roles\":[\"admin\",1]}]}", "vlans[1].roles");
    assert_rejected("{\"vlans\":[" ENTRY_BB ",{\"vlan\":20,\"ipv4\":{\"dhcp\":true},\"roles\":[\"admin\",\"admin\"]}]}",
                    "vlans[1].roles");
    assert_rejected("{\"vlans\":[" ENTRY_BB ",{\"vlan\":20,\"ipv4\":{\"dhcp\":true},\"roles\":[\"admin\",\"web\"]}]}",
                    "vlans[1].roles");
    assert_rejected("{\"vlans\":[" ENTRY_BB ",{\"vlan\":20,\"ipv4\":{\"dhcp\":true},\"roles\":[\"Admin\"]}]}", "vlans[1].roles");
    assert_rejected("{\"vlans\":[{\"vlan\":20,\"ipv4\":{\"dhcp\":true},\"roles\":[\"admin\",\"admin\"]}," ENTRY_BB "]}",
                    "vlans[0].roles");
}

TEST_CASE("On JSON that parses but breaks a rule: rejects with the rule's field", "[netcfg]")
{
    assert_rejected("{\"vlans\":[{\"vlan\":20,\"ipv4\":{\"dhcp\":true},\"roles\":[\"admin\"]}]}", "vlans[0].roles");
    assert_rejected("{\"vlans\":[" ENTRY_BB ",{\"vlan\":20,\"ipv4\":{\"dhcp\":true},\"roles\":[]}]}", "vlans[1].roles");
    assert_rejected("{\"vlans\":[" ENTRY_BB ",{\"vlan\":20,\"ipv4\":{\"dhcp\":true},\"roles\":[\"zigbee\"]}]}", "vlans");
    assert_rejected("{\"vlans\":[" ENTRY_BB ",{\"vlan\":49,\"ipv4\":{\"dhcp\":true},\"roles\":[\"admin\"]}]}", "vlans[1].vlan");
}

TEST_CASE("On both \"mode\" and \"vlans\", or neither: rejects with field vlans", "[netcfg]")
{
    assert_rejected("{\"mode\":\"single\",\"single\":{\"vlan\":0,\"ipv4\":{\"dhcp\":true}},"
                    "\"vlans\":[{\"vlan\":0,\"ipv4\":{\"dhcp\":true},\"roles\":[\"admin\"]}]}",
                    "vlans");
    assert_rejected("{}", "vlans");
    assert_rejected("{\"trel\":true}", "vlans");
}

TEST_CASE("On JSON that is no object or longer than the limit: rejects with field json", "[netcfg]")
{
    char *big = malloc(NETCFG_JSON_MAX + 64);

    assert_rejected("not json", "json");
    assert_rejected("[]", "json");
    assert_rejected("{\"vlans\":[" ENTRY_BB "]} trailing", "json");
    TEST_ASSERT_NOT_NULL(big);
    memset(big, ' ', NETCFG_JSON_MAX + 32);
    strcpy(big + NETCFG_JSON_MAX + 32, "{}");
    assert_rejected(big, "json");
    free(big);
}

/* ---- netcfg_from_json, netcfg_to_json: "ipv6" ---- */

// The VLAN without thread-backbone as entry 1, with `ipv6` as its "ipv6" value.
#define BODY_IPV6(ipv6) \
    "{\"vlans\":[" ENTRY_BB ",{\"vlan\":20,\"ipv4\":{\"dhcp\":true},\"roles\":[\"admin\"],\"ipv6\":" ipv6 "}]}"

TEST_CASE("On a VLAN without \"ipv6\", in either shape: slaac", "[netcfg]")
{
    static const char *const bodies[] = {
        "{\"vlans\":[" ENTRY_BB ",{\"vlan\":20,\"ipv4\":{\"dhcp\":true},\"roles\":[\"admin\"]}]}",
        "{\"mode\":\"split\",\"mgmt\":{\"vlan\":10,\"ipv4\":{\"dhcp\":true}},\"thread_bb\":{\"vlan\":20,\"ipv4\":{\"dhcp\":true}}}",
    };

    for (size_t i = 0; i < COUNT_OF(bodies); i++) {
        netcfg_config_t cfg;

        TEST_ASSERT_EQUAL(ESP_OK, netcfg_from_json(bodies[i], &cfg, NULL));
        TEST_ASSERT_EQUAL(NETCFG_IP6_SLAAC, cfg.vlans[0].ip6.mode);
        TEST_ASSERT_EQUAL(NETCFG_IP6_SLAAC, cfg.vlans[1].ip6.mode);
    }
}

TEST_CASE("On \"ipv6\" with mode slaac, static or off: that mode and the static address", "[netcfg]")
{
    netcfg_config_t cfg;
    esp_ip6_addr_t addr;

    TEST_ASSERT_EQUAL(ESP_OK, netcfg_from_json(BODY_IPV6("{\"mode\":\"slaac\"}"), &cfg, NULL));
    TEST_ASSERT_EQUAL(NETCFG_IP6_SLAAC, cfg.vlans[1].ip6.mode);
    TEST_ASSERT_EQUAL(ESP_OK, netcfg_from_json(BODY_IPV6("{\"mode\":\"off\"}"), &cfg, NULL));
    TEST_ASSERT_EQUAL(NETCFG_IP6_OFF, cfg.vlans[1].ip6.mode);
    TEST_ASSERT_EQUAL(ESP_OK, netcfg_from_json(BODY_IPV6("{\"mode\":\"static\",\"addr\":\"fd00:20::5\"}"), &cfg, NULL));
    TEST_ASSERT_EQUAL(NETCFG_IP6_STATIC, cfg.vlans[1].ip6.mode);
    TEST_ASSERT_TRUE(netcfg_ip6_addr_parse("fd00:20::5", &addr));
    TEST_ASSERT_EQUAL_HEX8_ARRAY(addr.addr, cfg.vlans[1].ip6.addr.addr, sizeof(addr.addr));
    TEST_ASSERT_EQUAL(NETCFG_IP6_SLAAC, cfg.vlans[0].ip6.mode);
}

TEST_CASE("On \"ipv6\" a text, an array, null, without \"mode\" or with another key: rejects naming that VLAN's ipv6", "[netcfg]")
{
    assert_rejected(BODY_IPV6("\"off\""), "vlans[1].ipv6");
    assert_rejected(BODY_IPV6("[\"off\"]"), "vlans[1].ipv6");
    assert_rejected(BODY_IPV6("null"), "vlans[1].ipv6");
    assert_rejected(BODY_IPV6("{}"), "vlans[1].ipv6");
    assert_rejected(BODY_IPV6("{\"addr\":\"fd00::1\"}"), "vlans[1].ipv6");
    assert_rejected(BODY_IPV6("{\"mode\":\"slaac\",\"rdnss\":true}"), "vlans[1].ipv6");
    assert_rejected(BODY_IPV6("{\"mode\":\"static\",\"addr\":\"fd00::1\",\"prefix\":64}"), "vlans[1].ipv6");
}

TEST_CASE("On \"mode\" not a text or none of the three: rejects naming that VLAN's ipv6.mode", "[netcfg]")
{
    assert_rejected(BODY_IPV6("{\"mode\":0}"), "vlans[1].ipv6.mode");
    assert_rejected(BODY_IPV6("{\"mode\":null}"), "vlans[1].ipv6.mode");
    assert_rejected(BODY_IPV6("{\"mode\":\"SLAAC\"}"), "vlans[1].ipv6.mode");
    assert_rejected(BODY_IPV6("{\"mode\":\"auto\"}"), "vlans[1].ipv6.mode");
    assert_rejected(BODY_IPV6("{\"mode\":\"link-local\"}"), "vlans[1].ipv6.mode");
}

TEST_CASE("On a missing or unreadable \"addr\", or one without static: rejects naming that VLAN's ipv6.addr", "[netcfg]")
{
    assert_rejected(BODY_IPV6("{\"mode\":\"static\"}"), "vlans[1].ipv6.addr");
    assert_rejected(BODY_IPV6("{\"mode\":\"static\",\"addr\":7}"), "vlans[1].ipv6.addr");
    assert_rejected(BODY_IPV6("{\"mode\":\"static\",\"addr\":null}"), "vlans[1].ipv6.addr");
    assert_rejected(BODY_IPV6("{\"mode\":\"slaac\",\"addr\":\"fd00::1\"}"), "vlans[1].ipv6.addr");
    assert_rejected(BODY_IPV6("{\"mode\":\"off\",\"addr\":\"fd00::1\"}"), "vlans[1].ipv6.addr");
    assert_rejected(BODY_IPV6("{\"mode\":\"off\",\"addr\":null}"), "vlans[1].ipv6.addr");
    for (size_t i = 0; i < COUNT_OF(IP6_PARSE_VECTORS); i++) {
        const ip6_parse_vector_t *v = &IP6_PARSE_VECTORS[i];
        char body[NETCFG_JSON_MAX];

        if (v->ok || strlen(v->text) > NETCFG_IP6_TEXT_MAX) { /* the long text is over the body limit: field "json" */
            continue;
        }
        snprintf(body, sizeof(body), BODY_IPV6("{\"mode\":\"static\",\"addr\":\"%s\"}"), v->text);
        assert_rejected(body, "vlans[1].ipv6.addr");
    }
}

TEST_CASE("On a static address in upper case: the same config as with the lower-case text", "[netcfg]")
{
    netcfg_config_t upper, lower;

    TEST_ASSERT_EQUAL(ESP_OK, netcfg_from_json(BODY_IPV6("{\"mode\":\"static\",\"addr\":\"FD00:0020::0005\"}"), &upper, NULL));
    TEST_ASSERT_EQUAL(ESP_OK, netcfg_from_json(BODY_IPV6("{\"mode\":\"static\",\"addr\":\"fd00:20::5\"}"), &lower, NULL));
    TEST_ASSERT_TRUE(netcfg_equal(&upper, &lower));
}

TEST_CASE("On a body whose IPv6 setting breaks a rule: rejects with the rule's field", "[netcfg]")
{
    assert_rejected(BODY_IPV6("{\"mode\":\"static\",\"addr\":\"fe80::1\"}"), "vlans[1].ipv6.addr");
    assert_rejected("{\"vlans\":[{\"vlan\":0,\"ipv4\":{\"dhcp\":true},\"ipv6\":{\"mode\":\"off\"},\"roles\":[\"admin\","
                    "\"thread-mgmt\",\"thread-backbone\",\"rcp-proxy\",\"usb-ip\",\"zigbee\"]}]}",
                    "vlans[0].ipv6.mode");
}

TEST_CASE("On the old shape with an \"ipv6\" key inside a section: rejects naming ipv6", "[netcfg]")
{
    assert_rejected("{\"mode\":\"single\",\"single\":{\"vlan\":0,\"ipv4\":{\"dhcp\":true},\"ipv6\":{\"mode\":\"slaac\"}}}", "ipv6");
    assert_rejected("{\"mode\":\"split\",\"mgmt\":{\"vlan\":10,\"ipv4\":{\"dhcp\":true},\"ipv6\":{\"mode\":\"off\"}},"
                    "\"thread_bb\":{\"vlan\":20,\"ipv4\":{\"dhcp\":true}}}",
                    "ipv6");
    assert_rejected("{\"mode\":\"split\",\"mgmt\":{\"vlan\":10,\"ipv4\":{\"dhcp\":true}},"
                    "\"thread_bb\":{\"vlan\":20,\"ipv4\":{\"dhcp\":true},\"ipv6\":null}}",
                    "ipv6");
}

TEST_CASE("On a change request without \"ipv6\" over a static or off base: slaac, only trel is taken from the base", "[netcfg]")
{
    const netcfg_ip6_cfg_t modes[] = {ip6_cfg(NETCFG_IP6_STATIC, "fd00::1"), ip6_cfg(NETCFG_IP6_OFF, NULL)};

    for (size_t i = 0; i < COUNT_OF(modes); i++) {
        netcfg_config_t base = other_ip6_config(modes[i]), cfg;

        base.trel = false;
        TEST_ASSERT_EQUAL(ESP_OK, netcfg_from_json_over("{\"vlans\":[" ENTRY_BB
                                                        ",{\"vlan\":20,\"ipv4\":{\"dhcp\":true},\"roles\":[\"admin\"]}]}",
                                                        &base, &cfg, NULL));
        TEST_ASSERT_EQUAL(NETCFG_IP6_SLAAC, cfg.vlans[1].ip6.mode);
        TEST_ASSERT_FALSE(cfg.trel);
    }
}

TEST_CASE("On netcfg_to_json of a slaac, static or off VLAN: its \"ipv6\" object, the address in RFC 5952 form", "[netcfg]")
{
    static const struct {
        netcfg_ip6_mode_t mode;
        const char *addr, *json;
    } cases[] = {
        {NETCFG_IP6_SLAAC, NULL, "\"ipv6\":{\"mode\":\"slaac\"},\"roles\":[\"admin\","},
        {NETCFG_IP6_STATIC, "FD00:0020:0:0:0:0:0:5", "\"ipv6\":{\"mode\":\"static\",\"addr\":\"fd00:20::5\"},\"roles\":[\"admin\","},
        {NETCFG_IP6_OFF, NULL, "\"ipv6\":{\"mode\":\"off\"},\"roles\":[\"admin\","},
    };

    for (size_t i = 0; i < COUNT_OF(cases); i++) {
        const netcfg_config_t cfg = other_ip6_config(ip6_cfg(cases[i].mode, cases[i].addr));
        char *json = netcfg_to_json(&cfg);

        TEST_ASSERT_NOT_NULL(json);
        TEST_ASSERT_NOT_NULL_MESSAGE(strstr(json, cases[i].json), json);
        free(json);
        assert_round_trip(&cfg);
    }
}

// Two tagged VLANs with static IPv4, gateway and DNS of full-length texts, every role each may have, and the longest
// static IPv6 address on the one that may have it.
static netcfg_config_t longest_config(void)
{
    netcfg_config_t cfg = two_vlans(
                              static_vlan(4093, ip(200, 200, 200, 201), ip(255, 255, 255, 252), NETCFG_ROLES_ALL),
                              static_vlan(4094, ip(210, 210, 210, 209), ip(255, 255, 255, 252),
                                          NETCFG_ROLES_ALL & (netcfg_roles_t)~NETCFG_ROLE_THREAD_BACKBONE));

    cfg.vlans[0].gw = ip(200, 200, 200, 202);
    cfg.vlans[0].dns = ip(200, 200, 200, 200);
    cfg.vlans[1].gw = ip(210, 210, 210, 210);
    cfg.vlans[1].dns = ip(210, 210, 210, 210);
    cfg.vlans[1].ip6 = ip6_cfg(NETCFG_IP6_STATIC, "fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff");
    cfg.trel = false;
    return cfg;
}

TEST_CASE("On the longest valid config: the text is at most NETCFG_JSON_MAX characters", "[netcfg]")
{
    const netcfg_config_t cfg = longest_config();
    char *json = netcfg_to_json(&cfg);
    char *stored = netcfg_to_stored_json(&cfg);

    TEST_ASSERT_NOT_NULL(json);
    TEST_ASSERT_NOT_NULL(stored);
    TEST_ASSERT_LESS_OR_EQUAL_MESSAGE(NETCFG_JSON_MAX, strlen(json), json);
    TEST_ASSERT_LESS_OR_EQUAL_MESSAGE(NETCFG_JSON_MAX, strlen(stored), stored);
    free(json);
    free(stored);
    assert_round_trip(&cfg);
}

TEST_CASE("On \"ipv6\" next to \"vlans\" or \"mode\": rejects naming ipv6", "[netcfg]")
{
    static const char *const texts[] = {
        "{\"mode\":\"single\",\"single\":{\"vlan\":0,\"ipv4\":{\"dhcp\":true}},\"ipv6\":{\"mode\":\"off\"}}",
        "{\"vlans\":[{\"vlan\":0,\"ipv4\":{\"dhcp\":true},\"roles\":[\"admin\",\"thread-mgmt\",\"thread-backbone\",\"rcp-proxy\","
        "\"usb-ip\",\"zigbee\"]}],\"ipv6\":{\"mode\":\"slaac\"}}"
    };

    for (size_t i = 0; i < COUNT_OF(texts); i++) {
        netcfg_config_t cfg;
        const char *field = NULL;

        TEST_ASSERT_EQUAL_MESSAGE(ESP_ERR_INVALID_ARG, netcfg_from_json(texts[i], &cfg, &field), texts[i]);
        TEST_ASSERT_EQUAL_STRING_MESSAGE("ipv6", field, texts[i]);
    }
}

/* ---- netcfg_from_json (old shape) ---- */

TEST_CASE("On JSON of the old shape, mode single: one VLAN with all six roles and the settings of single", "[netcfg]")
{
    static const char json[] =
        "{\"mode\":\"single\",\"single\":{\"vlan\":30,\"ipv4\":{\"dhcp\":false,\"addr\":\"10.1.2.3\",\"mask\":\"255.255.0.0\","
        "\"gw\":\"10.1.0.1\",\"dns\":\"10.1.0.2\"}},\"trel\":false}";
    netcfg_config_t cfg;

    TEST_ASSERT_EQUAL(ESP_OK, netcfg_from_json(json, &cfg, NULL));
    TEST_ASSERT_EQUAL(1, cfg.count);
    TEST_ASSERT_EQUAL(30, cfg.vlans[0].vlan);
    TEST_ASSERT_FALSE(cfg.vlans[0].dhcp);
    TEST_ASSERT_TRUE(ip(10, 1, 2, 3).addr == cfg.vlans[0].addr.addr);
    TEST_ASSERT_TRUE(ip(255, 255, 0, 0).addr == cfg.vlans[0].mask.addr);
    TEST_ASSERT_TRUE(ip(10, 1, 0, 1).addr == cfg.vlans[0].gw.addr);
    TEST_ASSERT_TRUE(ip(10, 1, 0, 2).addr == cfg.vlans[0].dns.addr);
    TEST_ASSERT_EQUAL_HEX8(NETCFG_ROLES_ALL, cfg.vlans[0].roles);
    TEST_ASSERT_FALSE(cfg.trel);
}

TEST_CASE("On JSON of the old shape, mode split: mgmt with its roles first, thread_bb with its roles second", "[netcfg]")
{
    static const char json[] =
        "{\"mode\":\"split\",\"mgmt\":{\"vlan\":10,\"ipv4\":{\"dhcp\":true}},"
        "\"thread_bb\":{\"vlan\":20,\"ipv4\":{\"dhcp\":false,\"addr\":\"192.168.20.2\",\"mask\":\"255.255.255.0\","
        "\"gw\":\"192.168.20.1\",\"dns\":\"192.168.20.1\"}}}";
    netcfg_config_t cfg;

    TEST_ASSERT_EQUAL(ESP_OK, netcfg_from_json(json, &cfg, NULL));
    TEST_ASSERT_EQUAL(2, cfg.count);
    TEST_ASSERT_EQUAL(10, cfg.vlans[0].vlan);
    TEST_ASSERT_TRUE(cfg.vlans[0].dhcp);
    TEST_ASSERT_EQUAL_HEX8(ROLES_SPLIT_MGMT, cfg.vlans[0].roles);
    TEST_ASSERT_EQUAL(20, cfg.vlans[1].vlan);
    TEST_ASSERT_FALSE(cfg.vlans[1].dhcp);
    TEST_ASSERT_TRUE(ip(192, 168, 20, 2).addr == cfg.vlans[1].addr.addr);
    TEST_ASSERT_TRUE(ip(255, 255, 255, 0).addr == cfg.vlans[1].mask.addr);
    TEST_ASSERT_TRUE(ip(192, 168, 20, 1).addr == cfg.vlans[1].gw.addr);
    TEST_ASSERT_EQUAL_HEX8(ROLES_SPLIT_BB, cfg.vlans[1].roles);
    TEST_ASSERT_TRUE(cfg.trel);
}

TEST_CASE("On malformed or incomplete JSON of the old shape: rejects with today's field names", "[netcfg]")
{
    assert_rejected("{\"mode\":\"bridge\"}", "mode");
    assert_rejected("{\"mode\":7}", "mode");
    assert_rejected("{\"mode\":\"single\"}", "single");
    assert_rejected("{\"mode\":\"single\",\"single\":{\"vlan\":0}}", "ipv4");
    assert_rejected("{\"mode\":\"single\",\"single\":{\"ipv4\":{\"dhcp\":true}}}", "vlan"); // missing, not untagged
    assert_rejected("{\"mode\":\"single\",\"single\":{\"vlan\":4095,\"ipv4\":{\"dhcp\":true}}}", "vlan");
    assert_rejected("{\"mode\":\"single\",\"single\":{\"vlan\":1.5,\"ipv4\":{\"dhcp\":true}}}", "vlan");
    assert_rejected("{\"mode\":\"single\",\"single\":{\"vlan\":\"7\",\"ipv4\":{\"dhcp\":true}}}", "vlan");
    assert_rejected("{\"mode\":\"single\",\"single\":{\"vlan\":0,\"ipv4\":{\"dhcp\":false,\"mask\":\"255.255.255.0\"}}}", "ipv4.addr");
    assert_rejected("{\"mode\":\"single\",\"single\":{\"vlan\":0,\"ipv4\":{\"dhcp\":false,\"addr\":\"10.0.0.300\",\"mask\":\"255.255.255.0\"}}}",
                    "ipv4.addr");
    assert_rejected("{\"mode\":\"single\",\"single\":{\"vlan\":0,\"ipv4\":{\"dhcp\":false,\"addr\":\"10.0.0.2\",\"mask\":\"255.0.255.0\"}}}",
                    "ipv4.mask");
    assert_rejected("{\"mode\":\"single\",\"single\":{\"vlan\":0,\"ipv4\":{\"dhcp\":false,\"addr\":\"10.0.0.2\",\"mask\":\"255.255.255.0\","
                    "\"gw\":\"10.0.1.1\"}}}",
                    "ipv4.gw");
    assert_rejected("{\"mode\":\"single\",\"single\":{\"vlan\":0,\"ipv4\":{\"dhcp\":true}}} trailing", "json");
}

TEST_CASE("On split of the old shape without thread_bb: rejects with field thread_bb", "[netcfg]")
{
    assert_rejected("{\"mode\":\"split\",\"mgmt\":{\"vlan\":0,\"ipv4\":{\"dhcp\":true}}}", "thread_bb");
}

TEST_CASE("On split of the old shape with equal VLAN IDs: rejects with field vlan", "[netcfg]")
{
    assert_rejected("{\"mode\":\"split\",\"mgmt\":{\"vlan\":20,\"ipv4\":{\"dhcp\":true}},\"thread_bb\":{\"vlan\":20,\"ipv4\":{\"dhcp\":true}}}",
                    "vlan");
    assert_rejected("{\"mode\":\"split\",\"mgmt\":{\"vlan\":0,\"ipv4\":{\"dhcp\":true}},\"thread_bb\":{\"vlan\":0,\"ipv4\":{\"dhcp\":true}}}",
                    "vlan");
}

TEST_CASE("On split of the old shape with two static addresses in one subnet: rejects with field ipv4.addr", "[netcfg]")
{
    assert_rejected("{\"mode\":\"split\","
                    "\"mgmt\":{\"vlan\":10,\"ipv4\":{\"dhcp\":false,\"addr\":\"192.168.1.5\",\"mask\":\"255.255.255.0\"}},"
                    "\"thread_bb\":{\"vlan\":20,\"ipv4\":{\"dhcp\":false,\"addr\":\"192.168.1.6\",\"mask\":\"255.255.255.0\"}}}",
                    "ipv4.addr");
}

/* ---- trel ---- */

TEST_CASE("On JSON without trel (a config stored before TREL): parses with trel on", "[netcfg]")
{
    netcfg_config_t cfg;

    TEST_ASSERT_EQUAL(ESP_OK, netcfg_from_json("{\"mode\":\"single\",\"single\":{\"vlan\":0,\"ipv4\":{\"dhcp\":true}}}", &cfg, NULL));
    TEST_ASSERT_TRUE(cfg.trel);
    TEST_ASSERT_EQUAL(ESP_OK, netcfg_from_json("{\"vlans\":[" ENTRY_BB ",{\"vlan\":20,\"ipv4\":{\"dhcp\":true},\"roles\":[\"admin\"]}]}",
                                               &cfg, NULL));
    TEST_ASSERT_TRUE(cfg.trel);
}

TEST_CASE("On JSON with trel false: parses with trel off", "[netcfg]")
{
    netcfg_config_t cfg;

    TEST_ASSERT_EQUAL(ESP_OK, netcfg_from_json("{\"mode\":\"single\",\"single\":{\"vlan\":0,\"ipv4\":{\"dhcp\":true}},\"trel\":false}",
                                               &cfg, NULL));
    TEST_ASSERT_FALSE(cfg.trel);
}

TEST_CASE("On JSON with a trel that is not a boolean: rejects naming trel", "[netcfg]")
{
    assert_rejected("{\"mode\":\"single\",\"single\":{\"vlan\":0,\"ipv4\":{\"dhcp\":true}},\"trel\":1}", "trel");
    assert_rejected("{\"vlans\":[" ENTRY_BB ",{\"vlan\":20,\"ipv4\":{\"dhcp\":true},\"roles\":[\"admin\"]}],\"trel\":\"on\"}", "trel");
}

TEST_CASE("On a change request without trel: keeps the base value", "[netcfg]")
{
    netcfg_config_t base, cfg;

    netcfg_defaults(&base);
    base.trel = false;
    TEST_ASSERT_EQUAL(ESP_OK, netcfg_from_json_over("{\"mode\":\"single\",\"single\":{\"vlan\":3,\"ipv4\":{\"dhcp\":true}}}", &base,
                                                    &cfg, NULL));
    TEST_ASSERT_FALSE(cfg.trel);
    TEST_ASSERT_EQUAL(3, cfg.vlans[0].vlan);
    TEST_ASSERT_EQUAL(ESP_OK, netcfg_from_json_over("{\"vlans\":[" ENTRY_BB ",{\"vlan\":20,\"ipv4\":{\"dhcp\":true},\"roles\":[\"admin\"]}]}",
                                                    &base, &cfg, NULL));
    TEST_ASSERT_FALSE(cfg.trel);
}

TEST_CASE("On a change request with trel: the request wins over the base", "[netcfg]")
{
    netcfg_config_t base, cfg;

    netcfg_defaults(&base);
    base.trel = false;
    TEST_ASSERT_EQUAL(ESP_OK, netcfg_from_json_over("{\"mode\":\"single\",\"single\":{\"vlan\":0,\"ipv4\":{\"dhcp\":true}},\"trel\":true}",
                                                    &base, &cfg, NULL));
    TEST_ASSERT_TRUE(cfg.trel);
}

/* ---- netcfg_to_stored_json ---- */

static void assert_stored_reads_back(const netcfg_config_t *cfg, char *text)
{
    netcfg_config_t back;

    TEST_ASSERT_NOT_NULL(text);
    TEST_ASSERT_EQUAL_MESSAGE(ESP_OK, netcfg_from_json(text, &back, NULL), text);
    TEST_ASSERT_TRUE_MESSAGE(netcfg_equal(cfg, &back), text);
}

TEST_CASE("On the stored text of one untagged DHCP VLAN with TREL on: today's text, byte for byte", "[netcfg]")
{
    netcfg_config_t cfg;

    netcfg_defaults(&cfg);
    char *text = netcfg_to_stored_json(&cfg);

    TEST_ASSERT_EQUAL_STRING(STORED_SINGLE_DEFAULTS, text);
    assert_stored_reads_back(&cfg, text);
    free(text);
}

TEST_CASE("On the stored text of two VLANs with the split roles, mgmt first: today's split text, byte for byte", "[netcfg]")
{
    const netcfg_config_t cfg = stored_split_config(false);
    char *text = netcfg_to_stored_json(&cfg);

    TEST_ASSERT_EQUAL_STRING(STORED_SPLIT, text);
    assert_stored_reads_back(&cfg, text);
    free(text);
}

TEST_CASE("On the stored text of two VLANs with the split roles, backbone first: today's split text, mgmt section first", "[netcfg]")
{
    const netcfg_config_t cfg = stored_split_config(true);
    char *text = netcfg_to_stored_json(&cfg);

    TEST_ASSERT_EQUAL_STRING(STORED_SPLIT, text);
    assert_stored_reads_back(&cfg, text);
    free(text);
}

TEST_CASE("On the stored text of one tagged static VLAN: today's single shape, read back to the config", "[netcfg]")
{
    netcfg_config_t cfg;

    netcfg_defaults(&cfg);
    cfg.vlans[0] = static_vlan(30, ip(10, 1, 2, 3), ip(255, 255, 0, 0), NETCFG_ROLES_ALL);
    char *text = netcfg_to_stored_json(&cfg);

    TEST_ASSERT_EQUAL_STRING("{\"mode\":\"single\",\"single\":{\"vlan\":30,\"ipv4\":{\"dhcp\":false,\"addr\":\"10.1.2.3\","
                             "\"mask\":\"255.255.0.0\",\"gw\":\"0.0.0.0\",\"dns\":\"0.0.0.0\"}},\"trel\":true}",
                             text);
    assert_stored_reads_back(&cfg, text);
    free(text);
}

TEST_CASE("On the stored text of two VLANs in issue 83's roles: the new shape, read back to the config", "[netcfg]")
{
    const netcfg_config_t cfg = issue83_config();
    char *text = netcfg_to_stored_json(&cfg);

    TEST_ASSERT_NOT_NULL(text);
    TEST_ASSERT_NOT_NULL_MESSAGE(strstr(text, "{\"vlans\":["), text);
    TEST_ASSERT_NULL_MESSAGE(strstr(text, "\"mode\""), text);
    assert_stored_reads_back(&cfg, text);
    free(text);
}

TEST_CASE("On the stored text of two VLANs one role off the split roles: the new shape, read back to the config", "[netcfg]")
{
    netcfg_config_t cfg = stored_split_config(false);

    cfg.vlans[0].roles &= (netcfg_roles_t)~NETCFG_ROLE_ZIGBEE;
    char *text = netcfg_to_stored_json(&cfg);

    TEST_ASSERT_NOT_NULL(text);
    TEST_ASSERT_NOT_NULL_MESSAGE(strstr(text, "{\"vlans\":["), text);
    assert_stored_reads_back(&cfg, text);
    free(text);
}

TEST_CASE("On the stored text of the split roles with the other VLAN static or off: the new shape, read back to the config", "[netcfg]")
{
    const netcfg_ip6_cfg_t modes[] = {ip6_cfg(NETCFG_IP6_STATIC, "fd00:20::5"), ip6_cfg(NETCFG_IP6_OFF, NULL)};
    static const char *const written[] = {"\"ipv6\":{\"mode\":\"static\",\"addr\":\"fd00:20::5\"}", "\"ipv6\":{\"mode\":\"off\"}"};

    for (size_t n = 0; n < 2 * COUNT_OF(modes); n++) {
        const size_t i = n / 2;
        const bool backbone_first = n % 2 != 0;
        netcfg_config_t cfg = stored_split_config(backbone_first);

        cfg.vlans[backbone_first ? 1 : 0].ip6 = modes[i];
        char *text = netcfg_to_stored_json(&cfg);

        TEST_ASSERT_NOT_NULL(text);
        TEST_ASSERT_NOT_NULL_MESSAGE(strstr(text, "{\"vlans\":["), text);
        const char *ipv6 = strstr(text, written[i]);

        TEST_ASSERT_NOT_NULL_MESSAGE(ipv6, text);
        TEST_ASSERT_NULL_MESSAGE(strstr(ipv6 + 1, "\"ipv6\""), text); /* none for the slaac backbone */
        assert_stored_reads_back(&cfg, text);
        free(text);
    }
}

TEST_CASE("On the stored text of issue 83's roles, both slaac: the new shape without any \"ipv6\" key", "[netcfg]")
{
    const netcfg_config_t cfg = issue83_config();
    char *text = netcfg_to_stored_json(&cfg);

    TEST_ASSERT_NOT_NULL(text);
    TEST_ASSERT_NOT_NULL_MESSAGE(strstr(text, "{\"vlans\":["), text);
    TEST_ASSERT_NULL_MESSAGE(strstr(text, "\"ipv6\""), text);
    assert_stored_reads_back(&cfg, text);
    free(text);
}

/* ---- netcfg_equal, netcfg_diff_only_trel ---- */

TEST_CASE("On the same two VLANs in the other order: equal", "[netcfg]")
{
    const netcfg_config_t a = stored_split_config(false), b = stored_split_config(true);

    TEST_ASSERT_TRUE(netcfg_equal(&a, &b));
    TEST_ASSERT_FALSE(netcfg_diff_only_trel(&a, &b));
}

TEST_CASE("On two VLANs with one role different: not equal", "[netcfg]")
{
    const netcfg_config_t a = split_config(10, 20);
    netcfg_config_t b = split_config(10, 20);

    b.vlans[1].roles |= NETCFG_ROLE_ZIGBEE;
    TEST_ASSERT_FALSE(netcfg_equal(&a, &b));
    b.trel = !a.trel;
    TEST_ASSERT_FALSE(netcfg_diff_only_trel(&a, &b));
}

TEST_CASE("On configs differing only in trel: not equal, diff_only_trel true", "[netcfg]")
{
    netcfg_config_t a = split_config(10, 20), b = split_config(10, 20);

    b.trel = false;
    TEST_ASSERT_FALSE(netcfg_equal(&a, &b));
    TEST_ASSERT_TRUE(netcfg_diff_only_trel(&a, &b));
}

TEST_CASE("On equal configs: diff_only_trel false", "[netcfg]")
{
    netcfg_config_t a = split_config(10, 20), b = split_config(10, 20);

    TEST_ASSERT_FALSE(netcfg_diff_only_trel(&a, &b));
}

TEST_CASE("On configs differing in a VLAN or the VLAN count: diff_only_trel false", "[netcfg]")
{
    netcfg_config_t a = split_config(10, 20), b = split_config(10, 21), c;

    b.trel = false;
    TEST_ASSERT_FALSE(netcfg_diff_only_trel(&a, &b));
    netcfg_defaults(&c);
    c.trel = false;
    TEST_ASSERT_FALSE(netcfg_diff_only_trel(&a, &c));
}

static void assert_ip6_differs(const netcfg_config_t *a, netcfg_config_t b)
{
    TEST_ASSERT_FALSE(netcfg_equal(a, &b));
    TEST_ASSERT_FALSE(netcfg_diff_only_trel(a, &b));
    b.trel = !a->trel;
    TEST_ASSERT_FALSE(netcfg_diff_only_trel(a, &b));
}

TEST_CASE("On configs differing in a VLAN's IPv6 mode or static address: not equal, diff_only_trel false", "[netcfg]")
{
    const netcfg_config_t slaac = split_config(10, 20);
    const netcfg_config_t fixed = other_ip6_config(ip6_cfg(NETCFG_IP6_STATIC, "fd00::1"));

    assert_ip6_differs(&slaac, other_ip6_config(ip6_cfg(NETCFG_IP6_OFF, NULL)));
    assert_ip6_differs(&slaac, fixed);
    assert_ip6_differs(&fixed, other_ip6_config(ip6_cfg(NETCFG_IP6_STATIC, "fd00::2")));
}

TEST_CASE("On two static configs with the same IPv6 address: equal", "[netcfg]")
{
    const netcfg_config_t a = other_ip6_config(ip6_cfg(NETCFG_IP6_STATIC, "fd00::1"));
    const netcfg_config_t b = other_ip6_config(ip6_cfg(NETCFG_IP6_STATIC, "fd00::1"));

    TEST_ASSERT_TRUE(netcfg_equal(&a, &b));
}

TEST_CASE("On two off configs with other addr bytes: equal", "[netcfg]")
{
    const netcfg_config_t a = other_ip6_config(ip6_cfg(NETCFG_IP6_OFF, "fd00::1"));
    const netcfg_config_t b = other_ip6_config(ip6_cfg(NETCFG_IP6_OFF, "fd00::2"));

    TEST_ASSERT_TRUE(netcfg_equal(&a, &b));
}

/* ---- names ---- */

TEST_CASE("On netcfg_vlan_name with one VLAN: eth", "[netcfg]")
{
    netcfg_config_t cfg;

    netcfg_defaults(&cfg);
    TEST_ASSERT_EQUAL_STRING("eth", netcfg_vlan_name(&cfg, 0));
    TEST_ASSERT_NULL(netcfg_vlan_name(&cfg, 1));
}

TEST_CASE("On netcfg_vlan_name with two VLANs: thread_bb for the backbone, mgmt for the other whatever its roles", "[netcfg]")
{
    const netcfg_config_t split = split_config(10, 20);
    const netcfg_config_t other_without_admin =
        two_vlans(dhcp_vlan(10, NETCFG_ROLE_THREAD_MGMT), dhcp_vlan(20, NETCFG_ROLE_ADMIN | NETCFG_ROLE_THREAD_BACKBONE));

    TEST_ASSERT_EQUAL_STRING("mgmt", netcfg_vlan_name(&split, 0));
    TEST_ASSERT_EQUAL_STRING("thread_bb", netcfg_vlan_name(&split, 1));
    TEST_ASSERT_EQUAL_STRING("mgmt", netcfg_vlan_name(&other_without_admin, 0));
    TEST_ASSERT_EQUAL_STRING("thread_bb", netcfg_vlan_name(&other_without_admin, 1));
    TEST_ASSERT_NULL(netcfg_vlan_name(&split, 2));
}

TEST_CASE("On netcfg_vlan_name with two VLANs, backbone first: thread_bb for index 0, mgmt for index 1", "[netcfg]")
{
    const netcfg_config_t cfg = stored_split_config(true);

    TEST_ASSERT_EQUAL_STRING("thread_bb", netcfg_vlan_name(&cfg, 0));
    TEST_ASSERT_EQUAL_STRING("mgmt", netcfg_vlan_name(&cfg, 1));
}

TEST_CASE("On netcfg_backbone_index: the index of the VLAN with thread-backbone, -1 without one", "[netcfg]")
{
    netcfg_config_t cfg;

    netcfg_defaults(&cfg);
    TEST_ASSERT_EQUAL(0, netcfg_backbone_index(&cfg));
    cfg = stored_split_config(false);
    TEST_ASSERT_EQUAL(1, netcfg_backbone_index(&cfg));
    cfg = stored_split_config(true);
    TEST_ASSERT_EQUAL(0, netcfg_backbone_index(&cfg));
    cfg = two_vlans(dhcp_vlan(10, NETCFG_ROLE_ADMIN), dhcp_vlan(20, NETCFG_ROLE_THREAD_MGMT));
    TEST_ASSERT_EQUAL(-1, netcfg_backbone_index(&cfg));
}

TEST_CASE("On netcfg_role_iface_name with one VLAN: single", "[netcfg]")
{
    netcfg_config_t cfg;

    netcfg_defaults(&cfg);
    TEST_ASSERT_EQUAL_STRING("single", netcfg_role_iface_name(&cfg, NETCFG_ROLE_USB_IP));
}

TEST_CASE("On netcfg_role_iface_name with two VLANs: mgmt, thread_bb, both or none, in either list order", "[netcfg]")
{
    static const struct {
        netcfg_roles_t other, backbone;
        const char *name;
    } cases[] = {
        {NETCFG_ROLE_USB_IP, 0, "mgmt"},
        {0, NETCFG_ROLE_USB_IP, "thread_bb"},
        {NETCFG_ROLE_USB_IP, NETCFG_ROLE_USB_IP, "both"},
        {0, 0, "none"},
    };

    for (size_t i = 0; i < sizeof(cases) / sizeof(cases[0]); i++) {
        const netcfg_vlan_cfg_t other = dhcp_vlan(10, NETCFG_ROLE_ADMIN | cases[i].other);
        const netcfg_vlan_cfg_t backbone = dhcp_vlan(20, NETCFG_ROLE_THREAD_BACKBONE | cases[i].backbone);
        const netcfg_config_t other_first = two_vlans(other, backbone), backbone_first = two_vlans(backbone, other);

        TEST_ASSERT_EQUAL_STRING(cases[i].name, netcfg_role_iface_name(&other_first, NETCFG_ROLE_USB_IP));
        TEST_ASSERT_EQUAL_STRING(cases[i].name, netcfg_role_iface_name(&backbone_first, NETCFG_ROLE_USB_IP));
    }
}

TEST_CASE("On netcfg_role_name: the wire name of each role, NULL for no role or several", "[netcfg]")
{
    TEST_ASSERT_EQUAL_STRING("admin", netcfg_role_name(NETCFG_ROLE_ADMIN));
    TEST_ASSERT_EQUAL_STRING("thread-mgmt", netcfg_role_name(NETCFG_ROLE_THREAD_MGMT));
    TEST_ASSERT_EQUAL_STRING("thread-backbone", netcfg_role_name(NETCFG_ROLE_THREAD_BACKBONE));
    TEST_ASSERT_EQUAL_STRING("rcp-proxy", netcfg_role_name(NETCFG_ROLE_RCP_PROXY));
    TEST_ASSERT_EQUAL_STRING("usb-ip", netcfg_role_name(NETCFG_ROLE_USB_IP));
    TEST_ASSERT_EQUAL_STRING("zigbee", netcfg_role_name(NETCFG_ROLE_ZIGBEE));
    TEST_ASSERT_NULL(netcfg_role_name(0));
    TEST_ASSERT_NULL(netcfg_role_name(NETCFG_ROLE_ADMIN | NETCFG_ROLE_ZIGBEE));
    TEST_ASSERT_NULL(netcfg_role_name(0x40));
}

/* ---- netcfg_pick_vlans: the decision behind netcfg_backbone_netif, netcfg_other_netif and netcfg_admin_netif ---- */

static void assert_pick(const netcfg_config_t *cfg, int backbone, int other, int admin)
{
    int got_backbone = -2, got_other = -2, got_admin = -2;

    netcfg_pick_vlans(cfg, &got_backbone, &got_other, &got_admin);
    TEST_ASSERT_EQUAL_MESSAGE(backbone, got_backbone, "backbone");
    TEST_ASSERT_EQUAL_MESSAGE(other, got_other, "other");
    TEST_ASSERT_EQUAL_MESSAGE(admin, got_admin, "admin");
}

TEST_CASE("On netcfg_pick_vlans with one VLAN: other -1, admin 0, backbone 0", "[netcfg]")
{
    netcfg_config_t cfg;

    netcfg_defaults(&cfg);
    assert_pick(&cfg, 0, -1, 0);
}

TEST_CASE("On netcfg_pick_vlans with two VLANs, only one with admin: other is the VLAN without thread-backbone, admin the one with admin",
          "[netcfg]")
{
    const netcfg_config_t mgmt_first = stored_split_config(false), backbone_first = stored_split_config(true);
    const netcfg_config_t issue83 = issue83_config();

    assert_pick(&mgmt_first, 1, 0, 0);
    assert_pick(&backbone_first, 0, 1, 1);
    assert_pick(&issue83, 1, 0, 0);
}

TEST_CASE("On netcfg_pick_vlans with two VLANs, backbone first, admin on the backbone only: other 1, admin 0, backbone 0", "[netcfg]")
{
    const netcfg_config_t cfg =
        two_vlans(dhcp_vlan(20, NETCFG_ROLE_ADMIN | NETCFG_ROLE_THREAD_BACKBONE), dhcp_vlan(10, NETCFG_ROLE_THREAD_MGMT));

    assert_pick(&cfg, 0, 1, 0);
}

TEST_CASE("On netcfg_pick_vlans with two VLANs, both with admin: admin is the one without thread-backbone, in either order",
          "[netcfg]")
{
    const netcfg_vlan_cfg_t other = dhcp_vlan(10, NETCFG_ROLE_ADMIN | NETCFG_ROLE_THREAD_MGMT);
    const netcfg_vlan_cfg_t backbone = dhcp_vlan(20, NETCFG_ROLE_ADMIN | NETCFG_ROLE_THREAD_BACKBONE);
    const netcfg_config_t other_first = two_vlans(other, backbone), backbone_first = two_vlans(backbone, other);

    assert_pick(&other_first, 1, 0, 0);
    assert_pick(&backbone_first, 0, 1, 1);
}

TEST_CASE("On netcfg_pick_vlans with no VLAN carrying thread-backbone or admin: -1 for each missing one", "[netcfg]")
{
    const netcfg_config_t cfg = two_vlans(dhcp_vlan(10, NETCFG_ROLE_THREAD_MGMT), dhcp_vlan(20, NETCFG_ROLE_ZIGBEE));

    assert_pick(&cfg, -1, -1, -1);
}

/* ---- netcfg_ip6_addr_parse, netcfg_ip6_addr_text, netcfg_ip6_mode_name (vectors: ip6_vectors.json) ---- */

#define UNTOUCHED 0x5a

// The address of eight 16-bit groups, as its 16 bytes in network order, zone 0.
static esp_ip6_addr_t ip6_of(const uint16_t groups[8])
{
    esp_ip6_addr_t addr = {0};
    uint8_t *bytes = (uint8_t *)addr.addr;

    for (int i = 0; i < 8; i++) {
        bytes[2 * i] = (uint8_t)(groups[i] >> 8);
        bytes[2 * i + 1] = (uint8_t)groups[i];
    }
    return addr;
}

TEST_CASE("On an accepted address text: true, the 16 bytes of the address, zone 0", "[netcfg]")
{
    for (size_t i = 0; i < COUNT_OF(IP6_PARSE_VECTORS); i++) {
        const ip6_parse_vector_t *v = &IP6_PARSE_VECTORS[i];

        if (!v->ok) {
            continue;
        }
        const esp_ip6_addr_t expected = ip6_of(v->groups);
        esp_ip6_addr_t addr;

        memset(&addr, UNTOUCHED, sizeof(addr));
        TEST_ASSERT_TRUE_MESSAGE(netcfg_ip6_addr_parse(v->text, &addr), v->text);
        TEST_ASSERT_EQUAL_HEX8_ARRAY_MESSAGE(expected.addr, addr.addr, sizeof(addr.addr), v->text);
        TEST_ASSERT_EQUAL_MESSAGE(0, addr.zone, v->text);
    }
}

TEST_CASE("On an address in upper case with leading zeros: the same bytes as its short form", "[netcfg]")
{
    esp_ip6_addr_t upper, lower;

    TEST_ASSERT_TRUE(netcfg_ip6_addr_parse("FD00:0020:0000:0000:0000:0000:0000:0005", &upper));
    TEST_ASSERT_TRUE(netcfg_ip6_addr_parse("fd00:20::5", &lower));
    TEST_ASSERT_EQUAL_HEX8_ARRAY(lower.addr, upper.addr, sizeof(lower.addr));
}

TEST_CASE("On a text that is not an address: false, and out is as it was", "[netcfg]")
{
    esp_ip6_addr_t untouched;

    memset(&untouched, UNTOUCHED, sizeof(untouched));
    for (size_t i = 0; i < COUNT_OF(IP6_PARSE_VECTORS); i++) {
        const ip6_parse_vector_t *v = &IP6_PARSE_VECTORS[i];

        if (v->ok) {
            continue;
        }
        esp_ip6_addr_t addr = untouched;

        TEST_ASSERT_FALSE_MESSAGE(netcfg_ip6_addr_parse(v->text, &addr), v->text);
        TEST_ASSERT_EQUAL_MEMORY_MESSAGE(&untouched, &addr, sizeof(addr), v->text);
    }
}

TEST_CASE("On no address text or no out: false", "[netcfg]")
{
    esp_ip6_addr_t addr;

    TEST_ASSERT_FALSE(netcfg_ip6_addr_parse(NULL, &addr));
    TEST_ASSERT_FALSE(netcfg_ip6_addr_parse("::1", NULL));
}

TEST_CASE("On writing an address: the RFC 5952 text", "[netcfg]")
{
    for (size_t i = 0; i < COUNT_OF(IP6_WRITE_VECTORS); i++) {
        const esp_ip6_addr_t addr = ip6_of(IP6_WRITE_VECTORS[i].groups);
        char text[NETCFG_IP6_TEXT_MAX];

        netcfg_ip6_addr_text(&addr, text);
        TEST_ASSERT_EQUAL_STRING(IP6_WRITE_VECTORS[i].canonical, text);
    }
}

TEST_CASE("On writing the longest address: 39 characters and the terminator fit NETCFG_IP6_TEXT_MAX", "[netcfg]")
{
    esp_ip6_addr_t addr = {0};
    char text[NETCFG_IP6_TEXT_MAX];

    memset(addr.addr, 0xff, sizeof(addr.addr));
    memset(text, UNTOUCHED, sizeof(text));
    netcfg_ip6_addr_text(&addr, text);
    TEST_ASSERT_EQUAL(39, strnlen(text, sizeof(text)));
}

TEST_CASE("On writing any accepted address: netcfg_ip6_addr_parse of the text gives the address back", "[netcfg]")
{
    for (size_t i = 0; i < COUNT_OF(IP6_PARSE_VECTORS); i++) {
        const ip6_parse_vector_t *v = &IP6_PARSE_VECTORS[i];

        if (!v->ok) {
            continue;
        }
        const esp_ip6_addr_t addr = ip6_of(v->groups);
        esp_ip6_addr_t back;
        char text[NETCFG_IP6_TEXT_MAX];

        netcfg_ip6_addr_text(&addr, text);
        TEST_ASSERT_EQUAL_STRING(v->canonical, text);
        TEST_ASSERT_TRUE_MESSAGE(netcfg_ip6_addr_parse(text, &back), text);
        TEST_ASSERT_EQUAL_HEX8_ARRAY_MESSAGE(addr.addr, back.addr, sizeof(addr.addr), text);
    }
}

TEST_CASE("On netcfg_ip6_mode_name: the wire name of each mode, NULL for any other value", "[netcfg]")
{
    TEST_ASSERT_EQUAL_STRING("slaac", netcfg_ip6_mode_name(NETCFG_IP6_SLAAC));
    TEST_ASSERT_EQUAL_STRING("static", netcfg_ip6_mode_name(NETCFG_IP6_STATIC));
    TEST_ASSERT_EQUAL_STRING("off", netcfg_ip6_mode_name(NETCFG_IP6_OFF));
    TEST_ASSERT_NULL(netcfg_ip6_mode_name((netcfg_ip6_mode_t)3));
    TEST_ASSERT_NULL(netcfg_ip6_mode_name((netcfg_ip6_mode_t)255));
}
