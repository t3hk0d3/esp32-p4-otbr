#include <ctype.h>
#include <string.h>
#include "unity.h"
#include "fake_ops.h"

#define HOUR 3600
#define DAY (24 * HOUR)
#define WALL 1800000000
/* Version, count, then per session the id's hash and the login time. */
#define ENTRY_LEN (AUTH_HASH_LEN + 8)

typedef struct {
    char id[AUTH_SESSION_ID_LEN + 1];
    auth_cred_id_t cred;
    auth_cred_id_t ended;
} login_t;

/* The session code's hashing, which a test can make fail (--wrap=auth_sha256 in CMakeLists.txt). */
static bool s_hash_fails;

esp_err_t __real_auth_sha256(const void *data, size_t len, uint8_t out[AUTH_HASH_LEN]);

esp_err_t __wrap_auth_sha256(const void *data, size_t len, uint8_t out[AUTH_HASH_LEN])
{
    return s_hash_fails ? ESP_FAIL : __real_auth_sha256(data, len, out);
}

static void start(void)
{
    s_hash_fails = false;
    fake_reset();
    auth_session_restore(NULL, 0, fake_now());
}

static login_t login(void)
{
    login_t out = {0};

    TEST_ASSERT_EQUAL(ESP_OK, auth_session_create(&fake_ops, out.id, &out.cred, &out.ended));
    return out;
}

static bool found(const char *id)
{
    auth_cred_id_t cred;

    return auth_session_find(id, fake_now(), &cred);
}

/* A new boot: the table comes from the blob, the monotonic clock starts again and the wall clock is as given. */
static void reboot(int64_t wall_s)
{
    const fake_blob_t *blob = &fake.blob[AUTH_BLOB_SESSIONS];

    fake.mono_ms = 30000;
    fake.wall_s = wall_s;
    auth_session_restore(blob->present ? blob->data : NULL, blob->len, fake_now());
}

/* Keeps a session from going idle while `seconds` pass. */
static void use_for(const char *id, uint32_t seconds)
{
    while (seconds > 0) {
        const uint32_t step = seconds > 6 * HOUR ? 6 * HOUR : seconds;

        fake_advance_s(step);
        seconds -= step;
        if (seconds > 0) {
            TEST_ASSERT_TRUE(found(id));
        }
    }
}

/* ---- auth_cred_id_new ---- */

TEST_CASE("On any call: an id that is never 0 and never one given before", "[auth]")
{
    const auth_cred_id_t first = auth_cred_id_new();

    start();
    const login_t session = login();
    const auth_cred_id_t last = auth_cred_id_new();

    TEST_ASSERT_NOT_EQUAL_UINT32(AUTH_CRED_ID_NONE, first);
    TEST_ASSERT_TRUE(session.cred > first);
    TEST_ASSERT_TRUE(last > session.cred);
}

/* ---- auth_session_create ---- */

TEST_CASE("On a free table: returns 32 hex characters and stores the id's SHA-256 with the login time", "[auth]")
{
    uint8_t hash[AUTH_HASH_LEN];

    start();
    fake.wall_s = 0x0102030405;
    const login_t session = login();

    TEST_ASSERT_EQUAL(AUTH_SESSION_ID_LEN, strlen(session.id));
    for (int i = 0; i < AUTH_SESSION_ID_LEN; i++) {
        TEST_ASSERT_TRUE(isdigit((unsigned char)session.id[i]) || (session.id[i] >= 'a' && session.id[i] <= 'f'));
    }
    TEST_ASSERT_NOT_EQUAL_UINT32(AUTH_CRED_ID_NONE, session.cred);
    TEST_ASSERT_EQUAL_UINT32(AUTH_CRED_ID_NONE, session.ended);

    const fake_blob_t *blob = &fake.blob[AUTH_BLOB_SESSIONS];
    static const uint8_t wall_le[8] = {5, 4, 3, 2, 1, 0, 0, 0};

    TEST_ASSERT_EQUAL(1, fake.saves);
    TEST_ASSERT_EQUAL(2 + ENTRY_LEN, blob->len);
    TEST_ASSERT_EQUAL(1, blob->data[0]);
    TEST_ASSERT_EQUAL(1, blob->data[1]);
    TEST_ASSERT_EQUAL(ESP_OK, auth_sha256(session.id, AUTH_SESSION_ID_LEN, hash));
    TEST_ASSERT_EQUAL_HEX8_ARRAY(hash, blob->data + 2, AUTH_HASH_LEN);
    TEST_ASSERT_EQUAL_HEX8_ARRAY(wall_le, blob->data + 2 + AUTH_HASH_LEN, sizeof(wall_le));
}

TEST_CASE("On a full table: drops the oldest and reports it as ended", "[auth]")
{
    login_t sessions[AUTH_SESSIONS_MAX];

    start();
    for (int i = 0; i < AUTH_SESSIONS_MAX; i++) {
        sessions[i] = login();
        TEST_ASSERT_EQUAL_UINT32(AUTH_CRED_ID_NONE, sessions[i].ended);
        fake_advance_s(60);
    }
    // Use does not make a session younger.
    TEST_ASSERT_TRUE(found(sessions[0].id));

    const login_t ninth = login();

    TEST_ASSERT_EQUAL_UINT32(sessions[0].cred, ninth.ended);
    TEST_ASSERT_FALSE(found(sessions[0].id));
    for (int i = 1; i < AUTH_SESSIONS_MAX; i++) {
        TEST_ASSERT_TRUE(found(sessions[i].id));
    }
    TEST_ASSERT_TRUE(found(ninth.id));
    TEST_ASSERT_EQUAL(AUTH_SESSIONS_BLOB_MAX, fake.blob[AUTH_BLOB_SESSIONS].len);

    // The order is the stored one, so it holds after a boot too.
    reboot(-1);
    login();
    TEST_ASSERT_FALSE(found(sessions[1].id));
    TEST_ASSERT_TRUE(found(sessions[2].id));
    TEST_ASSERT_TRUE(found(ninth.id));
}

TEST_CASE("On no random bytes: ESP_ERR_NOT_FINISHED, no session and no write", "[auth]")
{
    login_t out = {.id = "left over", .cred = 7, .ended = 7};

    start();
    fake.random_err = ESP_ERR_INVALID_STATE;
    TEST_ASSERT_EQUAL(ESP_ERR_NOT_FINISHED, auth_session_create(&fake_ops, out.id, &out.cred, &out.ended));
    TEST_ASSERT_EQUAL_STRING("", out.id);
    TEST_ASSERT_EQUAL_UINT32(AUTH_CRED_ID_NONE, out.cred);
    TEST_ASSERT_EQUAL(0, fake.saves);
}

TEST_CASE("On a save that fails: the error, no session, and the full table as before", "[auth]")
{
    login_t sessions[AUTH_SESSIONS_MAX];

    start();
    for (int i = 0; i < AUTH_SESSIONS_MAX; i++) {
        sessions[i] = login();
    }
    fake.save_err = ESP_ERR_NO_MEM;

    login_t ninth = {.id = "left over", .cred = 7, .ended = 7};

    TEST_ASSERT_EQUAL(ESP_ERR_NO_MEM, auth_session_create(&fake_ops, ninth.id, &ninth.cred, &ninth.ended));
    TEST_ASSERT_EQUAL_STRING("", ninth.id);
    TEST_ASSERT_EQUAL_UINT32(AUTH_CRED_ID_NONE, ninth.cred);
    TEST_ASSERT_EQUAL_UINT32(AUTH_CRED_ID_NONE, ninth.ended);
    for (int i = 0; i < AUTH_SESSIONS_MAX; i++) {
        TEST_ASSERT_TRUE(found(sessions[i].id));
    }
}

/* ---- auth_session_find ---- */

TEST_CASE("On a live session: finds it and restarts its idle time without a write to NVS", "[auth]")
{
    start();
    const login_t session = login();

    for (int i = 0; i < 3; i++) {
        auth_cred_id_t cred = AUTH_CRED_ID_NONE;

        fake_advance_s(12 * HOUR - 1);
        TEST_ASSERT_TRUE(auth_session_find(session.id, fake_now(), &cred));
        TEST_ASSERT_EQUAL_UINT32(session.cred, cred);
    }
    TEST_ASSERT_EQUAL(1, fake.saves);
    TEST_ASSERT_EQUAL(0, fake.erases);
}

TEST_CASE("On an id that is no session: not found, and no credential", "[auth]")
{
    start();
    const login_t session = login();
    char other[AUTH_SESSION_ID_LEN + 2];
    const char *const ids[] = {NULL, "", "0123456789abcdef0123456789abcdef", other};

    // One character longer than a live id.
    memcpy(other, session.id, AUTH_SESSION_ID_LEN);
    strcpy(other + AUTH_SESSION_ID_LEN, "0");
    for (size_t i = 0; i < sizeof(ids) / sizeof(ids[0]); i++) {
        auth_cred_id_t cred = 7;

        TEST_ASSERT_FALSE(auth_session_find(ids[i], fake_now(), &cred));
        TEST_ASSERT_EQUAL_UINT32(AUTH_CRED_ID_NONE, cred);
    }
}

TEST_CASE("On 12 h idle, or 7 days after login: does not find it, and reports it as ended", "[auth]")
{
    auth_cred_id_t ended[AUTH_SESSIONS_MAX];

    start();
    const login_t idle = login();

    fake_advance_s(12 * HOUR - 1);
    TEST_ASSERT_EQUAL(0, auth_session_expire(fake_now(), ended, AUTH_SESSIONS_MAX));
    fake_advance_s(1);
    TEST_ASSERT_FALSE(found(idle.id));
    TEST_ASSERT_EQUAL(1, auth_session_expire(fake_now(), ended, AUTH_SESSIONS_MAX));
    TEST_ASSERT_EQUAL_UINT32(idle.cred, ended[0]);
    TEST_ASSERT_EQUAL(0, auth_session_expire(fake_now(), ended, AUTH_SESSIONS_MAX));

    const login_t old = login();

    use_for(old.id, 7 * DAY - 1);
    TEST_ASSERT_TRUE(found(old.id));
    fake_advance_s(1);
    TEST_ASSERT_FALSE(found(old.id));
    TEST_ASSERT_EQUAL(1, auth_session_expire(fake_now(), ended, AUTH_SESSIONS_MAX));
    TEST_ASSERT_EQUAL_UINT32(old.cred, ended[0]);
    // Neither expiry wrote: the two logins did.
    TEST_ASSERT_EQUAL(2, fake.saves);
    TEST_ASSERT_EQUAL(0, fake.erases);
}

TEST_CASE("On more expired sessions than room: reports each once over several calls", "[auth]")
{
    auth_cred_id_t ended[3] = {0};

    start();
    const login_t a = login();
    const login_t b = login();
    fake_advance_s(HOUR);
    const login_t live = login();
    const login_t c = login();

    TEST_ASSERT_TRUE(found(a.id));
    fake_advance_s(12 * HOUR - 1);
    TEST_ASSERT_TRUE(found(live.id));
    TEST_ASSERT_TRUE(found(c.id));
    fake_advance_s(1);
    // a and b are idle for more than 12 h now.
    TEST_ASSERT_EQUAL(1, auth_session_expire(fake_now(), ended, 1));
    TEST_ASSERT_EQUAL_UINT32(a.cred, ended[0]);
    TEST_ASSERT_EQUAL(1, auth_session_expire(fake_now(), ended, 3));
    TEST_ASSERT_EQUAL_UINT32(b.cred, ended[0]);
    TEST_ASSERT_TRUE(found(live.id));
    TEST_ASSERT_TRUE(found(c.id));
}

TEST_CASE("On a wall clock that went back: no time has passed by it", "[auth]")
{
    start();
    fake.wall_s = WALL;
    const login_t session = login();

    fake.wall_s = WALL - 30 * DAY;
    TEST_ASSERT_TRUE(found(session.id));
}

TEST_CASE("On a wall clock 7 days past the login: gone even without a boot", "[auth]")
{
    start();
    fake.wall_s = WALL;
    const login_t session = login();

    fake.wall_s = WALL + 7 * DAY - 1;
    TEST_ASSERT_TRUE(found(session.id));
    fake.wall_s = WALL + 7 * DAY;
    TEST_ASSERT_FALSE(found(session.id));
}

TEST_CASE("On a now before the login: the session is live, for find and expire", "[auth]")
{
    auth_cred_id_t ended[AUTH_SESSIONS_MAX];
    auth_cred_id_t cred = AUTH_CRED_ID_NONE;

    start();
    fake.wall_s = WALL;
    // Sampled before the login, as by a request that then waits for the lock.
    const auth_now_t early = {.mono_ms = fake.mono_ms - 1, .wall_s = WALL - 1};
    const login_t session = login();

    TEST_ASSERT_EQUAL(0, auth_session_expire(early, ended, AUTH_SESSIONS_MAX));
    TEST_ASSERT_TRUE(auth_session_find(session.id, early, &cred));
    TEST_ASSERT_EQUAL_UINT32(session.cred, cred);
}

TEST_CASE("On a now before the last use: the session is live, and its last use does not move back", "[auth]")
{
    auth_cred_id_t ended[AUTH_SESSIONS_MAX];
    auth_cred_id_t cred = AUTH_CRED_ID_NONE;

    start();
    const login_t session = login();

    fake_advance_s(11 * HOUR);
    TEST_ASSERT_TRUE(found(session.id));

    auth_now_t early = fake_now();

    early.mono_ms -= 1;
    TEST_ASSERT_EQUAL(0, auth_session_expire(early, ended, AUTH_SESSIONS_MAX));
    early.mono_ms -= HOUR * 1000;
    TEST_ASSERT_TRUE(auth_session_find(session.id, early, &cred));
    // Still idle from the latest use, not from the earlier time just given.
    fake_advance_s(12 * HOUR - 1);
    TEST_ASSERT_TRUE(found(session.id));
}

/* ---- auth_session_date ---- */

TEST_CASE("On a clock set after the login: the login gets its time once, and the 7 days hold over a boot", "[auth]")
{
    start();
    const login_t session = login();

    fake_advance_s(HOUR);
    TEST_ASSERT_FALSE(auth_session_date(fake_now()));
    fake.wall_s = WALL;
    TEST_ASSERT_TRUE(auth_session_date(fake_now()));
    TEST_ASSERT_FALSE(auth_session_date(fake_now()));
    TEST_ASSERT_EQUAL(ESP_OK, auth_session_store(&fake_ops));

    reboot(WALL - HOUR + 7 * DAY - 1);
    TEST_ASSERT_TRUE(found(session.id));
    reboot(WALL - HOUR + 7 * DAY);
    TEST_ASSERT_FALSE(found(session.id));
}

/* ---- auth_session_end, auth_session_end_all ---- */

TEST_CASE("On a logout: ends that session only, and stores the rest", "[auth]")
{
    start();
    const login_t a = login();
    const login_t b = login();
    auth_cred_id_t ended = AUTH_CRED_ID_NONE;

    TEST_ASSERT_EQUAL(ESP_OK, auth_session_end(&fake_ops, a.id, &ended));
    TEST_ASSERT_EQUAL_UINT32(a.cred, ended);
    TEST_ASSERT_FALSE(found(a.id));
    TEST_ASSERT_TRUE(found(b.id));
    reboot(-1);
    TEST_ASSERT_FALSE(found(a.id));
    TEST_ASSERT_TRUE(found(b.id));
}

TEST_CASE("On a logout of no session: ESP_ERR_NOT_FOUND and no write", "[auth]")
{
    start();
    login();
    auth_cred_id_t ended = 7;

    TEST_ASSERT_EQUAL(ESP_ERR_NOT_FOUND, auth_session_end(&fake_ops, "0123456789abcdef0123456789abcdef", &ended));
    TEST_ASSERT_EQUAL_UINT32(AUTH_CRED_ID_NONE, ended);
    TEST_ASSERT_EQUAL(ESP_ERR_NOT_FOUND, auth_session_end(&fake_ops, NULL, &ended));
    TEST_ASSERT_EQUAL(1, fake.saves);
}

TEST_CASE("On a logout that NVS neither saves nor erases: the error, and the session has ended until the next boot", "[auth]")
{
    start();
    const login_t session = login();
    auth_cred_id_t ended = 7;

    fake.save_err = ESP_FAIL;
    fake.erase_err = ESP_FAIL;
    TEST_ASSERT_EQUAL(ESP_FAIL, auth_session_end(&fake_ops, session.id, &ended));
    TEST_ASSERT_EQUAL_UINT32(session.cred, ended);
    TEST_ASSERT_FALSE(found(session.id));
    reboot(-1);
    TEST_ASSERT_TRUE(found(session.id));
}

TEST_CASE("On a logout with no room for a second table: it stays ended after a restart, and the others stay valid", "[auth]")
{
    start();
    const login_t gone = login();
    const login_t other = login();
    auth_cred_id_t ended;

    fake.full_until_erased = true;
    TEST_ASSERT_EQUAL(ESP_OK, auth_session_end(&fake_ops, gone.id, &ended));
    TEST_ASSERT_EQUAL_UINT32(gone.cred, ended);
    reboot(-1);
    TEST_ASSERT_FALSE(found(gone.id));
    TEST_ASSERT_TRUE(found(other.id));
}

TEST_CASE("On a logout that NVS erases but does not store again: ESP_ERR_NOT_FINISHED, and a restart ends the others too",
          "[auth]")
{
    start();
    const login_t gone = login();
    const login_t other = login();
    auth_cred_id_t ended;

    fake.save_err = ESP_FAIL;
    TEST_ASSERT_EQUAL(ESP_ERR_NOT_FINISHED, auth_session_end(&fake_ops, gone.id, &ended));
    TEST_ASSERT_EQUAL_UINT32(gone.cred, ended);
    TEST_ASSERT_TRUE(found(other.id));
    reboot(-1);
    TEST_ASSERT_FALSE(found(gone.id));
    TEST_ASSERT_FALSE(found(other.id));
}

TEST_CASE("On a logout whose id cannot be hashed: that error, and the session stays", "[auth]")
{
    start();
    const login_t session = login();
    auth_cred_id_t ended = 7;

    s_hash_fails = true;
    TEST_ASSERT_EQUAL(ESP_FAIL, auth_session_end(&fake_ops, session.id, &ended));
    s_hash_fails = false;
    TEST_ASSERT_EQUAL_UINT32(AUTH_CRED_ID_NONE, ended);
    TEST_ASSERT_EQUAL(1, fake.saves);
    TEST_ASSERT_TRUE(found(session.id));
}

TEST_CASE("On end_all: no session is left, in RAM or NVS", "[auth]")
{
    start();
    const login_t a = login();
    const login_t b = login();

    TEST_ASSERT_EQUAL(ESP_OK, auth_session_end_all(&fake_ops));
    TEST_ASSERT_FALSE(found(a.id));
    TEST_ASSERT_FALSE(found(b.id));
    TEST_ASSERT_FALSE(fake.blob[AUTH_BLOB_SESSIONS].present);
}

TEST_CASE("On end_all that cannot erase: the error, and the sessions stay", "[auth]")
{
    start();
    const login_t session = login();

    fake.erase_err = ESP_FAIL;
    TEST_ASSERT_EQUAL(ESP_FAIL, auth_session_end_all(&fake_ops));
    TEST_ASSERT_TRUE(found(session.id));
}

/* ---- auth_session_restore ---- */

TEST_CASE("On a boot after a login: the session is found again, its idle time counted from the boot", "[auth]")
{
    auth_cred_id_t cred = AUTH_CRED_ID_NONE;

    start();
    fake.wall_s = WALL;
    const login_t session = login();

    reboot(WALL + 2 * DAY);
    fake_advance_s(12 * HOUR - 1);
    TEST_ASSERT_TRUE(auth_session_find(session.id, fake_now(), &cred));
    TEST_ASSERT_NOT_EQUAL_UINT32(AUTH_CRED_ID_NONE, cred);
    TEST_ASSERT_NOT_EQUAL_UINT32(session.cred, cred);

    reboot(WALL + 2 * DAY);
    fake_advance_s(12 * HOUR);
    TEST_ASSERT_FALSE(found(session.id));
    TEST_ASSERT_EQUAL(1, fake.saves);
}

TEST_CASE("On a wall clock that is set at login and now, 7 days apart: the session is gone", "[auth]")
{
    start();
    fake.wall_s = WALL;
    const login_t session = login();

    reboot(WALL + 7 * DAY - 1);
    TEST_ASSERT_TRUE(found(session.id));
    reboot(WALL + 7 * DAY);
    TEST_ASSERT_FALSE(found(session.id));

    // The clock is set some time after the boot.
    reboot(-1);
    TEST_ASSERT_TRUE(found(session.id));
    fake.wall_s = WALL + 8 * DAY;
    TEST_ASSERT_FALSE(found(session.id));
}

TEST_CASE("On no wall clock at login or now: the 7 days count from the boot", "[auth]")
{
    static const struct {
        int64_t at_login;
        int64_t at_boot;
    } cases[] = {{-1, -1}, {-1, WALL}, {WALL, -1}};

    for (size_t i = 0; i < sizeof(cases) / sizeof(cases[0]); i++) {
        start();
        fake.wall_s = cases[i].at_login;
        const login_t session = login();

        fake_advance_s(HOUR);
        reboot(cases[i].at_boot);
        use_for(session.id, 7 * DAY - 1);
        TEST_ASSERT_TRUE(found(session.id));
        fake_advance_s(1);
        TEST_ASSERT_FALSE(found(session.id));
    }
}

TEST_CASE("On a blob of a wrong size: no sessions, and no error for the caller", "[auth]")
{
    uint8_t good[2 + ENTRY_LEN];
    uint8_t blob[AUTH_SESSIONS_BLOB_MAX + ENTRY_LEN];

    start();
    const login_t session = login();

    TEST_ASSERT_EQUAL(sizeof(good), fake.blob[AUTH_BLOB_SESSIONS].len);
    memcpy(good, fake.blob[AUTH_BLOB_SESSIONS].data, sizeof(good));

    static const struct {
        size_t len;
        int at;        /* the byte to change, -1 for none */
        uint8_t value;
        const char *what;
    } cases[] = {
        {0, -1, 0, "empty"}, {1, -1, 0, "a version alone"}, {sizeof(good) - 1, -1, 0, "cut short"},
        {sizeof(good) + 1, -1, 0, "one byte too many"}, {sizeof(good), 0, 2, "an unknown version"},
        {sizeof(good), 1, 2, "a count over the length"}, {sizeof(good), 1, 0, "a count under the length"},
        {sizeof(good), 2 + ENTRY_LEN - 1, 0x80, "a login time before -1"},
        {AUTH_SESSIONS_BLOB_MAX + ENTRY_LEN, 1, AUTH_SESSIONS_MAX + 1, "more sessions than the table holds"},
    };

    for (size_t i = 0; i < sizeof(cases) / sizeof(cases[0]); i++) {
        // The whole blob first, so that an empty table is this blob's doing.
        auth_session_restore(good, sizeof(good), fake_now());
        TEST_ASSERT_TRUE_MESSAGE(found(session.id), cases[i].what);

        memset(blob, 0, sizeof(blob));
        memcpy(blob, good, sizeof(good));
        if (cases[i].at >= 0) {
            blob[cases[i].at] = cases[i].value;
        }
        auth_session_restore(blob, cases[i].len, fake_now());
        TEST_ASSERT_FALSE_MESSAGE(found(session.id), cases[i].what);
    }
    auth_session_restore(good, sizeof(good), fake_now());
    auth_session_restore(NULL, sizeof(good), fake_now());
    TEST_ASSERT_FALSE(found(session.id));
}

/* ---- auth_session_erase_stored, auth_session_store ---- */

TEST_CASE("On the stored table erased: the sessions go on, and storing it again brings them back after a boot", "[auth]")
{
    start();
    const login_t session = login();
    const fake_blob_t before = fake.blob[AUTH_BLOB_SESSIONS];

    TEST_ASSERT_EQUAL(ESP_OK, auth_session_erase_stored(&fake_ops));
    TEST_ASSERT_FALSE(fake.blob[AUTH_BLOB_SESSIONS].present);
    TEST_ASSERT_TRUE(found(session.id));
    TEST_ASSERT_EQUAL(ESP_OK, auth_session_store(&fake_ops));
    TEST_ASSERT_EQUAL_MEMORY(&before, &fake.blob[AUTH_BLOB_SESSIONS], sizeof(before));
    reboot(-1);
    TEST_ASSERT_TRUE(found(session.id));

    fake.save_err = ESP_ERR_NO_MEM;
    TEST_ASSERT_EQUAL(ESP_ERR_NO_MEM, auth_session_store(&fake_ops));
    fake.erase_err = ESP_FAIL;
    TEST_ASSERT_EQUAL(ESP_FAIL, auth_session_erase_stored(&fake_ops));
    TEST_ASSERT_TRUE(found(session.id));
}
