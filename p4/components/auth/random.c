/*
 * The random bytes of tokens, session ids and salts. With no radio of its own, the P4 has no noise source for its
 * generator once the bootloader is done, and ESP-IDF calls what it then gives pseudo-random only. So a seed is taken at
 * boot while the noise source (the SAR ADC) runs, and every 32 bytes given out are the SHA-256 of that seed, a counter
 * and fresh generator output: unknown as long as either the seed or the output is, and never the same twice.
 */
#include <stdatomic.h>
#include <string.h>
#include "mbedtls/platform_util.h"
#include "auth_priv.h"

static uint8_t s_seed[AUTH_SEED_LEN];
static bool s_seeded; /* written once, before other tasks run */
static atomic_uint_least32_t s_counter;

void auth_random_reset(void)
{
    mbedtls_platform_zeroize(s_seed, sizeof(s_seed));
    s_seeded = false;
    atomic_store(&s_counter, 0);
}

esp_err_t auth_random_seed(const uint8_t seed[AUTH_SEED_LEN])
{
    // Not a test of randomness: only a source that does not run at all.
    if (memcmp(seed, seed + 4, AUTH_SEED_LEN - 4) == 0) {
        auth_random_reset();
        return ESP_ERR_INVALID_ARG;
    }
    memcpy(s_seed, seed, sizeof(s_seed));
    s_seeded = true;
    return ESP_OK;
}

esp_err_t auth_random_fill(void *buf, size_t len, void (*fresh)(void *buf, size_t len))
{
    uint8_t *out = buf;
    struct {
        uint8_t seed[AUTH_SEED_LEN];
        uint8_t fresh[AUTH_HASH_LEN];
        uint32_t counter;
    } in;
    uint8_t block[AUTH_HASH_LEN];
    esp_err_t err = s_seeded ? ESP_OK : ESP_ERR_INVALID_STATE;

    memcpy(in.seed, s_seed, sizeof(in.seed));
    for (size_t done = 0; err == ESP_OK && done < len;) {
        const size_t n = len - done < sizeof(block) ? len - done : sizeof(block);

        in.counter = atomic_fetch_add(&s_counter, 1);
        fresh(in.fresh, sizeof(in.fresh));
        err = auth_sha256(&in, sizeof(in), block);
        if (err == ESP_OK) {
            memcpy(out + done, block, n);
        }
        done += n;
    }
    if (err != ESP_OK) {
        mbedtls_platform_zeroize(buf, len);
    }
    mbedtls_platform_zeroize(&in, sizeof(in));
    mbedtls_platform_zeroize(block, sizeof(block));
    return err;
}
