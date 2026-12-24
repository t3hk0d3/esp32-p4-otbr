#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include "esp_err.h"
#include "auth.h"

#ifdef __cplusplus
extern "C" {
#endif

/* ---- password record ---- */

/** 70 ms per check on the P4's SHA engine, measured on a rev 1.3 board. */
#define AUTH_PBKDF2_ITERATIONS 10000
/** The most a stored record may ask for: one check at 0xFFFFFFFF would block the web server for a day or more. */
#define AUTH_PBKDF2_MAX_ITERATIONS 1000000

#define AUTH_SALT_LEN 16
#define AUTH_KEY_LEN 32
#define AUTH_RECORD_VERSION 1
/** Version, iteration count, salt, key. */
#define AUTH_RECORD_BLOB_LEN (1 + 4 + AUTH_SALT_LEN + AUTH_KEY_LEN)

typedef struct {
    uint8_t version;
    uint32_t iterations;
    uint8_t salt[AUTH_SALT_LEN];
    uint8_t key[AUTH_KEY_LEN]; /**< PBKDF2-HMAC-SHA256 */
} auth_password_record_t;

/**
 * The record of a password. `pw` is AUTH_PASSWORD_MIN to AUTH_PASSWORD_MAX bytes, else ESP_ERR_INVALID_SIZE with
 * `out` untouched. ESP_FAIL, `out` zeroed, when the derivation fails.
 */
esp_err_t auth_password_derive(const char *pw, uint32_t iterations, const uint8_t salt[AUTH_SALT_LEN],
                               auth_password_record_t *out);

/**
 * Whether `pw` is the record's password, by the record's iteration count: ESP_OK, or ESP_ERR_INVALID_RESPONSE for any
 * other. ESP_FAIL when it cannot be checked, which says nothing about `pw`.
 */
esp_err_t auth_password_verify(const auth_password_record_t *rec, const char *pw);

/** The stored form, the iteration count little-endian. */
void auth_record_encode(const auth_password_record_t *rec, uint8_t blob[AUTH_RECORD_BLOB_LEN]);

/**
 * ESP_ERR_INVALID_VERSION, `out` untouched, for a wrong length, an unknown version, or an iteration count of 0 or over
 * AUTH_PBKDF2_MAX_ITERATIONS.
 */
esp_err_t auth_record_decode(const uint8_t *blob, size_t len, auth_password_record_t *out);

/**
 * PBKDF2-HMAC-SHA256: the first 32 bytes, for a password of 1 to AUTH_PASSWORD_MAX bytes and at least one iteration.
 * Any task may call it.
 */
typedef esp_err_t (*auth_pbkdf2_t)(const char *pw, size_t pw_len, uint32_t iterations,
                                   const uint8_t salt[AUTH_SALT_LEN], uint8_t key[AUTH_KEY_LEN]);

/** Through PSA: right everywhere, and slow on the P4 (about 90 us per iteration). */
esp_err_t auth_pbkdf2_psa(const char *pw, size_t pw_len, uint32_t iterations, const uint8_t salt[AUTH_SALT_LEN],
                          uint8_t key[AUTH_KEY_LEN]);

/** On the SHA engine (kdf_engine.c, not on the host), which others may have to wait for until the end. */
esp_err_t auth_pbkdf2_engine(const char *pw, size_t pw_len, uint32_t iterations, const uint8_t salt[AUTH_SALT_LEN],
                             uint8_t key[AUTH_KEY_LEN]);

/** Uses `fast` from now on when it gives what PSA does, else PSA and the error of auth_pbkdf2_compare(). At boot only. */
esp_err_t auth_pbkdf2_use(auth_pbkdf2_t fast);

/** With the function in use: PSA's until auth_pbkdf2_use(). */
esp_err_t auth_pbkdf2(const char *pw, size_t pw_len, uint32_t iterations, const uint8_t salt[AUTH_SALT_LEN],
                      uint8_t key[AUTH_KEY_LEN]);

/** Whether `fast` gives what PSA does for one made-up password. ESP_ERR_INVALID_RESPONSE when not. */
esp_err_t auth_pbkdf2_compare(auth_pbkdf2_t fast, size_t pw_len, uint32_t iterations);

/* ---- token secret ---- */

#define AUTH_HASH_LEN 32
#define AUTH_TOKEN_RANDOM_LEN 32

/** The text of a new token and its hash, which is the SHA-256 of the text. ESP_FAIL, both zeroed, when it fails. */
esp_err_t auth_token_make(const uint8_t random[AUTH_TOKEN_RANDOM_LEN], char text[AUTH_TOKEN_LEN + 1],
                          uint8_t hash[AUTH_HASH_LEN]);

/** The hash of a token's text. ESP_ERR_INVALID_ARG, `hash` untouched, for a text that is no token. */
esp_err_t auth_token_parse(const char *text, uint8_t hash[AUTH_HASH_LEN]);

/** SHA-256 through PSA. ESP_FAIL when it fails. */
esp_err_t auth_sha256(const void *data, size_t len, uint8_t out[AUTH_HASH_LEN]);

/* ---- random bytes ---- */

#define AUTH_SEED_LEN 64

/**
 * Takes the seed of auth_random_fill(). Call once, at boot, before other tasks use it. ESP_ERR_INVALID_ARG, and no seed,
 * for one that repeats the same 4 bytes: the source did not run.
 */
esp_err_t auth_random_seed(const uint8_t seed[AUTH_SEED_LEN]);

/**
 * Random bytes: SHA-256 over the seed, a counter and new output of `fresh`. Any task may call it. ESP_ERR_INVALID_STATE
 * without a seed, ESP_FAIL when the hashing fails; `buf` is then all zero and must not be used.
 */
esp_err_t auth_random_fill(void *buf, size_t len, void (*fresh)(void *buf, size_t len));

/** For tests only: as at boot, without a seed. */
void auth_random_reset(void);

/* ---- request headers ---- */


typedef enum {
    AUTH_CRED_NONE,     /**< no header */
    AUTH_CRED_TOKEN,    /**< a well-formed token, not yet looked up */
    AUTH_CRED_PASSWORD, /**< a Basic password, not yet checked */
    AUTH_CRED_INVALID,  /**< a header that can never be right, a mistyped token included */
} auth_cred_kind_t;

typedef struct {
    auth_cred_kind_t kind;
    uint8_t token_hash[AUTH_HASH_LEN];    /**< AUTH_CRED_TOKEN only */
    char password[AUTH_PASSWORD_MAX + 1]; /**< AUTH_CRED_PASSWORD only; the caller wipes it after the check */
} auth_cred_t;

/** The credential of an Authorization header's value; NULL is no header. */
void auth_parse_authorization(const char *header, auth_cred_t *out);

/**
 * The session id number `n` (from 0, badly formed ones not counted) in a Cookie header's value: a page of another port
 * or path on the same host can add its own. ESP_ERR_NOT_FOUND, `id` untouched, when there are fewer or `header` is NULL.
 */
esp_err_t auth_parse_session_cookie(const char *header, size_t n, char id[AUTH_SESSION_ID_LEN + 1]);

/** Whether a request with these Origin and Host values comes from the board's own pages; no Origin (NULL) does. */
bool auth_origin_matches(const char *origin, const char *host);

/**
 * Whether a Host header names the board in a way that no web site's own name can: an IP address, a name without a dot,
 * or one ending in .local, .lan, .home.arpa or .internal; any case, with or without a port and a final dot. A browser
 * tricked by DNS rebinding sends the site's name. NULL is allowed: every browser sends a Host.
 */
bool auth_host_is_local(const char *host);

/** Whether the request turns the login on or off, or creates or deletes a token. `uri` and `method` as auth_classify(). */
bool auth_changes_access(const char *uri, int method);

/** Whether the request writes firmware: the board's (upload, URL, GitHub) or the radio's (push, recovery). As above. */
bool auth_writes_firmware(const char *uri, int method);

/** Whether a reply to the request must not be kept by a browser: all but those of the UI's files and of OPTIONS. */
bool auth_reply_is_private(const char *uri, int method);

/* ---- what the board provides ---- */

/** The NVS blobs of the component. */
typedef enum { AUTH_BLOB_PASSWORD, AUTH_BLOB_TOKENS, AUTH_BLOB_SESSIONS } auth_blob_t;

/** The seam to the board: NVS, the clocks and the random generator. */
typedef struct {
    esp_err_t (*random)(void *buf, size_t len); /**< after an error `buf` must not be used */
    uint64_t (*mono_ms)(void); /**< time since boot */
    int64_t (*wall_s)(void);   /**< Unix time, -1 while the clock is not set */
    /**
     * `*len` is the buffer's size going in and the stored blob's length coming out. ESP_ERR_NOT_FOUND for no blob. A
     * blob larger than the buffer, or one that cannot be read, is another error. ESP_ERR_INVALID_STATE only when the
     * storage itself cannot be opened, which says nothing about the blob. After any error the buffer may hold anything,
     * a part of a damaged blob included: do not use it.
     */
    esp_err_t (*load)(auth_blob_t which, void *buf, size_t *len);
    /** ESP_OK also when the blob is stored but the old one could not be removed. */
    esp_err_t (*save)(auth_blob_t which, const void *buf, size_t len);
    esp_err_t (*erase)(auth_blob_t which);
} auth_ops_t;

/**
 * The three NVS operations of the board (store_nvs.c), as auth_ops_t wants them. Erasing what is not there is ESP_OK.
 * Loading a password also writes its mark when that is missing.
 */
esp_err_t auth_nvs_load(auth_blob_t which, void *buf, size_t *len);
esp_err_t auth_nvs_save(auth_blob_t which, const void *buf, size_t len);
esp_err_t auth_nvs_erase(auth_blob_t which);

/**
 * Saves a table that must take the place of the stored one. A full NVS has no room for the new one next to the old one;
 * without the old one it has, so on a failure this erases it and saves again (`empty`: the erasing is enough). An
 * error of save() when the old one is still stored, ESP_ERR_NOT_FINISHED when neither is.
 */
esp_err_t auth_store_replace(const auth_ops_t *ops, auth_blob_t which, const void *buf, size_t len, bool empty);

/** Both clocks at one moment. */
typedef struct {
    uint64_t mono_ms;
    int64_t wall_s; /**< -1 while the clock is not set */
} auth_now_t;

/* ---- credential ids ---- */

/** One number per token, session and the password, unique since boot. */
typedef uint32_t auth_cred_id_t;
#define AUTH_CRED_ID_NONE 0

/** An id nothing has had since boot; never AUTH_CRED_ID_NONE. */
auth_cred_id_t auth_cred_id_new(void);

/* ---- sessions ---- */

/*
 * The session table, oldest login first. None of these functions locks: the caller does.
 */

#define AUTH_SESSIONS_MAX 8
#define AUTH_SESSION_IDLE_S (12 * 60 * 60)
#define AUTH_SESSION_LIFETIME_S (7 * 24 * 60 * 60)
/** The largest stored table: version, count, and per session the id's hash and the login time. */
#define AUTH_SESSIONS_BLOB_MAX (2 + AUTH_SESSIONS_MAX * (AUTH_HASH_LEN + 8))

/**
 * A new session, stored before it counts, on a full NVS too (auth_store_replace()). A full table drops its oldest login,
 * whose id is then `ended` (else none); expire first, so that a dead session does not push out a live one. On an error
 * the table is as before, `id` is empty and `cred` and `ended` are none; ESP_ERR_NOT_FINISHED only without random bytes.
 */
esp_err_t auth_session_create(const auth_ops_t *ops, char id[AUTH_SESSION_ID_LEN + 1], auth_cred_id_t *cred,
                              auth_cred_id_t *ended);

/**
 * Whether `id` (NULL is none) is a live session; its idle time then starts again. `cred` is none when it is not. An
 * expired session stays in the table for auth_session_expire() to report.
 */
bool auth_session_find(const char *id, auth_now_t now, auth_cred_id_t *cred);

/** As auth_session_find(), but the idle time goes on. */
bool auth_session_peek(const char *id, auth_now_t now, auth_cred_id_t *cred);

/** The sessions in the table, expired ones included until auth_session_expire(). */
size_t auth_session_count(void);

/**
 * Gives sessions from before the wall clock was set their login time by it, as soon as it is. True when one got it: the
 * table is then to be stored.
 */
bool auth_session_date(auth_now_t now);

/**
 * Drops up to `max` expired sessions. Returns how many ids went into `ended`; the table is then to be stored, or they
 * are live again after a restart.
 */
size_t auth_session_expire(auth_now_t now, auth_cred_id_t *ended, size_t max);

/**
 * Ends one session. ESP_ERR_NOT_FOUND when there is none, and another error with `ended` none when that cannot be told.
 * With `ended` set it has ended, and an error is NVS's: ESP_ERR_NOT_FINISHED when a restart loses the other sessions,
 * any other when it is live again after a restart.
 */
esp_err_t auth_session_end(const auth_ops_t *ops, const char *id, auth_cred_id_t *ended);

/** Ends every session. On an error nothing changes. */
esp_err_t auth_session_end_all(const auth_ops_t *ops);

/** Erases the stored table only: the sessions go on until a restart, or until auth_session_store(). */
esp_err_t auth_session_erase_stored(const auth_ops_t *ops);

/** Stores the table as it is. */
esp_err_t auth_session_store(const auth_ops_t *ops);

/**
 * Stores a table that lost sessions, which must not come back: when NVS has no room for it next to the old one, the old
 * one is erased first. Errors as auth_session_end().
 */
esp_err_t auth_session_store_ended(const auth_ops_t *ops);

/**
 * Replaces the table with the stored one, at boot: idle time and the monotonic lifetime count from `now`. A blob that
 * is not a whole table of the known version, NULL included, gives an empty table.
 */
void auth_session_restore(const void *blob, size_t len, auth_now_t now);

/* ---- tokens ---- */

/*
 * The token table, oldest first. None of these functions locks: they are called with core.c's mutex held, and what
 * auth_tokens_find() and auth_tokens_at() return is good only until it is released or the table changes.
 */

/** The largest stored table: version, count, and per token the id, scope, creation time, name and hash. */
#define AUTH_TOKENS_BLOB_MAX \
    (2 + AUTH_TOKENS_MAX * (AUTH_TOKEN_ID_LEN + 1 + 8 + AUTH_TOKEN_NAME_MAX + AUTH_HASH_LEN))

typedef struct {
    char id[AUTH_TOKEN_ID_LEN + 1];
    char name[AUTH_TOKEN_NAME_MAX + 1];
    auth_scope_t scope;
    int64_t created_s; /**< -1: the clock was not set */
    uint8_t hash[AUTH_HASH_LEN];
    bool used; /**< since boot, so that used_mono_ms says something */
    uint64_t used_mono_ms;
    auth_cred_id_t cred;
} auth_token_t;

/**
 * Replaces the table with the stored one, at boot. ESP_ERR_INVALID_VERSION, and an empty table, for a blob that is not
 * a whole table of the known version, NULL included.
 */
esp_err_t auth_tokens_restore(const void *blob, size_t len);

size_t auth_tokens_count(void);

/** The token at `i`, which is less than the count. */
const auth_token_t *auth_tokens_at(size_t i);

/** The token whose text has this SHA-256, or NULL. */
auth_token_t *auth_tokens_find(const uint8_t hash[AUTH_HASH_LEN]);

/** A new token, stored before it counts; it is the last of the table. Errors and `text` as auth_token_create(). */
esp_err_t auth_tokens_add(const auth_ops_t *ops, const char *name, auth_scope_t scope, char text[AUTH_TOKEN_LEN + 1]);

/**
 * Deletes one token, whose credential id is then `ended`. ESP_ERR_NOT_FOUND, with `ended` none, when there is none with
 * this id, NULL included. After any other error it is deleted too, see auth_token_delete().
 */
esp_err_t auth_tokens_remove(const auth_ops_t *ops, const char *id, auth_cred_id_t *ended);

/* ---- connections ---- */

/*
 * The open WebSockets and captures by socket, with the credential id that opened each. None: opened while the login was
 * off, without a valid credential or with a token whose scope does not allow the route.
 * None of these functions locks: they are called with core.c's mutex held.
 */

/** Connections remembered at once; the web server has 7 sockets. */
#define AUTH_CONNS_MAX 16

/** Forgets every connection. */
void auth_conns_reset(void);

/** Remembers a connection; the socket has no entry yet. False when there is no room. A plain request needs none. */
bool auth_conns_track(int fd, auth_conn_t conn, auth_cred_id_t cred);

/** Forgets what the socket was, one still to be closed included. */
void auth_conns_forget(int fd);

/** Ends the connections of one credential; none ends nothing. */
void auth_conns_end(auth_cred_id_t cred);

/** Ends every connection but those of the credentials in `keep`, where none keeps nothing. */
void auth_conns_end_except(const auth_cred_id_t *keep, size_t count);

/** Whether the credential has a connection that has not ended. */
bool auth_conns_has(auth_cred_id_t cred);

/** Whether the socket has a connection that has not ended. */
bool auth_conns_alive(int fd);

/** Up to `max` sockets of ended WebSockets, each given out once and then forgotten. */
size_t auth_conns_take_ended_websockets(int *fds, size_t max);

/** Puts back a socket that was given out: it is an ended WebSocket again. */
void auth_conns_return_ended_websocket(int fd);

/* ---- password-check throttle ---- */

/*
 * Only password checks are limited. An IP address is 16 bytes, IPv4 as IPv4-mapped IPv6; times are monotonic
 * milliseconds. None of these functions locks: the caller does.
 */

typedef struct {
    bool allowed;
    uint32_t retry_after_s; /**< when refused: seconds until a check may pass, rounded up */
} auth_throttle_t;

/** Whether a password from `ip` may be checked now. An allowed one counts towards the global limit. */
auth_throttle_t auth_throttle_begin(const uint8_t ip[16], uint64_t now_ms);

/** The result of a check that was allowed. */
void auth_throttle_end(const uint8_t ip[16], bool ok, uint64_t now_ms);

/** Instead of auth_throttle_end(), for a check that gave no result: the latest allowed one counts towards nothing. */
void auth_throttle_cancel(void);

/** Whether the Authorization header with this SHA-256 held the right password less than 60 s ago. */
bool auth_throttle_cached(const uint8_t header_hash[AUTH_HASH_LEN], uint64_t now_ms);

/** Remembers a header that held the right password. */
void auth_throttle_cache(const uint8_t header_hash[AUTH_HASH_LEN], uint64_t now_ms);

/** Forgets the remembered headers: the password changed. */
void auth_throttle_cache_clear(void);

/** For tests only: forgets everything, failures, counted checks and remembered headers. */
void auth_throttle_reset(void);

/* ---- state and decisions ---- */

/**
 * Loads the state from `ops`, which must stay valid. To be called before everything in auth.h but the scope functions,
 * and before what follows here.
 */
void auth_core_init(const auth_ops_t *ops);

/** A request as it arrived. A header that was not sent is NULL. */
typedef struct {
    const char *uri;
    int method; /**< httpd_req_t's */
    auth_conn_t conn;
    int fd;
    uint8_t ip[16]; /**< IPv4 as IPv4-mapped IPv6 */
    const char *authorization, *cookie, *origin, *host;
} auth_request_t;

typedef enum {
    AUTH_ALLOW,
    AUTH_UNAUTHORIZED, /**< no credential, or one that is not valid */
    AUTH_FORBIDDEN,    /**< a valid credential whose scope is not enough */
    AUTH_BAD_ORIGIN,   /**< from another site's page: a WebSocket, a write with a session cookie, or, login off, firmware */
    AUTH_BAD_HOST,     /**< login off: a change of login, tokens or firmware under a name that can be a web site's */
    AUTH_TOO_MANY,     /**< password checks are refused for now, or no room to remember a WebSocket or capture */
    AUTH_INTERNAL,     /**< the password could not be checked: an error of the board's */
} auth_verdict_t;

typedef struct {
    auth_verdict_t verdict;
    auth_scope_t have, need; /**< `have` is NONE without a valid credential, or when none was looked at */
    uint32_t retry_after_s;  /**< AUTH_TOO_MANY only, else 0 */
} auth_decision_t;

/**
 * Decides one request, and remembers an allowed WebSocket or capture with its credential. Whatever was known of the
 * socket before is forgotten. Can take as long as a password check.
 */
void auth_decide(const auth_request_t *rq, auth_decision_t *out);

/**
 * Whether the request carries a valid token or session, and its scope (NONE when not). Never checks a password, and
 * does not count as a use of the credential.
 */
bool auth_identify(const auth_request_t *rq, auth_scope_t *scope);

/** The first live session among the ids in a Cookie header. ESP_ERR_NOT_FOUND, and an empty `id`, when there is none. */
esp_err_t auth_find_session(const char *cookie, char id[AUTH_SESSION_ID_LEN + 1]);

/**
 * Up to `max` sockets of WebSockets whose credential ended, each given out once: the caller closes them, before their
 * numbers can be used again. Call it until it returns less than `max`.
 */
size_t auth_take_ended_websockets(int *fds, size_t max);

/**
 * Gives back a socket from auth_take_ended_websockets() that could not be closed yet, and is still open: the next call
 * gives it out again, unless auth_conn_closed() came first.
 */
void auth_return_ended_websocket(int fd);

#ifdef __cplusplus
}
#endif
