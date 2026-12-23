/*
 * The state of the login, its management, the decision on every request, and the long-lived connections with the
 * credential that opened them.
 *
 * s_lock guards all of it, the session and throttle tables included. A password check or derivation takes about
 * 100 ms, so it runs without s_lock: a request with a token, or a capture asking whether it may go on, never waits
 * for a login. s_check, taken before s_lock, lets one password check run at a time. A change is stored first and
 * applied after that succeeded.
 *
 * The stored tokens: a version byte, a count, then per token its id, scope, creation time (8 bytes little-endian, -1
 * for not known), name (padded with NUL) and the SHA-256 of its text.
 */
#include <inttypes.h>
#include <stdio.h>
#include <string.h>
#include "esp_check.h"
#include "esp_log.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "http_parser.h"
#include "mbedtls/constant_time.h"
#include "mbedtls/platform_util.h"
#include "auth_priv.h"

#define TOKENS_VERSION 1
#define TOKENS_HEADER_LEN 2
#define TOKEN_ID_LEN 8
#define TOKEN_ENTRY_LEN (TOKEN_ID_LEN + 1 + 8 + AUTH_TOKEN_NAME_MAX + AUTH_HASH_LEN)

_Static_assert(AUTH_TOKENS_BLOB_MAX == TOKENS_HEADER_LEN + AUTH_TOKENS_MAX * TOKEN_ENTRY_LEN, "token blob size");
_Static_assert(AUTH_SESSION_ID_LEN + 1 == 33 && AUTH_TOKEN_LEN + 1 == 49, "the buffers auth.h asks for");
_Static_assert(AUTH_SCOPE_READ == 1 && AUTH_SCOPE_THREAD == 2 && AUTH_SCOPE_ZIGBEE == 3 && AUTH_SCOPE_ADMIN == 4,
               "scopes are stored by number: a change needs another TOKENS_VERSION");

typedef struct {
    char id[TOKEN_ID_LEN + 1];
    char name[AUTH_TOKEN_NAME_MAX + 1];
    auth_scope_t scope;
    int64_t created_s; /* -1: the clock was not set */
    uint8_t hash[AUTH_HASH_LEN];
    bool used; /* since boot, so that used_mono_ms says something */
    uint64_t used_mono_ms;
    auth_cred_id_t cred;
} token_t;

typedef struct {
    size_t count;
    token_t entry[AUTH_TOKENS_MAX];
} tokens_t;

/* An open WebSocket or capture. AUTH_CONN_REQUEST marks a free entry: plain requests are not tracked. */
typedef struct {
    auth_conn_t conn;
    int fd;
    auth_cred_id_t cred; /* none: opened without a credential while the login was off */
    bool ended;
} conn_t;

/* Who sent a request. */
typedef struct {
    auth_scope_t scope;
    auth_cred_id_t cred;
    token_t *token; /* NULL for a session or the password */
    bool by_cookie;
} caller_t;

static const char *TAG = "auth";

static const auth_ops_t *s_ops;
static SemaphoreHandle_t s_lock;
static SemaphoreHandle_t s_check;

static struct {
    bool on;
    bool readable;                /* else `record` is empty and no password is right */
    auth_password_record_t record;
    auth_cred_id_t password_cred; /* a new one for every password, none while the login is off */
    tokens_t tokens;
    conn_t conns[AUTH_CONNS_MAX];
} s_auth;

static void take(SemaphoreHandle_t mutex)
{
    xSemaphoreTake(mutex, portMAX_DELAY);
}

static void give(SemaphoreHandle_t mutex)
{
    xSemaphoreGive(mutex);
}

static auth_now_t now(void)
{
    return (auth_now_t) {
        .mono_ms = s_ops->mono_ms(), .wall_s = s_ops->wall_s()
    };
}

/* ---- connections ---- */

static conn_t *find_conn(int fd)
{
    for (int i = 0; i < AUTH_CONNS_MAX; i++) {
        if (s_auth.conns[i].conn != AUTH_CONN_REQUEST && s_auth.conns[i].fd == fd) {
            return &s_auth.conns[i];
        }
    }
    return NULL;
}

static void forget_conn(int fd)
{
    conn_t *c = find_conn(fd);

    if (c != NULL) {
        memset(c, 0, sizeof(*c));
    }
}

/* Remembers what an allowed request opens. The socket has no entry yet. False when there is no room. */
static bool track_conn(const auth_request_t *rq, auth_cred_id_t cred)
{
    if (rq->conn == AUTH_CONN_REQUEST) {
        return true;
    }
    for (int i = 0; i < AUTH_CONNS_MAX; i++) {
        if (s_auth.conns[i].conn == AUTH_CONN_REQUEST) {
            s_auth.conns[i] = (conn_t) {
                .conn = rq->conn, .fd = rq->fd, .cred = cred
            };
            return true;
        }
    }
    return false;
}

static void end_conns(auth_cred_id_t cred)
{
    // "None" comes from a session table that dropped nothing, and must not match the open ones.
    if (cred == AUTH_CRED_ID_NONE) {
        return;
    }
    for (int i = 0; i < AUTH_CONNS_MAX; i++) {
        if (s_auth.conns[i].cred == cred) {
            s_auth.conns[i].ended = true;
        }
    }
}

/*
 * Ends what was opened with a session, a deleted token, nothing, or another password than `password_cred` (none: with
 * any password).
 */
static void end_conns_without_token(auth_cred_id_t password_cred)
{
    for (int i = 0; i < AUTH_CONNS_MAX; i++) {
        bool keep = password_cred != AUTH_CRED_ID_NONE && s_auth.conns[i].cred == password_cred;

        for (size_t t = 0; t < s_auth.tokens.count; t++) {
            keep = keep || s_auth.conns[i].cred == s_auth.tokens.entry[t].cred;
        }
        if (!keep) {
            s_auth.conns[i].ended = true;
        }
    }
}

static bool is_connected(auth_cred_id_t cred)
{
    for (int i = 0; i < AUTH_CONNS_MAX; i++) {
        if (s_auth.conns[i].conn != AUTH_CONN_REQUEST && s_auth.conns[i].cred == cred && !s_auth.conns[i].ended) {
            return true;
        }
    }
    return false;
}

/* ---- sessions ---- */

static void expire_sessions(void)
{
    auth_cred_id_t ended[AUTH_SESSIONS_MAX];
    const size_t n = auth_session_expire(now(), ended, AUTH_SESSIONS_MAX);

    for (size_t i = 0; i < n; i++) {
        end_conns(ended[i]);
    }
}

static esp_err_t new_session(char session[AUTH_SESSION_ID_LEN + 1])
{
    auth_cred_id_t cred;
    auth_cred_id_t ended;

    // First, so that a dead session does not push out a live one.
    expire_sessions();
    ESP_RETURN_ON_ERROR(auth_session_create(s_ops, session, &cred, &ended), TAG, "cannot store the session");
    end_conns(ended);
    return ESP_OK;
}

/*
 * No sessions while the login is off, or when they cannot be stored. Stored ones that cannot be erased do no harm while
 * it is off: a boot then does not load them, and turning it on writes the table anew.
 */
static void drop_sessions(void)
{
    if (auth_session_end_all(s_ops) != ESP_OK) {
        ESP_LOGW(TAG, "cannot erase the stored sessions; they are not valid any more");
        auth_session_restore(NULL, 0, now());
    }
}

/* ---- tokens ---- */

static bool is_token_name(const char *name)
{
    const size_t len = name == NULL ? 0 : strnlen(name, AUTH_TOKEN_NAME_MAX + 1);

    // A name is shown on the serial console too, where control characters do things.
    for (size_t i = 0; i < len; i++) {
        if ((unsigned char)name[i] < 0x20 || name[i] == 0x7f) {
            return false;
        }
    }
    return len >= 1 && len <= AUTH_TOKEN_NAME_MAX;
}

static bool is_token_scope(int scope)
{
    return scope >= AUTH_SCOPE_READ && scope <= AUTH_SCOPE_ADMIN;
}

static esp_err_t save_tokens(const tokens_t *tokens)
{
    uint8_t blob[AUTH_TOKENS_BLOB_MAX] = {TOKENS_VERSION, (uint8_t)tokens->count};
    uint8_t *p = blob + TOKENS_HEADER_LEN;

    for (size_t i = 0; i < tokens->count; i++) {
        const token_t *t = &tokens->entry[i];

        memcpy(p, t->id, TOKEN_ID_LEN);
        p += TOKEN_ID_LEN;
        *p++ = (uint8_t)t->scope;
        for (int b = 0; b < 8; b++) {
            *p++ = (uint8_t)((uint64_t)t->created_s >> (8 * b));
        }
        memcpy(p, t->name, strlen(t->name)); // the blob starts as zeros, which pad it
        p += AUTH_TOKEN_NAME_MAX;
        memcpy(p, t->hash, AUTH_HASH_LEN);
        p += AUTH_HASH_LEN;
    }
    return s_ops->save(AUTH_BLOB_TOKENS, blob, (size_t)(p - blob));
}

/* One token of the blob; false for what save_tokens() never writes. */
static bool decode_token(const uint8_t *p, token_t *out)
{
    uint64_t created = 0;

    memset(out, 0, sizeof(*out));
    memcpy(out->id, p, TOKEN_ID_LEN);
    p += TOKEN_ID_LEN;
    out->scope = (auth_scope_t) * p;
    if (strspn(out->id, "0123456789abcdef") != TOKEN_ID_LEN || !is_token_scope(*p++)) {
        return false;
    }
    for (int b = 0; b < 8; b++) {
        created |= (uint64_t) * p++ << (8 * b);
    }
    out->created_s = (int64_t)created;
    memcpy(out->name, p, AUTH_TOKEN_NAME_MAX);
    p += AUTH_TOKEN_NAME_MAX;
    if (out->created_s < -1 || !is_token_name(out->name)) {
        return false;
    }
    for (size_t i = strlen(out->name); i < AUTH_TOKEN_NAME_MAX; i++) {
        if (out->name[i] != '\0') {
            return false;
        }
    }
    memcpy(out->hash, p, AUTH_HASH_LEN);
    out->cred = auth_cred_id_new();
    return true;
}

static esp_err_t decode_tokens(const uint8_t *blob, size_t len, tokens_t *out)
{
    if (len < TOKENS_HEADER_LEN || blob[0] != TOKENS_VERSION || blob[1] > AUTH_TOKENS_MAX ||
            len != TOKENS_HEADER_LEN + (size_t)blob[1] * TOKEN_ENTRY_LEN) {
        return ESP_ERR_INVALID_VERSION;
    }
    for (size_t i = 0; i < blob[1]; i++) {
        if (!decode_token(blob + TOKENS_HEADER_LEN + i * TOKEN_ENTRY_LEN, &out->entry[i])) {
            return ESP_ERR_INVALID_VERSION;
        }
    }
    out->count = blob[1];
    return ESP_OK;
}

/* The token with this hash, or NULL. Every entry is compared, whichever matches. */
static token_t *find_token(const uint8_t hash[AUTH_HASH_LEN])
{
    token_t *found = NULL;

    for (size_t i = 0; i < s_auth.tokens.count; i++) {
        if (mbedtls_ct_memcmp(hash, s_auth.tokens.entry[i].hash, AUTH_HASH_LEN) == 0) {
            found = &s_auth.tokens.entry[i];
        }
    }
    return found;
}

/* The index of the token with this id, or the count when there is none. */
static size_t token_index(const char *id)
{
    size_t i = 0;

    while (i < s_auth.tokens.count && strcmp(s_auth.tokens.entry[i].id, id) != 0) {
        i++;
    }
    return i;
}

static void token_info(const token_t *t, auth_token_info_t *out)
{
    const auth_now_t at = now();

    memset(out, 0, sizeof(*out));
    memcpy(out->id, t->id, sizeof(out->id));
    memcpy(out->name, t->name, sizeof(out->name));
    out->scope = t->scope;
    out->created_s = t->created_s;
    // By the clock as it is now, so a use from before it was set gets its time too.
    out->last_used_s = t->used && at.wall_s >= 0 ? at.wall_s - (int64_t)((at.mono_ms - t->used_mono_ms) / 1000) : -1;
    out->connected = is_connected(t->cred);
}

/* ---- the password ---- */

static esp_err_t save_record(const auth_password_record_t *record)
{
    uint8_t blob[AUTH_RECORD_BLOB_LEN];

    auth_record_encode(record, blob);
    const esp_err_t err = s_ops->save(AUTH_BLOB_PASSWORD, blob, sizeof(blob));
    mbedtls_platform_zeroize(blob, sizeof(blob));
    return err;
}

/* Slow, so without s_lock. */
static esp_err_t derive_record(const char *password, auth_password_record_t *out)
{
    uint8_t salt[AUTH_SALT_LEN];

    s_ops->random(salt, sizeof(salt));
    return auth_password_derive(password, AUTH_PBKDF2_ITERATIONS, salt, out);
}

static void apply_record(const auth_password_record_t *record)
{
    s_auth.on = true;
    s_auth.readable = true;
    s_auth.record = *record;
    s_auth.password_cred = auth_cred_id_new();
    auth_throttle_cache_clear();
}

/*
 * Checks a password, with s_check and s_lock held; s_lock is released while PBKDF2 runs. `header_hash` is the SHA-256 of
 * the Authorization header it came in, which then needs no check for a while, or NULL. When it returns ESP_OK,
 * `password` is the password of this moment, and stays it until the caller releases s_lock. Errors as auth_login().
 */
static esp_err_t check_password(const char *password, const uint8_t *header_hash, const uint8_t ip[16],
                                uint32_t *retry_after_s)
{
    if (!s_auth.on) {
        return ESP_ERR_INVALID_STATE;
    }
    if (!s_auth.readable) {
        return ESP_ERR_INVALID_RESPONSE; // nothing to guess, so nothing to count
    }
    if (header_hash != NULL && auth_throttle_cached(header_hash, s_ops->mono_ms())) {
        return ESP_OK;
    }
    const auth_throttle_t throttle = auth_throttle_begin(ip, s_ops->mono_ms());

    if (!throttle.allowed) {
        *retry_after_s = throttle.retry_after_s;
        return ESP_ERR_TIMEOUT;
    }
    auth_password_record_t record = s_auth.record;
    const auth_cred_id_t cred = s_auth.password_cred;

    give(s_lock);
    const bool ok = auth_password_verify(&record, password);
    mbedtls_platform_zeroize(&record, sizeof(record));
    take(s_lock);

    if (s_auth.password_cred != cred) {
        return ESP_ERR_INVALID_RESPONSE; // changed or cleared meanwhile: this says nothing about the caller
    }
    auth_throttle_end(ip, ok, s_ops->mono_ms());
    if (ok && header_hash != NULL) {
        auth_throttle_cache(header_hash, s_ops->mono_ms());
    }
    return ok ? ESP_OK : ESP_ERR_INVALID_RESPONSE;
}

/* As check_password(), for a password from an Authorization header. */
static esp_err_t check_basic(const char *password, const char *header, const uint8_t ip[16], uint32_t *retry_after_s)
{
    uint8_t hash[AUTH_HASH_LEN];
    const bool hashed = auth_sha256(header, strlen(header), hash) == ESP_OK;
    const esp_err_t err = check_password(password, hashed ? hash : NULL, ip, retry_after_s);

    mbedtls_platform_zeroize(hash, sizeof(hash));
    return err;
}

/* ---- loading ---- */

static void load_password(void)
{
    uint8_t blob[AUTH_RECORD_BLOB_LEN];
    size_t len = sizeof(blob);
    esp_err_t err = s_ops->load(AUTH_BLOB_PASSWORD, blob, &len);

    if (err == ESP_OK) {
        err = auth_record_decode(blob, len, &s_auth.record);
    }
    mbedtls_platform_zeroize(blob, sizeof(blob));
    if (err == ESP_ERR_NOT_FOUND) {
        return;
    }
    // Damaged settings must not open the board.
    s_auth.on = true;
    s_auth.readable = err == ESP_OK;
    s_auth.password_cred = auth_cred_id_new();
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "the stored password cannot be read (%s): the login stays on and no password is right; "
                 "'auth reset' on the serial console turns it off", esp_err_to_name(err));
    }
}

static void load_tokens(void)
{
    uint8_t blob[AUTH_TOKENS_BLOB_MAX];
    size_t len = sizeof(blob);
    esp_err_t err = s_ops->load(AUTH_BLOB_TOKENS, blob, &len);

    if (err == ESP_OK) {
        err = decode_tokens(blob, len, &s_auth.tokens);
    }
    if (err != ESP_OK && err != ESP_ERR_NOT_FOUND) {
        ESP_LOGW(TAG, "the stored API tokens cannot be read (%s): none is valid", esp_err_to_name(err));
    }
}

static void load_sessions(void)
{
    uint8_t blob[AUTH_SESSIONS_BLOB_MAX];
    size_t len = sizeof(blob);
    // With the login off there are none; see drop_sessions().
    const esp_err_t err = s_auth.on ? s_ops->load(AUTH_BLOB_SESSIONS, blob, &len) : ESP_ERR_NOT_FOUND;

    auth_session_restore(err == ESP_OK ? blob : NULL, err == ESP_OK ? len : 0, now());
    if (err != ESP_OK && err != ESP_ERR_NOT_FOUND) {
        ESP_LOGW(TAG, "the stored sessions cannot be read (%s): browsers log in again", esp_err_to_name(err));
    }
}

esp_err_t auth_core_init(const auth_ops_t *ops)
{
    static StaticSemaphore_t lock_buffer;
    static StaticSemaphore_t check_buffer;

    if (s_lock == NULL) {
        s_lock = xSemaphoreCreateMutexStatic(&lock_buffer);
        s_check = xSemaphoreCreateMutexStatic(&check_buffer);
    }
    take(s_lock);
    s_ops = ops;
    memset(&s_auth, 0, sizeof(s_auth));
    load_password();
    load_tokens();
    load_sessions();
    give(s_lock);
    return ESP_OK;
}

/* ---- management ---- */

void auth_get_state(auth_state_t *out)
{
    memset(out, 0, sizeof(*out));
    take(s_lock);
    expire_sessions();
    out->enabled = s_auth.on;
    out->sessions = auth_session_count();
    out->token_count = s_auth.tokens.count;
    for (size_t i = 0; i < s_auth.tokens.count; i++) {
        token_info(&s_auth.tokens.entry[i], &out->tokens[i]);
    }
    give(s_lock);
}

/* With s_lock held. */
static esp_err_t turn_on(const auth_password_record_t *record, char session[AUTH_SESSION_ID_LEN + 1])
{
    if (s_auth.on) {
        return ESP_ERR_INVALID_STATE; // another was faster
    }
    // The session first: without the password it counts for nothing.
    ESP_RETURN_ON_ERROR(new_session(session), TAG, "the login stays off");
    const esp_err_t err = save_record(record);

    if (err != ESP_OK) {
        mbedtls_platform_zeroize(session, AUTH_SESSION_ID_LEN + 1);
        drop_sessions();
        return err;
    }
    apply_record(record);
    end_conns_without_token(AUTH_CRED_ID_NONE);
    return ESP_OK;
}

esp_err_t auth_enable(const char *password, char session[AUTH_SESSION_ID_LEN + 1])
{
    auth_password_record_t record;

    session[0] = '\0';
    take(s_lock);
    const bool on = s_auth.on;
    give(s_lock);
    if (on) {
        return ESP_ERR_INVALID_STATE;
    }
    esp_err_t err = derive_record(password, &record);

    if (err != ESP_OK) {
        return err;
    }
    take(s_lock);
    err = turn_on(&record, session);
    give(s_lock);
    mbedtls_platform_zeroize(&record, sizeof(record));
    return err;
}

esp_err_t auth_disable(void)
{
    take(s_lock);
    esp_err_t err = s_ops->erase(AUTH_BLOB_PASSWORD);

    if (err == ESP_OK || err == ESP_ERR_NOT_FOUND) {
        err = ESP_OK;
        s_auth.on = false;
        s_auth.readable = false;
        mbedtls_platform_zeroize(&s_auth.record, sizeof(s_auth.record));
        s_auth.password_cred = AUTH_CRED_ID_NONE;
        auth_throttle_cache_clear();
        drop_sessions();
    }
    give(s_lock);
    return err;
}

esp_err_t auth_login(const char *password, const uint8_t ip[16], char session[AUTH_SESSION_ID_LEN + 1],
                     uint32_t *retry_after_s)
{
    session[0] = '\0';
    *retry_after_s = 0;
    take(s_check);
    take(s_lock);
    esp_err_t err = check_password(password, NULL, ip, retry_after_s);

    if (err == ESP_OK) {
        err = new_session(session);
    }
    give(s_lock);
    give(s_check);
    return err;
}

esp_err_t auth_logout(const char *session)
{
    auth_cred_id_t ended;

    take(s_lock);
    const esp_err_t err = auth_session_end(s_ops, session, &ended);

    end_conns(ended);
    give(s_lock);
    return err;
}

/* With s_lock held. */
static esp_err_t replace_record(const auth_password_record_t *record)
{
    // The sessions first: a power cut in between must not leave them valid next to the new password.
    esp_err_t err = auth_session_erase_stored(s_ops);

    if (err != ESP_OK) {
        return err;
    }
    err = save_record(record);
    if (err == ESP_OK) {
        auth_session_restore(NULL, 0, now());
        apply_record(record);
        end_conns_without_token(AUTH_CRED_ID_NONE);
    } else if (auth_session_store(s_ops) != ESP_OK) {
        ESP_LOGW(TAG, "cannot store the sessions again: everybody is logged out");
        drop_sessions();
        end_conns_without_token(s_auth.password_cred);
    }
    return err;
}

esp_err_t auth_set_password(const char *current, const char *next, const uint8_t ip[16], uint32_t *retry_after_s)
{
    auth_password_record_t record;
    const size_t next_len = strnlen(next, AUTH_PASSWORD_MAX + 1);

    *retry_after_s = 0;
    take(s_check);
    take(s_lock);
    esp_err_t err = ESP_OK;

    if (s_auth.on && (next_len < AUTH_PASSWORD_MIN || next_len > AUTH_PASSWORD_MAX)) {
        err = ESP_ERR_INVALID_SIZE;
    } else {
        err = check_password(current, NULL, ip, retry_after_s);
    }
    if (err == ESP_OK) {
        const auth_cred_id_t cred = s_auth.password_cred;

        give(s_lock);
        err = derive_record(next, &record);
        take(s_lock);
        if (err == ESP_OK) {
            // Turned off meanwhile, or off and on with another password: `current` is not the password any more.
            err = s_auth.password_cred == cred ? replace_record(&record) : ESP_ERR_INVALID_RESPONSE;
        }
        mbedtls_platform_zeroize(&record, sizeof(record));
    }
    give(s_lock);
    give(s_check);
    return err;
}

/* With s_lock held. */
static esp_err_t add_token(const char *name, auth_scope_t scope, auth_token_info_t *info,
                           char text[AUTH_TOKEN_LEN + 1])
{
    uint8_t random[AUTH_TOKEN_RANDOM_LEN];
    uint32_t id;
    tokens_t next = s_auth.tokens;

    if (next.count == AUTH_TOKENS_MAX) {
        return ESP_ERR_NO_MEM;
    }
    token_t *t = &next.entry[next.count];

    memset(t, 0, sizeof(*t));
    do {
        s_ops->random(&id, sizeof(id));
        snprintf(t->id, sizeof(t->id), "%08" PRIx32, id);
    } while (token_index(t->id) < s_auth.tokens.count);
    memcpy(t->name, name, strlen(name));
    t->scope = scope;
    t->created_s = s_ops->wall_s();
    t->cred = auth_cred_id_new();
    s_ops->random(random, sizeof(random));
    esp_err_t err = auth_token_make(random, text, t->hash);
    mbedtls_platform_zeroize(random, sizeof(random));

    next.count++;
    if (err == ESP_OK) {
        err = save_tokens(&next);
    }
    if (err != ESP_OK) {
        mbedtls_platform_zeroize(text, AUTH_TOKEN_LEN + 1);
        return err;
    }
    s_auth.tokens = next;
    token_info(t, info);
    return ESP_OK;
}

esp_err_t auth_token_create(const char *name, auth_scope_t scope, auth_token_info_t *info,
                            char text[AUTH_TOKEN_LEN + 1])
{
    memset(info, 0, sizeof(*info));
    text[0] = '\0';
    if (!is_token_name(name) || !is_token_scope(scope)) {
        return ESP_ERR_INVALID_ARG;
    }
    take(s_lock);
    const esp_err_t err = add_token(name, scope, info, text);
    give(s_lock);
    return err;
}

/* With s_lock held. */
static esp_err_t remove_token(const char *id)
{
    const size_t at = token_index(id);
    tokens_t next = s_auth.tokens;

    if (at == next.count) {
        return ESP_ERR_NOT_FOUND;
    }
    const auth_cred_id_t cred = next.entry[at].cred;

    next.count--;
    memmove(&next.entry[at], &next.entry[at + 1], (next.count - at) * sizeof(next.entry[0]));
    const esp_err_t err = save_tokens(&next);

    if (err != ESP_OK) {
        return err;
    }
    s_auth.tokens = next;
    end_conns(cred);
    return ESP_OK;
}

esp_err_t auth_token_delete(const char *id)
{
    if (id == NULL) {
        return ESP_ERR_NOT_FOUND;
    }
    take(s_lock);
    const esp_err_t err = remove_token(id);
    give(s_lock);
    return err;
}

/* ---- decisions ---- */

/*
 * The token or session a request carries; `cred` is its parsed Authorization header, which alone decides when there is
 * one. With `use`, a session's idle time starts again. False, `out` empty, when there is no valid one.
 */
static bool find_caller(const auth_request_t *rq, const auth_cred_t *cred, bool use, caller_t *out)
{
    char id[AUTH_SESSION_ID_LEN + 1];

    memset(out, 0, sizeof(*out));
    if (cred->kind != AUTH_CRED_NONE) {
        token_t *token = cred->kind == AUTH_CRED_TOKEN ? find_token(cred->token_hash) : NULL;

        if (token == NULL) {
            return false;
        }
        *out = (caller_t) {
            .scope = token->scope, .cred = token->cred, .token = token
        };
        return true;
    }
    if (auth_parse_session_cookie(rq->cookie, id) != ESP_OK) {
        return false;
    }
    auth_cred_id_t session;
    const bool found = use ? auth_session_find(id, now(), &session) : auth_session_peek(id, now(), &session);

    mbedtls_platform_zeroize(id, sizeof(id));
    if (found) {
        *out = (caller_t) {
            .scope = AUTH_SCOPE_ADMIN, .cred = session, .by_cookie = true
        };
    }
    return found;
}

/* Whether a browser may have been made to send this by another site's page. */
static bool needs_origin_check(const auth_request_t *rq)
{
    return rq->conn == AUTH_CONN_WEBSOCKET || (rq->method != HTTP_GET && rq->method != HTTP_HEAD);
}

/* The verdict with the login on, for a request that needs a scope. With s_check too when `cred` is a password. */
static auth_verdict_t judge(const auth_request_t *rq, const auth_cred_t *cred, caller_t *caller, auth_decision_t *out)
{
    if (cred->kind == AUTH_CRED_PASSWORD) {
        const esp_err_t err = check_basic(cred->password, rq->authorization, rq->ip, &out->retry_after_s);

        if (err != ESP_OK) {
            return err == ESP_ERR_TIMEOUT ? AUTH_TOO_MANY : AUTH_UNAUTHORIZED;
        }
        *caller = (caller_t) {
            .scope = AUTH_SCOPE_ADMIN, .cred = s_auth.password_cred
        };
    } else if (!find_caller(rq, cred, true, caller)) {
        return AUTH_UNAUTHORIZED;
    }
    out->have = caller->scope;
    if (caller->by_cookie && needs_origin_check(rq) && !auth_origin_matches(rq->origin, rq->host)) {
        return AUTH_BAD_ORIGIN;
    }
    return auth_scope_allows(caller->scope, out->need) ? AUTH_ALLOW : AUTH_FORBIDDEN;
}

void auth_decide(const auth_request_t *rq, auth_decision_t *out)
{
    auth_cred_t cred;
    caller_t caller = {0};

    *out = (auth_decision_t) {
        .verdict = AUTH_ALLOW, .need = auth_classify(rq->uri, rq->method)
    };
    const bool public = out->need == AUTH_SCOPE_NONE;

    auth_parse_authorization(public ? NULL : rq->authorization, &cred);
    const bool has_password = cred.kind == AUTH_CRED_PASSWORD;

    if (has_password) {
        take(s_check);
    }
    take(s_lock);
    expire_sessions();
    forget_conn(rq->fd);
    if (!public && s_auth.on) {
        out->verdict = judge(rq, &cred, &caller, out);
    } else if (!public && rq->conn != AUTH_CONN_REQUEST && find_caller(rq, &cred, true, &caller)) {
        // Allowed anyway. Turning the login on keeps the connection only when it would allow the same request.
        out->have = caller.scope;
        if (!auth_scope_allows(caller.scope, out->need)) {
            caller = (caller_t) {
                0
            };
        }
    }
    if (out->verdict == AUTH_ALLOW && !track_conn(rq, caller.cred)) {
        ESP_LOGW(TAG, "too many open connections to remember another");
        out->verdict = AUTH_TOO_MANY;
        out->retry_after_s = 1;
    }
    if (out->verdict == AUTH_ALLOW && caller.token != NULL) {
        caller.token->used = true;
        caller.token->used_mono_ms = s_ops->mono_ms();
    }
    give(s_lock);
    if (has_password) {
        give(s_check);
    }
    mbedtls_platform_zeroize(&cred, sizeof(cred));
}

bool auth_identify(const auth_request_t *rq, auth_scope_t *scope)
{
    auth_cred_t cred;
    caller_t caller;

    auth_parse_authorization(rq->authorization, &cred);
    take(s_lock);
    const bool found = find_caller(rq, &cred, false, &caller);
    give(s_lock);
    mbedtls_platform_zeroize(&cred, sizeof(cred));
    *scope = caller.scope;
    return found;
}

bool auth_conn_alive(int fd)
{
    take(s_lock);
    // A capture may be the only one to ask for hours.
    expire_sessions();
    const conn_t *c = find_conn(fd);
    const bool alive = c != NULL && !c->ended;
    give(s_lock);
    return alive;
}

void auth_conn_closed(int fd)
{
    take(s_lock);
    forget_conn(fd);
    give(s_lock);
}

size_t auth_take_ended_websockets(int *fds, size_t max)
{
    size_t n = 0;

    take(s_lock);
    expire_sessions();
    for (int i = 0; i < AUTH_CONNS_MAX && n < max; i++) {
        conn_t *c = &s_auth.conns[i];

        if (c->conn == AUTH_CONN_WEBSOCKET && c->ended) {
            fds[n++] = c->fd;
            memset(c, 0, sizeof(*c));
        }
    }
    give(s_lock);
    return n;
}
