/*
 * Credentials: the password record, the token secret and the request headers that carry them. The headers are raw
 * input from anyone on the network, and nothing here logs any of it.
 */
#include <ctype.h>
#include <string.h>
#include <strings.h>
#include "mbedtls/base64.h"
#include "mbedtls/constant_time.h"
#include "mbedtls/platform_util.h"
#include "psa/crypto.h"
#include "auth_priv.h"

#define TOKEN_PREFIX_LEN (sizeof(AUTH_TOKEN_PREFIX) - 1)
#define SESSION_COOKIE "otbr_session="
#define SESSION_COOKIE_LEN (sizeof(SESSION_COOKIE) - 1)
#define ORIGIN_SCHEME "http://"
#define ORIGIN_SCHEME_LEN (sizeof(ORIGIN_SCHEME) - 1)
/* The decoded "user:password" of a Basic header. The user name is ignored, but it takes room here. */
#define BASIC_MAX 256

/* ---- hashing ---- */

/* psa_crypto_init() does nothing after the first time, so every user of PSA here calls it. */
static bool psa_ready(void)
{
    return psa_crypto_init() == PSA_SUCCESS;
}

esp_err_t auth_sha256(const void *data, size_t len, uint8_t out[AUTH_HASH_LEN])
{
    size_t out_len = 0;

    if (!psa_ready() || psa_hash_compute(PSA_ALG_SHA_256, data, len, out, AUTH_HASH_LEN, &out_len) != PSA_SUCCESS) {
        return ESP_FAIL;
    }
    return ESP_OK;
}

/* ---- password record ---- */

static psa_status_t pbkdf2(const char *pw, size_t pw_len, uint32_t iterations, const uint8_t salt[AUTH_SALT_LEN],
                           uint8_t key[AUTH_KEY_LEN])
{
    psa_key_derivation_operation_t op = PSA_KEY_DERIVATION_OPERATION_INIT;
    psa_status_t status = psa_key_derivation_setup(&op, PSA_ALG_PBKDF2_HMAC(PSA_ALG_SHA_256));

    // PSA wants the cost, the salt and the password in this order.
    if (status == PSA_SUCCESS) {
        status = psa_key_derivation_input_integer(&op, PSA_KEY_DERIVATION_INPUT_COST, iterations);
    }
    if (status == PSA_SUCCESS) {
        status = psa_key_derivation_input_bytes(&op, PSA_KEY_DERIVATION_INPUT_SALT, salt, AUTH_SALT_LEN);
    }
    if (status == PSA_SUCCESS) {
        status = psa_key_derivation_input_bytes(&op, PSA_KEY_DERIVATION_INPUT_PASSWORD, (const uint8_t *)pw, pw_len);
    }
    if (status == PSA_SUCCESS) {
        status = psa_key_derivation_output_bytes(&op, key, AUTH_KEY_LEN);
    }
    psa_key_derivation_abort(&op);
    return status;
}

esp_err_t auth_password_derive(const char *pw, uint32_t iterations, const uint8_t salt[AUTH_SALT_LEN],
                               auth_password_record_t *out)
{
    const size_t len = strnlen(pw, AUTH_PASSWORD_MAX + 1);

    if (len < AUTH_PASSWORD_MIN || len > AUTH_PASSWORD_MAX) {
        return ESP_ERR_INVALID_SIZE;
    }
    out->version = AUTH_RECORD_VERSION;
    out->iterations = iterations;
    memcpy(out->salt, salt, AUTH_SALT_LEN);
    if (!psa_ready() || pbkdf2(pw, len, iterations, salt, out->key) != PSA_SUCCESS) {
        mbedtls_platform_zeroize(out, sizeof(*out));
        return ESP_FAIL;
    }
    return ESP_OK;
}

esp_err_t auth_password_verify(const auth_password_record_t *rec, const char *pw)
{
    auth_password_record_t given;

    const esp_err_t err = auth_password_derive(pw, rec->iterations, rec->salt, &given);

    if (err != ESP_OK) {
        // No password has that length. Anything else says nothing about this one.
        return err == ESP_ERR_INVALID_SIZE ? ESP_ERR_INVALID_RESPONSE : ESP_FAIL;
    }
    const bool match = mbedtls_ct_memcmp(given.key, rec->key, AUTH_KEY_LEN) == 0;
    mbedtls_platform_zeroize(&given, sizeof(given));
    return match ? ESP_OK : ESP_ERR_INVALID_RESPONSE;
}

void auth_record_encode(const auth_password_record_t *rec, uint8_t blob[AUTH_RECORD_BLOB_LEN])
{
    blob[0] = rec->version;
    for (int i = 0; i < 4; i++) {
        blob[1 + i] = (uint8_t)(rec->iterations >> (8 * i));
    }
    memcpy(blob + 5, rec->salt, AUTH_SALT_LEN);
    memcpy(blob + 5 + AUTH_SALT_LEN, rec->key, AUTH_KEY_LEN);
}

esp_err_t auth_record_decode(const uint8_t *blob, size_t len, auth_password_record_t *out)
{
    if (len != AUTH_RECORD_BLOB_LEN || blob[0] != AUTH_RECORD_VERSION) {
        return ESP_ERR_INVALID_VERSION;
    }
    uint32_t iterations = 0;

    for (int i = 0; i < 4; i++) {
        iterations |= (uint32_t)blob[1 + i] << (8 * i);
    }
    if (iterations == 0 || iterations > AUTH_PBKDF2_MAX_ITERATIONS) {
        return ESP_ERR_INVALID_VERSION;
    }
    out->version = blob[0];
    out->iterations = iterations;
    memcpy(out->salt, blob + 5, AUTH_SALT_LEN);
    memcpy(out->key, blob + 5 + AUTH_SALT_LEN, AUTH_KEY_LEN);
    return ESP_OK;
}

/* ---- token secret ---- */

static bool starts_like_token(const char *text)
{
    return strncmp(text, AUTH_TOKEN_PREFIX, TOKEN_PREFIX_LEN) == 0;
}

bool auth_password_valid(const char *password)
{
    const size_t len = password == NULL ? 0 : strnlen(password, AUTH_PASSWORD_MAX + 1);

    return len >= AUTH_PASSWORD_MIN && len <= AUTH_PASSWORD_MAX && !starts_like_token(password);
}

static bool is_base64url(char c)
{
    return isalnum((unsigned char)c) || c == '-' || c == '_';
}

esp_err_t auth_token_parse(const char *text, uint8_t hash[AUTH_HASH_LEN])
{
    if (text == NULL || strnlen(text, AUTH_TOKEN_LEN + 1) != AUTH_TOKEN_LEN ||
            memcmp(text, AUTH_TOKEN_PREFIX, TOKEN_PREFIX_LEN) != 0) {
        return ESP_ERR_INVALID_ARG;
    }
    for (size_t i = TOKEN_PREFIX_LEN; i < AUTH_TOKEN_LEN; i++) {
        if (!is_base64url(text[i])) {
            return ESP_ERR_INVALID_ARG;
        }
    }
    // The text is hashed, not the bytes it stands for, so a token has one spelling.
    return auth_sha256(text, AUTH_TOKEN_LEN, hash);
}

esp_err_t auth_token_make(const uint8_t random[AUTH_TOKEN_RANDOM_LEN], char text[AUTH_TOKEN_LEN + 1],
                          uint8_t hash[AUTH_HASH_LEN])
{
    // 32 bytes are 43 base64 characters, one '=' of padding and the NUL.
    unsigned char base64[45];
    size_t len = 0;

    if (mbedtls_base64_encode(base64, sizeof(base64), &len, random, AUTH_TOKEN_RANDOM_LEN) != 0) {
        mbedtls_platform_zeroize(base64, sizeof(base64));
        mbedtls_platform_zeroize(text, AUTH_TOKEN_LEN + 1);
        mbedtls_platform_zeroize(hash, AUTH_HASH_LEN);
        return ESP_FAIL;
    }
    memcpy(text, AUTH_TOKEN_PREFIX, TOKEN_PREFIX_LEN);
    for (size_t i = 0; i < AUTH_TOKEN_LEN - TOKEN_PREFIX_LEN; i++) {
        const char c = (char)base64[i];
        text[TOKEN_PREFIX_LEN + i] = c == '+' ? '-' : c == '/' ? '_' : c;
    }
    text[AUTH_TOKEN_LEN] = '\0';
    mbedtls_platform_zeroize(base64, sizeof(base64));

    const esp_err_t err = auth_token_parse(text, hash);
    if (err != ESP_OK) {
        // A secret that cannot be stored must not stay with the caller.
        mbedtls_platform_zeroize(text, AUTH_TOKEN_LEN + 1);
        mbedtls_platform_zeroize(hash, AUTH_HASH_LEN);
    }
    return err;
}

/* ---- Authorization ---- */

static bool is_blank(char c)
{
    return c == ' ' || c == '\t';
}

/* The length without trailing blanks. */
static size_t trimmed_len(const char *text, size_t len)
{
    while (len > 0 && is_blank(text[len - 1])) {
        len--;
    }
    return len;
}

/* Whether the header is of this scheme (any case, RFC 9110); `rest` is then what follows the spaces after it. */
static bool has_scheme(const char *header, const char *scheme, const char **rest)
{
    const size_t len = strlen(scheme);

    if (strncasecmp(header, scheme, len) != 0 || header[len] != ' ') {
        return false;
    }
    header += len;
    while (*header == ' ') {
        header++;
    }
    *rest = header;
    return true;
}

static void parse_bearer(const char *text, size_t len, auth_cred_t *out)
{
    char token[AUTH_TOKEN_LEN + 1];

    if (len != AUTH_TOKEN_LEN) {
        return;
    }
    memcpy(token, text, len);
    token[len] = '\0';
    if (auth_token_parse(token, out->token_hash) == ESP_OK) {
        out->kind = AUTH_CRED_TOKEN;
    }
    mbedtls_platform_zeroize(token, sizeof(token));
}

/* `decoded` is "user:password". */
static void parse_userpass(const uint8_t *decoded, size_t len, auth_cred_t *out)
{
    const uint8_t *colon = memchr(decoded, ':', len);

    if (colon == NULL) {
        return;
    }
    const uint8_t *password = colon + 1;
    const size_t password_len = len - (size_t)(password - decoded);

    if (password_len > AUTH_PASSWORD_MAX || memchr(password, '\0', password_len) != NULL) {
        return;
    }
    memcpy(out->password, password, password_len);
    out->password[password_len] = '\0';

    const esp_err_t err = auth_token_parse(out->password, out->token_hash);
    if (err == ESP_ERR_INVALID_ARG && !starts_like_token(out->password)) {
        out->kind = AUTH_CRED_PASSWORD;
        return;
    }
    // A token, one that could not be hashed, or a mistyped one, which is no guess at the password: none to keep.
    mbedtls_platform_zeroize(out->password, sizeof(out->password));
    if (err == ESP_OK) {
        out->kind = AUTH_CRED_TOKEN;
    }
}

static void parse_basic(const char *text, size_t len, auth_cred_t *out)
{
    uint8_t decoded[BASIC_MAX];
    size_t decoded_len = 0;

    // mbedtls_base64_decode() skips line ends and trailing spaces, which a header's credentials do not have.
    for (size_t i = 0; i < len; i++) {
        if (text[i] == ' ' || text[i] == '\r' || text[i] == '\n') {
            return;
        }
    }
    if (mbedtls_base64_decode(decoded, sizeof(decoded), &decoded_len, (const unsigned char *)text, len) == 0) {
        parse_userpass(decoded, decoded_len, out);
    }
    mbedtls_platform_zeroize(decoded, sizeof(decoded));
}

void auth_parse_authorization(const char *header, auth_cred_t *out)
{
    const char *rest = NULL;

    memset(out, 0, sizeof(*out));
    if (header == NULL) {
        out->kind = AUTH_CRED_NONE;
        return;
    }
    out->kind = AUTH_CRED_INVALID;
    if (has_scheme(header, "Bearer", &rest)) {
        parse_bearer(rest, trimmed_len(rest, strlen(rest)), out);
    } else if (has_scheme(header, "Basic", &rest)) {
        parse_basic(rest, trimmed_len(rest, strlen(rest)), out);
    }
}

/* ---- Cookie, Origin, Host ---- */

static bool is_session_id(const char *text, size_t len)
{
    if (len != AUTH_SESSION_ID_LEN) {
        return false;
    }
    for (size_t i = 0; i < len; i++) {
        if (!isxdigit((unsigned char)text[i])) {
            return false;
        }
    }
    return true;
}

esp_err_t auth_parse_session_cookie(const char *header, size_t n, char id[AUTH_SESSION_ID_LEN + 1])
{
    // "name=value; name=value"
    while (header != NULL && *header != '\0') {
        while (*header == ';' || is_blank(*header)) {
            header++;
        }
        const size_t len = strcspn(header, ";");

        if (len >= SESSION_COOKIE_LEN && memcmp(header, SESSION_COOKIE, SESSION_COOKIE_LEN) == 0) {
            const char *value = header + SESSION_COOKIE_LEN;

            if (is_session_id(value, trimmed_len(value, len - SESSION_COOKIE_LEN)) && n-- == 0) {
                memcpy(id, value, AUTH_SESSION_ID_LEN);
                id[AUTH_SESSION_ID_LEN] = '\0';
                return ESP_OK;
            }
        }
        header += len;
    }
    return ESP_ERR_NOT_FOUND;
}

bool auth_origin_matches(const char *origin, const char *host)
{
    if (origin == NULL) {
        return true;
    }
    // The board serves plain HTTP only, so an https origin is another site.
    return host != NULL && host[0] != '\0' && strncasecmp(origin, ORIGIN_SCHEME, ORIGIN_SCHEME_LEN) == 0 &&
           strcasecmp(origin + ORIGIN_SCHEME_LEN, host) == 0;
}

static bool is_ipv4(const char *text, size_t len)
{
    int parts = 0;

    for (size_t i = 0; i < len; parts++) {
        size_t digits = 0;
        int value = 0;

        while (i < len && isdigit((unsigned char)text[i]) && digits < 4) {
            value = value * 10 + (text[i++] - '0');
            digits++;
        }
        if (digits == 0 || digits > 3 || value > 255) {
            return false;
        }
        if (i < len && (text[i++] != '.' || i == len)) {
            return false;
        }
    }
    return parts == 4;
}

/* Whether the name is a label, then `suffix` (with its dot). */
static bool has_suffix(const char *name, size_t len, const char *suffix)
{
    const size_t n = strlen(suffix);

    return len > n && strncasecmp(name + len - n, suffix, n) == 0;
}

/* ":80", or nothing. */
static bool is_port(const char *text)
{
    return *text == '\0' || (*text == ':' && text[1 + strspn(text + 1, "0123456789")] == '\0');
}

bool auth_host_is_local(const char *host)
{
    static const char *const SUFFIXES[] = {".local", ".lan", ".home.arpa", ".internal"};

    if (host == NULL) {
        return true;
    }
    if (host[0] == '[') { // an IPv6 address, which no name can look like
        const size_t len = strspn(host + 1, "0123456789abcdefABCDEF:.");

        return len > 0 && host[1 + len] == ']' && is_port(host + 1 + len + 1);
    }
    size_t len = strcspn(host, ":");

    if (!is_port(host + len)) {
        return false;
    }
    if (len > 0 && host[len - 1] == '.') {
        len--;
    }
    for (size_t i = 0; i < len; i++) {
        if (!isalnum((unsigned char)host[i]) && host[i] != '-' && host[i] != '_' && host[i] != '.') {
            return false;
        }
    }
    if (len == 0 || is_ipv4(host, len) || memchr(host, '.', len) == NULL) {
        return len > 0;
    }
    for (size_t i = 0; i < sizeof(SUFFIXES) / sizeof(SUFFIXES[0]); i++) {
        if (has_suffix(host, len, SUFFIXES[i])) {
            return true;
        }
    }
    return false;
}
