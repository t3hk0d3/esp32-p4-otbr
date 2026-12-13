#include <stdint.h>
#include <string.h>
#include "unity.h"
#include "br_core_router_ban.h"

static const uint8_t A[8] = {0xf4, 0xce, 0x36, 0xa1, 0xb2, 0xc3, 0xd4, 0xe5};
static const uint8_t B[8] = {1, 2, 3, 4, 5, 6, 7, 8};
static const uint8_t C[8] = {9, 9, 9, 9, 9, 9, 9, 9};

static void addr(uint8_t out[8], int n)
{
    memset(out, 0, 8);
    out[6] = (uint8_t)(n >> 8);
    out[7] = (uint8_t)n;
}

static void fill(br_core_router_ban_list_t *list, int n)
{
    memset(list, 0, sizeof(*list));
    for (int i = 0; i < n; i++) {
        uint8_t e[8];
        addr(e, i + 1);
        TEST_ASSERT_EQUAL(BR_CORE_ROUTER_BAN_ADDED, br_core_router_ban_list_add(list, e));
    }
}

TEST_CASE("16 hex digits, lower, upper or mixed case: ESP_OK and the 8 bytes", "[br_core]")
{
    uint8_t out[8] = {0};
    TEST_ASSERT_EQUAL(ESP_OK, br_core_router_ban_parse("f4ce36a1b2c3d4e5", 16, out));
    TEST_ASSERT_EQUAL_UINT8_ARRAY(A, out, 8);
    memset(out, 0, 8);
    TEST_ASSERT_EQUAL(ESP_OK, br_core_router_ban_parse("F4CE36A1B2C3D4E5", 16, out));
    TEST_ASSERT_EQUAL_UINT8_ARRAY(A, out, 8);
    memset(out, 0, 8);
    TEST_ASSERT_EQUAL(ESP_OK, br_core_router_ban_parse("F4ce36A1b2C3d4E5", 16, out));
    TEST_ASSERT_EQUAL_UINT8_ARRAY(A, out, 8);
}

static void assert_parse_rejected(const char *text)
{
    uint8_t out[8];
    memset(out, 0x5a, 8);
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, br_core_router_ban_parse(text, strlen(text), out));
    for (int i = 0; i < 8; i++) {
        TEST_ASSERT_EQUAL_UINT8(0x5a, out[i]);
    }
}

TEST_CASE("15 digits: ESP_ERR_INVALID_ARG, output untouched", "[br_core]")
{
    assert_parse_rejected("f4ce36a1b2c3d4e");
}

TEST_CASE("17 digits: ESP_ERR_INVALID_ARG, output untouched", "[br_core]")
{
    assert_parse_rejected("f4ce36a1b2c3d4e5a");
}

TEST_CASE("Empty text: ESP_ERR_INVALID_ARG, output untouched", "[br_core]")
{
    assert_parse_rejected("");
}

TEST_CASE("Non-hex character: ESP_ERR_INVALID_ARG, output untouched", "[br_core]")
{
    assert_parse_rejected("f4ce36a1b2c3d4eg");
    assert_parse_rejected("f4ce36a1 b2c3d4e");
}

TEST_CASE("Colon separators: ESP_ERR_INVALID_ARG, output untouched", "[br_core]")
{
    assert_parse_rejected("f4:ce:36:a1:b2:c3:d4:e5");
}

TEST_CASE("0x prefix: ESP_ERR_INVALID_ARG, output untouched", "[br_core]")
{
    assert_parse_rejected("0xf4ce36a1b2c3d4e5");
    assert_parse_rejected("0xf4ce36a1b2c3d4");
}

TEST_CASE("NULL text or an embedded terminator: ESP_ERR_INVALID_ARG", "[br_core]")
{
    uint8_t out[8];
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, br_core_router_ban_parse(NULL, 16, out));
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, br_core_router_ban_parse("f4ce36a1\0b2c3d4e", 16, out));
}

TEST_CASE("Any address: 16 lower-case hex digits and a terminator", "[br_core]")
{
    char text[BR_CORE_ROUTER_BAN_TEXT_LEN + 1];
    memset(text, 'x', sizeof(text));
    br_core_router_ban_format(A, text);
    TEST_ASSERT_EQUAL_STRING("f4ce36a1b2c3d4e5", text);
    uint8_t zero[8] = {0};
    br_core_router_ban_format(zero, text);
    TEST_ASSERT_EQUAL_STRING("0000000000000000", text);
}

TEST_CASE("New address, room left: ADDED, count grows, counters 0", "[br_core]")
{
    br_core_router_ban_list_t list;
    fill(&list, 1);
    TEST_ASSERT_EQUAL(BR_CORE_ROUTER_BAN_ADDED, br_core_router_ban_list_add(&list, A));
    TEST_ASSERT_EQUAL(2, list.count);
    TEST_ASSERT_EQUAL_UINT8_ARRAY(A, list.entries[1].ext, 8);
    TEST_ASSERT_EQUAL_UINT32(0, list.entries[1].refused);
    TEST_ASSERT_EQUAL_INT64(0, list.entries[1].last_refused_us);
}

TEST_CASE("Address already listed: PRESENT, list and counters unchanged", "[br_core]")
{
    br_core_router_ban_list_t list;
    memset(&list, 0, sizeof(list));
    br_core_router_ban_list_add(&list, A);
    br_core_router_ban_list_count_refusal(&list, 0, 777);
    br_core_router_ban_list_t before = list;
    TEST_ASSERT_EQUAL(BR_CORE_ROUTER_BAN_PRESENT, br_core_router_ban_list_add(&list, A));
    TEST_ASSERT_EQUAL_MEMORY(&before, &list, sizeof(list));
    TEST_ASSERT_EQUAL_UINT32(1, list.entries[0].refused);
}

TEST_CASE("16 entries listed: FULL, list unchanged", "[br_core]")
{
    br_core_router_ban_list_t list;
    fill(&list, BR_CORE_ROUTER_BAN_MAX);
    br_core_router_ban_list_t before = list;
    TEST_ASSERT_EQUAL(BR_CORE_ROUTER_BAN_FULL, br_core_router_ban_list_add(&list, A));
    TEST_ASSERT_EQUAL_MEMORY(&before, &list, sizeof(list));
    TEST_ASSERT_EQUAL(BR_CORE_ROUTER_BAN_MAX, list.count);
}

TEST_CASE("16 entries listed, address already listed: PRESENT, not FULL", "[br_core]")
{
    br_core_router_ban_list_t list;
    fill(&list, BR_CORE_ROUTER_BAN_MAX);
    uint8_t e[8];
    addr(e, 5);
    TEST_ASSERT_EQUAL(BR_CORE_ROUTER_BAN_PRESENT, br_core_router_ban_list_add(&list, e));
}

TEST_CASE("Listed address removed: true, the others keep order and counters", "[br_core]")
{
    br_core_router_ban_list_t list;
    memset(&list, 0, sizeof(list));
    br_core_router_ban_list_add(&list, A);
    br_core_router_ban_list_add(&list, B);
    br_core_router_ban_list_add(&list, C);
    br_core_router_ban_list_count_refusal(&list, 0, 100);
    br_core_router_ban_list_count_refusal(&list, 2, 300);
    br_core_router_ban_list_count_refusal(&list, 2, 400);
    TEST_ASSERT_TRUE(br_core_router_ban_list_remove(&list, B));
    TEST_ASSERT_EQUAL(2, list.count);
    TEST_ASSERT_EQUAL_UINT8_ARRAY(A, list.entries[0].ext, 8);
    TEST_ASSERT_EQUAL_UINT32(1, list.entries[0].refused);
    TEST_ASSERT_EQUAL_INT64(100, list.entries[0].last_refused_us);
    TEST_ASSERT_EQUAL_UINT8_ARRAY(C, list.entries[1].ext, 8);
    TEST_ASSERT_EQUAL_UINT32(2, list.entries[1].refused);
    TEST_ASSERT_EQUAL_INT64(400, list.entries[1].last_refused_us);
}

TEST_CASE("Address not listed, remove: false, list unchanged", "[br_core]")
{
    br_core_router_ban_list_t list;
    fill(&list, 3);
    br_core_router_ban_list_t before = list;
    TEST_ASSERT_FALSE(br_core_router_ban_list_remove(&list, A));
    TEST_ASSERT_EQUAL_MEMORY(&before, &list, sizeof(list));
}

TEST_CASE("Removed and added again: the new entry's counters are 0", "[br_core]")
{
    br_core_router_ban_list_t list;
    memset(&list, 0, sizeof(list));
    br_core_router_ban_list_add(&list, A);
    br_core_router_ban_list_count_refusal(&list, 0, 500);
    TEST_ASSERT_TRUE(br_core_router_ban_list_remove(&list, A));
    TEST_ASSERT_EQUAL(BR_CORE_ROUTER_BAN_ADDED, br_core_router_ban_list_add(&list, A));
    TEST_ASSERT_EQUAL_UINT32(0, list.entries[0].refused);
    TEST_ASSERT_EQUAL_INT64(0, list.entries[0].last_refused_us);
}

TEST_CASE("Listed address: find returns its index", "[br_core]")
{
    br_core_router_ban_list_t list;
    memset(&list, 0, sizeof(list));
    br_core_router_ban_list_add(&list, A);
    br_core_router_ban_list_add(&list, B);
    TEST_ASSERT_EQUAL(0, br_core_router_ban_list_find(&list, A));
    TEST_ASSERT_EQUAL(1, br_core_router_ban_list_find(&list, B));
}

TEST_CASE("Address not listed: find returns -1", "[br_core]")
{
    br_core_router_ban_list_t list;
    memset(&list, 0, sizeof(list));
    TEST_ASSERT_EQUAL(-1, br_core_router_ban_list_find(&list, A));
    br_core_router_ban_list_add(&list, B);
    TEST_ASSERT_EQUAL(-1, br_core_router_ban_list_find(&list, A));
}

TEST_CASE("Valid index: refused grows by one, last_refused_us is the given time", "[br_core]")
{
    br_core_router_ban_list_t list;
    memset(&list, 0, sizeof(list));
    br_core_router_ban_list_add(&list, A);
    br_core_router_ban_list_count_refusal(&list, 0, 1000);
    TEST_ASSERT_EQUAL_UINT32(1, list.entries[0].refused);
    TEST_ASSERT_EQUAL_INT64(1000, list.entries[0].last_refused_us);
    br_core_router_ban_list_count_refusal(&list, 0, 2000);
    TEST_ASSERT_EQUAL_UINT32(2, list.entries[0].refused);
    TEST_ASSERT_EQUAL_INT64(2000, list.entries[0].last_refused_us);
}

TEST_CASE("refused at UINT32_MAX: stays, last_refused_us is still updated", "[br_core]")
{
    br_core_router_ban_list_t list;
    memset(&list, 0, sizeof(list));
    br_core_router_ban_list_add(&list, A);
    list.entries[0].refused = UINT32_MAX;
    br_core_router_ban_list_count_refusal(&list, 0, 4242);
    TEST_ASSERT_EQUAL_UINT32(UINT32_MAX, list.entries[0].refused);
    TEST_ASSERT_EQUAL_INT64(4242, list.entries[0].last_refused_us);
}

TEST_CASE("Removing one entry leaves the others' counters alone", "[br_core]")
{
    br_core_router_ban_list_t list;
    memset(&list, 0, sizeof(list));
    br_core_router_ban_list_add(&list, A);
    br_core_router_ban_list_add(&list, B);
    br_core_router_ban_list_count_refusal(&list, 1, 900);
    TEST_ASSERT_TRUE(br_core_router_ban_list_remove(&list, A));
    TEST_ASSERT_EQUAL(1, list.count);
    TEST_ASSERT_EQUAL_UINT32(1, list.entries[0].refused);
    TEST_ASSERT_EQUAL_INT64(900, list.entries[0].last_refused_us);
}

TEST_CASE("Index outside the list: count_refusal does nothing", "[br_core]")
{
    br_core_router_ban_list_t list;
    fill(&list, 2);
    br_core_router_ban_list_t before = list;
    br_core_router_ban_list_count_refusal(&list, 2, 10);
    br_core_router_ban_list_count_refusal(&list, -1, 10);
    br_core_router_ban_list_count_refusal(&list, BR_CORE_ROUTER_BAN_MAX, 10);
    TEST_ASSERT_EQUAL_MEMORY(&before, &list, sizeof(list));
}

static void assert_blob_round_trip(int n)
{
    br_core_router_ban_list_t list, back;
    uint8_t blob[8 * BR_CORE_ROUTER_BAN_MAX];
    fill(&list, n);
    if (n > 0) {
        br_core_router_ban_list_count_refusal(&list, 0, 99); /* counters are not stored */
    }
    TEST_ASSERT_EQUAL(8 * n, br_core_router_ban_to_blob(&list, blob, sizeof(blob)));
    memset(&back, 0xff, sizeof(back));
    TEST_ASSERT_EQUAL(ESP_OK, br_core_router_ban_from_blob(&back, blob, 8 * n));
    TEST_ASSERT_EQUAL(n, back.count);
    for (int i = 0; i < n; i++) {
        TEST_ASSERT_EQUAL_UINT8_ARRAY(list.entries[i].ext, back.entries[i].ext, 8);
        TEST_ASSERT_EQUAL_UINT32(0, back.entries[i].refused);
        TEST_ASSERT_EQUAL_INT64(0, back.entries[i].last_refused_us);
    }
}

TEST_CASE("Round trip of 0 entries: same addresses, counters 0", "[br_core]")
{
    assert_blob_round_trip(0);
}

TEST_CASE("Round trip of 1 entry: same addresses, counters 0", "[br_core]")
{
    assert_blob_round_trip(1);
}

TEST_CASE("Round trip of 16 entries: same addresses in order, counters 0", "[br_core]")
{
    assert_blob_round_trip(16);
}

TEST_CASE("Blob length not a multiple of 8: ESP_ERR_INVALID_SIZE and an empty list", "[br_core]")
{
    br_core_router_ban_list_t list;
    fill(&list, 3);
    uint8_t blob[16] = {1};
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_SIZE, br_core_router_ban_from_blob(&list, blob, 7));
    TEST_ASSERT_EQUAL(0, list.count);
    fill(&list, 3);
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_SIZE, br_core_router_ban_from_blob(&list, blob, 12));
    TEST_ASSERT_EQUAL(0, list.count);
}

TEST_CASE("Blob above 128 bytes: ESP_ERR_INVALID_SIZE and an empty list", "[br_core]")
{
    br_core_router_ban_list_t list;
    fill(&list, 3);
    uint8_t blob[136] = {1};
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_SIZE, br_core_router_ban_from_blob(&list, blob, 136));
    TEST_ASSERT_EQUAL(0, list.count);
}

TEST_CASE("The same address twice in the blob: listed once", "[br_core]")
{
    br_core_router_ban_list_t list;
    uint8_t blob[24];
    memcpy(blob, A, 8);
    memcpy(blob + 8, B, 8);
    memcpy(blob + 16, A, 8);
    TEST_ASSERT_EQUAL(ESP_OK, br_core_router_ban_from_blob(&list, blob, 24));
    TEST_ASSERT_EQUAL(2, list.count);
    TEST_ASSERT_EQUAL_UINT8_ARRAY(A, list.entries[0].ext, 8);
    TEST_ASSERT_EQUAL_UINT8_ARRAY(B, list.entries[1].ext, 8);
}

TEST_CASE("to_blob with a buffer too small: returns 0", "[br_core]")
{
    br_core_router_ban_list_t list;
    fill(&list, 2);
    uint8_t blob[16];
    TEST_ASSERT_EQUAL(0, br_core_router_ban_to_blob(&list, blob, 15));
    TEST_ASSERT_EQUAL(16, br_core_router_ban_to_blob(&list, blob, 16));
}

TEST_CASE("Running, attached, leader: ACTIVE", "[br_core]")
{
    TEST_ASSERT_EQUAL(BR_CORE_ROUTER_BAN_ACTIVE, br_core_router_ban_state(true, true, true));
}

TEST_CASE("Running, attached, not leader: NOT_LEADER", "[br_core]")
{
    TEST_ASSERT_EQUAL(BR_CORE_ROUTER_BAN_NOT_LEADER, br_core_router_ban_state(true, true, false));
}

TEST_CASE("Running, not attached: NOT_ATTACHED", "[br_core]")
{
    TEST_ASSERT_EQUAL(BR_CORE_ROUTER_BAN_NOT_ATTACHED, br_core_router_ban_state(true, false, false));
    TEST_ASSERT_EQUAL(BR_CORE_ROUTER_BAN_NOT_ATTACHED, br_core_router_ban_state(true, false, true));
}

TEST_CASE("Not running, whatever the other two: NOT_RUNNING", "[br_core]")
{
    for (int i = 0; i < 4; i++) {
        TEST_ASSERT_EQUAL(BR_CORE_ROUTER_BAN_NOT_RUNNING, br_core_router_ban_state(false, i & 1, i & 2));
    }
}

static br_core_router_ban_release_t pick(bool leader, int table_id, int given_id, bool allocated, bool other,
                                         uint8_t *id)
{
    br_core_router_ban_release_in_t in = {
        .leader = leader,
        .table_id = table_id,
        .given_id = given_id,
        .given_allocated = allocated,
        .given_other_address = other,
    };
    return br_core_router_ban_pick_release(&in, id);
}

TEST_CASE("Not the leader: pick_release NOT_LEADER, id untouched", "[br_core]")
{
    uint8_t id = 0xee;
    TEST_ASSERT_EQUAL(BR_CORE_ROUTER_BAN_RELEASE_NOT_LEADER, pick(false, 7, 9, true, false, &id));
    TEST_ASSERT_EQUAL_UINT8(0xee, id);
}

TEST_CASE("The table holds an ID for the address: DONE with the table's ID", "[br_core]")
{
    uint8_t id = 0xee;
    TEST_ASSERT_EQUAL(BR_CORE_ROUTER_BAN_RELEASE_DONE, pick(true, 7, -1, false, false, &id));
    TEST_ASSERT_EQUAL_UINT8(7, id);
    id = 0xee;
    TEST_ASSERT_EQUAL(BR_CORE_ROUTER_BAN_RELEASE_DONE, pick(true, 0, 9, false, true, &id));
    TEST_ASSERT_EQUAL_UINT8(0, id);
}

TEST_CASE("No table ID, none given: ID_UNKNOWN, id untouched", "[br_core]")
{
    uint8_t id = 0xee;
    TEST_ASSERT_EQUAL(BR_CORE_ROUTER_BAN_RELEASE_ID_UNKNOWN, pick(true, -1, -1, false, false, &id));
    TEST_ASSERT_EQUAL_UINT8(0xee, id);
}

TEST_CASE("No table ID, given ID not allocated: ID_NOT_IN_USE, id untouched", "[br_core]")
{
    uint8_t id = 0xee;
    TEST_ASSERT_EQUAL(BR_CORE_ROUTER_BAN_RELEASE_ID_NOT_IN_USE, pick(true, -1, 9, false, false, &id));
    TEST_ASSERT_EQUAL_UINT8(0xee, id);
}

TEST_CASE("No table ID, given ID carries another known address: ID_OTHER_DEVICE, id untouched", "[br_core]")
{
    uint8_t id = 0xee;
    TEST_ASSERT_EQUAL(BR_CORE_ROUTER_BAN_RELEASE_ID_OTHER_DEVICE, pick(true, -1, 9, true, true, &id));
    TEST_ASSERT_EQUAL_UINT8(0xee, id);
}

TEST_CASE("No table ID, given ID allocated with no known address: DONE with the given ID", "[br_core]")
{
    uint8_t id = 0xee;
    TEST_ASSERT_EQUAL(BR_CORE_ROUTER_BAN_RELEASE_DONE, pick(true, -1, 9, true, false, &id));
    TEST_ASSERT_EQUAL_UINT8(9, id);
}
