/*
 * PBKDF2-HMAC-SHA256 on the SHA engine, for the chip only. PSA sets the engine up anew for each hash: about 90 us per
 * iteration on the P4. Here the states after HMAC's two key blocks are kept, so an iteration is two blocks: about 7 us.
 *
 * The engine takes and gives a hash's words as they lie in memory, so nothing here swaps bytes.
 */
#include <string.h>
#include "mbedtls/platform_util.h"
#include "sha/sha_core.h"
#include "auth_priv.h"

#define BLOCK_LEN 64
/* The engine is shared with TLS, and is given back after this many iterations. Nothing says that another task gets it
 * then: it may wait for the whole check, about 65 ms. */
#define ITERATIONS_PER_TURN 256

_Static_assert(AUTH_PASSWORD_MAX <= BLOCK_LEN, "HMAC hashes a longer key first, which is not done here");
_Static_assert(AUTH_KEY_LEN == 32, "one PBKDF2 block");

/* All that comes from the password, in one place to wipe it. */
typedef struct {
    uint32_t inner[8], outer[8]; /* the state after HMAC's key block */
    uint32_t u[8], key[8];
    union {
        uint8_t bytes[BLOCK_LEN];
        uint32_t words[BLOCK_LEN / 4];
    } block;
} work_t;

static void engine_take(void)
{
    esp_sha_acquire_hardware();
    esp_sha_set_mode(SHA2_256); // another user may have left another one
}

/* The hash's state after its first block, the key XOR `pad`. */
static void start_state(work_t *w, const char *pw, size_t pw_len, uint8_t pad, uint32_t state[8])
{
    memset(w->block.bytes, pad, BLOCK_LEN);
    for (size_t i = 0; i < pw_len; i++) {
        w->block.bytes[i] ^= (uint8_t)pw[i];
    }
    esp_sha_block(SHA2_256, w->block.words, true);
    esp_sha_read_digest_state(SHA2_256, state);
}

/* Makes w->block the last one of a hash: `len` bytes of it are data, after a key block. */
static void pad_block(work_t *w, size_t len)
{
    const size_t bits = (BLOCK_LEN + len) * 8;

    memset(w->block.bytes + len, 0, BLOCK_LEN - len);
    w->block.bytes[len] = 0x80;
    w->block.bytes[BLOCK_LEN - 2] = (uint8_t)(bits >> 8);
    w->block.bytes[BLOCK_LEN - 1] = (uint8_t)bits;
}

static void hash_block(work_t *w, const uint32_t state[8], uint32_t out[8])
{
    esp_sha_write_digest_state(SHA2_256, (void *)state);
    esp_sha_block(SHA2_256, w->block.words, false);
    esp_sha_read_digest_state(SHA2_256, out);
}

/* w->u = the hash of w->u after a key block. The rest of w->block is that hash's padding already. */
static void hash_u(work_t *w, const uint32_t state[8])
{
    memcpy(w->block.words, w->u, sizeof(w->u));
    hash_block(w, state, w->u);
}

esp_err_t auth_pbkdf2_engine(const char *pw, size_t pw_len, uint32_t iterations, const uint8_t salt[AUTH_SALT_LEN],
                             uint8_t key[AUTH_KEY_LEN])
{
    static const uint8_t FIRST_BLOCK[4] = {0, 0, 0, 1};
    work_t w;

    if (pw_len < 1 || pw_len > AUTH_PASSWORD_MAX || iterations < 1) {
        return ESP_ERR_INVALID_SIZE;
    }
    engine_take();
    start_state(&w, pw, pw_len, 0x36, w.inner);
    start_state(&w, pw, pw_len, 0x5c, w.outer);
    memcpy(w.block.bytes, salt, AUTH_SALT_LEN);
    memcpy(w.block.bytes + AUTH_SALT_LEN, FIRST_BLOCK, sizeof(FIRST_BLOCK));
    pad_block(&w, AUTH_SALT_LEN + sizeof(FIRST_BLOCK));
    hash_block(&w, w.inner, w.u);
    pad_block(&w, sizeof(w.u)); // for every hash from here on
    hash_u(&w, w.outer);
    memcpy(w.key, w.u, sizeof(w.key));
    for (uint32_t i = 1; i < iterations; i++) {
        if (i % ITERATIONS_PER_TURN == 0) {
            esp_sha_release_hardware(); // nothing of ours is in it: every block starts with a state from RAM
            engine_take();
        }
        hash_u(&w, w.inner);
        hash_u(&w, w.outer);
        for (size_t j = 0; j < sizeof(w.key) / sizeof(w.key[0]); j++) {
            w.key[j] ^= w.u[j];
        }
    }
    // The engine keeps the last state: overwrite it too.
    memset(w.block.bytes, 0, BLOCK_LEN);
    esp_sha_block(SHA2_256, w.block.words, true);
    esp_sha_release_hardware();
    memcpy(key, w.key, AUTH_KEY_LEN);
    mbedtls_platform_zeroize(&w, sizeof(w));
    return ESP_OK;
}
