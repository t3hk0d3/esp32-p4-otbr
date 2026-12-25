#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "unity.h"
#include "unity_test_runner.h"
#include "cJSON.h"
#include "auth_json.h"
#include "device_api_priv.h"

#define SESSION "0123456789abcdef0123456789abcdef"

/* The body as the handler hands it over: with its own length. */
static esp_err_t parse_put(const char *body, device_api_auth_put_t *out, const char **field)
{
    return device_api_auth_parse_put(body, strlen(body), out, field);
}

static void expect_bad_put(const char *body, const char *want_field)
{
    device_api_auth_put_t put;
    const char *field = NULL;

    TEST_ASSERT_EQUAL_INT_MESSAGE(ESP_ERR_INVALID_ARG, parse_put(body, &put, &field), body);
    TEST_ASSERT_EQUAL_STRING_MESSAGE(want_field, field, body);
    TEST_ASSERT_NULL_MESSAGE(put.doc, body);
}

static void expect_bad_login(const char *body, const char *want_field)
{
    device_api_auth_login_t login;
    const char *field = NULL;

    TEST_ASSERT_EQUAL_INT_MESSAGE(ESP_ERR_INVALID_ARG, device_api_auth_parse_login(body, strlen(body), &login, &field),
                                  body);
    TEST_ASSERT_EQUAL_STRING_MESSAGE(want_field, field, body);
    TEST_ASSERT_NULL_MESSAGE(login.doc, body);
}

static void expect_bad_token(const char *body, const char *want_field)
{
    device_api_auth_token_req_t req;
    const char *field = NULL;

    TEST_ASSERT_EQUAL_INT_MESSAGE(ESP_ERR_INVALID_ARG, device_api_auth_parse_token(body, strlen(body), &req, &field),
                                  body);
    TEST_ASSERT_EQUAL_STRING_MESSAGE(want_field, field, body);
}

/* ---- PUT /device/auth ---- */

TEST_CASE("Auth PUT enable: the operation and its password", "[device_api]")
{
    device_api_auth_put_t put;
    const char *field = NULL;

    TEST_ASSERT_EQUAL_INT(ESP_OK, parse_put("{\"enabled\":true,\"password\":\"correct horse\"}", &put, &field));
    TEST_ASSERT_EQUAL_INT(DEVICE_API_AUTH_ENABLE, put.op);
    TEST_ASSERT_EQUAL_STRING("correct horse", put.password);
    TEST_ASSERT_NULL(put.current);
    device_api_auth_free(put.doc);
}

TEST_CASE("Auth PUT disable: the operation, no password", "[device_api]")
{
    device_api_auth_put_t put;
    const char *field = NULL;

    TEST_ASSERT_EQUAL_INT(ESP_OK, parse_put("{\"enabled\":false}", &put, &field));
    TEST_ASSERT_EQUAL_INT(DEVICE_API_AUTH_DISABLE, put.op);
    TEST_ASSERT_NULL(put.password);
    TEST_ASSERT_NULL(put.current);
    device_api_auth_free(put.doc);
}

TEST_CASE("Auth PUT change: the operation and both passwords", "[device_api]")
{
    device_api_auth_put_t put;
    const char *field = NULL;

    TEST_ASSERT_EQUAL_INT(ESP_OK, parse_put("{\"password\":\"new password\",\"current_password\":\"old\"}", &put,
                                            &field));
    TEST_ASSERT_EQUAL_INT(DEVICE_API_AUTH_CHANGE, put.op);
    TEST_ASSERT_EQUAL_STRING("new password", put.password);
    TEST_ASSERT_EQUAL_STRING("old", put.current); // a wrong length is just a wrong password: the check's business
    device_api_auth_free(put.doc);
}

TEST_CASE("Auth PUT new password: 8 and 64 bytes pass, 7 and 65 name password", "[device_api]")
{
    char body[128];
    const struct {
        int len;
        bool ok;
    } cases[] = {{7, false}, {8, true}, {64, true}, {65, false}};

    for (size_t i = 0; i < sizeof(cases) / sizeof(cases[0]); i++) {
        char password[66] = {0};
        device_api_auth_put_t put;
        const char *field = NULL;

        memset(password, 'a', (size_t)cases[i].len);
        snprintf(body, sizeof(body), "{\"enabled\":true,\"password\":\"%s\"}", password);
        if (!cases[i].ok) {
            expect_bad_put(body, "password");
            snprintf(body, sizeof(body), "{\"current_password\":\"x\",\"password\":\"%s\"}", password);
            expect_bad_put(body, "password");
            continue;
        }
        TEST_ASSERT_EQUAL_INT_MESSAGE(ESP_OK, parse_put(body, &put, &field), body);
        device_api_auth_free(put.doc);
    }
}

TEST_CASE("Auth PUT new password that starts like a token: 400 naming it", "[device_api]")
{
    expect_bad_put("{\"enabled\":true,\"password\":\"otbr_my password\"}", "password");
    expect_bad_put("{\"password\":\"otbr_my password\",\"current_password\":\"old\"}", "password");
}

TEST_CASE("Auth PUT new password: the limit counts bytes, not characters", "[device_api]")
{
    device_api_auth_put_t put;
    const char *field = NULL;

    // Four characters of two bytes each.
    TEST_ASSERT_EQUAL_INT(ESP_OK, parse_put("{\"enabled\":true,\"password\":\"\xc3\xa4\xc3\xa4\xc3\xa4\xc3\xa4\"}",
                                            &put, &field));
    device_api_auth_free(put.doc);
}

TEST_CASE("Auth PUT missing field: 400 naming it", "[device_api]")
{
    expect_bad_put("{}", "enabled");
    expect_bad_put("{\"enabled\":true}", "password");
    expect_bad_put("{\"current_password\":\"old\"}", "password");
    expect_bad_put("{\"password\":\"new password\"}", "current_password");
}

TEST_CASE("Auth PUT mistyped field: 400 naming it", "[device_api]")
{
    expect_bad_put("{\"enabled\":1,\"password\":\"correct horse\"}", "enabled");
    expect_bad_put("{\"enabled\":\"true\"}", "enabled");
    expect_bad_put("{\"enabled\":true,\"password\":12345678}", "password");
    expect_bad_put("{\"password\":\"new password\",\"current_password\":null}", "current_password");
    expect_bad_put("[]", "body");
    expect_bad_put("", "body");
    expect_bad_put("{\"enabled\":false} x", "body");
}

TEST_CASE("Auth PUT contradictory fields: 400 naming the extra one", "[device_api]")
{
    expect_bad_put("{\"enabled\":false,\"password\":\"correct horse\"}", "password");
    expect_bad_put("{\"enabled\":false,\"current_password\":\"correct horse\"}", "current_password");
    expect_bad_put("{\"enabled\":true,\"password\":\"correct horse\",\"current_password\":\"old\"}",
                   "current_password");
}

TEST_CASE("Auth PUT password with an embedded NUL: refused, not truncated", "[device_api]")
{
    static const char raw[] = "{\"enabled\":false}\0,\"x\":1}";
    device_api_auth_put_t put;
    const char *field = NULL;

    expect_bad_put("{\"enabled\":true,\"password\":\"correct horse\\u0000tail\"}", "body");
    TEST_ASSERT_EQUAL_INT(ESP_ERR_INVALID_ARG, device_api_auth_parse_put(raw, sizeof(raw) - 1, &put, &field));
    TEST_ASSERT_EQUAL_STRING("body", field);
}

TEST_CASE("Auth PUT keys are case sensitive: another spelling is an unknown key", "[device_api]")
{
    device_api_auth_put_t put;
    const char *field = NULL;

    TEST_ASSERT_EQUAL_INT(ESP_OK, parse_put("{\"enabled\":false,\"Password\":\"x\",\"Current_Password\":\"y\"}", &put,
                                            &field));
    TEST_ASSERT_EQUAL_INT(DEVICE_API_AUTH_DISABLE, put.op);
    device_api_auth_free(put.doc);
    expect_bad_put("{\"PASSWORD\":\"correct horse\"}", "enabled");
}

/* ---- wiping ---- */

#define SECRET "s3cret-passphrase"

/* cJSON's allocator while a test watches what it frees: each block starts with its size. */
typedef union {
    size_t size;
    max_align_t align;
} block_t;

static int s_frees;
static int s_leaks; /* freed blocks that still held SECRET */

static void *watched_malloc(size_t size)
{
    block_t *b = malloc(sizeof(*b) + size);

    if (!b) {
        return NULL;
    }
    b->size = size;
    return b + 1;
}

static void watched_free(void *p)
{
    if (!p) {
        return;
    }
    block_t *b = (block_t *)p - 1;

    s_frees++;
    for (size_t i = 0; i + strlen(SECRET) <= b->size; i++) {
        if (memcmp((const char *)p + i, SECRET, strlen(SECRET)) == 0) {
            s_leaks++;
            break;
        }
    }
    free(b);
}

static void watch_frees(void)
{
    cJSON_Hooks hooks = {.malloc_fn = watched_malloc, .free_fn = watched_free};

    s_frees = 0;
    s_leaks = 0;
    cJSON_InitHooks(&hooks);
}

static void expect_wiped(const char *body)
{
    cJSON_InitHooks(NULL);
    TEST_ASSERT_GREATER_THAN_INT_MESSAGE(0, s_frees, body);
    TEST_ASSERT_EQUAL_INT_MESSAGE(0, s_leaks, body);
}

TEST_CASE("Auth free: no string of the body is left in what it frees", "[device_api]")
{
    const char *body = "{\"password\":\"" SECRET "\",\"more\":[{\"x\":\"" SECRET "\"}]}";
    device_api_auth_login_t login;
    const char *field = NULL;

    watch_frees();
    const esp_err_t err = device_api_auth_parse_login(body, strlen(body), &login, &field);

    device_api_auth_free(login.doc);
    expect_wiped(body);
    TEST_ASSERT_EQUAL_INT(ESP_OK, err);
}

TEST_CASE("Auth refused bodies are wiped too: a bad field, and text after the object", "[device_api]")
{
    static const char *const bodies[] = {
        "{\"enabled\":false,\"password\":\"" SECRET "\"}",
        "{\"password\":\"" SECRET "\"} x",
        "[\"" SECRET "\"]",
    };

    for (size_t i = 0; i < sizeof(bodies) / sizeof(bodies[0]); i++) {
        device_api_auth_put_t put;
        const char *field = NULL;

        watch_frees();
        const esp_err_t err = parse_put(bodies[i], &put, &field);

        expect_wiped(bodies[i]);
        TEST_ASSERT_EQUAL_INT_MESSAGE(ESP_ERR_INVALID_ARG, err, bodies[i]);
    }
}

TEST_CASE("Auth body with white space after the object: taken", "[device_api]")
{
    device_api_auth_put_t put;
    const char *field = NULL;

    TEST_ASSERT_EQUAL_INT(ESP_OK, parse_put("{\"enabled\":false} \r\n\t", &put, &field));
    device_api_auth_free(put.doc);
}

/* ---- POST /auth/login ---- */

TEST_CASE("Auth login body: the password, of any length", "[device_api]")
{
    device_api_auth_login_t login;
    const char *field = NULL;
    const char *body = "{\"password\":\"short\"}";

    TEST_ASSERT_EQUAL_INT(ESP_OK, device_api_auth_parse_login(body, strlen(body), &login, &field));
    TEST_ASSERT_EQUAL_STRING("short", login.password);
    device_api_auth_free(login.doc);
}

TEST_CASE("Auth login body missing or mistyped password: 400 naming it", "[device_api]")
{
    expect_bad_login("{}", "password");
    expect_bad_login("{\"password\":true}", "password");
    expect_bad_login("password=x", "body");
    expect_bad_login("{\"password\":\"correct horse\\u0000\"}", "body");
}

TEST_CASE("Auth body nested deeper than 4: refused before cJSON recurses into it", "[device_api]")
{
    char deep[DEVICE_API_AUTH_BODY_MAX + 1] = {0};

    memset(deep, '[', DEVICE_API_AUTH_BODY_MAX);
    expect_bad_login(deep, "body");
    expect_bad_login("{\"password\":\"x\",\"more\":[[[[1]]]]}", "body");
}

TEST_CASE("Auth body nested to 4, or with brackets inside a string: taken", "[device_api]")
{
    static const char *const bodies[] = {
        "{\"password\":\"x\",\"more\":[[[1]]]}",
        "{\"password\":\"[[[[[[{{{{\\\"[[\"}",
        "{\"a\":[],\"b\":[],\"c\":{},\"d\":{},\"e\":{},\"password\":\"x\"}",
    };

    for (size_t i = 0; i < sizeof(bodies) / sizeof(bodies[0]); i++) {
        device_api_auth_login_t login;
        const char *field = NULL;

        TEST_ASSERT_EQUAL_INT_MESSAGE(ESP_OK, device_api_auth_parse_login(bodies[i], strlen(bodies[i]), &login, &field),
                                      bodies[i]);
        device_api_auth_free(login.doc);
    }
}

/* ---- POST /device/auth/tokens ---- */

TEST_CASE("Auth token body: name and scope", "[device_api]")
{
    static const struct {
        const char *text;
        auth_scope_t scope;
    } cases[] = {{"admin", AUTH_SCOPE_ADMIN}, {"thread", AUTH_SCOPE_THREAD}, {"zigbee", AUTH_SCOPE_ZIGBEE},
        {"read", AUTH_SCOPE_READ}
    };

    for (size_t i = 0; i < sizeof(cases) / sizeof(cases[0]); i++) {
        char body[128];
        device_api_auth_token_req_t req;
        const char *field = NULL;

        snprintf(body, sizeof(body), "{\"name\":\"Home Assistant\",\"scope\":\"%s\"}", cases[i].text);
        TEST_ASSERT_EQUAL_INT(ESP_OK, device_api_auth_parse_token(body, strlen(body), &req, &field));
        TEST_ASSERT_EQUAL_STRING("Home Assistant", req.name);
        TEST_ASSERT_EQUAL_INT(cases[i].scope, req.scope);
    }
}

TEST_CASE("Auth token bad name: 400 naming it", "[device_api]")
{
    expect_bad_token("{\"scope\":\"read\"}", "name");
    expect_bad_token("{\"name\":\"\",\"scope\":\"read\"}", "name");
    expect_bad_token("{\"name\":7,\"scope\":\"read\"}", "name");
    expect_bad_token("{\"name\":\"123456789012345678901234567890123\",\"scope\":\"read\"}", "name");
    expect_bad_token("{\"name\":\"a\\nb\",\"scope\":\"read\"}", "name");
    expect_bad_token("{\"name\":\"a\x7f\",\"scope\":\"read\"}", "name");
    expect_bad_token("{\"name\":\"a\\u009b2J\",\"scope\":\"read\"}", "name"); // C1, decoded by cJSON
    expect_bad_token("{\"name\":\"a\xff\",\"scope\":\"read\"}", "name");         // not UTF-8
}

TEST_CASE("Auth token bad scope or body: 400 naming it", "[device_api]")
{
    expect_bad_token("{\"name\":\"x\"}", "scope");
    expect_bad_token("{\"name\":\"x\",\"scope\":\"none\"}", "scope");
    expect_bad_token("{\"name\":\"x\",\"scope\":\"ADMIN\"}", "scope");
    expect_bad_token("{\"name\":\"x\",\"scope\":4}", "scope");
    expect_bad_token("null", "body");
    expect_bad_token("{\"name\":\"a\\u0000b\",\"scope\":\"read\"}", "body");
}

/* ---- bodies ---- */

static auth_state_t two_tokens(void)
{
    auth_state_t s = {.enabled = true, .clock_set = true, .token_count = 2, .sessions = 3};

    s.tokens[0] = (auth_token_info_t) {
        .id = "0a1b2c3d", .name = "Home Assistant", .scope = AUTH_SCOPE_THREAD, .created_s = 1798000000,
        .last_used_s = 1798000100, .connected = true
    };
    s.tokens[1] = (auth_token_info_t) {
        .id = "deadbeef", .name = "say \"hi\"", .scope = AUTH_SCOPE_READ, .created_s = -1, .last_used_s = -1
    };
    return s;
}

TEST_CASE("Auth GET body: whether the clock is set, every token's fields and the session count", "[device_api]")
{
    auth_state_t s = two_tokens();
    char body[DEVICE_API_AUTH_JSON_MAX];

    const int len = device_api_auth_json(body, sizeof(body), &s);

    // The whole body, so that nothing else, a secret or a hash, can be in it.
    TEST_ASSERT_EQUAL_STRING("{\"enabled\":true,\"clock_set\":true,\"tokens\":["
                             "{\"id\":\"0a1b2c3d\",\"name\":\"Home Assistant\",\"scope\":\"thread\","
                             "\"created\":1798000000,\"last_used\":1798000100,\"connected\":true},"
                             "{\"id\":\"deadbeef\",\"name\":\"say \\\"hi\\\"\",\"scope\":\"read\","
                             "\"created\":null,\"last_used\":null,\"connected\":false}],\"sessions\":3}", body);
    TEST_ASSERT_EQUAL_INT((int)strlen(body), len);

    s.clock_set = false;
    TEST_ASSERT_GREATER_THAN_INT(0, device_api_auth_json(body, sizeof(body), &s));
    TEST_ASSERT_NOT_NULL(strstr(body, "\"clock_set\":false"));
}

TEST_CASE("Auth GET body of 8 tokens with the longest fields fits", "[device_api]")
{
    auth_state_t s = {.token_count = AUTH_TOKENS_MAX, .sessions = 8};
    char body[DEVICE_API_AUTH_JSON_MAX];

    for (size_t i = 0; i < AUTH_TOKENS_MAX; i++) {
        s.tokens[i] = (auth_token_info_t) {
            .id = "ffffffff", .scope = AUTH_SCOPE_ZIGBEE, .created_s = INT64_MAX, .last_used_s = INT64_MAX
        };
        memset(s.tokens[i].name, '"', AUTH_TOKEN_NAME_MAX);
    }
    TEST_ASSERT_GREATER_THAN_INT(0, device_api_auth_json(body, sizeof(body), &s));
    TEST_ASSERT_EQUAL_INT(-1, device_api_auth_json(body, 64, &s));
}

TEST_CASE("Auth state body: enabled, authenticated and the scope or null", "[device_api]")
{
    char body[128];

    TEST_ASSERT_GREATER_THAN_INT(0, device_api_auth_state_json(body, sizeof(body), true, AUTH_PROBLEM_NONE, true,
                                                               AUTH_SCOPE_ADMIN));
    TEST_ASSERT_EQUAL_STRING("{\"enabled\":true,\"authenticated\":true,\"scope\":\"admin\",\"problem\":null}", body);
    TEST_ASSERT_GREATER_THAN_INT(0, device_api_auth_state_json(body, sizeof(body), true, AUTH_PROBLEM_STORAGE, false,
                                                               AUTH_SCOPE_NONE));
    TEST_ASSERT_EQUAL_STRING("{\"enabled\":true,\"authenticated\":false,\"scope\":null,\"problem\":\"storage\"}", body);
    TEST_ASSERT_GREATER_THAN_INT(0, device_api_auth_state_json(body, sizeof(body), true, AUTH_PROBLEM_PASSWORD, false,
                                                               AUTH_SCOPE_NONE));
    TEST_ASSERT_EQUAL_STRING("{\"enabled\":true,\"authenticated\":false,\"scope\":null,\"problem\":\"password\"}", body);
}

TEST_CASE("Auth new token body: its fields and the text", "[device_api]")
{
    const auth_token_info_t info = {
        .id = "0a1b2c3d", .name = "ZHA", .scope = AUTH_SCOPE_ZIGBEE, .created_s = -1, .last_used_s = -1
    };
    char body[DEVICE_API_AUTH_TOKEN_JSON_MAX];

    TEST_ASSERT_GREATER_THAN_INT(0, device_api_auth_token_json(body, sizeof(body), &info, "otbr_abc"));
    TEST_ASSERT_EQUAL_STRING("{\"id\":\"0a1b2c3d\",\"name\":\"ZHA\",\"scope\":\"zigbee\",\"created\":null,"
                             "\"token\":\"otbr_abc\"}", body);
}

/* ---- headers and paths ---- */

TEST_CASE("Auth content type application/json, with or without a charset: true", "[device_api]")
{
    TEST_ASSERT_TRUE(device_api_auth_is_json("application/json"));
    TEST_ASSERT_TRUE(device_api_auth_is_json("application/json; charset=utf-8"));
    TEST_ASSERT_TRUE(device_api_auth_is_json("application/json;charset=UTF-8"));
    TEST_ASSERT_TRUE(device_api_auth_is_json("Application/JSON ; charset=utf-8"));
}

TEST_CASE("Auth content type none, text/plain or a form type: false", "[device_api]")
{
    TEST_ASSERT_FALSE(device_api_auth_is_json(NULL));
    TEST_ASSERT_FALSE(device_api_auth_is_json(""));
    TEST_ASSERT_FALSE(device_api_auth_is_json("text/plain"));
    TEST_ASSERT_FALSE(device_api_auth_is_json("text/plain; x=application/json"));
    TEST_ASSERT_FALSE(device_api_auth_is_json("application/x-www-form-urlencoded"));
    TEST_ASSERT_FALSE(device_api_auth_is_json("multipart/form-data; boundary=x"));
    TEST_ASSERT_FALSE(device_api_auth_is_json("application/jsonp"));
    TEST_ASSERT_FALSE(device_api_auth_is_json("application/json, text/plain"));
}

TEST_CASE("Auth session cookie: exactly the spec's attributes; clearing has the same name and path", "[device_api]")
{
    char cookie[DEVICE_API_AUTH_COOKIE_MAX];

    device_api_auth_cookie(cookie, sizeof(cookie), SESSION);
    TEST_ASSERT_EQUAL_STRING("otbr_session=" SESSION "; HttpOnly; SameSite=Strict; Path=/", cookie);
    TEST_ASSERT_EQUAL_STRING("otbr_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0",
                             DEVICE_API_AUTH_COOKIE_CLEAR);
}

TEST_CASE("Auth token path: the id after the prefix, a query ignored", "[device_api]")
{
    char id[9];

    TEST_ASSERT_EQUAL_INT(ESP_OK, device_api_auth_token_path("/device/auth/tokens/0a1b2c3d", id));
    TEST_ASSERT_EQUAL_STRING("0a1b2c3d", id);
    TEST_ASSERT_EQUAL_INT(ESP_OK, device_api_auth_token_path("/device/auth/tokens/0a1b2c3d?x=1", id));
    TEST_ASSERT_EQUAL_STRING("0a1b2c3d", id);
}

TEST_CASE("Auth token path without an id, or with one too long: not found", "[device_api]")
{
    char id[9];

    TEST_ASSERT_EQUAL_INT(ESP_ERR_NOT_FOUND, device_api_auth_token_path("/device/auth/tokens/", id));
    TEST_ASSERT_EQUAL_INT(ESP_ERR_NOT_FOUND, device_api_auth_token_path("/device/auth/tokens/0a1b2c3d4", id));
    TEST_ASSERT_EQUAL_INT(ESP_ERR_NOT_FOUND, device_api_auth_token_path("/device/auth/token", id));
}

/* ---- errors ---- */

static void expect_error(esp_err_t err, device_api_auth_call_t call, int status, const char *code)
{
    const device_api_error_t e = device_api_map_auth_error(err, call);

    TEST_ASSERT_EQUAL_INT_MESSAGE(status, e.http_status, code);
    TEST_ASSERT_EQUAL_STRING(code, e.code);
    TEST_ASSERT_NOT_NULL(e.detail);
}

TEST_CASE("Auth errors of the management calls: status and code", "[device_api]")
{
    expect_error(ESP_ERR_INVALID_RESPONSE, DEVICE_API_AUTH_CALL_LOGIN, 401, "unauthorized");
    // Not 401: the caller's login is fine, and the web UI would lock itself.
    expect_error(ESP_ERR_INVALID_RESPONSE, DEVICE_API_AUTH_CALL_CHANGE, 403, "wrong_password");
    expect_error(ESP_ERR_TIMEOUT, DEVICE_API_AUTH_CALL_LOGIN, 429, "too_many_attempts");
    expect_error(ESP_ERR_TIMEOUT, DEVICE_API_AUTH_CALL_CHANGE, 429, "too_many_attempts");
    expect_error(ESP_ERR_INVALID_STATE, DEVICE_API_AUTH_CALL_LOGIN, 409, "auth_off");
    expect_error(ESP_ERR_INVALID_STATE, DEVICE_API_AUTH_CALL_CHANGE, 409, "auth_off");
    expect_error(ESP_ERR_INVALID_STATE, DEVICE_API_AUTH_CALL_ENABLE, 409, "already_on");
    expect_error(ESP_ERR_INVALID_SIZE, DEVICE_API_AUTH_CALL_ENABLE, 400, "invalid_request");
    expect_error(ESP_ERR_INVALID_SIZE, DEVICE_API_AUTH_CALL_CHANGE, 400, "invalid_request");
    expect_error(ESP_ERR_NO_MEM, DEVICE_API_AUTH_CALL_TOKEN_CREATE, 409, "too_many_tokens");
    expect_error(ESP_ERR_INVALID_ARG, DEVICE_API_AUTH_CALL_TOKEN_CREATE, 400, "invalid_request");
    expect_error(ESP_ERR_NOT_FOUND, DEVICE_API_AUTH_CALL_TOKEN_DELETE, 404, "not_found");
    expect_error(ESP_ERR_NO_MEM, DEVICE_API_AUTH_CALL_LOGIN, 500, "no_memory");
    // The password could not be checked or derived: not a wrong one, and nothing about the storage.
    expect_error(ESP_ERR_NOT_FINISHED, DEVICE_API_AUTH_CALL_LOGIN, 500, "internal");
    expect_error(ESP_ERR_NOT_FINISHED, DEVICE_API_AUTH_CALL_CHANGE, 500, "internal");
    expect_error(ESP_ERR_NOT_FINISHED, DEVICE_API_AUTH_CALL_ENABLE, 500, "internal");
    expect_error(ESP_FAIL, DEVICE_API_AUTH_CALL_LOGOUT, 500, "storage_failed");
    expect_error(ESP_FAIL, DEVICE_API_AUTH_CALL_DISABLE, 500, "storage_failed");
    expect_error(ESP_FAIL, DEVICE_API_AUTH_CALL_TOKEN_DELETE, 500, "storage_failed");
    expect_error(ESP_ERR_NOT_FINISHED, DEVICE_API_AUTH_CALL_TOKEN_DELETE, 500, "storage_failed");
    expect_error(ESP_ERR_NOT_FINISHED, DEVICE_API_AUTH_CALL_TOKEN_CREATE, 500, "internal");
}

TEST_CASE("Auth logout or token delete that is not stored: the detail says that a restart brings it back", "[device_api]")
{
    TEST_ASSERT_NOT_NULL(strstr(device_api_map_auth_error(ESP_FAIL, DEVICE_API_AUTH_CALL_LOGOUT).detail,
                                "valid again after a restart"));
    TEST_ASSERT_NOT_NULL(strstr(device_api_map_auth_error(ESP_FAIL, DEVICE_API_AUTH_CALL_TOKEN_DELETE).detail,
                                "valid again after a restart"));
}

TEST_CASE("Auth status lines of 401, 415 and 429", "[device_api]")
{
    TEST_ASSERT_EQUAL_STRING("401 Unauthorized", device_api_status_line(401));
    TEST_ASSERT_EQUAL_STRING("415 Unsupported Media Type", device_api_status_line(415));
    TEST_ASSERT_EQUAL_STRING("429 Too Many Requests", device_api_status_line(429));
}
