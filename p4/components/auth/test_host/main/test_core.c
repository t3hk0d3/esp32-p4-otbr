#include <stdarg.h>
#include <stdio.h>
#include <string.h>
#include "esp_log.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "freertos/task.h"
#include "http_parser.h"
#include "mbedtls/base64.h"
#include "unity.h"
#include "fake_ops.h"

#define PASSWORD "correct horse"
#define OTHER_PASSWORD "battery staple"
#define HOST "192.0.2.5"
#define WALL 1800000000
#define HOUR 3600
#define TOKEN_ENTRY_LEN (8 + 1 + 8 + 32 + 32)

/* ---- the password code, watched (--wrap in CMakeLists.txt) ---- */

static int s_verifies;             /* password checks since start() */
static bool s_pbkdf2_fails;        /* a check or derivation fails as it does without memory */
static void (*s_in_verify)(void);  /* runs once, while a check runs */
static void (*s_in_derive)(void);  /* runs once, while core.c derives a new password */

esp_err_t __real_auth_password_verify(const auth_password_record_t *rec, const char *pw);
esp_err_t __real_auth_password_derive(const char *pw, uint32_t iterations, const uint8_t salt[AUTH_SALT_LEN],
                                      auth_password_record_t *out);

static void run_once(void (**hook)(void))
{
    void (*const run)(void) = *hook;

    *hook = NULL;
    if (run != NULL) {
        run();
    }
}

esp_err_t __wrap_auth_password_verify(const auth_password_record_t *rec, const char *pw)
{
    s_verifies++;
    run_once(&s_in_verify);
    return s_pbkdf2_fails ? ESP_FAIL : __real_auth_password_verify(rec, pw);
}

esp_err_t __wrap_auth_password_derive(const char *pw, uint32_t iterations, const uint8_t salt[AUTH_SALT_LEN],
                                      auth_password_record_t *out)
{
    run_once(&s_in_derive);
    return s_pbkdf2_fails ? ESP_FAIL : __real_auth_password_derive(pw, iterations, salt, out);
}

/* ---- helpers ---- */

typedef struct {
    auth_token_info_t info;
    char header[64]; /* the Authorization header's value */
} token_t;

typedef struct {
    char id[33];
    char cookie[64];
} browser_t;

static const uint8_t s_ip[16] = {0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff, 192, 0, 2, 1};

static void reboot(void)
{
    s_verifies = 0;
    s_pbkdf2_fails = false;
    s_in_verify = NULL;
    s_in_derive = NULL;
    auth_throttle_reset();
    auth_core_init(&fake_ops);
}

/* A board with empty NVS. */
static void start(void)
{
    fake_reset();
    reboot();
}

static auth_state_t state(void)
{
    auth_state_t out;

    memset(&out, 0xa5, sizeof(out));
    auth_get_state(&out);
    return out;
}

static token_t make_token(const char *name, auth_scope_t scope)
{
    token_t out;
    char text[49];

    TEST_ASSERT_EQUAL(ESP_OK, auth_token_create(name, scope, &out.info, text));
    snprintf(out.header, sizeof(out.header), "Bearer %s", text);
    return out;
}

static browser_t browser(const char *id)
{
    browser_t out;

    TEST_ASSERT_EQUAL(32, strlen(id));
    snprintf(out.id, sizeof(out.id), "%s", id);
    snprintf(out.cookie, sizeof(out.cookie), "otbr_session=%s", id);
    return out;
}

static browser_t enable(void)
{
    char id[33];

    TEST_ASSERT_EQUAL(ESP_OK, auth_enable(PASSWORD, id));
    return browser(id);
}

static esp_err_t try_login(const char *password, char id[33])
{
    uint32_t retry;

    return auth_login(password, s_ip, id, &retry);
}

static browser_t login(void)
{
    char id[33];

    TEST_ASSERT_EQUAL(ESP_OK, try_login(PASSWORD, id));
    return browser(id);
}

/* "Basic ..." for this user and password. */
static void basic(const char *user, const char *password, char header[160])
{
    char plain[100];
    size_t len = 0;

    const int n = snprintf(plain, sizeof(plain), "%s:%s", user, password);
    strcpy(header, "Basic ");
    TEST_ASSERT_EQUAL(0, mbedtls_base64_encode((unsigned char *)header + 6, 160 - 6, &len, (unsigned char *)plain,
                                               (size_t)n));
}

static auth_request_t request(int method, const char *uri)
{
    auth_request_t rq = {.uri = uri, .method = method, .conn = AUTH_CONN_REQUEST, .fd = 50, .host = HOST};

    memcpy(rq.ip, s_ip, sizeof(rq.ip));
    return rq;
}

static auth_decision_t decide(const auth_request_t *rq)
{
    auth_decision_t out;

    memset(&out, 0xa5, sizeof(out));
    auth_decide(rq, &out);
    return out;
}

static auth_verdict_t ask(int method, const char *uri, const char *authorization, const char *cookie)
{
    auth_request_t rq = request(method, uri);

    rq.authorization = authorization;
    rq.cookie = cookie;
    return decide(&rq).verdict;
}

static auth_verdict_t open_conn(int fd, auth_conn_t conn, const char *authorization, const char *cookie)
{
    auth_request_t rq = request(HTTP_GET, conn == AUTH_CONN_CAPTURE ? "/device/sniffer.pcap" : "/device/logging/ws");

    rq.fd = fd;
    rq.conn = conn;
    rq.authorization = authorization;
    rq.cookie = cookie;
    return decide(&rq).verdict;
}

static auth_verdict_t open_zigbee(int fd, const char *authorization)
{
    auth_request_t rq = request(HTTP_GET, "/zigbee");

    rq.fd = fd;
    rq.conn = AUTH_CONN_WEBSOCKET;
    rq.authorization = authorization;
    return decide(&rq).verdict;
}

/* The WebSockets to close now are exactly these two; 0 for fewer. */
static void expect_ended(int a, int b)
{
    int fds[AUTH_CONNS_MAX] = {0};
    const size_t n = auth_take_ended_websockets(fds, AUTH_CONNS_MAX);

    TEST_ASSERT_EQUAL((a != 0) + (b != 0), n);
    TEST_ASSERT_TRUE((fds[0] == a && fds[1] == b) || (fds[0] == b && fds[1] == a));
}

/* NVS as it is now, to see that nothing was written. */
static fake_blob_t s_nvs[3];

static void remember_nvs(void)
{
    memcpy(s_nvs, fake.blob, sizeof(s_nvs));
}

static void expect_nvs_unchanged(void)
{
    TEST_ASSERT_EQUAL_MEMORY(s_nvs, fake.blob, sizeof(s_nvs));
}

static bool nvs_contains(const void *data, size_t len)
{
    for (int b = 0; b < 3; b++) {
        for (size_t i = 0; i + len <= fake.blob[b].len; i++) {
            if (memcmp(fake.blob[b].data + i, data, len) == 0) {
                return true;
            }
        }
    }
    return false;
}

/* What the code logs between log_start() and log_stop(). */
static char s_log[2048];
static vprintf_like_t s_old_vprintf;

static int log_to_buffer(const char *fmt, va_list args)
{
    const size_t used = strlen(s_log);

    return vsnprintf(s_log + used, sizeof(s_log) - used, fmt, args);
}

static void log_start(void)
{
    s_log[0] = '\0';
    s_old_vprintf = esp_log_set_vprintf(log_to_buffer);
}

static void log_stop(void)
{
    esp_log_set_vprintf(s_old_vprintf);
}

/* ---- auth_core_init ---- */

TEST_CASE("On empty NVS: auth off, no tokens", "[auth]")
{
    start();
    const auth_state_t got = state();

    TEST_ASSERT_FALSE(got.enabled);
    TEST_ASSERT_EQUAL(0, got.token_count);
    TEST_ASSERT_EQUAL(0, got.sessions);
    TEST_ASSERT_EQUAL(0, fake.saves + fake.erases);
}

TEST_CASE("On an unreadable password blob: auth on, tokens work, every login fails, and the log names auth reset",
          "[auth]")
{
    // A read error whose buffer looks right, a blob decode refuses, one too large.
    for (int how = 0; how < 3; how++) {
        char id[33];
        char header[160];
        uint32_t retry;

        start();
        const token_t token = make_token("HA", AUTH_SCOPE_THREAD);
        enable();
        if (how == 0) {
            fake.load_err_of[AUTH_BLOB_PASSWORD] = ESP_ERR_INVALID_CRC;
        } else if (how == 1) {
            fake.blob[AUTH_BLOB_PASSWORD].data[0] = 9;
        } else {
            fake.blob[AUTH_BLOB_PASSWORD].len++;
        }
        remember_nvs();
        log_start();
        reboot();
        log_stop();

        TEST_ASSERT_NOT_NULL(strstr(s_log, "auth reset"));
        TEST_ASSERT_TRUE(state().enabled);
        TEST_ASSERT_EQUAL(AUTH_PROBLEM_PASSWORD, state().problem);
        TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/node", token.header, NULL));
        TEST_ASSERT_EQUAL(AUTH_UNAUTHORIZED, ask(HTTP_GET, "/node", NULL, NULL));
        TEST_ASSERT_EQUAL(ESP_ERR_INVALID_RESPONSE, try_login(PASSWORD, id));
        basic("x", PASSWORD, header);
        TEST_ASSERT_EQUAL(AUTH_UNAUTHORIZED, ask(HTTP_GET, "/node", header, NULL));
        TEST_ASSERT_EQUAL(ESP_ERR_INVALID_RESPONSE, auth_set_password(PASSWORD, OTHER_PASSWORD, s_ip, &retry));
        TEST_ASSERT_EQUAL(0, s_verifies);
        TEST_ASSERT_EQUAL(ESP_ERR_INVALID_STATE, auth_enable(PASSWORD, id));
        expect_nvs_unchanged();
    }
}

TEST_CASE("On a storage that did not start, without a login before too: locked, and the log and the state say why",
          "[auth]")
{
    char id[33];

    start();
    fake.load_err = ESP_ERR_INVALID_STATE;
    fake.save_err = ESP_ERR_INVALID_STATE;
    fake.erase_err = ESP_ERR_INVALID_STATE;
    log_start();
    reboot();
    log_stop();

    TEST_ASSERT_NOT_NULL(strstr(s_log, "storage did not start"));
    TEST_ASSERT_TRUE(state().enabled);
    TEST_ASSERT_EQUAL(AUTH_PROBLEM_STORAGE, state().problem);
    TEST_ASSERT_EQUAL(AUTH_UNAUTHORIZED, ask(HTTP_GET, "/device/status", NULL, NULL));
    TEST_ASSERT_EQUAL(AUTH_UNAUTHORIZED, ask(HTTP_POST, "/device/ota", NULL, NULL));
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_RESPONSE, try_login(PASSWORD, id));
}

TEST_CASE("On a boot after a change: the password, the tokens and the sessions are there again", "[auth]")
{
    start();
    fake.wall_s = WALL;
    const token_t token = make_token("HA", AUTH_SCOPE_THREAD);
    make_token("ZHA", AUTH_SCOPE_ZIGBEE);
    const browser_t owner = enable();

    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/node", token.header, NULL));
    TEST_ASSERT_TRUE(state().tokens[0].last_used_s >= 0);
    reboot();

    const auth_state_t got = state();

    TEST_ASSERT_TRUE(got.enabled);
    TEST_ASSERT_EQUAL(1, got.sessions);
    TEST_ASSERT_EQUAL(2, got.token_count);
    TEST_ASSERT_EQUAL_STRING(token.info.id, got.tokens[0].id);
    TEST_ASSERT_EQUAL_STRING("HA", got.tokens[0].name);
    TEST_ASSERT_EQUAL(AUTH_SCOPE_THREAD, got.tokens[0].scope);
    TEST_ASSERT_EQUAL_INT64(WALL, got.tokens[0].created_s);
    TEST_ASSERT_EQUAL_INT64(-1, got.tokens[0].last_used_s);
    TEST_ASSERT_EQUAL_STRING("ZHA", got.tokens[1].name);
    TEST_ASSERT_EQUAL(AUTH_SCOPE_ZIGBEE, got.tokens[1].scope);
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/node", token.header, NULL));
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/device/auth", NULL, owner.cookie));
    login();
}

TEST_CASE("On a tokens blob that cannot be read: no tokens, a warning, and the blob stays until the next change",
          "[auth]")
{
    static const struct {
        int at; /* the byte to change, -1 for none */
        uint8_t value;
        int len; /* change of the length */
        const char *what;
    } cases[] = {
        {-1, 0, 0, "a read error"}, {0, 2, 0, "an unknown version"}, {1, 2, 0, "a count over the length"},
        {1, 9, 8 * TOKEN_ENTRY_LEN, "more tokens than the table holds"}, {-1, 0, -1, "cut short"},
        {-1, 0, 1, "one byte too many"}, {2, 'x', 0, "an id that is not hex"}, {10, 0, 0, "no scope"},
        {10, 5, 0, "an unknown scope"}, {18, 0x80, 0, "a creation time before -1"}, {19, 0, 0, "no name"},
        {19 + 5, 'x', 0, "a name with something behind its end"},
    };

    for (size_t i = 0; i < sizeof(cases) / sizeof(cases[0]); i++) {
        fake_blob_t *blob = &fake.blob[AUTH_BLOB_TOKENS];

        start();
        const token_t token = make_token("HA", AUTH_SCOPE_THREAD);
        TEST_ASSERT_EQUAL(2 + TOKEN_ENTRY_LEN, blob->len);
        enable();
        if (i == 0) {
            fake.load_err_of[AUTH_BLOB_TOKENS] = ESP_FAIL;
        }
        if (cases[i].at >= 0) {
            blob->data[cases[i].at] = cases[i].value;
        }
        blob->len += cases[i].len;
        remember_nvs();
        log_start();
        reboot();
        log_stop();

        TEST_ASSERT_NOT_NULL_MESSAGE(strstr(s_log, "tokens"), cases[i].what);
        TEST_ASSERT_EQUAL_MESSAGE(0, state().token_count, cases[i].what);
        TEST_ASSERT_EQUAL_MESSAGE(AUTH_UNAUTHORIZED, ask(HTTP_GET, "/node", token.header, NULL), cases[i].what);
        expect_nvs_unchanged();
        make_token("new", AUTH_SCOPE_READ);
        TEST_ASSERT_EQUAL(2 + TOKEN_ENTRY_LEN, blob->len);
    }
}

TEST_CASE("On stored sessions that cannot be read: none is valid, and the password and the tokens work", "[auth]")
{
    start();
    const token_t token = make_token("HA", AUTH_SCOPE_THREAD);
    const browser_t owner = enable();

    fake.load_err_of[AUTH_BLOB_SESSIONS] = ESP_ERR_INVALID_CRC;
    log_start();
    reboot();
    log_stop();
    TEST_ASSERT_EQUAL(AUTH_UNAUTHORIZED, ask(HTTP_GET, "/device/auth", NULL, owner.cookie));
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/node", token.header, NULL));
    login();
}

TEST_CASE("On a session that expired: it is ended after a restart too, with one write", "[auth]")
{
    start();
    const browser_t owner = enable();
    const browser_t other = login();

    fake_advance_s(6 * HOUR);
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/device/auth", NULL, other.cookie));
    fake_advance_s(6 * HOUR);
    const int saves = fake.saves;

    for (int i = 0; i < 3; i++) {
        TEST_ASSERT_EQUAL(AUTH_UNAUTHORIZED, ask(HTTP_GET, "/device/auth", NULL, owner.cookie));
    }
    TEST_ASSERT_EQUAL(saves + 1, fake.saves);
    reboot();
    TEST_ASSERT_EQUAL(1, state().sessions);
    TEST_ASSERT_EQUAL(AUTH_UNAUTHORIZED, ask(HTTP_GET, "/device/auth", NULL, owner.cookie));
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/device/auth", NULL, other.cookie));
}

TEST_CASE("On an expiry with no room for a second table: it stays ended after a restart, and the others stay valid", "[auth]")
{
    start();
    const browser_t owner = enable();
    const browser_t other = login();

    fake_advance_s(6 * HOUR);
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/device/auth", NULL, other.cookie));
    fake_advance_s(6 * HOUR);
    fake.full_until_erased = true;
    TEST_ASSERT_EQUAL(AUTH_UNAUTHORIZED, ask(HTTP_GET, "/device/auth", NULL, owner.cookie));
    reboot();
    TEST_ASSERT_EQUAL(AUTH_UNAUTHORIZED, ask(HTTP_GET, "/device/auth", NULL, owner.cookie));
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/device/auth", NULL, other.cookie));
}

TEST_CASE("On an expiry that cannot be stored: the session has ended, one warning, and no write per request", "[auth]")
{
    start();
    const browser_t owner = enable();

    fake_advance_s(12 * HOUR);
    fake.save_err = ESP_ERR_NO_MEM;
    fake.erase_err = ESP_FAIL;
    const int saves = fake.saves;

    log_start();
    for (int i = 0; i < 3; i++) {
        TEST_ASSERT_EQUAL(AUTH_UNAUTHORIZED, ask(HTTP_GET, "/device/auth", NULL, owner.cookie));
    }
    log_stop();
    TEST_ASSERT_EQUAL(saves + 1, fake.saves);
    TEST_ASSERT_NOT_NULL(strstr(s_log, "restart"));
}

TEST_CASE("On a clock set after the login: its time is stored once, and the 7 days hold over restarts", "[auth]")
{
    start();
    const browser_t owner = enable();
    const int saves = fake.saves;

    fake_advance_s(HOUR);
    fake.wall_s = WALL;
    for (int i = 0; i < 3; i++) {
        TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/device/auth", NULL, owner.cookie));
    }
    TEST_ASSERT_EQUAL(saves + 1, fake.saves);
    reboot();
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/device/auth", NULL, owner.cookie));
    fake.wall_s = WALL - HOUR + 7 * 24 * HOUR;
    reboot();
    TEST_ASSERT_EQUAL(AUTH_UNAUTHORIZED, ask(HTTP_GET, "/device/auth", NULL, owner.cookie));
}

/* ---- auth_enable ---- */

TEST_CASE("On auth off and a valid password: stores the record, returns a session, keeps the tokens", "[auth]")
{
    auth_password_record_t record;

    start();
    const token_t token = make_token("HA", AUTH_SCOPE_THREAD);
    const browser_t owner = enable();
    const fake_blob_t *blob = &fake.blob[AUTH_BLOB_PASSWORD];

    TEST_ASSERT_EQUAL(ESP_OK, auth_record_decode(blob->data, blob->len, &record));
    TEST_ASSERT_EQUAL_UINT32(AUTH_PBKDF2_ITERATIONS, record.iterations);
    TEST_ASSERT_EQUAL(ESP_OK, __real_auth_password_verify(&record, PASSWORD));
    TEST_ASSERT_FALSE(nvs_contains(PASSWORD, strlen(PASSWORD)));
    TEST_ASSERT_TRUE(state().enabled);
    TEST_ASSERT_EQUAL(1, state().sessions);
    TEST_ASSERT_EQUAL(1, state().token_count);
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/device/auth", NULL, owner.cookie));
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/node", token.header, NULL));
}

TEST_CASE("On auth off and a valid password: ends the connections opened without a credential and keeps those with a "
          "valid token", "[auth]")
{
    start();
    const token_t zha = make_token("ZHA", AUTH_SCOPE_ZIGBEE);
    const token_t script = make_token("script", AUTH_SCOPE_ADMIN);
    const token_t gone = make_token("old", AUTH_SCOPE_ADMIN);

    TEST_ASSERT_EQUAL(AUTH_ALLOW, open_zigbee(10, zha.header));
    TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(11, AUTH_CONN_WEBSOCKET, NULL, NULL));
    TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(12, AUTH_CONN_CAPTURE, NULL, NULL));
    TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(13, AUTH_CONN_CAPTURE, script.header, NULL));
    TEST_ASSERT_EQUAL(ESP_OK, auth_token_delete(gone.info.id));
    TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(14, AUTH_CONN_WEBSOCKET, gone.header, NULL));
    expect_ended(0, 0);
    TEST_ASSERT_TRUE(auth_conn_alive(12));

    enable();

    TEST_ASSERT_TRUE(auth_conn_alive(10));
    TEST_ASSERT_FALSE(auth_conn_alive(11));
    TEST_ASSERT_FALSE(auth_conn_alive(12));
    TEST_ASSERT_TRUE(auth_conn_alive(13));
    expect_ended(11, 14);
}

TEST_CASE("On a connection opened with a token whose scope does not allow it: allowed while auth is off, then ended",
          "[auth]")
{
    start();
    const token_t reader = make_token("Monitoring", AUTH_SCOPE_READ);
    const token_t zha = make_token("ZHA", AUTH_SCOPE_ZIGBEE);

    TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(10, AUTH_CONN_WEBSOCKET, reader.header, NULL));
    TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(11, AUTH_CONN_CAPTURE, reader.header, NULL));
    TEST_ASSERT_EQUAL(AUTH_ALLOW, open_zigbee(12, zha.header));
    TEST_ASSERT_TRUE(auth_conn_alive(10));
    TEST_ASSERT_TRUE(auth_conn_alive(11));
    TEST_ASSERT_FALSE(state().tokens[0].connected);
    TEST_ASSERT_TRUE(state().tokens[1].connected);

    enable();

    expect_ended(10, 0);
    TEST_ASSERT_FALSE(auth_conn_alive(11));
    TEST_ASSERT_TRUE(auth_conn_alive(12));
    TEST_ASSERT_EQUAL(AUTH_FORBIDDEN, open_conn(10, AUTH_CONN_WEBSOCKET, reader.header, NULL));
}

TEST_CASE("On auth on: ESP_ERR_INVALID_STATE and nothing changes", "[auth]")
{
    char id[33] = "x";

    start();
    const browser_t owner = enable();
    TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(10, AUTH_CONN_WEBSOCKET, NULL, owner.cookie));
    remember_nvs();

    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_STATE, auth_enable(OTHER_PASSWORD, id));

    TEST_ASSERT_EQUAL_STRING("", id);
    expect_nvs_unchanged();
    expect_ended(0, 0);
    TEST_ASSERT_EQUAL(1, state().sessions);
    login();
}

TEST_CASE("On a password of 7 or 65 characters: ESP_ERR_INVALID_SIZE, and auth stays off", "[auth]")
{
    char id[33];
    char longer[66];

    memset(longer, 'a', 65);
    longer[65] = '\0';
    start();
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_SIZE, auth_enable("1234567", id));
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_SIZE, auth_enable(longer, id));
    TEST_ASSERT_FALSE(state().enabled);
    TEST_ASSERT_EQUAL(0, fake.saves);
}

TEST_CASE("On a password that starts like a token: ESP_ERR_INVALID_SIZE, to turn it on and to change it", "[auth]")
{
    char id[33];
    uint32_t retry;

    start();
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_SIZE, auth_enable("otbr_my password", id));
    TEST_ASSERT_FALSE(state().enabled);
    enable();
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_SIZE, auth_set_password(PASSWORD, "otbr_my password", s_ip, &retry));
    login();
}

TEST_CASE("On no random bytes: no password, session or token is made, and what exists goes on working", "[auth]")
{
    char id[33], text[49];
    auth_token_info_t info;
    uint32_t retry;

    start();
    fake.random_err = ESP_ERR_INVALID_STATE;
    log_start();
    TEST_ASSERT_EQUAL(ESP_ERR_NOT_FINISHED, auth_enable(PASSWORD, id));
    log_stop();
    TEST_ASSERT_FALSE(state().enabled);
    TEST_ASSERT_EQUAL(ESP_ERR_NOT_FINISHED, auth_token_create("a", AUTH_SCOPE_READ, &info, text));
    TEST_ASSERT_EQUAL_STRING("", text);
    TEST_ASSERT_EQUAL(0, fake.saves);

    fake.random_err = ESP_OK;
    const token_t token = make_token("HA", AUTH_SCOPE_THREAD);
    const browser_t owner = enable();

    remember_nvs();
    fake.random_err = ESP_ERR_INVALID_STATE;
    log_start();
    TEST_ASSERT_EQUAL(ESP_ERR_NOT_FINISHED, try_login(PASSWORD, id));
    TEST_ASSERT_EQUAL_STRING("", id);
    TEST_ASSERT_EQUAL(ESP_ERR_NOT_FINISHED, auth_set_password(PASSWORD, OTHER_PASSWORD, s_ip, &retry));
    log_stop();
    expect_nvs_unchanged();
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/node", token.header, NULL));
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/device/auth", NULL, owner.cookie));
}

static void enable_with_other_password(void)
{
    char id[33];

    TEST_ASSERT_EQUAL(ESP_OK, auth_enable(OTHER_PASSWORD, id));
}

TEST_CASE("On auth turned on by another while the password is derived: ESP_ERR_INVALID_STATE, and the first one counts",
          "[auth]")
{
    char id[33];

    start();
    s_in_derive = enable_with_other_password;
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_STATE, auth_enable(PASSWORD, id));
    TEST_ASSERT_EQUAL_STRING("", id);
    TEST_ASSERT_EQUAL(1, state().sessions);
    TEST_ASSERT_EQUAL(ESP_OK, try_login(OTHER_PASSWORD, id));
}

/* ---- auth_disable ---- */

TEST_CASE("On any state, an unreadable blob included: erases the password and the sessions, keeps the tokens, ends no "
          "connection", "[auth]")
{
    for (int unreadable = 0; unreadable < 2; unreadable++) {
        char header[160];
        char id[33];

        start();
        const token_t token = make_token("HA", AUTH_SCOPE_ADMIN);
        const browser_t owner = enable();
        if (unreadable) {
            fake.blob[AUTH_BLOB_PASSWORD].data[0] = 9;
            log_start();
            reboot();
            log_stop();
        } else {
            basic("x", PASSWORD, header);
            TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(13, AUTH_CONN_CAPTURE, header, NULL));
        }
        TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(10, AUTH_CONN_WEBSOCKET, NULL, owner.cookie));
        TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(11, AUTH_CONN_CAPTURE, NULL, owner.cookie));
        TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(12, AUTH_CONN_WEBSOCKET, token.header, NULL));

        TEST_ASSERT_EQUAL(ESP_OK, auth_disable());

        TEST_ASSERT_FALSE(fake.blob[AUTH_BLOB_PASSWORD].present);
        TEST_ASSERT_FALSE(fake.blob[AUTH_BLOB_SESSIONS].present);
        TEST_ASSERT_FALSE(state().enabled);
        TEST_ASSERT_EQUAL(0, state().sessions);
        TEST_ASSERT_EQUAL(1, state().token_count);
        expect_ended(0, 0);
        TEST_ASSERT_TRUE(auth_conn_alive(10));
        TEST_ASSERT_TRUE(auth_conn_alive(11));
        TEST_ASSERT_TRUE(auth_conn_alive(12));
        TEST_ASSERT_EQUAL(!unreadable, auth_conn_alive(13));
        TEST_ASSERT_EQUAL(ESP_ERR_INVALID_STATE, try_login(PASSWORD, id));

        // The next enable ends what the erased session and the old password opened.
        enable();
        expect_ended(10, 0);
        TEST_ASSERT_FALSE(auth_conn_alive(11));
        TEST_ASSERT_TRUE(auth_conn_alive(12));
        TEST_ASSERT_FALSE(auth_conn_alive(13));
        TEST_ASSERT_EQUAL(AUTH_UNAUTHORIZED, ask(HTTP_GET, "/device/auth", NULL, owner.cookie));
    }
}

TEST_CASE("On auth_reset and a storage that did not start: the error, but the board is open until a restart", "[auth]")
{
    start();
    fake.load_err = ESP_ERR_INVALID_STATE;
    fake.save_err = ESP_ERR_INVALID_STATE;
    fake.erase_err = ESP_ERR_INVALID_STATE;
    log_start();
    reboot();
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_STATE, auth_disable());
    TEST_ASSERT_TRUE(state().enabled);

    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_STATE, auth_reset());
    TEST_ASSERT_FALSE(state().enabled);
    TEST_ASSERT_EQUAL(AUTH_PROBLEM_NONE, state().problem);
    // The way out: new firmware over the network.
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_POST, "/device/ota", NULL, NULL));

    reboot();
    log_stop();
    TEST_ASSERT_TRUE(state().enabled);
}

TEST_CASE("On auth_reset and a password that cannot be erased: off, its sessions end, and it is right after a restart",
          "[auth]")
{
    start();
    const browser_t owner = enable();
    fake.erase_err = ESP_FAIL;
    log_start();
    const esp_err_t err = auth_reset();
    log_stop();

    TEST_ASSERT_EQUAL(ESP_FAIL, err);
    TEST_ASSERT_FALSE(state().enabled);
    TEST_ASSERT_EQUAL(0, state().sessions);
    TEST_ASSERT_FALSE(auth_logout(owner.id) == ESP_OK);

    fake.erase_err = ESP_OK;
    reboot();
    TEST_ASSERT_TRUE(state().enabled);
    login();
}

TEST_CASE("On auth_reset with NVS in order: as auth_disable, after a restart too", "[auth]")
{
    start();
    const token_t token = make_token("HA", AUTH_SCOPE_THREAD);
    enable();
    TEST_ASSERT_EQUAL(ESP_OK, auth_reset());
    for (int i = 0; i < 2; i++) {
        TEST_ASSERT_FALSE(state().enabled);
        TEST_ASSERT_EQUAL(1, state().token_count);
        reboot();
    }
    enable();
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/node", token.header, NULL));
}

TEST_CASE("On auth off already: ESP_OK", "[auth]")
{
    start();
    TEST_ASSERT_EQUAL(ESP_OK, auth_disable());
    TEST_ASSERT_FALSE(state().enabled);
}

TEST_CASE("On sessions that cannot be erased: auth is off, and they are not valid when it is on again", "[auth]")
{
    for (int with_reboot = 0; with_reboot < 2; with_reboot++) {
        start();
        const browser_t owner = enable();

        fake.erase_err_of[AUTH_BLOB_SESSIONS] = ESP_FAIL;
        log_start();
        TEST_ASSERT_EQUAL(ESP_OK, auth_disable());
        log_stop();
        TEST_ASSERT_FALSE(state().enabled);
        TEST_ASSERT_TRUE(fake.blob[AUTH_BLOB_SESSIONS].present);
        if (with_reboot) {
            reboot();
        }
        TEST_ASSERT_EQUAL(0, state().sessions);
        enable();
        TEST_ASSERT_EQUAL(AUTH_UNAUTHORIZED, ask(HTTP_GET, "/device/auth", NULL, owner.cookie));
        reboot();
        TEST_ASSERT_EQUAL(AUTH_UNAUTHORIZED, ask(HTTP_GET, "/device/auth", NULL, owner.cookie));
        TEST_ASSERT_EQUAL(1, state().sessions);
    }
}

/* ---- auth_login, auth_logout ---- */

TEST_CASE("On the right password: a new session; on a wrong one ESP_ERR_INVALID_RESPONSE and none", "[auth]")
{
    char id[33] = "x";
    uint32_t retry = 99;

    start();
    enable();
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_RESPONSE, auth_login(OTHER_PASSWORD, s_ip, id, &retry));
    TEST_ASSERT_EQUAL_STRING("", id);
    TEST_ASSERT_EQUAL_UINT32(0, retry);
    TEST_ASSERT_EQUAL(1, state().sessions);

    const browser_t second = login();
    TEST_ASSERT_EQUAL(2, state().sessions);
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_DELETE, "/device/auth/tokens/x", NULL, second.cookie));
}

TEST_CASE("On 5 wrong passwords: ESP_ERR_TIMEOUT with the seconds left, for the right one too, without a check",
          "[auth]")
{
    char id[33] = "x";
    uint32_t retry = 0;

    start();
    enable();
    for (int i = 0; i < 5; i++) {
        TEST_ASSERT_EQUAL(ESP_ERR_INVALID_RESPONSE, try_login(OTHER_PASSWORD, id));
    }
    s_verifies = 0;
    TEST_ASSERT_EQUAL(ESP_ERR_TIMEOUT, auth_login(PASSWORD, s_ip, id, &retry));
    TEST_ASSERT_EQUAL_UINT32(1, retry);
    TEST_ASSERT_EQUAL_STRING("", id);
    TEST_ASSERT_EQUAL(0, s_verifies);
    fake_advance_s(1);
    login();
}

TEST_CASE("On passwords no board can have, any number of times: wrong without a check, and the right one is not refused",
          "[auth]")
{
    char longer[66];
    char id[33];
    char header[160];
    uint32_t retry;

    memset(longer, 'a', 65);
    longer[65] = '\0';
    start();
    enable();
    const char *const passwords[] = {"", "1234567", longer, "otbr_mistyped"};

    for (int i = 0; i < 40; i++) {
        TEST_ASSERT_EQUAL(ESP_ERR_INVALID_RESPONSE, auth_login(passwords[i % 4], s_ip, id, &retry));
        TEST_ASSERT_EQUAL_UINT32(0, retry);
    }
    basic("x", "short", header);
    for (int i = 0; i < 20; i++) {
        TEST_ASSERT_EQUAL(AUTH_UNAUTHORIZED, ask(HTTP_GET, "/node", header, NULL));
    }
    basic("x", "otbr_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh", header); // one character short
    for (int i = 0; i < 20; i++) {
        TEST_ASSERT_EQUAL(AUTH_UNAUTHORIZED, ask(HTTP_GET, "/node", header, NULL));
    }
    TEST_ASSERT_EQUAL(0, s_verifies);
    login();
}

TEST_CASE("On a login that NVS has no room for next to the old table: logged in, and after a restart too", "[auth]")
{
    char id[33];

    start();
    const browser_t first = enable();
    fake.full_until_erased = true;
    TEST_ASSERT_EQUAL(ESP_OK, try_login(PASSWORD, id));
    const browser_t second = browser(id);

    reboot();
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/device/status", NULL, first.cookie));
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/device/status", NULL, second.cookie));
}

TEST_CASE("On auth off: a login is ESP_ERR_INVALID_STATE", "[auth]")
{
    char id[33];

    start();
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_STATE, try_login(PASSWORD, id));
    TEST_ASSERT_EQUAL(0, s_verifies);
}

TEST_CASE("On a 9th login: the oldest session ends with its connections, but an expired one goes first", "[auth]")
{
    browser_t b[8];

    start();
    b[0] = enable();
    for (int i = 1; i < 8; i++) {
        b[i] = login();
        fake_advance_s(1);
    }
    TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(10, AUTH_CONN_WEBSOCKET, NULL, b[0].cookie));
    TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(11, AUTH_CONN_WEBSOCKET, NULL, b[1].cookie));
    TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(12, AUTH_CONN_WEBSOCKET, NULL, b[2].cookie));
    login();
    expect_ended(10, 0);

    // All but the now oldest go idle: the next login needs nobody else's place.
    fake_advance_s(11 * HOUR);
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/device/auth", NULL, b[1].cookie));
    fake_advance_s(HOUR);
    login();
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/device/auth", NULL, b[1].cookie));
    TEST_ASSERT_EQUAL(2, state().sessions);
    expect_ended(12, 0);
}

TEST_CASE("On a logout: the session and its connections end, others stay", "[auth]")
{
    start();
    const browser_t first = enable();
    const browser_t second = login();

    TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(10, AUTH_CONN_WEBSOCKET, NULL, first.cookie));
    TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(11, AUTH_CONN_WEBSOCKET, NULL, second.cookie));
    TEST_ASSERT_EQUAL(ESP_OK, auth_logout(first.id));
    TEST_ASSERT_EQUAL(ESP_ERR_NOT_FOUND, auth_logout(first.id));
    TEST_ASSERT_EQUAL(ESP_ERR_NOT_FOUND, auth_logout(NULL));
    TEST_ASSERT_EQUAL(AUTH_UNAUTHORIZED, ask(HTTP_GET, "/device/auth", NULL, first.cookie));
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/device/auth", NULL, second.cookie));
    expect_ended(10, 0);
    TEST_ASSERT_TRUE(auth_conn_alive(11));
}

TEST_CASE("On a logout that ends the stored session but loses the others: ESP_OK, and a warning", "[auth]")
{
    start();
    const browser_t owner = enable();

    login();
    fake.save_err = ESP_ERR_NO_MEM;
    log_start();
    TEST_ASSERT_EQUAL(ESP_OK, auth_logout(owner.id));
    log_stop();
    TEST_ASSERT_NOT_NULL(strstr(s_log, "restart"));
    reboot();
    TEST_ASSERT_EQUAL(0, state().sessions);
}

TEST_CASE("On a logout that cannot be stored: the error, but the session and its connections end until a restart",
          "[auth]")
{
    start();
    const browser_t owner = enable();

    TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(10, AUTH_CONN_WEBSOCKET, NULL, owner.cookie));
    fake.save_err = ESP_ERR_NO_MEM;
    fake.erase_err = ESP_FAIL;
    TEST_ASSERT_EQUAL(ESP_ERR_NO_MEM, auth_logout(owner.id));
    TEST_ASSERT_EQUAL(AUTH_UNAUTHORIZED, ask(HTTP_GET, "/device/auth", NULL, owner.cookie));
    expect_ended(10, 0);
    reboot();
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/device/auth", NULL, owner.cookie));
}

/* ---- auth_set_password ---- */

TEST_CASE("On the right current password: stores a new salt and key, ends every session and every connection the "
          "password or a session opened", "[auth]")
{
    auth_password_record_t before, after;
    char header[160], id[33];
    uint32_t retry;
    const fake_blob_t *blob = &fake.blob[AUTH_BLOB_PASSWORD];

    start();
    const token_t token = make_token("script", AUTH_SCOPE_ADMIN);
    const browser_t owner = enable();
    basic("x", PASSWORD, header);
    TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(10, AUTH_CONN_WEBSOCKET, NULL, owner.cookie));
    TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(11, AUTH_CONN_WEBSOCKET, header, NULL));
    TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(12, AUTH_CONN_WEBSOCKET, token.header, NULL));
    TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(13, AUTH_CONN_CAPTURE, header, NULL));
    TEST_ASSERT_EQUAL(ESP_OK, auth_record_decode(blob->data, blob->len, &before));

    TEST_ASSERT_EQUAL(ESP_OK, auth_set_password(PASSWORD, OTHER_PASSWORD, s_ip, &retry));

    TEST_ASSERT_EQUAL(ESP_OK, auth_record_decode(blob->data, blob->len, &after));
    TEST_ASSERT_TRUE(memcmp(before.salt, after.salt, AUTH_SALT_LEN) != 0);
    TEST_ASSERT_TRUE(memcmp(before.key, after.key, AUTH_KEY_LEN) != 0);
    TEST_ASSERT_FALSE(fake.blob[AUTH_BLOB_SESSIONS].present);
    TEST_ASSERT_EQUAL(0, state().sessions);
    expect_ended(10, 11);
    TEST_ASSERT_TRUE(auth_conn_alive(12));
    TEST_ASSERT_FALSE(auth_conn_alive(13));
    TEST_ASSERT_EQUAL(AUTH_UNAUTHORIZED, ask(HTTP_GET, "/device/auth", NULL, owner.cookie));
    // The old password's header was remembered until now.
    TEST_ASSERT_EQUAL(AUTH_UNAUTHORIZED, ask(HTTP_GET, "/device/auth", header, NULL));
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_RESPONSE, try_login(PASSWORD, id));
    TEST_ASSERT_EQUAL(ESP_OK, try_login(OTHER_PASSWORD, id));
}

TEST_CASE("On a wrong current password: refused, and counted as a failed password check", "[auth]")
{
    uint32_t retry = 0;
    char id[33];

    start();
    const browser_t owner = enable();
    remember_nvs();
    for (int i = 0; i < 5; i++) {
        TEST_ASSERT_EQUAL(ESP_ERR_INVALID_RESPONSE, auth_set_password("wrong one", OTHER_PASSWORD, s_ip, &retry));
        TEST_ASSERT_EQUAL_UINT32(0, retry);
    }
    expect_nvs_unchanged();
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/device/auth", NULL, owner.cookie));
    TEST_ASSERT_EQUAL(ESP_ERR_TIMEOUT, auth_set_password(PASSWORD, OTHER_PASSWORD, s_ip, &retry));
    TEST_ASSERT_EQUAL_UINT32(1, retry);
    TEST_ASSERT_EQUAL(ESP_ERR_TIMEOUT, try_login(PASSWORD, id));
}

TEST_CASE("On a new password of 7 characters: ESP_ERR_INVALID_SIZE without a check; with auth off ESP_ERR_INVALID_STATE",
          "[auth]")
{
    uint32_t retry;

    start();
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_STATE, auth_set_password(PASSWORD, OTHER_PASSWORD, s_ip, &retry));
    enable();
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_SIZE, auth_set_password(PASSWORD, "1234567", s_ip, &retry));
    TEST_ASSERT_EQUAL(0, s_verifies);
    login();
}

/* ---- a check that cannot run ---- */

static size_t count_in(const char *text, const char *what)
{
    size_t n = 0;

    for (const char *at = strstr(text, what); at != NULL; at = strstr(at + 1, what)) {
        n++;
    }
    return n;
}

/* One wrong password more is still allowed, and the one after it is refused: 4 were counted before. */
static void expect_4_counted(void)
{
    char id[33];

    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_RESPONSE, try_login(OTHER_PASSWORD, id));
    TEST_ASSERT_EQUAL(ESP_ERR_TIMEOUT, try_login(PASSWORD, id));
}

TEST_CASE("On a password check that fails inside: ESP_ERR_NOT_FINISHED for the right one too, logged once without the "
          "password, and not counted", "[auth]")
{
    char id[33] = "x";
    uint32_t retry = 99;

    start();
    const browser_t owner = enable();
    for (int n = 0; n < 4; n++) {
        TEST_ASSERT_EQUAL(ESP_ERR_INVALID_RESPONSE, try_login(OTHER_PASSWORD, id));
    }
    remember_nvs();
    s_pbkdf2_fails = true;
    log_start();
    const esp_err_t err = auth_login(PASSWORD, s_ip, id, &retry);
    log_stop();
    TEST_ASSERT_EQUAL(ESP_ERR_NOT_FINISHED, err);
    TEST_ASSERT_EQUAL_STRING("", id);
    TEST_ASSERT_EQUAL_UINT32(0, retry);
    TEST_ASSERT_EQUAL(1, count_in(s_log, "password"));
    TEST_ASSERT_NULL(strstr(s_log, PASSWORD));

    TEST_ASSERT_EQUAL(ESP_ERR_NOT_FINISHED, auth_set_password(PASSWORD, OTHER_PASSWORD, s_ip, &retry));
    TEST_ASSERT_EQUAL_UINT32(0, retry);
    // More than the checks allowed in a minute: the global limit does not count them either.
    for (int n = 0; n < 12; n++) {
        TEST_ASSERT_EQUAL(ESP_ERR_NOT_FINISHED, try_login(PASSWORD, id));
    }
    expect_nvs_unchanged();
    TEST_ASSERT_EQUAL(1, state().sessions);
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/device/auth", NULL, owner.cookie));
    s_pbkdf2_fails = false;
    expect_4_counted();
}

TEST_CASE("On a new password that cannot be derived: ESP_ERR_NOT_FINISHED, and nothing changes", "[auth]")
{
    char id[33] = "x";

    start();
    s_pbkdf2_fails = true;
    TEST_ASSERT_EQUAL(ESP_ERR_NOT_FINISHED, auth_enable(PASSWORD, id));
    TEST_ASSERT_EQUAL_STRING("", id);
    TEST_ASSERT_FALSE(state().enabled);
}

/* ---- a password that changes while a check runs ---- */

static void disable_now(void)
{
    TEST_ASSERT_EQUAL(ESP_OK, auth_disable());
}

static void disable_and_enable_same(void)
{
    char id[33];

    TEST_ASSERT_EQUAL(ESP_OK, auth_disable());
    TEST_ASSERT_EQUAL(ESP_OK, auth_enable(PASSWORD, id));
}

TEST_CASE("On a password cleared or changed while a check runs: the check fails, makes no session and is not counted",
          "[auth]")
{
    char id[33];

    for (int i = 0; i < 2; i++) {
        start();
        enable();
        // One failure more would be the fifth, and refuse the next check.
        for (int n = 0; n < 4; n++) {
            TEST_ASSERT_EQUAL(ESP_ERR_INVALID_RESPONSE, try_login(OTHER_PASSWORD, id));
        }
        s_in_verify = i == 0 ? disable_now : disable_and_enable_same;
        TEST_ASSERT_EQUAL(ESP_ERR_INVALID_RESPONSE, try_login(PASSWORD, id));
        TEST_ASSERT_EQUAL_STRING("", id);
        TEST_ASSERT_EQUAL(i, state().sessions);
        if (i == 0) {
            enable();
        }
        TEST_ASSERT_EQUAL(ESP_ERR_INVALID_RESPONSE, try_login(OTHER_PASSWORD, id));
        TEST_ASSERT_EQUAL(ESP_ERR_TIMEOUT, try_login(PASSWORD, id));
    }
}

TEST_CASE("On a password changed while a Basic header is checked: UNAUTHORIZED, and the header is not remembered",
          "[auth]")
{
    char header[160];

    start();
    enable();
    basic("x", PASSWORD, header);
    s_in_verify = disable_and_enable_same;
    TEST_ASSERT_EQUAL(AUTH_UNAUTHORIZED, ask(HTTP_GET, "/device/auth", header, NULL));
    TEST_ASSERT_EQUAL(1, s_verifies);
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/device/auth", header, NULL));
    TEST_ASSERT_EQUAL(2, s_verifies);
}

TEST_CASE("On auth turned off while the new password is derived: ESP_ERR_INVALID_RESPONSE, and it stays off", "[auth]")
{
    uint32_t retry;

    start();
    enable();
    // The current password is checked first, which derives inside creds.c and does not come by here.
    s_in_derive = disable_now;
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_RESPONSE, auth_set_password(PASSWORD, OTHER_PASSWORD, s_ip, &retry));
    TEST_ASSERT_FALSE(state().enabled);
    TEST_ASSERT_FALSE(fake.blob[AUTH_BLOB_PASSWORD].present);
}

static void disable_and_enable_third(void)
{
    char id[33];

    TEST_ASSERT_EQUAL(ESP_OK, auth_disable());
    TEST_ASSERT_EQUAL(ESP_OK, auth_enable("a third password", id));
}

TEST_CASE("On auth turned off and on with another password while the new one is derived: ESP_ERR_INVALID_RESPONSE, and "
          "that other password stays", "[auth]")
{
    uint32_t retry;
    char id[33];

    start();
    enable();
    s_in_derive = disable_and_enable_third;
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_RESPONSE, auth_set_password(PASSWORD, OTHER_PASSWORD, s_ip, &retry));
    TEST_ASSERT_EQUAL(1, state().sessions);
    for (int i = 0; i < 2; i++) {
        TEST_ASSERT_EQUAL(ESP_OK, try_login("a third password", id));
        TEST_ASSERT_EQUAL(ESP_ERR_INVALID_RESPONSE, try_login(OTHER_PASSWORD, id));
        reboot();
    }
}

static SemaphoreHandle_t s_login_done;
static token_t s_token;

static void login_task(void *arg)
{
    char id[33];

    *(esp_err_t *)arg = try_login(PASSWORD, id);
    xSemaphoreGive(s_login_done);
    vTaskDelete(NULL);
}

static esp_err_t s_second_login;

static void start_second_login(void)
{
    TEST_ASSERT_EQUAL(pdPASS, xTaskCreate(login_task, "login", 16384, &s_second_login, uxTaskPriorityGet(NULL) + 1,
                                          NULL));
    vTaskDelay(pdMS_TO_TICKS(50));
    // It waits for this check, while a token does not.
    TEST_ASSERT_EQUAL(1, s_verifies);
    TEST_ASSERT_EQUAL(0, uxSemaphoreGetCount(s_login_done));
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/node", s_token.header, NULL));
}

TEST_CASE("On a password check that runs: a second one waits for its end, a token does not", "[auth]")
{
    s_login_done = xSemaphoreCreateBinary();
    start();
    s_token = make_token("HA", AUTH_SCOPE_THREAD);
    enable();
    s_in_verify = start_second_login;
    login();
    TEST_ASSERT_EQUAL(pdTRUE, xSemaphoreTake(s_login_done, pdMS_TO_TICKS(10000)));
    TEST_ASSERT_EQUAL(ESP_OK, s_second_login);
    TEST_ASSERT_EQUAL(2, s_verifies);
    TEST_ASSERT_EQUAL(3, state().sessions);
    vTaskDelay(pdMS_TO_TICKS(20)); // the idle task frees the other one
    vSemaphoreDelete(s_login_done);
}

/* ---- auth_token_create, auth_token_delete ---- */

TEST_CASE("On fewer than 8 tokens: returns the text once and stores only its hash; created is not known while the "
          "clock is not set", "[auth]")
{
    auth_token_info_t info;
    char text[49];
    uint8_t hash[AUTH_HASH_LEN];

    start();
    TEST_ASSERT_EQUAL(ESP_OK, auth_token_create("Home Assistant", AUTH_SCOPE_THREAD, &info, text));
    TEST_ASSERT_EQUAL(ESP_OK, auth_token_parse(text, hash));
    TEST_ASSERT_TRUE(nvs_contains(hash, sizeof(hash)));
    TEST_ASSERT_FALSE(nvs_contains(text + 5, 8));
    TEST_ASSERT_EQUAL(8, strlen(info.id));
    TEST_ASSERT_EQUAL(8, strspn(info.id, "0123456789abcdef"));
    TEST_ASSERT_EQUAL_STRING("Home Assistant", info.name);
    TEST_ASSERT_EQUAL(AUTH_SCOPE_THREAD, info.scope);
    TEST_ASSERT_EQUAL_INT64(-1, info.created_s);
    TEST_ASSERT_EQUAL_INT64(-1, info.last_used_s);
    TEST_ASSERT_FALSE(info.connected);

    fake.wall_s = WALL;
    TEST_ASSERT_EQUAL(ESP_OK, auth_token_create("ZHA", AUTH_SCOPE_ZIGBEE, &info, text));
    TEST_ASSERT_EQUAL_INT64(WALL, info.created_s);

    const auth_state_t got = state();
    TEST_ASSERT_EQUAL(2, got.token_count);
    TEST_ASSERT_EQUAL_INT64(-1, got.tokens[0].created_s);
    TEST_ASSERT_EQUAL_INT64(WALL, got.tokens[1].created_s);
}

TEST_CASE("On random bytes that give an id in use: takes another id", "[auth]")
{
    start();
    const token_t first = make_token("a", AUTH_SCOPE_READ);

    fake.randoms = 0;
    const token_t second = make_token("b", AUTH_SCOPE_READ);
    TEST_ASSERT_TRUE(strcmp(first.info.id, second.info.id) != 0);
}

TEST_CASE("On 8 tokens, a bad name or a bad scope: ESP_ERR_NO_MEM, ESP_ERR_INVALID_ARG", "[auth]")
{
    auth_token_info_t info;
    char text[49] = "x";
    char name[34];

    memset(name, 'n', 33);
    name[33] = '\0';
    start();
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, auth_token_create("", AUTH_SCOPE_READ, &info, text));
    TEST_ASSERT_EQUAL_STRING("", text);
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, auth_token_create(NULL, AUTH_SCOPE_READ, &info, text));
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, auth_token_create(name, AUTH_SCOPE_READ, &info, text));
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, auth_token_create("a\x1b[2J", AUTH_SCOPE_READ, &info, text));
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, auth_token_create("a\xc2\x9b" "2J", AUTH_SCOPE_READ, &info, text));
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, auth_token_create("a", AUTH_SCOPE_NONE, &info, text));
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, auth_token_create("a", (auth_scope_t)(AUTH_SCOPE_ADMIN + 1), &info, text));
    TEST_ASSERT_EQUAL(0, fake.saves);

    name[32] = '\0';
    make_token(name, AUTH_SCOPE_READ);
    for (int i = 1; i < 8; i++) {
        make_token("a", AUTH_SCOPE_ADMIN);
    }
    TEST_ASSERT_EQUAL(AUTH_TOKENS_BLOB_MAX, fake.blob[AUTH_BLOB_TOKENS].len);
    strcpy(text, "x");
    TEST_ASSERT_EQUAL(ESP_ERR_NO_MEM, auth_token_create("a", AUTH_SCOPE_READ, &info, text));
    TEST_ASSERT_EQUAL_STRING("", text);
    reboot();
    TEST_ASSERT_EQUAL(8, state().token_count);
    TEST_ASSERT_EQUAL_STRING(name, state().tokens[0].name);
}

TEST_CASE("On a known id: removes it and ends its connections", "[auth]")
{
    start();
    const token_t keep = make_token("keep", AUTH_SCOPE_ADMIN);
    const token_t gone = make_token("gone", AUTH_SCOPE_ADMIN);
    enable();

    TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(10, AUTH_CONN_WEBSOCKET, gone.header, NULL));
    TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(11, AUTH_CONN_CAPTURE, gone.header, NULL));
    TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(12, AUTH_CONN_WEBSOCKET, keep.header, NULL));
    TEST_ASSERT_EQUAL(ESP_OK, auth_token_delete(gone.info.id));
    TEST_ASSERT_EQUAL(AUTH_UNAUTHORIZED, ask(HTTP_GET, "/device/auth", gone.header, NULL));
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/device/auth", keep.header, NULL));
    expect_ended(10, 0);
    TEST_ASSERT_FALSE(auth_conn_alive(11));
    TEST_ASSERT_TRUE(auth_conn_alive(12));
    reboot();
    TEST_ASSERT_EQUAL(1, state().token_count);
    TEST_ASSERT_EQUAL_STRING(keep.info.id, state().tokens[0].id);
}

TEST_CASE("On an unknown id: ESP_ERR_NOT_FOUND", "[auth]")
{
    start();
    make_token("a", AUTH_SCOPE_READ);
    TEST_ASSERT_EQUAL(ESP_ERR_NOT_FOUND, auth_token_delete("ffffffff"));
    TEST_ASSERT_EQUAL(ESP_ERR_NOT_FOUND, auth_token_delete(""));
    TEST_ASSERT_EQUAL(ESP_ERR_NOT_FOUND, auth_token_delete(NULL));
    TEST_ASSERT_EQUAL(1, state().token_count);
}

TEST_CASE("On a delete that NVS has no room for: erases the old table and stores the smaller one", "[auth]")
{
    start();
    const token_t keep = make_token("keep", AUTH_SCOPE_ADMIN);
    const token_t gone = make_token("gone", AUTH_SCOPE_ADMIN);

    fake.full_until_erased = true;
    TEST_ASSERT_EQUAL(ESP_OK, auth_token_delete(gone.info.id));
    TEST_ASSERT_EQUAL(1, fake.erases);
    reboot();
    enable();
    TEST_ASSERT_EQUAL(1, state().token_count);
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/device/auth", keep.header, NULL));
    TEST_ASSERT_EQUAL(AUTH_UNAUTHORIZED, ask(HTTP_GET, "/device/auth", gone.header, NULL));
}

TEST_CASE("On a delete that NVS neither stores nor erases: the error, but the token and its connections end until a "
          "restart", "[auth]")
{
    start();
    const token_t gone = make_token("gone", AUTH_SCOPE_ADMIN);
    enable();

    TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(10, AUTH_CONN_WEBSOCKET, gone.header, NULL));
    fake.save_err = ESP_ERR_NO_MEM;
    fake.erase_err = ESP_FAIL;
    TEST_ASSERT_EQUAL(ESP_ERR_NO_MEM, auth_token_delete(gone.info.id));
    TEST_ASSERT_EQUAL(AUTH_UNAUTHORIZED, ask(HTTP_GET, "/device/auth", gone.header, NULL));
    TEST_ASSERT_EQUAL(0, state().token_count);
    expect_ended(10, 0);
    fake.erase_err = ESP_OK;
    reboot();
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/device/auth", gone.header, NULL));
}

TEST_CASE("On a delete that is erased but not stored again: ESP_ERR_NOT_FINISHED, the others work until a restart; the "
          "last token is just gone", "[auth]")
{
    start();
    const token_t keep = make_token("keep", AUTH_SCOPE_ADMIN);
    const token_t gone = make_token("gone", AUTH_SCOPE_ADMIN);
    enable();

    fake.save_err_of[AUTH_BLOB_TOKENS] = ESP_ERR_NO_MEM;
    TEST_ASSERT_EQUAL(ESP_ERR_NOT_FINISHED, auth_token_delete(gone.info.id));
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/device/auth", keep.header, NULL));
    TEST_ASSERT_EQUAL(ESP_OK, auth_token_delete(keep.info.id));
    reboot();
    TEST_ASSERT_EQUAL(0, state().token_count);
    TEST_ASSERT_EQUAL(AUTH_UNAUTHORIZED, ask(HTTP_GET, "/device/auth", gone.header, NULL));
}

/* ---- auth_token_name_valid, auth_token_name_printable ---- */

TEST_CASE("On a name in UTF-8 without control characters: valid; on C0, DEL, C1 or bad UTF-8: not", "[auth]")
{
    static const char *const good[] = {"a", "K\xc3\xbc" "che", "\xe2\x82\xac", "\xf0\x9f\x94\x91 key", "\xc2\xa0", "\xed\x9f\xbf",
                                       "\xf4\x8f\xbf\xbf"
                                      };
    static const char *const bad[] = {
        "a\n", "a\x1b[2J", "a\x7f", "a\xc2\x80", "a\xc2\x9b" "2J", "a\xc2\x9f", "a\x9b" "2J", "a\xff", "a\xc3", "\xc3(",
        "\xc0\xaf", "\xe0\x80\xaf", "\xe0\x9f\xbf", "\xed\xa0\x80", "\xf0\x80\x80\xaf", "\xf4\x90\x80\x80", "\xf5\x80\x80\x80",
        "\xe2\x82"
    };

    for (size_t i = 0; i < sizeof(good) / sizeof(good[0]); i++) {
        TEST_ASSERT_TRUE_MESSAGE(auth_token_name_valid(good[i]), good[i]);
    }
    for (size_t i = 0; i < sizeof(bad) / sizeof(bad[0]); i++) {
        TEST_ASSERT_FALSE_MESSAGE(auth_token_name_valid(bad[i]), bad[i]);
    }
}

TEST_CASE("On a stored name that is not allowed any more: the token works, and the name is printed with '?'", "[auth]")
{
    static const char old_name[] = "K\xc3\xbc\xc2\x9b" "2J\xff";
    char out[AUTH_TOKEN_NAME_MAX + 1];

    start();
    const token_t token = make_token("0123456", AUTH_SCOPE_THREAD);

    enable();
    memcpy(fake.blob[AUTH_BLOB_TOKENS].data + 2 + 8 + 1 + 8, old_name, strlen(old_name) + 1);
    memset(fake.blob[AUTH_BLOB_TOKENS].data + 2 + 8 + 1 + 8 + strlen(old_name), 0, 8);
    reboot();
    TEST_ASSERT_EQUAL(1, state().token_count);
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/node", token.header, NULL));
    auth_token_name_printable(state().tokens[0].name, out);
    TEST_ASSERT_EQUAL_STRING("K\xc3\xbc??2J?", out);
    TEST_ASSERT_TRUE(auth_token_name_valid(out));
}

/* ---- a write that NVS refuses ---- */

TEST_CASE("On a failed save: returns the error and keeps the state from before", "[auth]")
{
    auth_token_info_t info;
    char text[49] = "x", id[33];
    uint32_t retry;

    // Auth off: enable, with either of its two writes refused.
    for (int i = 0; i < 2; i++) {
        start();
        fake.save_err_of[i == 0 ? AUTH_BLOB_PASSWORD : AUTH_BLOB_SESSIONS] = ESP_ERR_NO_MEM;
        TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(10, AUTH_CONN_WEBSOCKET, NULL, NULL));
        log_start();
        const esp_err_t err = auth_enable(PASSWORD, id);
        log_stop();
        // The sessions' table was erased for a second try, so the first error is not the whole story: ESP_FAIL.
        TEST_ASSERT_EQUAL(i == 0 ? ESP_ERR_NO_MEM : ESP_FAIL, err);
        TEST_ASSERT_EQUAL_STRING("", id);
        TEST_ASSERT_FALSE(state().enabled);
        TEST_ASSERT_EQUAL(0, state().sessions);
        TEST_ASSERT_FALSE(fake.blob[AUTH_BLOB_PASSWORD].present);
        TEST_ASSERT_TRUE(auth_conn_alive(10));
    }

    start();
    const token_t token = make_token("HA", AUTH_SCOPE_ADMIN);
    const browser_t owner = enable();
    TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(10, AUTH_CONN_WEBSOCKET, token.header, NULL));
    TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(11, AUTH_CONN_WEBSOCKET, NULL, owner.cookie));
    remember_nvs();
    fake.save_err = ESP_ERR_NO_MEM;
    TEST_ASSERT_EQUAL(ESP_FAIL, auth_token_create("a", AUTH_SCOPE_READ, &info, text)); // not "the table is full"
    TEST_ASSERT_EQUAL_STRING("", text);
    log_start();
    const esp_err_t login_err = try_login(PASSWORD, id);
    log_stop();
    TEST_ASSERT_EQUAL(ESP_FAIL, login_err);
    TEST_ASSERT_EQUAL_STRING("", id);
    fake.save_err = ESP_OK;
    // The stored sessions are erased before the password is refused, and are stored again.
    fake.save_err_of[AUTH_BLOB_PASSWORD] = ESP_ERR_NO_MEM;
    TEST_ASSERT_EQUAL(ESP_ERR_NO_MEM, auth_set_password(PASSWORD, OTHER_PASSWORD, s_ip, &retry));
    fake.save_err_of[AUTH_BLOB_PASSWORD] = ESP_OK;
    expect_nvs_unchanged();
    fake.erase_err = ESP_FAIL;
    TEST_ASSERT_EQUAL(ESP_FAIL, auth_disable());
    // Never the new password next to the old sessions, wherever the power goes: they are erased first.
    const int saves = fake.saves;
    TEST_ASSERT_EQUAL(ESP_FAIL, auth_set_password(PASSWORD, OTHER_PASSWORD, s_ip, &retry));
    TEST_ASSERT_EQUAL(saves, fake.saves);
    fake.erase_err = ESP_OK;

    expect_nvs_unchanged();
    expect_ended(0, 0);
    TEST_ASSERT_TRUE(state().enabled);
    TEST_ASSERT_EQUAL(1, state().sessions);
    TEST_ASSERT_EQUAL(1, state().token_count);
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/device/auth", token.header, NULL));
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/device/auth", NULL, owner.cookie));
    login();
}

TEST_CASE("On a new password that cannot be saved, nor the sessions again: the old password stays and everybody is "
          "logged out", "[auth]")
{
    uint32_t retry;
    char header[160];

    start();
    const token_t token = make_token("script", AUTH_SCOPE_ADMIN);
    const browser_t owner = enable();
    basic("x", PASSWORD, header);
    TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(10, AUTH_CONN_WEBSOCKET, NULL, owner.cookie));
    TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(11, AUTH_CONN_WEBSOCKET, header, NULL));
    TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(12, AUTH_CONN_WEBSOCKET, token.header, NULL));

    fake.save_err_of[AUTH_BLOB_PASSWORD] = ESP_ERR_NO_MEM;
    fake.save_err_of[AUTH_BLOB_SESSIONS] = ESP_FAIL;
    log_start();
    const esp_err_t err = auth_set_password(PASSWORD, OTHER_PASSWORD, s_ip, &retry);
    log_stop();
    fake.save_err_of[AUTH_BLOB_PASSWORD] = ESP_OK;
    fake.save_err_of[AUTH_BLOB_SESSIONS] = ESP_OK;

    TEST_ASSERT_EQUAL(ESP_ERR_NO_MEM, err);
    TEST_ASSERT_FALSE(fake.blob[AUTH_BLOB_SESSIONS].present);
    // Only what the sessions opened ends: the password is still right.
    expect_ended(10, 0);
    TEST_ASSERT_TRUE(auth_conn_alive(11));
    TEST_ASSERT_TRUE(auth_conn_alive(12));
    for (int i = 0; i < 2; i++) {
        TEST_ASSERT_TRUE(state().enabled);
        TEST_ASSERT_EQUAL(0, state().sessions);
        TEST_ASSERT_EQUAL(AUTH_UNAUTHORIZED, ask(HTTP_GET, "/device/auth", NULL, owner.cookie));
        reboot();
    }
    login();
}

/* ---- auth_decide ---- */

TEST_CASE("On auth off: ALLOW, whatever the credential", "[auth]")
{
    char header[160];

    start();
    basic("x", PASSWORD, header);
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_PUT, "/device/network", NULL, NULL));
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_PUT, "/device/network", "Bearer nonsense", "otbr_session=x"));
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_PUT, "/device/network", header, NULL));
    TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(10, AUTH_CONN_WEBSOCKET, header, NULL));
    TEST_ASSERT_EQUAL(0, s_verifies);
}

TEST_CASE("On auth off, a request with a token: last_used is updated when its scope allows the need, else not", "[auth]")
{
    // The owner pairs first and looks here whether it worked, before turning the login on.
    start();
    fake.wall_s = WALL;
    const token_t token = make_token("HA", AUTH_SCOPE_THREAD);

    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/device/status", token.header, NULL));
    TEST_ASSERT_EQUAL_INT64(-1, state().tokens[0].last_used_s);
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/node/dataset/active", NULL, NULL));
    TEST_ASSERT_EQUAL_INT64(-1, state().tokens[0].last_used_s);
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/node/dataset/active", token.header, NULL));
    TEST_ASSERT_EQUAL_INT64(WALL, state().tokens[0].last_used_s);
}

TEST_CASE("On auth off, a change of the login or the tokens under a web site's name: BAD_HOST; with auth on it is allowed",
          "[auth]")
{
    static const struct {
        int method;
        const char *uri;
    } changes[] = {{HTTP_PUT, "/device/auth"}, {HTTP_POST, "/device/auth/tokens"},
        {HTTP_DELETE, "/device/auth/tokens/0a1b2c3d"}
    };

    start();
    for (size_t i = 0; i < sizeof(changes) / sizeof(changes[0]); i++) {
        auth_request_t rq = request(changes[i].method, changes[i].uri);

        TEST_ASSERT_EQUAL(AUTH_ALLOW, decide(&rq).verdict);
        rq.host = NULL;
        TEST_ASSERT_EQUAL(AUTH_ALLOW, decide(&rq).verdict);
        rq.host = "rebound.example";
        TEST_ASSERT_EQUAL(AUTH_BAD_HOST, decide(&rq).verdict);
        rq.method = HTTP_GET;
        TEST_ASSERT_EQUAL(AUTH_ALLOW, decide(&rq).verdict);
    }
    const browser_t owner = enable();

    for (size_t i = 0; i < sizeof(changes) / sizeof(changes[0]); i++) {
        auth_request_t rq = request(changes[i].method, changes[i].uri);

        rq.host = "otbr.example.com";
        rq.cookie = owner.cookie;
        TEST_ASSERT_EQUAL(AUTH_ALLOW, decide(&rq).verdict);
    }
}

TEST_CASE("On auth off, a write of firmware from a browser: only from the board's own page, under a local name", "[auth]")
{
    static const char *const routes[] = {"/device/ota", "/device/ota?x=1", "/device/ota/url", "/device/update?force=1",
                                         "/device/radio/firmware?from_url=http://x/y", "/device/radio/recover"
                                        };

    start();
    for (size_t i = 0; i < sizeof(routes) / sizeof(routes[0]); i++) {
        auth_request_t rq = request(HTTP_POST, routes[i]);

        rq.origin = "http://" HOST;
        TEST_ASSERT_EQUAL_MESSAGE(AUTH_ALLOW, decide(&rq).verdict, routes[i]);
        rq.origin = "http://evil.example";
        TEST_ASSERT_EQUAL_MESSAGE(AUTH_BAD_ORIGIN, decide(&rq).verdict, routes[i]);
        rq.origin = "null";
        TEST_ASSERT_EQUAL_MESSAGE(AUTH_BAD_ORIGIN, decide(&rq).verdict, routes[i]);
        // DNS rebinding: the page's own name, twice.
        rq.origin = "http://rebound.example";
        rq.host = "rebound.example";
        TEST_ASSERT_EQUAL_MESSAGE(AUTH_BAD_HOST, decide(&rq).verdict, routes[i]);
        // A script, by any name.
        rq.origin = NULL;
        TEST_ASSERT_EQUAL_MESSAGE(AUTH_ALLOW, decide(&rq).verdict, routes[i]);
    }
    // Other changes through a reverse proxy go on working.
    static const char *const others[] = {"/device/reboot", "/device/topology", "/device/network/confirm"};

    for (size_t i = 0; i < sizeof(others) / sizeof(others[0]); i++) {
        auth_request_t rq = request(HTTP_POST, others[i]);

        rq.origin = "https://otbr.example.com";
        rq.host = "otbr.example.com";
        TEST_ASSERT_EQUAL_MESSAGE(AUTH_ALLOW, decide(&rq).verdict, others[i]);
    }
}

TEST_CASE("On auth on, a write of firmware with a token: allowed whatever Origin and Host say", "[auth]")
{
    start();
    const token_t token = make_token("script", AUTH_SCOPE_ADMIN);
    auth_request_t rq = request(HTTP_POST, "/device/ota");

    enable();
    rq.authorization = token.header;
    rq.origin = "https://otbr.example.com";
    rq.host = "otbr.example.com";
    TEST_ASSERT_EQUAL(AUTH_ALLOW, decide(&rq).verdict);
}

TEST_CASE("On a WebSocket with a foreign Origin: BAD_ORIGIN with auth off, and with a token or a password, unchecked",
          "[auth]")
{
    char header[160];

    start();
    const token_t token = make_token("script", AUTH_SCOPE_ADMIN);
    auth_request_t rq = request(HTTP_GET, "/device/logging/ws");

    rq.conn = AUTH_CONN_WEBSOCKET;
    basic("x", PASSWORD, header);
    for (int on = 0; on < 2; on++) {
        const char *const credentials[] = {NULL, token.header, header};

        for (size_t i = 0; i < 3; i++) {
            rq.authorization = credentials[i];
            rq.origin = "http://evil.example";
            TEST_ASSERT_EQUAL(AUTH_BAD_ORIGIN, decide(&rq).verdict);
            TEST_ASSERT_FALSE(auth_conn_alive(rq.fd));
            rq.origin = "null";
            TEST_ASSERT_EQUAL(AUTH_BAD_ORIGIN, decide(&rq).verdict);
        }
        TEST_ASSERT_EQUAL(0, s_verifies);
        rq.authorization = token.header;
        rq.origin = "http://" HOST;
        TEST_ASSERT_EQUAL(AUTH_ALLOW, decide(&rq).verdict);
        rq.origin = NULL;
        TEST_ASSERT_EQUAL(AUTH_ALLOW, decide(&rq).verdict);
        if (!on) {
            enable();
        }
    }
}

TEST_CASE("On a stale or planted otbr_session before the valid one: the valid one counts, however many there are", "[auth]")
{
#define PLANTED "otbr_session=ffffffffffffffffffffffffffffffff; "
    char cookie[1024]; // the longest header the board takes
    char id[33];

    start();
    const browser_t owner = enable();

    cookie[0] = '\0';
    while (strlen(cookie) + strlen(PLANTED) + strlen(owner.cookie) < sizeof(cookie)) {
        strcat(cookie, PLANTED);
    }
    strcat(cookie, owner.cookie);
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/device/auth", NULL, cookie));
    TEST_ASSERT_EQUAL(ESP_OK, auth_find_session(cookie, id));
    TEST_ASSERT_EQUAL_STRING(owner.id, id);
    TEST_ASSERT_EQUAL(AUTH_UNAUTHORIZED, ask(HTTP_GET, "/device/auth", NULL, PLANTED PLANTED));
    TEST_ASSERT_EQUAL(ESP_ERR_NOT_FOUND, auth_find_session(PLANTED PLANTED, id));
    TEST_ASSERT_EQUAL_STRING("", id);
    TEST_ASSERT_EQUAL(ESP_ERR_NOT_FOUND, auth_find_session(NULL, id));
}

TEST_CASE("On need NONE: ALLOW without a look at the credential", "[auth]")
{
    char header[160];

    start();
    enable();
    basic("x", OTHER_PASSWORD, header);
    for (int i = 0; i < 20; i++) {
        TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/ui/", header, NULL));
    }
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_OPTIONS, "/device/auth", "nonsense", NULL));
    TEST_ASSERT_EQUAL(0, s_verifies);
}

TEST_CASE("On a valid token or session whose scope allows the need: ALLOW, and last_used is updated", "[auth]")
{
    start();
    const token_t token = make_token("HA", AUTH_SCOPE_THREAD);
    const browser_t owner = enable();
    auth_request_t rq = request(HTTP_GET, "/node/dataset/active");

    // Used before the clock is set: the time is known as soon as the clock is.
    rq.authorization = token.header;
    const auth_decision_t got = decide(&rq);
    TEST_ASSERT_EQUAL(AUTH_ALLOW, got.verdict);
    TEST_ASSERT_EQUAL(AUTH_SCOPE_THREAD, got.have);
    TEST_ASSERT_EQUAL(AUTH_SCOPE_THREAD, got.need);
    TEST_ASSERT_EQUAL_UINT32(0, got.retry_after_s);
    TEST_ASSERT_EQUAL_INT64(-1, state().tokens[0].last_used_s);
    TEST_ASSERT_FALSE(state().clock_set);
    fake_advance_s(10);
    fake.wall_s = WALL;
    TEST_ASSERT_TRUE(state().clock_set);
    TEST_ASSERT_EQUAL_INT64(WALL - 10, state().tokens[0].last_used_s);
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/node", token.header, NULL));
    TEST_ASSERT_EQUAL_INT64(WALL, state().tokens[0].last_used_s);

    // A session's use restarts its idle time.
    fake_advance_s(11 * HOUR);
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_POST, "/device/reboot", NULL, owner.cookie));
    fake_advance_s(11 * HOUR);
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/metrics", NULL, owner.cookie));
}

TEST_CASE("On a valid token with another scope: FORBIDDEN, with what it has and what is needed", "[auth]")
{
    start();
    fake.wall_s = WALL;
    const token_t token = make_token("HA", AUTH_SCOPE_THREAD);
    enable();
    auth_request_t rq = request(HTTP_PUT, "/device/network");

    rq.authorization = token.header;
    const auth_decision_t got = decide(&rq);
    TEST_ASSERT_EQUAL(AUTH_FORBIDDEN, got.verdict);
    TEST_ASSERT_EQUAL(AUTH_SCOPE_THREAD, got.have);
    TEST_ASSERT_EQUAL(AUTH_SCOPE_ADMIN, got.need);
    TEST_ASSERT_EQUAL_INT64(-1, state().tokens[0].last_used_s);
}

TEST_CASE("On no credential, a wrong token or a stale cookie, any number of times: UNAUTHORIZED, and a valid token from "
          "the same IP is still allowed", "[auth]")
{
    // Review Focus 2: Home Assistant polls with a deleted token from the address ZHA and the owner use.
    char id[33];

    start();
    const token_t stale = make_token("old", AUTH_SCOPE_THREAD);
    const token_t zha = make_token("ZHA", AUTH_SCOPE_ZIGBEE);
    const browser_t owner = enable();
    const browser_t old = login();
    TEST_ASSERT_EQUAL(ESP_OK, auth_token_delete(stale.info.id));
    TEST_ASSERT_EQUAL(ESP_OK, auth_logout(old.id));

    for (int i = 0; i < 50; i++) {
        TEST_ASSERT_EQUAL(AUTH_UNAUTHORIZED, ask(HTTP_GET, "/node", stale.header, NULL));
        TEST_ASSERT_EQUAL(AUTH_UNAUTHORIZED, ask(HTTP_GET, "/node", NULL, NULL));
        TEST_ASSERT_EQUAL(AUTH_UNAUTHORIZED, ask(HTTP_GET, "/node", NULL, old.cookie));
    }
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/zigbee", zha.header, NULL));
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/device/status", NULL, owner.cookie));
    TEST_ASSERT_EQUAL(ESP_OK, try_login(PASSWORD, id));
}

TEST_CASE("On Home Assistant paired first, then auth turned on: the token reads the dataset and ZHA's socket stays open",
          "[auth]")
{
    // Review Focus 1.
    start();
    const token_t ha = make_token("Home Assistant", AUTH_SCOPE_THREAD);
    const token_t zha = make_token("ZHA", AUTH_SCOPE_ZIGBEE);

    TEST_ASSERT_EQUAL(AUTH_ALLOW, open_zigbee(10, zha.header));
    enable();
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/node/dataset/active", ha.header, NULL));
    expect_ended(0, 0);
    TEST_ASSERT_TRUE(auth_conn_alive(10));
    TEST_ASSERT_TRUE(state().tokens[1].connected);
    TEST_ASSERT_EQUAL(AUTH_UNAUTHORIZED, open_zigbee(11, NULL));
}

TEST_CASE("On a clock that is not set: a token's times are not known, and a session still expires", "[auth]")
{
    // Review Focus 5.
    start();
    const token_t token = make_token("HA", AUTH_SCOPE_THREAD);
    const browser_t owner = enable();

    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/node", token.header, NULL));
    TEST_ASSERT_FALSE(state().clock_set);
    TEST_ASSERT_EQUAL_INT64(-1, state().tokens[0].created_s);
    TEST_ASSERT_EQUAL_INT64(-1, state().tokens[0].last_used_s);
    fake_advance_s(12 * HOUR);
    TEST_ASSERT_EQUAL(AUTH_UNAUTHORIZED, ask(HTTP_GET, "/device/status", NULL, owner.cookie));
    TEST_ASSERT_EQUAL(0, state().sessions);
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/node", token.header, NULL));
}

TEST_CASE("On an Authorization header next to a valid cookie: the header decides", "[auth]")
{
    char wrong[160];

    start();
    const token_t token = make_token("HA", AUTH_SCOPE_THREAD);
    const browser_t owner = enable();
    basic("x", OTHER_PASSWORD, wrong);

    TEST_ASSERT_EQUAL(AUTH_FORBIDDEN, ask(HTTP_GET, "/device/auth", token.header, owner.cookie));
    TEST_ASSERT_EQUAL(AUTH_UNAUTHORIZED, ask(HTTP_GET, "/device/auth", "Digest x", owner.cookie));
    TEST_ASSERT_EQUAL(AUTH_UNAUTHORIZED, ask(HTTP_GET, "/device/auth", "", owner.cookie));
    TEST_ASSERT_EQUAL(AUTH_UNAUTHORIZED, ask(HTTP_GET, "/device/auth", wrong, owner.cookie));
    TEST_ASSERT_EQUAL(ESP_OK, auth_token_delete(token.info.id));
    TEST_ASSERT_EQUAL(AUTH_UNAUTHORIZED, ask(HTTP_GET, "/device/auth", token.header, owner.cookie));
}

TEST_CASE("On a valid cookie with a foreign Origin, on a write or a WebSocket: BAD_ORIGIN", "[auth]")
{
    static const int writes[] = {HTTP_POST, HTTP_PUT, HTTP_DELETE};

    start();
    const browser_t owner = enable();
    auth_request_t rq = request(HTTP_GET, "/device/network");

    rq.cookie = owner.cookie;
    rq.origin = "http://evil.example";
    for (size_t i = 0; i < sizeof(writes) / sizeof(writes[0]); i++) {
        rq.method = writes[i];
        TEST_ASSERT_EQUAL(AUTH_BAD_ORIGIN, decide(&rq).verdict);
    }
    rq.method = HTTP_GET;
    TEST_ASSERT_EQUAL(AUTH_ALLOW, decide(&rq).verdict);
    rq.method = HTTP_HEAD;
    TEST_ASSERT_EQUAL(AUTH_ALLOW, decide(&rq).verdict);

    rq.method = HTTP_GET;
    rq.uri = "/device/console/ws";
    rq.conn = AUTH_CONN_WEBSOCKET;
    TEST_ASSERT_EQUAL(AUTH_BAD_ORIGIN, decide(&rq).verdict);
    TEST_ASSERT_FALSE(auth_conn_alive(rq.fd));
    rq.origin = "http://" HOST;
    TEST_ASSERT_EQUAL(AUTH_ALLOW, decide(&rq).verdict);
}

TEST_CASE("On a valid cookie with no Origin, or a token with a foreign Origin: ALLOW", "[auth]")
{
    char header[160];

    start();
    const token_t token = make_token("script", AUTH_SCOPE_ADMIN);
    const browser_t owner = enable();
    auth_request_t rq = request(HTTP_PUT, "/device/network");

    rq.cookie = owner.cookie;
    TEST_ASSERT_EQUAL(AUTH_ALLOW, decide(&rq).verdict);
    rq.origin = "http://evil.example";
    rq.authorization = token.header;
    TEST_ASSERT_EQUAL(AUTH_ALLOW, decide(&rq).verdict);
    basic("x", PASSWORD, header);
    rq.authorization = header;
    TEST_ASSERT_EQUAL(AUTH_ALLOW, decide(&rq).verdict);
}

TEST_CASE("On a right Basic password: ALLOW as ADMIN; within 60 s the next one runs no PBKDF2", "[auth]")
{
    char header[160];

    start();
    enable();
    basic("anyone", PASSWORD, header);
    auth_request_t rq = request(HTTP_PUT, "/device/network");

    rq.authorization = header;
    const auth_decision_t got = decide(&rq);
    TEST_ASSERT_EQUAL(AUTH_ALLOW, got.verdict);
    TEST_ASSERT_EQUAL(AUTH_SCOPE_ADMIN, got.have);
    TEST_ASSERT_EQUAL(1, s_verifies);
    fake_advance_s(59);
    TEST_ASSERT_EQUAL(AUTH_ALLOW, decide(&rq).verdict);
    TEST_ASSERT_EQUAL(1, s_verifies);
    fake_advance_s(1);
    TEST_ASSERT_EQUAL(AUTH_ALLOW, decide(&rq).verdict);
    TEST_ASSERT_EQUAL(2, s_verifies);
}

TEST_CASE("On a wrong Basic password: UNAUTHORIZED, and TOO_MANY with the seconds left once the throttle refuses",
          "[auth]")
{
    char header[160];

    start();
    const token_t token = make_token("script", AUTH_SCOPE_ADMIN);
    const browser_t owner = enable();
    basic("x", OTHER_PASSWORD, header);
    auth_request_t rq = request(HTTP_GET, "/device/status");

    rq.authorization = header;
    for (int i = 0; i < 5; i++) {
        TEST_ASSERT_EQUAL(AUTH_UNAUTHORIZED, decide(&rq).verdict);
    }
    const auth_decision_t got = decide(&rq);
    TEST_ASSERT_EQUAL(AUTH_TOO_MANY, got.verdict);
    TEST_ASSERT_EQUAL_UINT32(1, got.retry_after_s);
    TEST_ASSERT_EQUAL(AUTH_SCOPE_NONE, got.have);
    TEST_ASSERT_EQUAL(5, s_verifies);
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/device/status", token.header, NULL));
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/device/status", NULL, owner.cookie));
}

TEST_CASE("On a Basic password that cannot be checked: INTERNAL, not counted and not remembered as right", "[auth]")
{
    char header[160];
    char id[33];

    start();
    enable();
    for (int n = 0; n < 4; n++) {
        TEST_ASSERT_EQUAL(ESP_ERR_INVALID_RESPONSE, try_login(OTHER_PASSWORD, id));
    }
    basic("x", PASSWORD, header);
    auth_request_t rq = request(HTTP_GET, "/device/status");

    rq.authorization = header;
    s_pbkdf2_fails = true;
    for (int n = 0; n < 2; n++) {
        const auth_decision_t got = decide(&rq);

        TEST_ASSERT_EQUAL(AUTH_INTERNAL, got.verdict);
        TEST_ASSERT_EQUAL(AUTH_SCOPE_NONE, got.have);
        TEST_ASSERT_EQUAL_UINT32(0, got.retry_after_s);
    }
    s_pbkdf2_fails = false;
    expect_4_counted();
}

/* ---- auth_identify ---- */

TEST_CASE("On a valid token or session: its scope, and that is no use of it", "[auth]")
{
    auth_scope_t scope;

    start();
    fake.wall_s = WALL;
    const token_t token = make_token("HA", AUTH_SCOPE_THREAD);
    const browser_t owner = enable();
    auth_request_t rq = request(HTTP_GET, "/auth/state");

    rq.authorization = token.header;
    TEST_ASSERT_TRUE(auth_identify(&rq, &scope));
    TEST_ASSERT_EQUAL(AUTH_SCOPE_THREAD, scope);
    TEST_ASSERT_EQUAL_INT64(-1, state().tokens[0].last_used_s);

    rq.authorization = NULL;
    rq.cookie = owner.cookie;
    fake_advance_s(11 * HOUR);
    TEST_ASSERT_TRUE(auth_identify(&rq, &scope));
    TEST_ASSERT_EQUAL(AUTH_SCOPE_ADMIN, scope);
    fake_advance_s(HOUR);
    TEST_ASSERT_FALSE(auth_identify(&rq, &scope));
    TEST_ASSERT_EQUAL(AUTH_SCOPE_NONE, scope);
}

TEST_CASE("On a password, a wrong header next to a cookie, or nothing: false, without a password check", "[auth]")
{
    auth_scope_t scope = AUTH_SCOPE_ADMIN;
    char header[160];

    start();
    const browser_t owner = enable();
    auth_request_t rq = request(HTTP_GET, "/auth/state");

    TEST_ASSERT_FALSE(auth_identify(&rq, &scope));
    TEST_ASSERT_EQUAL(AUTH_SCOPE_NONE, scope);
    basic("x", PASSWORD, header);
    rq.cookie = owner.cookie;
    rq.authorization = header;
    TEST_ASSERT_FALSE(auth_identify(&rq, &scope));
    TEST_ASSERT_EQUAL(0, s_verifies);
}

/* ---- connections ---- */

TEST_CASE("On a revoked credential: its WebSocket fds are given out for closing, once; its capture fd is no longer alive",
          "[auth]")
{
    int fds[2];

    start();
    const token_t token = make_token("script", AUTH_SCOPE_ADMIN);
    enable();
    for (int fd = 10; fd < 13; fd++) {
        TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(fd, AUTH_CONN_WEBSOCKET, token.header, NULL));
    }
    TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(13, AUTH_CONN_CAPTURE, token.header, NULL));
    TEST_ASSERT_TRUE(auth_conn_alive(13));
    TEST_ASSERT_EQUAL(ESP_OK, auth_token_delete(token.info.id));

    TEST_ASSERT_FALSE(auth_conn_alive(13));
    TEST_ASSERT_EQUAL(2, auth_take_ended_websockets(fds, 2));
    TEST_ASSERT_EQUAL(1, auth_take_ended_websockets(&fds[0], 2));
    TEST_ASSERT_EQUAL(0, auth_take_ended_websockets(fds, 2));
    TEST_ASSERT_FALSE(auth_conn_alive(13));
}

TEST_CASE("On an ended WebSocket that could not be closed yet: given out again, unless it was closed meanwhile", "[auth]")
{
    int fds[2];

    start();
    const token_t token = make_token("script", AUTH_SCOPE_ADMIN);

    TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(10, AUTH_CONN_WEBSOCKET, token.header, NULL));
    TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(11, AUTH_CONN_WEBSOCKET, token.header, NULL));
    TEST_ASSERT_EQUAL(ESP_OK, auth_token_delete(token.info.id));
    TEST_ASSERT_EQUAL(2, auth_take_ended_websockets(fds, 2));
    auth_return_ended_websocket(10);
    auth_return_ended_websocket(11);
    TEST_ASSERT_FALSE(auth_conn_alive(10));
    auth_conn_closed(10);

    expect_ended(11, 0);
    expect_ended(0, 0);
}

TEST_CASE("On an expired session: its connections end, seen by the capture and by the list alone", "[auth]")
{
    for (int i = 0; i < 2; i++) {
        start();
        const browser_t owner = enable();

        TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(10, AUTH_CONN_WEBSOCKET, NULL, owner.cookie));
        TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(11, AUTH_CONN_CAPTURE, NULL, owner.cookie));
        fake_advance_s(12 * HOUR - 1);
        TEST_ASSERT_TRUE(auth_conn_alive(11));
        fake_advance_s(1);
        if (i == 0) {
            TEST_ASSERT_FALSE(auth_conn_alive(11));
        }
        expect_ended(10, 0);
        TEST_ASSERT_FALSE(auth_conn_alive(11));
    }
}

TEST_CASE("On a new request on a recorded fd: replaces the entry, so a reused fd is never closed for the old credential",
          "[auth]")
{
    start();
    const token_t old = make_token("old", AUTH_SCOPE_ADMIN);
    const token_t new = make_token("new", AUTH_SCOPE_ADMIN);
    enable();
    auth_request_t rq = request(HTTP_GET, "/ui/");

    // Replaced before the credential ends: by a WebSocket, a plain request, a public one, a refused one.
    for (int fd = 10; fd < 14; fd++) {
        TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(fd, AUTH_CONN_WEBSOCKET, old.header, NULL));
    }
    TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(10, AUTH_CONN_WEBSOCKET, new.header, NULL));
    TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(11, AUTH_CONN_REQUEST, old.header, NULL));
    rq.fd = 12;
    TEST_ASSERT_EQUAL(AUTH_ALLOW, decide(&rq).verdict);
    TEST_ASSERT_EQUAL(AUTH_UNAUTHORIZED, open_conn(13, AUTH_CONN_WEBSOCKET, NULL, NULL));
    // Replaced after it ended, but before the list was read.
    TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(14, AUTH_CONN_WEBSOCKET, old.header, NULL));
    TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(15, AUTH_CONN_WEBSOCKET, old.header, NULL));
    TEST_ASSERT_EQUAL(ESP_OK, auth_token_delete(old.info.id));
    TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(14, AUTH_CONN_WEBSOCKET, new.header, NULL));
    TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(15, AUTH_CONN_REQUEST, new.header, NULL));

    expect_ended(0, 0);
    TEST_ASSERT_TRUE(auth_conn_alive(10));
    TEST_ASSERT_FALSE(auth_conn_alive(11));
    TEST_ASSERT_FALSE(auth_conn_alive(12));
    TEST_ASSERT_FALSE(auth_conn_alive(13));
    TEST_ASSERT_TRUE(auth_conn_alive(14));
}

TEST_CASE("On a full connection table: a WebSocket or capture is refused, a plain request is not", "[auth]")
{
    start();
    const token_t token = make_token("script", AUTH_SCOPE_ADMIN);
    log_start();
    for (int fd = 100; fd < 100 + AUTH_CONNS_MAX; fd++) {
        TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(fd, AUTH_CONN_WEBSOCKET, token.header, NULL));
    }
    const auth_verdict_t websocket = open_conn(10, AUTH_CONN_WEBSOCKET, token.header, NULL);
    const auth_verdict_t capture = open_conn(10, AUTH_CONN_CAPTURE, token.header, NULL);
    const auth_verdict_t plain = open_conn(10, AUTH_CONN_REQUEST, token.header, NULL);
    const auth_verdict_t known = open_conn(100, AUTH_CONN_CAPTURE, token.header, NULL);
    log_stop();

    TEST_ASSERT_EQUAL(AUTH_TOO_MANY, websocket);
    TEST_ASSERT_EQUAL(AUTH_TOO_MANY, capture);
    TEST_ASSERT_EQUAL(AUTH_ALLOW, plain);
    TEST_ASSERT_EQUAL(AUTH_ALLOW, known);
    auth_conn_closed(101);
    TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(10, AUTH_CONN_WEBSOCKET, token.header, NULL));
}

TEST_CASE("On a token with an open WebSocket or capture: connected is true, and false once its last connection closed",
          "[auth]")
{
    start();
    make_token("other", AUTH_SCOPE_ADMIN);
    const token_t token = make_token("script", AUTH_SCOPE_ADMIN);

    TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(12, AUTH_CONN_WEBSOCKET, NULL, NULL));
    TEST_ASSERT_EQUAL(AUTH_ALLOW, ask(HTTP_GET, "/device/auth", token.header, NULL));
    TEST_ASSERT_FALSE(state().tokens[1].connected);
    TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(10, AUTH_CONN_WEBSOCKET, token.header, NULL));
    TEST_ASSERT_EQUAL(AUTH_ALLOW, open_conn(11, AUTH_CONN_CAPTURE, token.header, NULL));
    TEST_ASSERT_FALSE(state().tokens[0].connected);
    TEST_ASSERT_TRUE(state().tokens[1].connected);
    auth_conn_closed(10);
    TEST_ASSERT_TRUE(state().tokens[1].connected);
    auth_conn_closed(11);
    TEST_ASSERT_FALSE(state().tokens[1].connected);
    TEST_ASSERT_FALSE(auth_conn_alive(11));
}
