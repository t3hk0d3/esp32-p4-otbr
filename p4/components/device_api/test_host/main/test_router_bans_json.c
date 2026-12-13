#include <string.h>
#include "unity.h"
#include "unity_test_runner.h"
#include "cJSON.h"
#include "router_bans_json.h"

static esp_err_t parse(const char *body, device_api_router_bans_post_t *out, const char **field)
{
    memset(out, 0, sizeof(*out));
    return device_api_router_bans_parse(body, out, field);
}

static void expect_bad(const char *body, const char *want_field)
{
    device_api_router_bans_post_t post;
    const char *field = NULL;

    TEST_ASSERT_EQUAL_INT_MESSAGE(ESP_ERR_INVALID_ARG, parse(body, &post, &field), body);
    TEST_ASSERT_NOT_NULL_MESSAGE(field, body);
    TEST_ASSERT_EQUAL_STRING_MESSAGE(want_field, field, body);
}

static void expect_path_bad(const char *uri)
{
    uint8_t ext[8] = {0};

    TEST_ASSERT_EQUAL_INT_MESSAGE(ESP_ERR_INVALID_ARG, device_api_router_bans_path(uri, ext), uri);
}

static const uint8_t EXT_A[8] = {0xf4, 0xce, 0x36, 0xa1, 0xb2, 0xc3, 0xd4, 0xe5};
static const uint8_t EXT_B[8] = {0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08};

static br_core_router_ban_snapshot_t two_entries(void)
{
    br_core_router_ban_snapshot_t s;

    memset(&s, 0, sizeof(s));
    memcpy(s.list.entries[0].ext, EXT_A, 8);
    s.list.entries[0].refused = 3;
    s.list.entries[0].last_refused_us = 9000000;
    memcpy(s.list.entries[1].ext, EXT_B, 8);
    s.list.count = 2;
    s.router_id[0] = 12;
    s.router_id[1] = -1;
    s.state_known = true;
    s.state = BR_CORE_ROUTER_BAN_ACTIVE;
    s.now_us = 50500000;
    return s;
}

/* ---- parse ---- */

TEST_CASE("Router bans POST address only: ok, release false, router_id -1", "[device_api]")
{
    device_api_router_bans_post_t post;
    const char *field = NULL;

    TEST_ASSERT_EQUAL_INT(ESP_OK, parse("{\"ext_address\":\"f4ce36a1b2c3d4e5\"}", &post, &field));
    TEST_ASSERT_EQUAL_UINT8_ARRAY(EXT_A, post.ext, 8);
    TEST_ASSERT_FALSE(post.release);
    TEST_ASSERT_EQUAL_INT(-1, post.router_id);
}

TEST_CASE("Router bans POST upper-case address: ok, same bytes", "[device_api]")
{
    device_api_router_bans_post_t post;
    const char *field = NULL;

    TEST_ASSERT_EQUAL_INT(ESP_OK, parse("{\"ext_address\":\"F4CE36A1B2C3D4E5\"}", &post, &field));
    TEST_ASSERT_EQUAL_UINT8_ARRAY(EXT_A, post.ext, 8);
}

TEST_CASE("Router bans POST release true, router_id 12: ok, release, 12", "[device_api]")
{
    device_api_router_bans_post_t post;
    const char *field = NULL;

    TEST_ASSERT_EQUAL_INT(ESP_OK, parse("{\"ext_address\":\"f4ce36a1b2c3d4e5\",\"release\":true,\"router_id\":12}", &post, &field));
    TEST_ASSERT_TRUE(post.release);
    TEST_ASSERT_EQUAL_INT(12, post.router_id);
}

TEST_CASE("Router bans POST router_id 12.0: counts as 12", "[device_api]")
{
    device_api_router_bans_post_t post;
    const char *field = NULL;

    TEST_ASSERT_EQUAL_INT(ESP_OK, parse("{\"ext_address\":\"f4ce36a1b2c3d4e5\",\"release\":true,\"router_id\":12.0}", &post, &field));
    TEST_ASSERT_TRUE(post.release);
    TEST_ASSERT_EQUAL_INT(12, post.router_id);
}

TEST_CASE("Router bans POST router_id 0 and 62: ok at the limits", "[device_api]")
{
    device_api_router_bans_post_t post;
    const char *field = NULL;

    TEST_ASSERT_EQUAL_INT(ESP_OK, parse("{\"ext_address\":\"f4ce36a1b2c3d4e5\",\"router_id\":0}", &post, &field));
    TEST_ASSERT_EQUAL_INT(0, post.router_id);
    TEST_ASSERT_EQUAL_INT(ESP_OK, parse("{\"ext_address\":\"f4ce36a1b2c3d4e5\",\"router_id\":62}", &post, &field));
    TEST_ASSERT_EQUAL_INT(62, post.router_id);
}

TEST_CASE("Router bans POST router_id with release false: ok, the value is checked and kept", "[device_api]")
{
    device_api_router_bans_post_t post;
    const char *field = NULL;

    TEST_ASSERT_EQUAL_INT(ESP_OK, parse("{\"ext_address\":\"f4ce36a1b2c3d4e5\",\"release\":false,\"router_id\":7}", &post, &field));
    TEST_ASSERT_FALSE(post.release);
    TEST_ASSERT_EQUAL_INT(7, post.router_id);
}

TEST_CASE("Router bans POST router_id without release: ok, the value is checked and kept", "[device_api]")
{
    device_api_router_bans_post_t post;
    const char *field = NULL;

    TEST_ASSERT_EQUAL_INT(ESP_OK, parse("{\"ext_address\":\"f4ce36a1b2c3d4e5\",\"router_id\":7}", &post, &field));
    TEST_ASSERT_FALSE(post.release);
    TEST_ASSERT_EQUAL_INT(7, post.router_id);
}

TEST_CASE("Router bans POST router_id out of range without release: field router_id", "[device_api]")
{
    expect_bad("{\"ext_address\":\"f4ce36a1b2c3d4e5\",\"release\":false,\"router_id\":63}", "router_id");
    expect_bad("{\"ext_address\":\"f4ce36a1b2c3d4e5\",\"router_id\":-1}", "router_id");
}

TEST_CASE("Router bans POST address missing or not a string: field ext_address", "[device_api]")
{
    expect_bad("{}", "ext_address");
    expect_bad("{\"release\":true}", "ext_address");
    expect_bad("{\"ext_address\":null}", "ext_address");
    expect_bad("{\"ext_address\":1234567890123456}", "ext_address");
    expect_bad("{\"ext_address\":true}", "ext_address");
}

TEST_CASE("Router bans POST address as people paste it: field ext_address", "[device_api]")
{
    expect_bad("{\"ext_address\":\"f4:ce:36:a1:b2:c3:d4:e5\"}", "ext_address");
    expect_bad("{\"ext_address\":\"0xf4ce36a1b2c3d4e5\"}", "ext_address");
    expect_bad("{\"ext_address\":\"f4ce36a1b2c3d4e\"}", "ext_address");
    expect_bad("{\"ext_address\":\"f4ce36a1b2c3d4e5a\"}", "ext_address");
    expect_bad("{\"ext_address\":\"\"}", "ext_address");
    expect_bad("{\"ext_address\":\"g4ce36a1b2c3d4e5\"}", "ext_address");
}

TEST_CASE("Router bans POST address wrong and release wrong: ext_address is reported first", "[device_api]")
{
    expect_bad("{\"ext_address\":\"zz\",\"release\":1,\"router_id\":99}", "ext_address");
}

TEST_CASE("Router bans POST release not a boolean: field release", "[device_api]")
{
    expect_bad("{\"ext_address\":\"f4ce36a1b2c3d4e5\",\"release\":1}", "release");
    expect_bad("{\"ext_address\":\"f4ce36a1b2c3d4e5\",\"release\":\"true\"}", "release");
    expect_bad("{\"ext_address\":\"f4ce36a1b2c3d4e5\",\"release\":null}", "release");
}

TEST_CASE("Router bans POST release wrong and router_id wrong: release is reported first", "[device_api]")
{
    expect_bad("{\"ext_address\":\"f4ce36a1b2c3d4e5\",\"release\":1,\"router_id\":99}", "release");
}

TEST_CASE("Router bans POST router_id 12.5, \"12\", null, -1, 63: field router_id", "[device_api]")
{
    expect_bad("{\"ext_address\":\"f4ce36a1b2c3d4e5\",\"release\":true,\"router_id\":12.5}", "router_id");
    expect_bad("{\"ext_address\":\"f4ce36a1b2c3d4e5\",\"release\":true,\"router_id\":\"12\"}", "router_id");
    expect_bad("{\"ext_address\":\"f4ce36a1b2c3d4e5\",\"release\":true,\"router_id\":null}", "router_id");
    expect_bad("{\"ext_address\":\"f4ce36a1b2c3d4e5\",\"release\":true,\"router_id\":-1}", "router_id");
    expect_bad("{\"ext_address\":\"f4ce36a1b2c3d4e5\",\"release\":true,\"router_id\":63}", "router_id");
}

TEST_CASE("Router bans POST not a JSON object: field body", "[device_api]")
{
    expect_bad("", "body");
    expect_bad("not json", "body");
    expect_bad("[]", "body");
    expect_bad("\"f4ce36a1b2c3d4e5\"", "body");
    expect_bad("12", "body");
}

// cJSON decodes \u0000 into a zero byte that ends the C string early: the address would pass as its first 16 digits.
TEST_CASE("Router bans POST escaped zero character anywhere: field body", "[device_api]")
{
    expect_bad("{\"ext_address\":\"0102030405060708\\u0000suffix\"}", "body");
    expect_bad("{\"ext_address\":\"0102030405060708\\u0000\"}", "body");
    expect_bad("{\"ext_address\":\"f4ce36a1b2c3d4e5\",\"note\":\"a\\u0000b\"}", "body");
    expect_bad("{\"ext_address\":\"f4ce36a1b2c3d4e5\",\"note\":\"a\\\\\\u0000b\"}", "body"); // escaped backslash, then \u0000
}

TEST_CASE("Router bans POST the text \\u0000 behind an escaped backslash: ok, not an escape", "[device_api]")
{
    device_api_router_bans_post_t post;
    const char *field = NULL;

    TEST_ASSERT_EQUAL_INT(ESP_OK, parse("{\"ext_address\":\"f4ce36a1b2c3d4e5\",\"note\":\"a\\\\u0000b\"}", &post, &field));
    TEST_ASSERT_EQUAL_UINT8_ARRAY(EXT_A, post.ext, 8);
}

TEST_CASE("Router bans POST unknown keys: ignored", "[device_api]")
{
    device_api_router_bans_post_t post;
    const char *field = NULL;

    TEST_ASSERT_EQUAL_INT(ESP_OK, parse("{\"ext_address\":\"f4ce36a1b2c3d4e5\",\"note\":\"x\",\"extra\":[1]}", &post, &field));
    TEST_ASSERT_EQUAL_UINT8_ARRAY(EXT_A, post.ext, 8);
}

/* ---- path ---- */

TEST_CASE("Router bans path prefix plus 16 hex digits: ok and the bytes", "[device_api]")
{
    uint8_t ext[8] = {0};

    TEST_ASSERT_EQUAL_INT(ESP_OK, device_api_router_bans_path(DEVICE_API_ROUTER_BANS_PREFIX "f4ce36a1b2c3d4e5", ext));
    TEST_ASSERT_EQUAL_UINT8_ARRAY(EXT_A, ext, 8);
}

TEST_CASE("Router bans path upper-case digits: ok and the bytes", "[device_api]")
{
    uint8_t ext[8] = {0};

    TEST_ASSERT_EQUAL_INT(ESP_OK, device_api_router_bans_path(DEVICE_API_ROUTER_BANS_PREFIX "F4CE36A1B2C3D4E5", ext));
    TEST_ASSERT_EQUAL_UINT8_ARRAY(EXT_A, ext, 8);
}

TEST_CASE("Router bans path with a query string: the query is ignored", "[device_api]")
{
    uint8_t ext[8] = {0};

    TEST_ASSERT_EQUAL_INT(ESP_OK, device_api_router_bans_path(DEVICE_API_ROUTER_BANS_PREFIX "f4ce36a1b2c3d4e5?x=1", ext));
    TEST_ASSERT_EQUAL_UINT8_ARRAY(EXT_A, ext, 8);
}

TEST_CASE("Router bans path empty address: ESP_ERR_INVALID_ARG", "[device_api]")
{
    expect_path_bad(DEVICE_API_ROUTER_BANS_PREFIX);
    expect_path_bad(DEVICE_API_ROUTER_BANS_PREFIX "?x=1");
}

TEST_CASE("Router bans path extra segment: ESP_ERR_INVALID_ARG", "[device_api]")
{
    expect_path_bad(DEVICE_API_ROUTER_BANS_PREFIX "f4ce36a1b2c3d4e5/");
    expect_path_bad(DEVICE_API_ROUTER_BANS_PREFIX "f4ce36a1b2c3d4e5/x");
}

TEST_CASE("Router bans path bad digits or length: ESP_ERR_INVALID_ARG", "[device_api]")
{
    expect_path_bad(DEVICE_API_ROUTER_BANS_PREFIX "f4ce36a1b2c3d4e");
    expect_path_bad(DEVICE_API_ROUTER_BANS_PREFIX "f4ce36a1b2c3d4e5a");
    expect_path_bad(DEVICE_API_ROUTER_BANS_PREFIX "g4ce36a1b2c3d4e5");
    expect_path_bad(DEVICE_API_ROUTER_BANS_PREFIX "f4:ce:36:a1:b2:c3:d4:e5");
}

/* ---- json ---- */

TEST_CASE("Router bans json active with two entries: active, capacity, router_id on the first only", "[device_api]")
{
    br_core_router_ban_snapshot_t s = two_entries();
    char buf[512];

    TEST_ASSERT_GREATER_THAN_INT(0, device_api_router_bans_json(buf, sizeof(buf), &s, NULL));
    TEST_ASSERT_EQUAL_STRING("{\"active\":true,\"capacity\":16,\"bans\":["
                             "{\"ext_address\":\"f4ce36a1b2c3d4e5\",\"router_id\":12,\"refused\":3,\"last_refused_s\":41},"
                             "{\"ext_address\":\"0102030405060708\",\"refused\":0}]}",
                             buf);
}

TEST_CASE("Router bans json active: the other entry has refused 0 and no router_id or last_refused_s", "[device_api]")
{
    br_core_router_ban_snapshot_t s = two_entries();
    char buf[512];
    const cJSON *bans;
    const cJSON *second;

    TEST_ASSERT_GREATER_THAN_INT(0, device_api_router_bans_json(buf, sizeof(buf), &s, NULL));
    cJSON *json = cJSON_Parse(buf);
    TEST_ASSERT_NOT_NULL(json);
    bans = cJSON_GetObjectItemCaseSensitive(json, "bans");
    second = cJSON_GetArrayItem(bans, 1);
    TEST_ASSERT_EQUAL_DOUBLE(0, cJSON_GetObjectItemCaseSensitive(second, "refused")->valuedouble);
    TEST_ASSERT_NULL(cJSON_GetObjectItemCaseSensitive(second, "router_id"));
    TEST_ASSERT_NULL(cJSON_GetObjectItemCaseSensitive(second, "last_refused_s"));
    cJSON_Delete(json);
}

TEST_CASE("Router bans json last_refused_s: whole seconds, never negative", "[device_api]")
{
    br_core_router_ban_snapshot_t s = two_entries();
    char buf[512];

    s.list.entries[0].last_refused_us = 1000000;
    s.now_us = 1999999;
    TEST_ASSERT_GREATER_THAN_INT(0, device_api_router_bans_json(buf, sizeof(buf), &s, NULL));
    TEST_ASSERT_NOT_NULL(strstr(buf, "\"last_refused_s\":0}"));
    s.now_us = 500000; /* before the stamp */
    TEST_ASSERT_GREATER_THAN_INT(0, device_api_router_bans_json(buf, sizeof(buf), &s, NULL));
    TEST_ASSERT_NOT_NULL(strstr(buf, "\"last_refused_s\":0}"));
}

TEST_CASE("Router bans json refused at the maximum: written whole", "[device_api]")
{
    br_core_router_ban_snapshot_t s = two_entries();
    char buf[512];

    s.list.entries[0].refused = UINT32_MAX;
    TEST_ASSERT_GREATER_THAN_INT(0, device_api_router_bans_json(buf, sizeof(buf), &s, NULL));
    TEST_ASSERT_NOT_NULL(strstr(buf, "\"refused\":4294967295"));
}

TEST_CASE("Router bans json not leader: active false, reason, no router_id", "[device_api]")
{
    br_core_router_ban_snapshot_t s = two_entries();
    char buf[512];

    s.state = BR_CORE_ROUTER_BAN_NOT_LEADER;
    TEST_ASSERT_GREATER_THAN_INT(0, device_api_router_bans_json(buf, sizeof(buf), &s, NULL));
    TEST_ASSERT_NOT_NULL(strstr(buf, "{\"active\":false,\"reason\":\"not_leader\",\"capacity\":16,"));
    TEST_ASSERT_NULL(strstr(buf, "router_id"));
}

TEST_CASE("Router bans json not attached and not running: the reason names the state", "[device_api]")
{
    br_core_router_ban_snapshot_t s = two_entries();
    char buf[512];

    s.state = BR_CORE_ROUTER_BAN_NOT_ATTACHED;
    TEST_ASSERT_GREATER_THAN_INT(0, device_api_router_bans_json(buf, sizeof(buf), &s, NULL));
    TEST_ASSERT_NOT_NULL(strstr(buf, "\"active\":false,\"reason\":\"not_attached\""));
    s.state = BR_CORE_ROUTER_BAN_NOT_RUNNING;
    TEST_ASSERT_GREATER_THAN_INT(0, device_api_router_bans_json(buf, sizeof(buf), &s, NULL));
    TEST_ASSERT_NOT_NULL(strstr(buf, "\"active\":false,\"reason\":\"not_running\""));
}

TEST_CASE("Router bans json partial: partial true, no active, reason or router_id, the list and counters", "[device_api]")
{
    br_core_router_ban_snapshot_t s = two_entries();
    char buf[512];

    s.partial = true;
    s.state_known = false;
    TEST_ASSERT_GREATER_THAN_INT(0, device_api_router_bans_json(buf, sizeof(buf), &s, NULL));
    TEST_ASSERT_EQUAL_STRING("{\"capacity\":16,\"bans\":["
                             "{\"ext_address\":\"f4ce36a1b2c3d4e5\",\"refused\":3,\"last_refused_s\":41},"
                             "{\"ext_address\":\"0102030405060708\",\"refused\":0}],\"partial\":true}",
                             buf);
}

TEST_CASE("Router bans json partial with a stale state: still no active, reason or router_id", "[device_api]")
{
    br_core_router_ban_snapshot_t s = two_entries();
    char buf[512];

    s.partial = true; /* state_known and state ACTIVE left over */
    TEST_ASSERT_GREATER_THAN_INT(0, device_api_router_bans_json(buf, sizeof(buf), &s, NULL));
    TEST_ASSERT_NULL(strstr(buf, "active"));
    TEST_ASSERT_NULL(strstr(buf, "reason"));
    TEST_ASSERT_NULL(strstr(buf, "router_id"));
    TEST_ASSERT_NOT_NULL(strstr(buf, "\"partial\":true"));
}

TEST_CASE("Router bans json state not known and not partial: no active and no reason", "[device_api]")
{
    br_core_router_ban_snapshot_t s = two_entries();
    char buf[512];

    s.state_known = false;
    s.state = BR_CORE_ROUTER_BAN_NOT_LEADER;
    TEST_ASSERT_GREATER_THAN_INT(0, device_api_router_bans_json(buf, sizeof(buf), &s, NULL));
    TEST_ASSERT_NULL(strstr(buf, "active"));
    TEST_ASSERT_NULL(strstr(buf, "reason"));
    TEST_ASSERT_NULL(strstr(buf, "partial"));
    TEST_ASSERT_NULL(strstr(buf, "router_id"));
}

TEST_CASE("Router bans json empty list: bans is an empty array", "[device_api]")
{
    br_core_router_ban_snapshot_t s;
    char buf[128];

    memset(&s, 0, sizeof(s));
    s.state_known = true;
    s.state = BR_CORE_ROUTER_BAN_ACTIVE;
    TEST_ASSERT_GREATER_THAN_INT(0, device_api_router_bans_json(buf, sizeof(buf), &s, NULL));
    TEST_ASSERT_EQUAL_STRING("{\"active\":true,\"capacity\":16,\"bans\":[]}", buf);
}

TEST_CASE("Router bans json reply released false with a detail: released and detail after the GET fields", "[device_api]")
{
    br_core_router_ban_snapshot_t s = two_entries();
    const device_api_router_bans_reply_t reply = {.has_released = true, .released = false, .detail = "router id not known"};
    char buf[512];

    TEST_ASSERT_GREATER_THAN_INT(0, device_api_router_bans_json(buf, sizeof(buf), &s, &reply));
    TEST_ASSERT_EQUAL_STRING("{\"active\":true,\"capacity\":16,\"bans\":["
                             "{\"ext_address\":\"f4ce36a1b2c3d4e5\",\"router_id\":12,\"refused\":3,\"last_refused_s\":41},"
                             "{\"ext_address\":\"0102030405060708\",\"refused\":0}],"
                             "\"released\":false,\"detail\":\"router id not known\"}",
                             buf);
}

TEST_CASE("Router bans json reply released true: released true and no detail", "[device_api]")
{
    br_core_router_ban_snapshot_t s = two_entries();
    const device_api_router_bans_reply_t reply = {.has_released = true, .released = true, .detail = NULL};
    char buf[512];

    TEST_ASSERT_GREATER_THAN_INT(0, device_api_router_bans_json(buf, sizeof(buf), &s, &reply));
    TEST_ASSERT_NOT_NULL(strstr(buf, "],\"released\":true}"));
    TEST_ASSERT_NULL(strstr(buf, "detail"));
}

TEST_CASE("Router bans json reply without has_released: no released and no detail", "[device_api]")
{
    br_core_router_ban_snapshot_t s = two_entries();
    const device_api_router_bans_reply_t reply = {.has_released = false, .released = false, .detail = "busy"};
    char buf[512];

    TEST_ASSERT_GREATER_THAN_INT(0, device_api_router_bans_json(buf, sizeof(buf), &s, &reply));
    TEST_ASSERT_NULL(strstr(buf, "released"));
    TEST_ASSERT_NULL(strstr(buf, "detail"));
}

TEST_CASE("Router bans json 16 entries with every field: fits 2048 bytes and parses", "[device_api]")
{
    br_core_router_ban_snapshot_t s;
    const device_api_router_bans_reply_t reply = {.has_released = true, .released = false,
                                                  .detail = "router id belongs to another device"
                                                 };
    char buf[2048];

    memset(&s, 0, sizeof(s));
    for (int i = 0; i < BR_CORE_ROUTER_BAN_MAX; i++) {
        memset(s.list.entries[i].ext, 0xff - i, 8);
        s.list.entries[i].refused = UINT32_MAX;
        s.list.entries[i].last_refused_us = 1;
        s.router_id[i] = 62;
    }
    s.list.count = BR_CORE_ROUTER_BAN_MAX;
    s.state_known = true;
    s.state = BR_CORE_ROUTER_BAN_ACTIVE;
    s.now_us = INT64_C(9000000000000);

    const int n = device_api_router_bans_json(buf, sizeof(buf), &s, &reply);

    TEST_ASSERT_GREATER_THAN_INT(0, n);
    TEST_ASSERT_LESS_THAN_INT(sizeof(buf), n);
    TEST_ASSERT_EQUAL_INT((int)strlen(buf), n);
    cJSON *json = cJSON_Parse(buf);
    TEST_ASSERT_NOT_NULL(json);
    TEST_ASSERT_EQUAL_INT(BR_CORE_ROUTER_BAN_MAX, cJSON_GetArraySize(cJSON_GetObjectItemCaseSensitive(json, "bans")));
    cJSON_Delete(json);
}

TEST_CASE("Router bans json buffer too small: returns -1", "[device_api]")
{
    br_core_router_ban_snapshot_t s = two_entries();
    char buf[512];
    char tiny[16];
    const int need = device_api_router_bans_json(buf, sizeof(buf), &s, NULL);

    TEST_ASSERT_GREATER_THAN_INT(0, need);
    TEST_ASSERT_EQUAL_INT(-1, device_api_router_bans_json(tiny, sizeof(tiny), &s, NULL));
    TEST_ASSERT_EQUAL_INT(-1, device_api_router_bans_json(buf, (size_t)need, &s, NULL)); /* no room for the terminator */
    TEST_ASSERT_EQUAL_INT(need, device_api_router_bans_json(buf, (size_t)need + 1, &s, NULL));
    TEST_ASSERT_EQUAL_INT(-1, device_api_router_bans_json(buf, 0, &s, NULL));
}

/* ---- release_detail ---- */

TEST_CASE("Router bans release detail per result: the spec's text", "[device_api]")
{
    br_core_router_ban_add_result_t r;

    memset(&r, 0, sizeof(r));
    r.release = BR_CORE_ROUTER_BAN_RELEASE_NOT_LEADER;
    TEST_ASSERT_EQUAL_STRING("not leader", device_api_router_bans_release_detail(&r));
    r.release = BR_CORE_ROUTER_BAN_RELEASE_ID_UNKNOWN;
    TEST_ASSERT_EQUAL_STRING("router id not known", device_api_router_bans_release_detail(&r));
    r.release = BR_CORE_ROUTER_BAN_RELEASE_ID_NOT_IN_USE;
    TEST_ASSERT_EQUAL_STRING("router id not in use", device_api_router_bans_release_detail(&r));
    r.release = BR_CORE_ROUTER_BAN_RELEASE_ID_OTHER_DEVICE;
    TEST_ASSERT_EQUAL_STRING("router id belongs to another device", device_api_router_bans_release_detail(&r));
    r.release = BR_CORE_ROUTER_BAN_RELEASE_BUSY;
    TEST_ASSERT_EQUAL_STRING("busy", device_api_router_bans_release_detail(&r));
}

TEST_CASE("Router bans release detail failed: the stored error name", "[device_api]")
{
    br_core_router_ban_add_result_t r;

    memset(&r, 0, sizeof(r));
    r.release = BR_CORE_ROUTER_BAN_RELEASE_FAILED;
    strcpy(r.release_error, "InvalidState");
    TEST_ASSERT_EQUAL_STRING("InvalidState", device_api_router_bans_release_detail(&r));
}

TEST_CASE("Router bans release detail done and not asked: NULL", "[device_api]")
{
    br_core_router_ban_add_result_t r;

    memset(&r, 0, sizeof(r));
    r.release = BR_CORE_ROUTER_BAN_RELEASE_DONE;
    TEST_ASSERT_NULL(device_api_router_bans_release_detail(&r));
    r.release = BR_CORE_ROUTER_BAN_RELEASE_NOT_ASKED;
    TEST_ASSERT_NULL(device_api_router_bans_release_detail(&r));
}
