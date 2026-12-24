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

TEST_CASE("On another seed and the same generator output: other bytes", "[auth]")
{
    uint8_t a[32], b[32];

    start(1);
    TEST_ASSERT_EQUAL(ESP_OK, auth_random_fill(a, sizeof(a), fresh));
    start(2);
    TEST_ASSERT_EQUAL(ESP_OK, auth_random_fill(b, sizeof(b), fresh));
    TEST_ASSERT_TRUE(memcmp(a, b, sizeof(a)) != 0);
}

TEST_CASE("On other generator output and the same seed: other bytes", "[auth]")
{
    uint8_t a[32], b[32];

    start(1);
    TEST_ASSERT_EQUAL(ESP_OK, auth_random_fill(a, sizeof(a), fresh));
    start(1);
    s_fresh_byte = 1;
    TEST_ASSERT_EQUAL(ESP_OK, auth_random_fill(b, sizeof(b), fresh));
    TEST_ASSERT_TRUE(memcmp(a, b, sizeof(a)) != 0);
}

TEST_CASE("On a known seed and output: SHA-256 of the seed, the output and the counter, from 0", "[auth]")
{
    // Python: sha256(bytes(range(1, 65)) + b"\xab" * 32 + n.to_bytes(4, "little")) for n = 0, then the start of n = 1.
    static const uint8_t expected[40] = {
        0xcb, 0xd6, 0x41, 0x3c, 0x4c, 0x81, 0x1a, 0xf9, 0xbf, 0x51, 0xbe, 0xb3, 0xae, 0xd2, 0x71, 0x00,
        0x6b, 0x5e, 0x35, 0xa9, 0x8b, 0x7f, 0x7c, 0x1d, 0x02, 0x72, 0x4d, 0x10, 0xe7, 0x55, 0x6c, 0xe7,
        0xf2, 0x6b, 0x82, 0xe0, 0x84, 0x9e, 0xaa, 0xf7,
    };
    uint8_t out[40];

    start(1);
    s_fresh_byte = 0xab;
    TEST_ASSERT_EQUAL(ESP_OK, auth_random_fill(out, sizeof(out), fresh));
    TEST_ASSERT_EQUAL_MEMORY(expected, out, sizeof(out));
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
