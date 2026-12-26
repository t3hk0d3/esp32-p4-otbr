// PBKDF2-HMAC-SHA256, the slow function between a password and its stored key: PSA's, or a faster one that gives the same.
#include <string.h>
#include "mbedtls/platform_util.h"
#include "psa/crypto.h"
#include "auth_priv.h"

static auth_pbkdf2_t s_pbkdf2 = auth_pbkdf2_psa; /* written at boot only, before the web server runs */

esp_err_t auth_pbkdf2_psa(const char *pw, size_t pw_len, uint32_t iterations, const uint8_t salt[AUTH_SALT_LEN],
                          uint8_t key[AUTH_KEY_LEN])
{
    psa_key_derivation_operation_t op = PSA_KEY_DERIVATION_OPERATION_INIT;
    psa_status_t status = psa_crypto_init(); // does nothing after the first time

    if (status == PSA_SUCCESS) {
        status = psa_key_derivation_setup(&op, PSA_ALG_PBKDF2_HMAC(PSA_ALG_SHA_256));
    }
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
    return status == PSA_SUCCESS ? ESP_OK : ESP_FAIL;
}

esp_err_t auth_pbkdf2(const char *pw, size_t pw_len, uint32_t iterations, const uint8_t salt[AUTH_SALT_LEN],
                      uint8_t key[AUTH_KEY_LEN])
{
    return s_pbkdf2(pw, pw_len, iterations, salt, key);
}

esp_err_t auth_pbkdf2_compare(auth_pbkdf2_t fast, size_t pw_len, uint32_t iterations)
{
    char pw[AUTH_PASSWORD_MAX];
    uint8_t salt[AUTH_SALT_LEN];
    uint8_t expected[AUTH_KEY_LEN];
    uint8_t got[AUTH_KEY_LEN] = {0};

    if (pw_len > sizeof(pw)) {
        return ESP_ERR_INVALID_SIZE;
    }
    for (size_t i = 0; i < pw_len; i++) {
        pw[i] = (char)('!' + (i * 7 + pw_len + iterations) % 90);
    }
    for (size_t i = 0; i < sizeof(salt); i++) {
        salt[i] = (uint8_t)(i * 37 + pw_len);
    }
    esp_err_t err = auth_pbkdf2_psa(pw, pw_len, iterations, salt, expected);

    if (err == ESP_OK) {
        err = fast(pw, pw_len, iterations, salt, got);
    }
    return err == ESP_OK && memcmp(expected, got, sizeof(got)) != 0 ? ESP_ERR_INVALID_RESPONSE : err;
}

esp_err_t auth_pbkdf2_use(auth_pbkdf2_t fast)
{
    // Few iterations, as PSA is slow, but both ends of the length. A function that is wrong here could lock the owner
    // out or, if it always gave the same, let anyone in.
    static const size_t LENGTHS[] = {AUTH_PASSWORD_MIN, AUTH_PASSWORD_MAX};

    s_pbkdf2 = auth_pbkdf2_psa;
    for (size_t i = 0; i < sizeof(LENGTHS) / sizeof(LENGTHS[0]); i++) {
        const esp_err_t err = auth_pbkdf2_compare(fast, LENGTHS[i], 3);

        if (err != ESP_OK) {
            return err;
        }
    }
    s_pbkdf2 = fast;
    return ESP_OK;
}
