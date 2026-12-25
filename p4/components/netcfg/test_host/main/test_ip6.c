#include <string.h>
#include "cJSON.h"
#include "unity.h"
#include "unity_test_runner.h"
#include "netcfg_ip6.h"
#include "netcfg_priv.h"

#define BACKBONE true
#define NOT_BACKBONE false /* the other VLAN, the mesh or the NAT64 interface */

static netcfg_config_t two_vlans(netcfg_ip6_mode_t other_mode, size_t other_index)
{
    netcfg_config_t cfg = {.count = 2, .trel = true};
    const size_t backbone_index = 1 - other_index;

    cfg.vlans[backbone_index] = (netcfg_vlan_cfg_t) {
        .vlan = 49, .dhcp = true, .roles = NETCFG_ROLE_THREAD_BACKBONE
    };
    cfg.vlans[other_index] = (netcfg_vlan_cfg_t) {
        .vlan = 20, .dhcp = true, .roles = NETCFG_ROLE_ADMIN, .ip6 = {.mode = other_mode}
    };
    return cfg;
}

static void assert_plan(netcfg_ip6_mode_t mode, bool autoconfig, bool static_addr, bool drop_all)
{
    const netcfg_ip6_plan_t plan = netcfg_ip6_plan(mode);

    TEST_ASSERT_EQUAL_MESSAGE(autoconfig, plan.autoconfig, "autoconfig");
    TEST_ASSERT_EQUAL_MESSAGE(static_addr, plan.static_addr, "static_addr");
    TEST_ASSERT_EQUAL_MESSAGE(drop_all, plan.drop_all, "drop_all");
}

/* ---- netcfg_ip6_plan ---- */

TEST_CASE("On netcfg_ip6_plan of slaac: autoconfig only", "[netcfg]")
{
    assert_plan(NETCFG_IP6_SLAAC, true, false, false);
}

TEST_CASE("On netcfg_ip6_plan of static: static address only", "[netcfg]")
{
    assert_plan(NETCFG_IP6_STATIC, false, true, false);
}

TEST_CASE("On netcfg_ip6_plan of off or an unknown mode: drop everything, no address", "[netcfg]")
{
    assert_plan(NETCFG_IP6_OFF, false, false, true);
    assert_plan((netcfg_ip6_mode_t)3, false, false, true);
    assert_plan((netcfg_ip6_mode_t) -1, false, false, true);
}

/* ---- netcfg_ip6_other_mode ---- */

TEST_CASE("On netcfg_ip6_other_mode with one VLAN: slaac", "[netcfg]")
{
    netcfg_config_t cfg;

    netcfg_defaults(&cfg);
    TEST_ASSERT_EQUAL(NETCFG_IP6_SLAAC, netcfg_ip6_other_mode(&cfg));
}

TEST_CASE("On netcfg_ip6_other_mode with two VLANs: the mode of the one without thread-backbone, first or second", "[netcfg]")
{
    static const netcfg_ip6_mode_t modes[] = {NETCFG_IP6_STATIC, NETCFG_IP6_OFF, NETCFG_IP6_SLAAC};

    for (size_t i = 0; i < sizeof(modes) / sizeof(modes[0]); i++) {
        for (size_t other_index = 0; other_index < 2; other_index++) {
            const netcfg_config_t cfg = two_vlans(modes[i], other_index);

            TEST_ASSERT_EQUAL(modes[i], netcfg_ip6_other_mode(&cfg));
        }
    }
}

/* ---- netcfg_dns_target_slot(is_ipv4, removal, slot, from_backbone, last_slot_ipv4) ---- */

TEST_CASE("On netcfg_dns_target_slot with an IPv4 server from any interface: the slot it was given", "[netcfg]")
{
    for (int slot = 0; slot < NETCFG_DNS_SLOTS; slot++) {
        TEST_ASSERT_EQUAL(slot, netcfg_dns_target_slot(true, false, slot, BACKBONE, false));
        TEST_ASSERT_EQUAL(slot, netcfg_dns_target_slot(true, false, slot, NOT_BACKBONE, false));
        TEST_ASSERT_EQUAL(slot, netcfg_dns_target_slot(true, false, slot, BACKBONE, true));
        TEST_ASSERT_EQUAL(slot, netcfg_dns_target_slot(true, false, slot, NOT_BACKBONE, true));
    }
}

TEST_CASE("On netcfg_dns_target_slot with the first advertised server from the backbone: the last slot", "[netcfg]")
{
    TEST_ASSERT_EQUAL(2, netcfg_dns_target_slot(false, false, 0, BACKBONE, false));
}

TEST_CASE("On netcfg_dns_target_slot with the first advertised server while the last slot holds IPv4: dropped", "[netcfg]")
{
    TEST_ASSERT_EQUAL(-1, netcfg_dns_target_slot(false, false, 0, BACKBONE, true));
}

TEST_CASE("On netcfg_dns_target_slot with a further advertised server from the backbone: dropped", "[netcfg]")
{
    TEST_ASSERT_EQUAL(-1, netcfg_dns_target_slot(false, false, 1, BACKBONE, false));
    TEST_ASSERT_EQUAL(-1, netcfg_dns_target_slot(false, false, 2, BACKBONE, false));
}

TEST_CASE("On netcfg_dns_target_slot with a removal of the last slot from the backbone: the last slot", "[netcfg]")
{
    TEST_ASSERT_EQUAL(2, netcfg_dns_target_slot(false, true, 2, BACKBONE, false));
}

TEST_CASE("On netcfg_dns_target_slot with a removal while the last slot holds IPv4: dropped", "[netcfg]")
{
    TEST_ASSERT_EQUAL(-1, netcfg_dns_target_slot(false, true, 2, BACKBONE, true));
}

TEST_CASE("On netcfg_dns_target_slot with a removal of slot 0 or 1: dropped", "[netcfg]")
{
    TEST_ASSERT_EQUAL(-1, netcfg_dns_target_slot(false, true, 0, BACKBONE, false));
    TEST_ASSERT_EQUAL(-1, netcfg_dns_target_slot(false, true, 1, BACKBONE, false));
}

TEST_CASE("On netcfg_dns_target_slot with an IPv6 server or a removal off the backbone: dropped", "[netcfg]")
{
    for (int slot = 0; slot < NETCFG_DNS_SLOTS; slot++) {
        TEST_ASSERT_EQUAL(-1, netcfg_dns_target_slot(false, false, slot, NOT_BACKBONE, false));
        TEST_ASSERT_EQUAL(-1, netcfg_dns_target_slot(false, true, slot, NOT_BACKBONE, false));
    }
}

TEST_CASE("On netcfg_dns_target_slot with a slot outside 0..2: dropped", "[netcfg]")
{
    static const int slots[] = {-1, NETCFG_DNS_SLOTS, 255};

    for (size_t i = 0; i < sizeof(slots) / sizeof(slots[0]); i++) {
        TEST_ASSERT_EQUAL(-1, netcfg_dns_target_slot(true, false, slots[i], BACKBONE, false));
        TEST_ASSERT_EQUAL(-1, netcfg_dns_target_slot(false, false, slots[i], BACKBONE, false));
        TEST_ASSERT_EQUAL(-1, netcfg_dns_target_slot(false, true, slots[i], BACKBONE, false));
    }
}

TEST_CASE("On netcfg_dns_target_slot with an IPv4 removal: dropped", "[netcfg]")
{
    for (int slot = 0; slot < NETCFG_DNS_SLOTS; slot++) {
        TEST_ASSERT_EQUAL(-1, netcfg_dns_target_slot(true, true, slot, BACKBONE, false));
    }
}

/* ---- netcfg_dns_hidden_fallback ---- */

TEST_CASE("On netcfg_dns_hidden_fallback of an IPv6 server in the last slot: hidden only next to an IPv4 one", "[netcfg]")
{
    TEST_ASSERT_TRUE(netcfg_dns_hidden_fallback(NETCFG_DNS_SLOTS - 1, true, true));
    TEST_ASSERT_FALSE(netcfg_dns_hidden_fallback(NETCFG_DNS_SLOTS - 1, true, false));
}

TEST_CASE("On netcfg_dns_hidden_fallback of an IPv4 server or another slot: never hidden", "[netcfg]")
{
    TEST_ASSERT_FALSE(netcfg_dns_hidden_fallback(NETCFG_DNS_SLOTS - 1, false, true));
    for (int slot = 0; slot < NETCFG_DNS_SLOTS - 1; slot++) {
        TEST_ASSERT_FALSE(netcfg_dns_hidden_fallback(slot, true, true));
        TEST_ASSERT_FALSE(netcfg_dns_hidden_fallback(slot, false, true));
    }
}

/* ---- netcfg_dns_servers_cjson ---- */

TEST_CASE("On netcfg_dns_servers_cjson with some empty texts: 3 entries, null for an empty one", "[netcfg]")
{
    const char servers[NETCFG_DNS_SLOTS][NETCFG_IP6_TEXT_MAX] = {"10.0.20.1", "", "fd00:20::53"};
    cJSON *list = netcfg_dns_servers_cjson(servers);

    TEST_ASSERT_NOT_NULL(list);
    char *text = cJSON_PrintUnformatted(list);

    cJSON_Delete(list);
    TEST_ASSERT_EQUAL_STRING("[\"10.0.20.1\",null,\"fd00:20::53\"]", text);
    cJSON_free(text);
}
