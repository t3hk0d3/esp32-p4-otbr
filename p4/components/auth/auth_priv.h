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

/** Provisional until measured on the P4 (target: about 100 ms per check). */
#define AUTH_PBKDF2_ITERATIONS 10000
/** The most a stored record may ask for: one check at 0xFFFFFFFF would block the web server for hours. */
#define AUTH_PBKDF2_MAX_ITERATIONS 1000000

#define AUTH_PASSWORD_MIN 8
#define AUTH_PASSWORD_MAX 64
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

/** Whether `pw` is the record's password, by the record's iteration count. False when it cannot be checked. */
bool auth_password_verify(const auth_password_record_t *rec, const char *pw);

/** The stored form, the iteration count little-endian. */
void auth_record_encode(const auth_password_record_t *rec, uint8_t blob[AUTH_RECORD_BLOB_LEN]);

/**
 * ESP_ERR_INVALID_VERSION, `out` untouched, for a wrong length, an unknown version, or an iteration count of 0 or over
 * AUTH_PBKDF2_MAX_ITERATIONS.
 */
esp_err_t auth_record_decode(const uint8_t *blob, size_t len, auth_password_record_t *out);

/* ---- token secret ---- */

#define AUTH_HASH_LEN 32
#define AUTH_TOKEN_RANDOM_LEN 32
/** "otbr_" and 43 base64url characters. */
#define AUTH_TOKEN_LEN 48

/** The text of a new token and its hash, which is the SHA-256 of the text. ESP_FAIL, both zeroed, when it fails. */
esp_err_t auth_token_make(const uint8_t random[AUTH_TOKEN_RANDOM_LEN], char text[AUTH_TOKEN_LEN + 1],
                          uint8_t hash[AUTH_HASH_LEN]);

/** The hash of a token's text. ESP_ERR_INVALID_ARG, `hash` untouched, for a text that is no token. */
esp_err_t auth_token_parse(const char *text, uint8_t hash[AUTH_HASH_LEN]);

/** SHA-256 through PSA. ESP_FAIL when it fails. */
esp_err_t auth_sha256(const void *data, size_t len, uint8_t out[AUTH_HASH_LEN]);

/* ---- request headers ---- */

#define AUTH_SESSION_ID_LEN 32

typedef enum {
    AUTH_CRED_NONE,     /**< no header */
    AUTH_CRED_TOKEN,    /**< a well-formed token, not yet looked up */
    AUTH_CRED_PASSWORD, /**< a Basic password, not yet checked */
    AUTH_CRED_INVALID,  /**< a header that can never be right */
} auth_cred_kind_t;

typedef struct {
    auth_cred_kind_t kind;
    uint8_t token_hash[AUTH_HASH_LEN];    /**< AUTH_CRED_TOKEN only */
    char password[AUTH_PASSWORD_MAX + 1]; /**< AUTH_CRED_PASSWORD only; the caller wipes it after the check */
} auth_cred_t;

/** The credential of an Authorization header's value; NULL is no header. */
void auth_parse_authorization(const char *header, auth_cred_t *out);

/**
 * The session id in a Cookie header's value. ESP_ERR_NOT_FOUND, `id` untouched, when there is none or `header` is NULL.
 */
esp_err_t auth_parse_session_cookie(const char *header, char id[AUTH_SESSION_ID_LEN + 1]);

/** Whether a request with these Origin and Host values comes from the board's own pages; no Origin (NULL) does. */
bool auth_origin_matches(const char *origin, const char *host);

#ifdef __cplusplus
}
#endif
