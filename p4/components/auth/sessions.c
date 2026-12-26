/*
 * The login sessions, and their stored form: a version byte, a count, then per session the SHA-256 of its id and its
 * login time by the wall clock (-1 while it was not set; 8 bytes little-endian), oldest login first. NVS is written
 * for a login, a logout, once when a session expires and once when it gets its login time, and never for use.
 */
#include <string.h>
#include "esp_log.h"
#include "mbedtls/constant_time.h"
#include "mbedtls/platform_util.h"
#include "auth_priv.h"

static const char *TAG = "auth";

#define BLOB_VERSION 1
#define BLOB_HEADER_LEN 2
#define BLOB_ENTRY_LEN (AUTH_HASH_LEN + 8)
#define ID_RANDOM_LEN (AUTH_SESSION_ID_LEN / 2)

typedef struct {
    uint8_t hash[AUTH_HASH_LEN];
    int64_t login_wall_s; /* -1: the clock was not set */
    uint64_t login_mono_ms;
    uint64_t used_mono_ms;
    auth_cred_id_t cred;
} session_t;

typedef struct {
    size_t count;
    session_t entry[AUTH_SESSIONS_MAX]; /* oldest login first */
} table_t;

static table_t s_table;
static auth_cred_id_t s_last_cred;

auth_cred_id_t auth_cred_id_new(void)
{
    if (++s_last_cred == AUTH_CRED_ID_NONE) {
        ++s_last_cred;
    }
    return s_last_cred;
}

/*
 * A `now` can be older than what it is compared with: a caller reads the clock and then waits for its lock while
 * another logs in or uses the session. No time has passed then.
 */
static uint64_t since_ms(uint64_t then_ms, uint64_t now_ms)
{
    return now_ms > then_ms ? now_ms - then_ms : 0;
}

static bool is_expired(const session_t *s, auth_now_t now)
{
    if (since_ms(s->used_mono_ms, now.mono_ms) >= AUTH_SESSION_IDLE_S * 1000ULL ||
            since_ms(s->login_mono_ms, now.mono_ms) >= AUTH_SESSION_LIFETIME_S * 1000ULL) {
        return true;
    }
    // By the wall clock too, when it was set at the login and is now. One that went back counts as no time passed.
    return s->login_wall_s >= 0 && now.wall_s > s->login_wall_s &&
           now.wall_s - s->login_wall_s >= AUTH_SESSION_LIFETIME_S;
}

/*
 * The index of the session with this id in `at`. ESP_ERR_NOT_FOUND when there is none, or the hashing's error. Every
 * entry is compared, whichever matches.
 */
static esp_err_t index_of(const char *id, size_t *at)
{
    uint8_t hash[AUTH_HASH_LEN];
    esp_err_t found = ESP_ERR_NOT_FOUND;

    if (id == NULL || strnlen(id, AUTH_SESSION_ID_LEN + 1) != AUTH_SESSION_ID_LEN) {
        return ESP_ERR_NOT_FOUND;
    }
    const esp_err_t err = auth_sha256(id, AUTH_SESSION_ID_LEN, hash);

    if (err != ESP_OK) {
        return err;
    }
    for (size_t i = 0; i < s_table.count; i++) {
        if (mbedtls_ct_memcmp(hash, s_table.entry[i].hash, AUTH_HASH_LEN) == 0) {
            *at = i;
            found = ESP_OK;
        }
    }
    return found;
}

static void remove_at(table_t *table, size_t at)
{
    table->count--;
    memmove(&table->entry[at], &table->entry[at + 1], (table->count - at) * sizeof(table->entry[0]));
}

/* The stored form of the table, and its length. */
static size_t encode(const table_t *table, uint8_t blob[AUTH_SESSIONS_BLOB_MAX])
{
    uint8_t *p = blob;

    *p++ = BLOB_VERSION;
    *p++ = (uint8_t)table->count;
    for (size_t i = 0; i < table->count; i++) {
        memcpy(p, table->entry[i].hash, AUTH_HASH_LEN);
        p += AUTH_HASH_LEN;
        for (int b = 0; b < 8; b++) {
            *p++ = (uint8_t)((uint64_t)table->entry[i].login_wall_s >> (8 * b));
        }
    }
    return (size_t)(p - blob);
}

static esp_err_t save(const auth_ops_t *ops, const table_t *table)
{
    uint8_t blob[AUTH_SESSIONS_BLOB_MAX];
    const size_t len = encode(table, blob);

    return ops->save(AUTH_BLOB_SESSIONS, blob, len);
}

static esp_err_t replace(const auth_ops_t *ops, const table_t *table)
{
    uint8_t blob[AUTH_SESSIONS_BLOB_MAX];
    const size_t len = encode(table, blob);

    return auth_store_replace(ops, AUTH_BLOB_SESSIONS, blob, len, table->count == 0);
}

static esp_err_t make_id(const auth_ops_t *ops, char id[AUTH_SESSION_ID_LEN + 1])
{
    static const char hex[] = "0123456789abcdef";
    uint8_t random[ID_RANDOM_LEN];

    if (ops->random(random, sizeof(random)) != ESP_OK) {
        return ESP_ERR_NOT_FINISHED;
    }
    for (size_t i = 0; i < sizeof(random); i++) {
        id[2 * i] = hex[random[i] >> 4];
        id[2 * i + 1] = hex[random[i] & 0xf];
    }
    id[AUTH_SESSION_ID_LEN] = '\0';
    mbedtls_platform_zeroize(random, sizeof(random));
    return ESP_OK;
}

esp_err_t auth_session_create(const auth_ops_t *ops, char id[AUTH_SESSION_ID_LEN + 1], auth_cred_id_t *cred,
                              auth_cred_id_t *ended)
{
    table_t next = s_table;
    auth_cred_id_t dropped = AUTH_CRED_ID_NONE;
    session_t session = {0};

    id[0] = '\0';
    *cred = AUTH_CRED_ID_NONE;
    *ended = AUTH_CRED_ID_NONE;
    if (next.count == AUTH_SESSIONS_MAX) {
        dropped = next.entry[0].cred;
        remove_at(&next, 0);
    }
    esp_err_t err = make_id(ops, id);

    if (err == ESP_OK) {
        err = auth_sha256(id, AUTH_SESSION_ID_LEN, session.hash);
    }
    if (err == ESP_OK) {
        session.login_wall_s = ops->wall_s();
        session.login_mono_ms = ops->mono_ms();
        session.used_mono_ms = session.login_mono_ms;
        session.cred = auth_cred_id_new();
        next.entry[next.count++] = session;
        err = replace(ops, &next);
        if (err == ESP_ERR_NOT_FINISHED) {
            if (save(ops, &s_table) != ESP_OK) { // the others were erased for the second try
                ESP_LOGW(TAG, "cannot store the other sessions: a restart logs everybody out");
            }
            err = ESP_FAIL; // from this function the other code says that there are no random bytes
        }
    }
    if (err != ESP_OK) {
        mbedtls_platform_zeroize(id, AUTH_SESSION_ID_LEN + 1);
        return err;
    }
    s_table = next;
    *cred = session.cred;
    *ended = dropped;
    return ESP_OK;
}

/* The live session with this id, or NULL. */
static session_t *find_live(const char *id, auth_now_t now)
{
    size_t at = 0;

    if (index_of(id, &at) != ESP_OK || is_expired(&s_table.entry[at], now)) {
        return NULL;
    }
    return &s_table.entry[at];
}

bool auth_session_find(const char *id, auth_now_t now, auth_cred_id_t *cred)
{
    session_t *s = find_live(id, now);

    *cred = s != NULL ? s->cred : AUTH_CRED_ID_NONE;
    if (s != NULL && now.mono_ms > s->used_mono_ms) {
        s->used_mono_ms = now.mono_ms;
    }
    return s != NULL;
}

bool auth_session_peek(const char *id, auth_now_t now, auth_cred_id_t *cred)
{
    const session_t *s = find_live(id, now);

    *cred = s != NULL ? s->cred : AUTH_CRED_ID_NONE;
    return s != NULL;
}

size_t auth_session_count(void)
{
    return s_table.count;
}

bool auth_session_date(auth_now_t now)
{
    bool dated = false;

    for (size_t i = 0; i < s_table.count && now.wall_s >= 0; i++) {
        session_t *s = &s_table.entry[i];

        if (s->login_wall_s < 0) {
            // After a restart login_mono_ms is that of the boot: later than the login, but it stays so from now on.
            const int64_t login = now.wall_s - (int64_t)(since_ms(s->login_mono_ms, now.mono_ms) / 1000);

            s->login_wall_s = login > 0 ? login : 0;
            dated = true;
        }
    }
    return dated;
}

size_t auth_session_expire(auth_now_t now, auth_cred_id_t *ended, size_t max)
{
    size_t n = 0;

    for (size_t i = 0; i < s_table.count && n < max;) {
        if (is_expired(&s_table.entry[i], now)) {
            ended[n++] = s_table.entry[i].cred;
            remove_at(&s_table, i);
        } else {
            i++;
        }
    }
    return n;
}

esp_err_t auth_session_end(const auth_ops_t *ops, const char *id, auth_cred_id_t *ended)
{
    size_t at = 0;

    *ended = AUTH_CRED_ID_NONE;
    const esp_err_t err = index_of(id, &at);

    if (err != ESP_OK) {
        return err;
    }
    // Whatever NVS says: who logs out must be out.
    *ended = s_table.entry[at].cred;
    remove_at(&s_table, at);
    return auth_session_store_ended(ops);
}

esp_err_t auth_session_erase_stored(const auth_ops_t *ops)
{
    const esp_err_t err = ops->erase(AUTH_BLOB_SESSIONS);

    // Nothing stored is as good as erased.
    return err == ESP_ERR_NOT_FOUND ? ESP_OK : err;
}

esp_err_t auth_session_store(const auth_ops_t *ops)
{
    return save(ops, &s_table);
}

esp_err_t auth_session_store_ended(const auth_ops_t *ops)
{
    return replace(ops, &s_table);
}

esp_err_t auth_session_end_all(const auth_ops_t *ops)
{
    const esp_err_t err = auth_session_erase_stored(ops);

    if (err == ESP_OK) {
        s_table.count = 0;
    }
    return err;
}

void auth_session_restore(const void *blob, size_t len, auth_now_t now)
{
    const uint8_t *p = blob;
    table_t next = {0};

    s_table.count = 0;
    if (p == NULL || len < BLOB_HEADER_LEN || p[0] != BLOB_VERSION || p[1] > AUTH_SESSIONS_MAX ||
            len != BLOB_HEADER_LEN + (size_t)p[1] * BLOB_ENTRY_LEN) {
        return;
    }
    const size_t count = p[1];

    p += BLOB_HEADER_LEN;
    for (size_t i = 0; i < count; i++) {
        session_t *s = &next.entry[i];
        uint64_t wall = 0;

        memcpy(s->hash, p, AUTH_HASH_LEN);
        p += AUTH_HASH_LEN;
        for (int b = 0; b < 8; b++) {
            wall |= (uint64_t) * p++ << (8 * b);
        }
        s->login_wall_s = (int64_t)wall;
        if (s->login_wall_s < -1) {
            return;
        }
        s->login_mono_ms = now.mono_ms;
        s->used_mono_ms = now.mono_ms;
        s->cred = auth_cred_id_new();
    }
    next.count = count;
    s_table = next;
}
