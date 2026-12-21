#include <string.h>
#include "unity.h"
#include "unity_test_runner.h"
#include "netcfg_mcast.h"

// Multicast group table (issue 88): a fake EMAC records every op in order; each op has a forced result.

typedef enum { OP_ADD, OP_REMOVE, OP_SET_ALL } op_kind_t;

typedef struct {
    op_kind_t kind;
    uint8_t mac[NETCFG_MCAST_MAC_LEN];
    bool enable;
} op_t;

#define OPS_MAX 64

static struct {
    op_t op[OPS_MAX];
    size_t count;
    esp_err_t add_result;
    esp_err_t remove_result;
    esp_err_t set_all_result;
} s_fake;

static const uint8_t k_all_nodes[NETCFG_MCAST_MAC_LEN] = {0x33, 0x33, 0x00, 0x00, 0x00, 0x01};
static const uint8_t k_solicited[NETCFG_MCAST_MAC_LEN] = {0x33, 0x33, 0xff, 0xd2, 0xca, 0xfc};
static const uint8_t k_all_systems[NETCFG_MCAST_MAC_LEN] = {0x01, 0x00, 0x5e, 0x00, 0x00, 0x01};

static void record(op_kind_t kind, const uint8_t *mac, bool enable)
{
    TEST_ASSERT_LESS_THAN(OPS_MAX, s_fake.count);
    op_t *op = &s_fake.op[s_fake.count++];

    op->kind = kind;
    op->enable = enable;
    if (mac) {
        memcpy(op->mac, mac, NETCFG_MCAST_MAC_LEN);
    }
}

static esp_err_t fake_add(void *ctx, const uint8_t mac[NETCFG_MCAST_MAC_LEN])
{
    record(OP_ADD, mac, false);
    return s_fake.add_result;
}

static esp_err_t fake_remove(void *ctx, const uint8_t mac[NETCFG_MCAST_MAC_LEN])
{
    record(OP_REMOVE, mac, false);
    return s_fake.remove_result;
}

static esp_err_t fake_set_all(void *ctx, bool enable)
{
    record(OP_SET_ALL, NULL, enable);
    return s_fake.set_all_result;
}

static const netcfg_mcast_ops_t k_ops = {.add_filter = fake_add, .remove_filter = fake_remove, .set_all_multicast = fake_set_all};

static netcfg_mcast_t s_m;

static void fresh(void)
{
    memset(&s_fake, 0, sizeof(s_fake));
    netcfg_mcast_init(&s_m, &k_ops);
}

static void clear_ops(void)
{
    s_fake.count = 0;
}

static void assert_op(size_t i, op_kind_t kind, const uint8_t *mac)
{
    TEST_ASSERT_LESS_THAN(s_fake.count, i);
    TEST_ASSERT_EQUAL(kind, s_fake.op[i].kind);
    if (mac) {
        TEST_ASSERT_EQUAL_HEX8_ARRAY(mac, s_fake.op[i].mac, NETCFG_MCAST_MAC_LEN);
    }
}

// Distinct MAC number n: 33:33:00:00:01:nn.
static void nth_mac(uint8_t out[NETCFG_MCAST_MAC_LEN], uint8_t n)
{
    const uint8_t mac[NETCFG_MCAST_MAC_LEN] = {0x33, 0x33, 0x00, 0x00, 0x01, n};

    memcpy(out, mac, NETCFG_MCAST_MAC_LEN);
}

static void fill_table(void)
{
    uint8_t mac[NETCFG_MCAST_MAC_LEN];

    for (uint8_t i = 0; i < NETCFG_MCAST_GROUPS_MAX; i++) {
        nth_mac(mac, i);
        TEST_ASSERT_EQUAL(ESP_OK, netcfg_mcast_join(&s_m, mac));
    }
    clear_ops();
}

static void force_fallback(void)
{
    s_fake.add_result = ESP_FAIL;
    TEST_ASSERT_EQUAL(ESP_OK, netcfg_mcast_join(&s_m, k_all_systems));
    s_fake.add_result = ESP_OK;
    clear_ops();
}

/* ---- init ---- */

TEST_CASE("On a fresh table: it holds no groups", "[netcfg]")
{
    fresh();
    TEST_ASSERT_EQUAL(0, netcfg_mcast_refs(&s_m, k_all_nodes));
}

TEST_CASE("On a fresh table: pass-all-multicast is off", "[netcfg]")
{
    fresh();
    TEST_ASSERT_FALSE(netcfg_mcast_all_multicast(&s_m));
}

TEST_CASE("On a fresh table: no op is called", "[netcfg]")
{
    fresh();
    TEST_ASSERT_EQUAL(0, s_fake.count);
}

/* ---- join ---- */

TEST_CASE("On the first reference to a MAC with room in the filter: add_filter is called once with it", "[netcfg]")
{
    fresh();
    netcfg_mcast_join(&s_m, k_all_nodes);
    TEST_ASSERT_EQUAL(1, s_fake.count);
    assert_op(0, OP_ADD, k_all_nodes);
}

TEST_CASE("On the first reference to a MAC with room in the filter: ESP_OK is returned", "[netcfg]")
{
    fresh();
    TEST_ASSERT_EQUAL(ESP_OK, netcfg_mcast_join(&s_m, k_all_nodes));
}

TEST_CASE("On the first reference to a MAC with room in the filter: its reference count is 1", "[netcfg]")
{
    fresh();
    netcfg_mcast_join(&s_m, k_all_nodes);
    TEST_ASSERT_EQUAL(1, netcfg_mcast_refs(&s_m, k_all_nodes));
}

TEST_CASE("On two references to one MAC: add_filter is called only for the first", "[netcfg]")
{
    fresh();
    netcfg_mcast_join(&s_m, k_solicited);
    netcfg_mcast_join(&s_m, k_solicited);
    TEST_ASSERT_EQUAL(1, s_fake.count);
    assert_op(0, OP_ADD, k_solicited);
}

TEST_CASE("On two references to one MAC: its reference count is 2", "[netcfg]")
{
    fresh();
    netcfg_mcast_join(&s_m, k_solicited);
    netcfg_mcast_join(&s_m, k_solicited);
    TEST_ASSERT_EQUAL(2, netcfg_mcast_refs(&s_m, k_solicited));
}

TEST_CASE("On a failed add_filter: set_all_multicast(true) is called once", "[netcfg]")
{
    fresh();
    s_fake.add_result = ESP_FAIL;
    netcfg_mcast_join(&s_m, k_all_nodes);
    TEST_ASSERT_EQUAL(2, s_fake.count);
    assert_op(0, OP_ADD, k_all_nodes);
    assert_op(1, OP_SET_ALL, NULL);
    TEST_ASSERT_TRUE(s_fake.op[1].enable);
}

TEST_CASE("On a failed add_filter: ESP_OK is returned", "[netcfg]")
{
    fresh();
    s_fake.add_result = ESP_FAIL;
    TEST_ASSERT_EQUAL(ESP_OK, netcfg_mcast_join(&s_m, k_all_nodes));
}

TEST_CASE("On a failed add_filter: pass-all-multicast is on", "[netcfg]")
{
    fresh();
    s_fake.add_result = ESP_FAIL;
    netcfg_mcast_join(&s_m, k_all_nodes);
    TEST_ASSERT_TRUE(netcfg_mcast_all_multicast(&s_m));
}

TEST_CASE("On a failed add_filter: the MAC is counted without a filter slot", "[netcfg]")
{
    fresh();
    s_fake.add_result = ESP_FAIL;
    netcfg_mcast_join(&s_m, k_all_nodes);
    clear_ops();
    TEST_ASSERT_EQUAL(1, netcfg_mcast_refs(&s_m, k_all_nodes));
    TEST_ASSERT_EQUAL(ESP_OK, netcfg_mcast_leave(&s_m, k_all_nodes));
    TEST_ASSERT_EQUAL(0, s_fake.count); // never slotted: no remove_filter
}

TEST_CASE("On a join in pass-all-multicast: neither add_filter nor set_all_multicast is called", "[netcfg]")
{
    fresh();
    force_fallback();
    netcfg_mcast_join(&s_m, k_solicited);
    TEST_ASSERT_EQUAL(0, s_fake.count);
}

TEST_CASE("On a join in pass-all-multicast: ESP_OK is returned and the reference counted", "[netcfg]")
{
    fresh();
    force_fallback();
    TEST_ASSERT_EQUAL(ESP_OK, netcfg_mcast_join(&s_m, k_solicited));
    TEST_ASSERT_EQUAL(1, netcfg_mcast_refs(&s_m, k_solicited));
}

TEST_CASE("On a 17th distinct MAC: pass-all-multicast is turned on", "[netcfg]")
{
    uint8_t mac[NETCFG_MCAST_MAC_LEN];

    fresh();
    fill_table();
    nth_mac(mac, NETCFG_MCAST_GROUPS_MAX);
    netcfg_mcast_join(&s_m, mac);
    TEST_ASSERT_EQUAL(1, s_fake.count);
    assert_op(0, OP_SET_ALL, NULL);
    TEST_ASSERT_TRUE(s_fake.op[0].enable);
    TEST_ASSERT_TRUE(netcfg_mcast_all_multicast(&s_m));
}

TEST_CASE("On a 17th distinct MAC: ESP_OK is returned and the MAC is not counted", "[netcfg]")
{
    uint8_t mac[NETCFG_MCAST_MAC_LEN];

    fresh();
    fill_table();
    nth_mac(mac, NETCFG_MCAST_GROUPS_MAX);
    TEST_ASSERT_EQUAL(ESP_OK, netcfg_mcast_join(&s_m, mac));
    TEST_ASSERT_EQUAL(0, netcfg_mcast_refs(&s_m, mac));
}

TEST_CASE("On a 17th distinct MAC in pass-all-multicast: no op is called", "[netcfg]")
{
    uint8_t mac[NETCFG_MCAST_MAC_LEN];

    fresh();
    s_fake.add_result = ESP_FAIL;
    fill_table(); // the first add fails and turns pass-all-multicast on
    nth_mac(mac, NETCFG_MCAST_GROUPS_MAX);
    TEST_ASSERT_EQUAL(ESP_OK, netcfg_mcast_join(&s_m, mac));
    TEST_ASSERT_EQUAL(0, s_fake.count);
}

TEST_CASE("On a failed set_all_multicast: its error is returned", "[netcfg]")
{
    fresh();
    s_fake.add_result = ESP_FAIL;
    s_fake.set_all_result = ESP_ERR_TIMEOUT;
    TEST_ASSERT_EQUAL(ESP_ERR_TIMEOUT, netcfg_mcast_join(&s_m, k_all_nodes));
}

TEST_CASE("On a failed set_all_multicast: pass-all-multicast stays off", "[netcfg]")
{
    fresh();
    s_fake.add_result = ESP_FAIL;
    s_fake.set_all_result = ESP_ERR_TIMEOUT;
    netcfg_mcast_join(&s_m, k_all_nodes);
    TEST_ASSERT_FALSE(netcfg_mcast_all_multicast(&s_m));
}

TEST_CASE("On a failed set_all_multicast: the MAC is not counted", "[netcfg]")
{
    fresh();
    s_fake.add_result = ESP_FAIL;
    s_fake.set_all_result = ESP_ERR_TIMEOUT;
    netcfg_mcast_join(&s_m, k_all_nodes);
    TEST_ASSERT_EQUAL(0, netcfg_mcast_refs(&s_m, k_all_nodes));
}

TEST_CASE("On a NULL MAC: join returns ESP_ERR_INVALID_ARG and calls no op", "[netcfg]")
{
    fresh();
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, netcfg_mcast_join(&s_m, NULL));
    TEST_ASSERT_EQUAL(0, s_fake.count);
}

TEST_CASE("On any join order: every MAC gets one add_filter call, in join order", "[netcfg]")
{
    fresh();
    netcfg_mcast_join(&s_m, k_solicited);
    netcfg_mcast_join(&s_m, k_all_systems);
    netcfg_mcast_join(&s_m, k_all_nodes);
    netcfg_mcast_join(&s_m, k_solicited);
    TEST_ASSERT_EQUAL(3, s_fake.count);
    assert_op(0, OP_ADD, k_solicited);
    assert_op(1, OP_ADD, k_all_systems);
    assert_op(2, OP_ADD, k_all_nodes);
}

/* ---- leave ---- */

TEST_CASE("On the last reference to a slotted MAC: remove_filter is called once with it", "[netcfg]")
{
    fresh();
    netcfg_mcast_join(&s_m, k_solicited);
    clear_ops();
    netcfg_mcast_leave(&s_m, k_solicited);
    TEST_ASSERT_EQUAL(1, s_fake.count);
    assert_op(0, OP_REMOVE, k_solicited);
}

TEST_CASE("On the last reference to a slotted MAC: its reference count is 0", "[netcfg]")
{
    fresh();
    netcfg_mcast_join(&s_m, k_solicited);
    netcfg_mcast_leave(&s_m, k_solicited);
    TEST_ASSERT_EQUAL(0, netcfg_mcast_refs(&s_m, k_solicited));
}

TEST_CASE("On one of two references: no op is called and one reference is left", "[netcfg]")
{
    fresh();
    netcfg_mcast_join(&s_m, k_solicited);
    netcfg_mcast_join(&s_m, k_solicited);
    clear_ops();
    TEST_ASSERT_EQUAL(ESP_OK, netcfg_mcast_leave(&s_m, k_solicited));
    TEST_ASSERT_EQUAL(0, s_fake.count);
    TEST_ASSERT_EQUAL(1, netcfg_mcast_refs(&s_m, k_solicited));
}

TEST_CASE("On a leave after the fallback of a MAC that never got a slot: no op is called", "[netcfg]")
{
    fresh();
    force_fallback();
    netcfg_mcast_join(&s_m, k_solicited);
    TEST_ASSERT_EQUAL(ESP_OK, netcfg_mcast_leave(&s_m, k_solicited));
    TEST_ASSERT_EQUAL(0, s_fake.count);
    TEST_ASSERT_EQUAL(0, netcfg_mcast_refs(&s_m, k_solicited));
}

TEST_CASE("On a leave after the fallback of a slotted MAC: remove_filter frees its slot", "[netcfg]")
{
    fresh();
    netcfg_mcast_join(&s_m, k_solicited);
    force_fallback();
    netcfg_mcast_leave(&s_m, k_solicited);
    TEST_ASSERT_EQUAL(1, s_fake.count);
    assert_op(0, OP_REMOVE, k_solicited);
}

TEST_CASE("On a leave of an unknown MAC: ESP_ERR_NOT_FOUND and no op", "[netcfg]")
{
    fresh();
    TEST_ASSERT_EQUAL(ESP_ERR_NOT_FOUND, netcfg_mcast_leave(&s_m, k_solicited));
    TEST_ASSERT_EQUAL(0, s_fake.count);
}

TEST_CASE("On a failed remove_filter: its error is returned and the reference dropped", "[netcfg]")
{
    fresh();
    netcfg_mcast_join(&s_m, k_solicited);
    s_fake.remove_result = ESP_FAIL;
    TEST_ASSERT_EQUAL(ESP_FAIL, netcfg_mcast_leave(&s_m, k_solicited));
    TEST_ASSERT_EQUAL(0, netcfg_mcast_refs(&s_m, k_solicited));
}

/* ---- reset ---- */

static void slotted_and_fallback(void)
{
    fresh();
    netcfg_mcast_join(&s_m, k_all_nodes);
    netcfg_mcast_join(&s_m, k_solicited);
    netcfg_mcast_join(&s_m, k_solicited);
    force_fallback(); // k_all_systems counted without a slot
}

TEST_CASE("On a reset with slotted MACs and pass-all-multicast: remove_filter for every slotted MAC, then set_all_multicast(false)", "[netcfg]")
{
    slotted_and_fallback();
    netcfg_mcast_reset(&s_m);
    TEST_ASSERT_EQUAL(3, s_fake.count);
    assert_op(0, OP_REMOVE, k_all_nodes);
    assert_op(1, OP_REMOVE, k_solicited);
    assert_op(2, OP_SET_ALL, NULL);
    TEST_ASSERT_FALSE(s_fake.op[2].enable);
}

TEST_CASE("On a reset: the table is empty and pass-all-multicast is off", "[netcfg]")
{
    slotted_and_fallback();
    TEST_ASSERT_EQUAL(ESP_OK, netcfg_mcast_reset(&s_m));
    TEST_ASSERT_EQUAL(0, netcfg_mcast_refs(&s_m, k_all_nodes));
    TEST_ASSERT_EQUAL(0, netcfg_mcast_refs(&s_m, k_solicited));
    TEST_ASSERT_EQUAL(0, netcfg_mcast_refs(&s_m, k_all_systems));
    TEST_ASSERT_FALSE(netcfg_mcast_all_multicast(&s_m));
}

TEST_CASE("On a reset with failing ops: every op is tried and the first error returned", "[netcfg]")
{
    slotted_and_fallback();
    s_fake.remove_result = ESP_ERR_NOT_FOUND;
    s_fake.set_all_result = ESP_ERR_TIMEOUT;
    TEST_ASSERT_EQUAL(ESP_ERR_NOT_FOUND, netcfg_mcast_reset(&s_m));
    TEST_ASSERT_EQUAL(3, s_fake.count);
    TEST_ASSERT_EQUAL(0, netcfg_mcast_refs(&s_m, k_all_nodes));
}

TEST_CASE("On a reset of an empty, filtered table: no op is called and ESP_OK returned", "[netcfg]")
{
    fresh();
    TEST_ASSERT_EQUAL(ESP_OK, netcfg_mcast_reset(&s_m));
    TEST_ASSERT_EQUAL(0, s_fake.count);
}
