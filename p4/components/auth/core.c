/*
 * The state of the login, its management, and the decision on every request.
 *
 * s_lock guards all of it, the tables of tokens, sessions, connections and the throttle included. A password check or
 * derivation takes about 70 ms, so it runs without s_lock: other tasks, such as a capture that asks whether it may go
 * on, do not wait for it. Requests do, those with a token too: the web server answers one at a time, on the task that
 * checks. s_check, taken before s_lock, lets one password check run at a time. A change is stored first and applied
 * after that succeeded, but what ends a credential holds whatever NVS says.
 */
#include <string.h>
#include "esp_check.h"
#include "esp_log.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "http_parser.h"
#include "mbedtls/platform_util.h"
#include "auth_priv.h"

/* Who sent a request. */
typedef struct {
    auth_scope_t scope;
    auth_cred_id_t cred;
    auth_token_t *token; /* NULL for a session or the password */
    bool by_cookie;
} caller_t;

static const char *TAG = "auth";

static const auth_ops_t *s_ops;
static SemaphoreHandle_t s_lock;
static SemaphoreHandle_t s_check;

static struct {
    bool on;
    auth_problem_t problem;       /* not NONE: `record` is empty and no password is right */
    auth_password_record_t record;
    auth_cred_id_t password_cred; /* a new one for every password, none while the login is off */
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

/* ---- sessions and connections ---- */

/*
 * Ends what was opened with a session, a deleted token, nothing, or another password than `password_cred` (none: with
 * any password).
 */
static void end_conns_without_token(auth_cred_id_t password_cred)
{
    auth_cred_id_t keep[1 + AUTH_TOKENS_MAX] = {password_cred};
    size_t count = 1;

    for (size_t i = 0; i < auth_tokens_count(); i++) {
        keep[count++] = auth_tokens_at(i)->cred;
    }
    auth_conns_end_except(keep, count);
}

/* Whether what ended stays ended after a restart. */
static bool stays_ended(esp_err_t err)
{
    if (err == ESP_ERR_NOT_FINISHED) {
        ESP_LOGW(TAG, "cannot store the other sessions: a restart logs everybody out");
    }
    return err == ESP_OK || err == ESP_ERR_NOT_FINISHED;
}

static void expire_sessions(void)
{
    auth_cred_id_t ended[AUTH_SESSIONS_MAX];
    const bool dated = auth_session_date(now());
    const size_t n = auth_session_expire(now(), ended, AUTH_SESSIONS_MAX);

    for (size_t i = 0; i < n; i++) {
        auth_conns_end(ended[i]);
    }
    // Once, also when it fails: the next change of the table stores it whole.
    if (n > 0) {
        if (!stays_ended(auth_session_store_ended(s_ops))) {
            ESP_LOGW(TAG, "cannot store that %u sessions ended: they are valid again after a restart", (unsigned)n);
        }
    } else if (dated && auth_session_store(s_ops) != ESP_OK) {
        ESP_LOGW(TAG, "cannot store when the sessions began: after a restart their 7 days count anew");
    }
}

static esp_err_t new_session(char session[AUTH_SESSION_ID_LEN + 1])
{
    auth_cred_id_t cred;
    auth_cred_id_t ended;

    // First, so that a dead session does not push out a live one.
    expire_sessions();
    ESP_RETURN_ON_ERROR(auth_session_create(s_ops, session, &cred, &ended), TAG, "cannot store the session");
    auth_conns_end(ended);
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

static void token_info(const auth_token_t *t, auth_token_info_t *out)
{
    const auth_now_t at = now();

    memset(out, 0, sizeof(*out));
    memcpy(out->id, t->id, sizeof(out->id));
    memcpy(out->name, t->name, sizeof(out->name));
    out->scope = t->scope;
    out->created_s = t->created_s;
    // By the clock as it is now, so a use from before it was set gets its time too.
    out->last_used_s = t->used && at.wall_s >= 0 ? at.wall_s - (int64_t)((at.mono_ms - t->used_mono_ms) / 1000) : -1;
    out->connected = auth_conns_has(t->cred);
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

/* Slow, so without s_lock. ESP_ERR_INVALID_SIZE, or ESP_ERR_NOT_FINISHED for an error of the board's. */
static esp_err_t derive_record(const char *password, auth_password_record_t *out)
{
    uint8_t salt[AUTH_SALT_LEN];

    if (s_ops->random(salt, sizeof(salt)) != ESP_OK) {
        ESP_LOGE(TAG, "no random bytes for a new password");
        return ESP_ERR_NOT_FINISHED;
    }
    const esp_err_t err = auth_password_derive(password, AUTH_PBKDF2_ITERATIONS, salt, out);

    if (err == ESP_OK || err == ESP_ERR_INVALID_SIZE) {
        return err;
    }
    ESP_LOGE(TAG, "cannot derive the key of a new password (out of memory?)");
    return ESP_ERR_NOT_FINISHED;
}

static void apply_record(const auth_password_record_t *record)
{
    s_auth.on = true;
    s_auth.problem = AUTH_PROBLEM_NONE;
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
    if (s_auth.problem != AUTH_PROBLEM_NONE) {
        return ESP_ERR_INVALID_RESPONSE; // nothing to guess, so nothing to count
    }
    if (!auth_password_valid(password)) {
        return ESP_ERR_INVALID_RESPONSE; // wrong without a check, so it takes nobody's place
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
    const esp_err_t verified = auth_password_verify(&record, password);
    const bool ok = verified == ESP_OK;
    mbedtls_platform_zeroize(&record, sizeof(record));
    take(s_lock);

    if (!ok && verified != ESP_ERR_INVALID_RESPONSE) {
        ESP_LOGE(TAG, "cannot check a password (out of memory?)");
        auth_throttle_cancel(); // s_check is held, so the latest check is this one
        return ESP_ERR_NOT_FINISHED;
    }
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
    s_auth.on = true;
    s_auth.password_cred = auth_cred_id_new();
    if (err == ESP_OK) {
        return;
    }
    // Damaged settings must not open the board. Nor must a storage that did not start: it may hold a password.
    s_auth.problem = err == ESP_ERR_INVALID_STATE ? AUTH_PROBLEM_STORAGE : AUTH_PROBLEM_PASSWORD;
    if (s_auth.problem == AUTH_PROBLEM_STORAGE) {
        ESP_LOGE(TAG, "the storage did not start, so whether there is a password is not known: the board is locked; "
                 "'auth reset' on the serial console opens it until the next restart");
    } else {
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
        err = auth_tokens_restore(blob, len);
    } else {
        auth_tokens_restore(NULL, 0);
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

void auth_core_init(const auth_ops_t *ops)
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
    auth_conns_reset();
    load_password();
    load_tokens();
    load_sessions();
    give(s_lock);
}

/* ---- management ---- */

void auth_get_state(auth_state_t *out)
{
    memset(out, 0, sizeof(*out));
    take(s_lock);
    expire_sessions();
    out->enabled = s_auth.on;
    out->problem = s_auth.problem;
    // Before the tokens: a clock that is set in between must not make a used token read as not used.
    out->clock_set = now().wall_s >= 0;
    out->sessions = auth_session_count();
    out->token_count = auth_tokens_count();
    for (size_t i = 0; i < out->token_count; i++) {
        token_info(auth_tokens_at(i), &out->tokens[i]);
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
    esp_err_t err = auth_password_valid(password) ? derive_record(password, &record) : ESP_ERR_INVALID_SIZE;

    if (err != ESP_OK) {
        return err;
    }
    take(s_lock);
    err = turn_on(&record, session);
    give(s_lock);
    mbedtls_platform_zeroize(&record, sizeof(record));
    return err;
}

/* `at_the_board`: off in any case, until a restart when the password cannot be erased. */
static esp_err_t turn_off(bool at_the_board)
{
    take(s_lock);
    esp_err_t err = s_ops->erase(AUTH_BLOB_PASSWORD);

    if (err == ESP_ERR_NOT_FOUND) {
        err = ESP_OK;
    }
    if (err == ESP_OK || at_the_board) {
        s_auth.on = false;
        s_auth.problem = AUTH_PROBLEM_NONE;
        mbedtls_platform_zeroize(&s_auth.record, sizeof(s_auth.record));
        s_auth.password_cred = AUTH_CRED_ID_NONE;
        auth_throttle_cache_clear();
        drop_sessions();
    }
    give(s_lock);
    return err;
}

esp_err_t auth_disable(void)
{
    return turn_off(false);
}

esp_err_t auth_reset(void)
{
    return turn_off(true);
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

    auth_conns_end(ended);
    give(s_lock);
    return stays_ended(err) ? ESP_OK : err;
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

    *retry_after_s = 0;
    take(s_check);
    take(s_lock);
    esp_err_t err = ESP_OK;

    if (s_auth.on && !auth_password_valid(next)) {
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

esp_err_t auth_token_create(const char *name, auth_scope_t scope, auth_token_info_t *info,
                            char text[AUTH_TOKEN_LEN + 1])
{
    memset(info, 0, sizeof(*info));
    take(s_lock);
    const esp_err_t err = auth_tokens_add(s_ops, name, scope, text);

    if (err == ESP_OK) {
        token_info(auth_tokens_at(auth_tokens_count() - 1), info);
    }
    give(s_lock);
    return err;
}

esp_err_t auth_token_delete(const char *id)
{
    auth_cred_id_t ended;

    take(s_lock);
    const esp_err_t err = auth_tokens_remove(s_ops, id, &ended);

    auth_conns_end(ended);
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
    auth_cred_id_t session;
    bool found = false;

    memset(out, 0, sizeof(*out));
    if (cred->kind != AUTH_CRED_NONE) {
        auth_token_t *token = cred->kind == AUTH_CRED_TOKEN ? auth_tokens_find(cred->token_hash) : NULL;

        if (token == NULL) {
            return false;
        }
        *out = (caller_t) {
            .scope = token->scope, .cred = token->cred, .token = token
        };
        return true;
    }
    // Another page of this host can add cookies of the same name in front of the login's. The web server's limit on a
    // header's length (CONFIG_HTTPD_MAX_REQ_HDR_LEN) bounds how many.
    for (size_t n = 0; !found && auth_parse_session_cookie(rq->cookie, n, id) == ESP_OK; n++) {
        found = use ? auth_session_find(id, now(), &session) : auth_session_peek(id, now(), &session);
    }
    mbedtls_platform_zeroize(id, sizeof(id));
    if (found) {
        *out = (caller_t) {
            .scope = AUTH_SCOPE_ADMIN, .cred = session, .by_cookie = true
        };
    }
    return found;
}

/* Whether a browser may have been made to send this write by another site's page. */
static bool is_write(const auth_request_t *rq)
{
    return rq->method != HTTP_GET && rq->method != HTTP_HEAD;
}

/* What is refused whoever asks, with the login on or off. */
static auth_verdict_t judge_source(const auth_request_t *rq)
{
    // A browser lets any page open a WebSocket to any host and read it, and says only here which page it was.
    if (rq->conn == AUTH_CONN_WEBSOCKET && !auth_origin_matches(rq->origin, rq->host)) {
        return AUTH_BAD_ORIGIN;
    }
    if (s_auth.on) {
        return AUTH_ALLOW;
    }
    // While it is off, a web page could take the board over for good: with firmware, which any page can send as a plain
    // form post, or with a password or a token of its own through DNS rebinding. Browsers name the page of every post.
    const bool firmware = rq->origin != NULL && auth_writes_firmware(rq->uri, rq->method);

    if (firmware && !auth_origin_matches(rq->origin, rq->host)) {
        return AUTH_BAD_ORIGIN;
    }
    if ((firmware || auth_changes_access(rq->uri, rq->method)) && !auth_host_is_local(rq->host)) {
        return AUTH_BAD_HOST;
    }
    return AUTH_ALLOW;
}

/* The verdict with the login on, for a request that needs a scope. With s_check too when `cred` is a password. */
static auth_verdict_t judge(const auth_request_t *rq, const auth_cred_t *cred, caller_t *caller, auth_decision_t *out)
{
    if (cred->kind == AUTH_CRED_PASSWORD) {
        const esp_err_t err = check_basic(cred->password, rq->authorization, rq->ip, &out->retry_after_s);

        if (err == ESP_ERR_NOT_FINISHED) {
            return AUTH_INTERNAL;
        }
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
    if (caller->by_cookie && is_write(rq) && !auth_origin_matches(rq->origin, rq->host)) {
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
    auth_conns_forget(rq->fd);
    out->verdict = judge_source(rq);
    if (out->verdict != AUTH_ALLOW) {
        // Nothing more to look at.
    } else if (!public && s_auth.on) {
        out->verdict = judge(rq, &cred, &caller, out);
    } else if (!public && find_caller(rq, &cred, true, &caller)) {
        // Allowed anyway. But the owner looks for the use of a token before turning the login on, and that keeps a
        // connection only when it would allow the same request.
        out->have = caller.scope;
        if (!auth_scope_allows(caller.scope, out->need)) {
            caller = (caller_t) {
                0
            };
        }
    }
    if (out->verdict == AUTH_ALLOW && !auth_conns_track(rq->fd, rq->conn, caller.cred)) {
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

esp_err_t auth_find_session(const char *cookie, char id[AUTH_SESSION_ID_LEN + 1])
{
    auth_cred_id_t session;
    bool found = false;

    take(s_lock);
    for (size_t n = 0; !found && auth_parse_session_cookie(cookie, n, id) == ESP_OK; n++) {
        found = auth_session_peek(id, now(), &session);
    }
    give(s_lock);
    if (!found) {
        mbedtls_platform_zeroize(id, AUTH_SESSION_ID_LEN + 1);
        return ESP_ERR_NOT_FOUND;
    }
    return ESP_OK;
}

bool auth_conn_alive(int fd)
{
    take(s_lock);
    // A capture may be the only one to ask for hours.
    expire_sessions();
    const bool alive = auth_conns_alive(fd);
    give(s_lock);
    return alive;
}

void auth_conn_closed(int fd)
{
    take(s_lock);
    auth_conns_forget(fd);
    give(s_lock);
}

size_t auth_take_ended_websockets(int *fds, size_t max)
{
    take(s_lock);
    expire_sessions();
    const size_t n = auth_conns_take_ended_websockets(fds, max);
    give(s_lock);
    return n;
}

void auth_return_ended_websocket(int fd)
{
    take(s_lock);
    auth_conns_return_ended_websocket(fd);
    give(s_lock);
}
