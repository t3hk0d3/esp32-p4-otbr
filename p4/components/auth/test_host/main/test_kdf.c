#include <string.h>
#include "unity.h"
#include "auth_priv.h"

/* The board's fast PBKDF2 needs its SHA engine, so here others stand in for it; `auth kdf` checks it on the board. */

static int s_calls;

static esp_err_t right(const char *pw, size_t pw_len, uint32_t iterations, const uint8_t salt[AUTH_SALT_LEN],
                       uint8_t key[AUTH_KEY_LEN])
{
    s_calls++;
    return auth_pbkdf2_psa(pw, pw_len, iterations, salt, key);
}

/* Wrong for a password that fills the HMAC block only. */
static esp_err_t wrong_at_64(const char *pw, size_t pw_len, uint32_t iterations, const uint8_t salt[AUTH_SALT_LEN],
                             uint8_t key[AUTH_KEY_LEN])
{
    const esp_err_t err = right(pw, pw_len, iterations, salt, key);

    key[31] ^= pw_len == 64;
    return err;
}

static esp_err_t constant(const char *pw, size_t pw_len, uint32_t iterations, const uint8_t salt[AUTH_SALT_LEN],
                          uint8_t key[AUTH_KEY_LEN])
{
    s_calls++;
    memset(key, 0, AUTH_KEY_LEN);
    return ESP_OK;
}

static esp_err_t failing(const char *pw, size_t pw_len, uint32_t iterations, const uint8_t salt[AUTH_SALT_LEN],
                         uint8_t key[AUTH_KEY_LEN])
{
    s_calls++;
    return ESP_ERR_NO_MEM;
}

/* The key of "password" with a zero salt, by the function in use. */
static void derive(uint8_t key[AUTH_KEY_LEN])
{
    static const uint8_t salt[AUTH_SALT_LEN];

    s_calls = 0;
    TEST_ASSERT_EQUAL(ESP_OK, auth_pbkdf2("password", 8, 10, salt, key));
}

/* ---- auth_pbkdf2_use ---- */

TEST_CASE("On a function that gives PSA's keys: it is used from then on", "[auth]")
{
    uint8_t psa[AUTH_KEY_LEN];
    uint8_t fast[AUTH_KEY_LEN];

    derive(psa);
    TEST_ASSERT_EQUAL(0, s_calls);
    TEST_ASSERT_EQUAL(ESP_OK, auth_pbkdf2_use(right));
    derive(fast);
    TEST_ASSERT_EQUAL(1, s_calls);
    TEST_ASSERT_EQUAL_MEMORY(psa, fast, sizeof(psa));
    TEST_ASSERT_EQUAL(ESP_OK, auth_pbkdf2_use(auth_pbkdf2_psa));
}

TEST_CASE("On a function that is wrong or fails: the error, and PSA is used", "[auth]")
{
    uint8_t key[AUTH_KEY_LEN];

    TEST_ASSERT_EQUAL(ESP_OK, auth_pbkdf2_use(right));
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_RESPONSE, auth_pbkdf2_use(wrong_at_64));
    derive(key);
    TEST_ASSERT_EQUAL(0, s_calls);
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_RESPONSE, auth_pbkdf2_use(constant));
    TEST_ASSERT_EQUAL(ESP_ERR_NO_MEM, auth_pbkdf2_use(failing));
    derive(key);
    TEST_ASSERT_EQUAL(0, s_calls);
}

/* ---- auth_pbkdf2_compare ---- */

TEST_CASE("On a length or count: compares with PSA for that one; over 64 bytes ESP_ERR_INVALID_SIZE", "[auth]")
{
    TEST_ASSERT_EQUAL(ESP_OK, auth_pbkdf2_compare(right, 1, 1));
    TEST_ASSERT_EQUAL(ESP_OK, auth_pbkdf2_compare(wrong_at_64, 63, 2));
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_RESPONSE, auth_pbkdf2_compare(wrong_at_64, 64, 2));
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_SIZE, auth_pbkdf2_compare(right, 65, 1));
}
