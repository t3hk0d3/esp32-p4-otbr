#include <string.h>
#include "unity.h"
#include "auth_priv.h"

/* The generator's output as a test wants it: the same bytes every time, unless a test changes them. */
static uint8_t s_fresh_byte;
static int s_fresh_calls;

static void fresh(void *buf, size_t len)
{
    s_fresh_calls++;
    memset(buf, s_fresh_byte, len);
}

static void start(uint8_t first)
{
    uint8_t seed[AUTH_SEED_LEN];

    for (size_t i = 0; i < sizeof(seed); i++) {
        seed[i] = (uint8_t)(first + i);
    }
    s_fresh_byte = 0;
    s_fresh_calls = 0;
    auth_random_reset();
    TEST_ASSERT_EQUAL(ESP_OK, auth_random_seed(seed));
}

/* ---- auth_random_seed ---- */

TEST_CASE("On a seed that repeats one word: ESP_ERR_INVALID_ARG, and no random bytes after it", "[auth]")
{
    uint8_t seed[AUTH_SEED_LEN];
    uint8_t out[16];

    start(1);
    memset(seed, 0, sizeof(seed));
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, auth_random_seed(seed));
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_STATE, auth_random_fill(out, sizeof(out), fresh));
    for (size_t i = 0; i < sizeof(seed); i++) {
        seed[i] = (uint8_t)(i % 4);
    }
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, auth_random_seed(seed));
}

/* ---- auth_random_fill ---- */

TEST_CASE("On no seed: ESP_ERR_INVALID_STATE, and the buffer is zero", "[auth]")
{
    static const uint8_t zero[40];
    uint8_t out[40];

    auth_random_reset();
    memset(out, 0xa5, sizeof(out));
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_STATE, auth_random_fill(out, sizeof(out), fresh));
    TEST_ASSERT_EQUAL_MEMORY(zero, out, sizeof(out));
}

TEST_CASE("On a generator that repeats itself: every 32 bytes are still others", "[auth]")
{
    uint8_t out[4][32];

    start(1);
    TEST_ASSERT_EQUAL(ESP_OK, auth_random_fill(out[0], 64, fresh));
    TEST_ASSERT_EQUAL(ESP_OK, auth_random_fill(out[2], 32, fresh));
    TEST_ASSERT_EQUAL(ESP_OK, auth_random_fill(out[3], 32, fresh));
    TEST_ASSERT_EQUAL(4, s_fresh_calls);
    for (int i = 0; i < 4; i++) {
        for (int j = 0; j < i; j++) {
            TEST_ASSERT_TRUE(memcmp(out[i], out[j], 32) != 0);
        }
    }
}

TEST_CASE("On a length that is no multiple of 32: fills exactly that many bytes", "[auth]")
{
    uint8_t out[48];

    start(1);
    memset(out, 0xa5, sizeof(out));
    TEST_ASSERT_EQUAL(ESP_OK, auth_random_fill(out, 45, fresh));
    TEST_ASSERT_EACH_EQUAL_HEX8(0xa5, out + 45, 3);
    TEST_ASSERT_EQUAL(2, s_fresh_calls);
}
