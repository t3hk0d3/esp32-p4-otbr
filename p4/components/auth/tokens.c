/*
 * The API tokens, and their stored form: a version byte, a count, then per token its id, scope, creation time (8 bytes
 * little-endian, -1 for not known), name (padded with NUL) and the SHA-256 of its text, oldest first. NVS is written
 * when a token is made or deleted, never for its use.
 */
#include <inttypes.h>
#include <stdio.h>
#include <string.h>
#include "mbedtls/constant_time.h"
#include "mbedtls/platform_util.h"
#include "auth_priv.h"

#define BLOB_VERSION 1
#define BLOB_HEADER_LEN 2
#define BLOB_ENTRY_LEN (AUTH_TOKEN_ID_LEN + 1 + 8 + AUTH_TOKEN_NAME_MAX + AUTH_HASH_LEN)

_Static_assert(AUTH_TOKENS_BLOB_MAX == BLOB_HEADER_LEN + AUTH_TOKENS_MAX * BLOB_ENTRY_LEN, "token blob size");
_Static_assert(AUTH_SCOPE_READ == 1 && AUTH_SCOPE_THREAD == 2 && AUTH_SCOPE_ZIGBEE == 3 && AUTH_SCOPE_ADMIN == 4,
               "scopes are stored by number: a change needs another BLOB_VERSION");

typedef struct {
    size_t count;
    auth_token_t entry[AUTH_TOKENS_MAX]; /* oldest first */
} table_t;

static table_t s_table;

/*
 * The bytes of the character at `text`, 0 when it is none that a name may have: bad UTF-8 (overlong, a surrogate, over
 * U+10FFFF) or a control character. A name is shown on the serial console too, where those do things, the C1 ones
 * (U+0080 to U+009F) as well. The NUL at the end stops it.
 */
static size_t char_len(const char *text)
{
    const uint8_t *p = (const uint8_t *)text;
    size_t len = 0;

    if (p[0] < 0x80) {
        return p[0] < 0x20 || p[0] == 0x7f ? 0 : 1;
    }
    if (p[0] >= 0xc2 && p[0] < 0xe0) {
        len = 2;
    } else if (p[0] >= 0xe0 && p[0] < 0xf0) {
        len = 3;
    } else if (p[0] >= 0xf0 && p[0] < 0xf5) {
        len = 4;
    }
    for (size_t i = 1; i < len; i++) {
        if ((p[i] & 0xc0) != 0x80) {
            return 0;
        }
    }
    const bool c1 = p[0] == 0xc2 && p[1] < 0xa0;
    const bool overlong = (p[0] == 0xe0 && p[1] < 0xa0) || (p[0] == 0xf0 && p[1] < 0x90);
    const bool surrogate = p[0] == 0xed && p[1] >= 0xa0;
    const bool too_high = p[0] == 0xf4 && p[1] >= 0x90;

    return c1 || overlong || surrogate || too_high ? 0 : len;
}

bool auth_token_name_valid(const char *name)
{
    const size_t len = name == NULL ? 0 : strnlen(name, AUTH_TOKEN_NAME_MAX + 1);

    if (len < 1 || len > AUTH_TOKEN_NAME_MAX) {
        return false;
    }
    while (*name != '\0') {
        const size_t n = char_len(name);

        if (n == 0) {
            return false;
        }
        name += n;
    }
    return true;
}

void auth_token_name_printable(const char *name, char out[AUTH_TOKEN_NAME_MAX + 1])
{
    size_t at = 0;

    while (at < AUTH_TOKEN_NAME_MAX && name[at] != '\0') {
        const size_t n = char_len(name + at);

        if (n == 0 || at + n > AUTH_TOKEN_NAME_MAX) {
            out[at++] = '?';
        } else {
            memcpy(out + at, name + at, n);
            at += n;
        }
    }
    out[at] = '\0';
}

/* What the first builds accepted: such a name must not cost the whole table. */
static bool stored_name_valid(const char *name)
{
    size_t len = 0;

    for (; name[len] != '\0'; len++) {
        if ((unsigned char)name[len] < 0x20 || name[len] == 0x7f) {
            return false;
        }
    }
    return len >= 1;
}

static bool is_token_scope(int scope)
{
    return scope >= AUTH_SCOPE_READ && scope <= AUTH_SCOPE_ADMIN;
}

/* The stored form of the table, and its length. */
static size_t encode(const table_t *table, uint8_t blob[AUTH_TOKENS_BLOB_MAX])
{
    uint8_t *p = blob + BLOB_HEADER_LEN;

    memset(blob, 0, AUTH_TOKENS_BLOB_MAX); // the zeros pad the names
    blob[0] = BLOB_VERSION;
    blob[1] = (uint8_t)table->count;
    for (size_t i = 0; i < table->count; i++) {
        const auth_token_t *t = &table->entry[i];

        memcpy(p, t->id, AUTH_TOKEN_ID_LEN);
        p += AUTH_TOKEN_ID_LEN;
        *p++ = (uint8_t)t->scope;
        for (int b = 0; b < 8; b++) {
            *p++ = (uint8_t)((uint64_t)t->created_s >> (8 * b));
        }
        memcpy(p, t->name, strlen(t->name));
        p += AUTH_TOKEN_NAME_MAX;
        memcpy(p, t->hash, AUTH_HASH_LEN);
        p += AUTH_HASH_LEN;
    }
    return (size_t)(p - blob);
}

static esp_err_t save(const auth_ops_t *ops, const table_t *table)
{
    uint8_t blob[AUTH_TOKENS_BLOB_MAX];
    const size_t len = encode(table, blob);

    return ops->save(AUTH_BLOB_TOKENS, blob, len);
}

/* One token of the blob; false for what save() never writes. */
static bool decode_token(const uint8_t *p, auth_token_t *out)
{
    uint64_t created = 0;

    memset(out, 0, sizeof(*out));
    memcpy(out->id, p, AUTH_TOKEN_ID_LEN);
    p += AUTH_TOKEN_ID_LEN;
    out->scope = (auth_scope_t) * p;
    if (strspn(out->id, "0123456789abcdef") != AUTH_TOKEN_ID_LEN || !is_token_scope(*p++)) {
        return false;
    }
    for (int b = 0; b < 8; b++) {
        created |= (uint64_t) * p++ << (8 * b);
    }
    out->created_s = (int64_t)created;
    memcpy(out->name, p, AUTH_TOKEN_NAME_MAX);
    p += AUTH_TOKEN_NAME_MAX;
    if (out->created_s < -1 || !stored_name_valid(out->name)) {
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

esp_err_t auth_tokens_restore(const void *blob, size_t len)
{
    const uint8_t *p = blob;

    s_table.count = 0;
    if (p == NULL || len < BLOB_HEADER_LEN || p[0] != BLOB_VERSION || p[1] > AUTH_TOKENS_MAX ||
            len != BLOB_HEADER_LEN + (size_t)p[1] * BLOB_ENTRY_LEN) {
        return ESP_ERR_INVALID_VERSION;
    }
    for (size_t i = 0; i < p[1]; i++) {
        if (!decode_token(p + BLOB_HEADER_LEN + i * BLOB_ENTRY_LEN, &s_table.entry[i])) {
            return ESP_ERR_INVALID_VERSION;
        }
    }
    s_table.count = p[1];
    return ESP_OK;
}

size_t auth_tokens_count(void)
{
    return s_table.count;
}

const auth_token_t *auth_tokens_at(size_t i)
{
    return &s_table.entry[i];
}

auth_token_t *auth_tokens_find(const uint8_t hash[AUTH_HASH_LEN])
{
    auth_token_t *found = NULL;

    // Every entry is compared, whichever matches.
    for (size_t i = 0; i < s_table.count; i++) {
        if (mbedtls_ct_memcmp(hash, s_table.entry[i].hash, AUTH_HASH_LEN) == 0) {
            found = &s_table.entry[i];
        }
    }
    return found;
}

/* The index of the token with this id, or the count when there is none. */
static size_t index_of(const char *id)
{
    size_t i = 0;

    while (i < s_table.count && strcmp(s_table.entry[i].id, id) != 0) {
        i++;
    }
    return i;
}

esp_err_t auth_tokens_add(const auth_ops_t *ops, const char *name, auth_scope_t scope, char text[AUTH_TOKEN_LEN + 1])
{
    uint8_t random[AUTH_TOKEN_RANDOM_LEN];
    uint32_t id;
    table_t next = s_table;

    text[0] = '\0';
    if (!auth_token_name_valid(name) || !is_token_scope(scope)) {
        return ESP_ERR_INVALID_ARG;
    }
    if (next.count == AUTH_TOKENS_MAX) {
        return ESP_ERR_NO_MEM;
    }
    auth_token_t *t = &next.entry[next.count];

    memset(t, 0, sizeof(*t));
    do {
        if (ops->random(&id, sizeof(id)) != ESP_OK) {
            return ESP_ERR_NOT_FINISHED;
        }
        snprintf(t->id, sizeof(t->id), "%08" PRIx32, id);
    } while (index_of(t->id) < s_table.count);
    memcpy(t->name, name, strlen(name));
    t->scope = scope;
    t->created_s = ops->wall_s();
    t->cred = auth_cred_id_new();
    if (ops->random(random, sizeof(random)) != ESP_OK) {
        return ESP_ERR_NOT_FINISHED;
    }
    esp_err_t err = auth_token_make(random, text, t->hash);
    mbedtls_platform_zeroize(random, sizeof(random));

    next.count++;
    if (err == ESP_OK) {
        // Without auth_store_replace(): on a full NVS that could cost the tokens that are in use.
        err = save(ops, &next);
        if (err == ESP_ERR_NO_MEM) {
            err = ESP_FAIL; // from this function that code says the table is full
        }
    }
    if (err != ESP_OK) {
        mbedtls_platform_zeroize(text, AUTH_TOKEN_LEN + 1);
        return err;
    }
    s_table = next;
    return ESP_OK;
}

esp_err_t auth_tokens_remove(const auth_ops_t *ops, const char *id, auth_cred_id_t *ended)
{
    *ended = AUTH_CRED_ID_NONE;
    if (id == NULL) {
        return ESP_ERR_NOT_FOUND;
    }
    const size_t at = index_of(id);

    if (at == s_table.count) {
        return ESP_ERR_NOT_FOUND;
    }
    // Whatever NVS says: a token somebody deletes may be in the wrong hands.
    *ended = s_table.entry[at].cred;
    s_table.count--;
    memmove(&s_table.entry[at], &s_table.entry[at + 1], (s_table.count - at) * sizeof(s_table.entry[0]));
    uint8_t blob[AUTH_TOKENS_BLOB_MAX];
    const size_t len = encode(&s_table, blob);

    return auth_store_replace(ops, AUTH_BLOB_TOKENS, blob, len, s_table.count == 0);
}
