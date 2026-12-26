/*
 * The stored blobs in NVS, namespace "auth".
 *
 * NVS reports a blob that fails its CRC as not found, which for the password would mean that the login is off. So the
 * key "on" is kept next to it: written after the password and erased before it. With "on" but no password, the password
 * was damaged. A password without "on" is a power cut between the two writes, or a mark that could not be written: it
 * counts, and the mark is written when it is loaded.
 *
 * A blob starts with its version, and an unknown version counts as damaged: a board that went back to an older release
 * would lock its owner out. So a new version goes under a new key, and the old key is still written for one release.
 */
#include <stdlib.h>
#include <string.h>
#include "esp_check.h"
#include "esp_log.h"
#include "mbedtls/platform_util.h"
#include "nvs.h"
#include "auth_priv.h"

static const char *TAG = "auth";

#define NVS_NAMESPACE "auth"
#define KEY_ON "on"

static const char *const KEYS[] = {
    [AUTH_BLOB_PASSWORD] = "pw",
    [AUTH_BLOB_TOKENS] = "tokens",
    [AUTH_BLOB_SESSIONS] = "sessions",
};

/* A password that was not found: whether there should be one. */
static esp_err_t missing_password(nvs_handle_t nvs)
{
    uint8_t on;
    const esp_err_t err = nvs_get_u8(nvs, KEY_ON, &on);

    return err == ESP_OK ? ESP_ERR_INVALID_CRC : err;
}

static esp_err_t write_mark(nvs_handle_t nvs)
{
    const esp_err_t err = nvs_set_u8(nvs, KEY_ON, 1);

    return err == ESP_OK ? nvs_commit(nvs) : err;
}

/* After a password was loaded. */
static void repair_mark(void)
{
    nvs_handle_t nvs;
    uint8_t on;

    if (nvs_open(NVS_NAMESPACE, NVS_READWRITE, &nvs) != ESP_OK) {
        return;
    }
    if (nvs_get_u8(nvs, KEY_ON, &on) == ESP_ERR_NVS_NOT_FOUND) {
        const esp_err_t err = write_mark(nvs);

        ESP_LOGW(TAG, "the password was stored without its mark; writing it: %s", esp_err_to_name(err));
    }
    nvs_close(nvs);
}

/*
 * After ESP_ERR_NVS_REMOVE_FAILED: the new value is written, the old one could not be removed. NVS promises that the new
 * one counts from the next start on. Until then a read gives the new one, or nothing when the flash page was given up.
 * Only a read that gives something else says that the write did not count.
 */
static bool stored_after_all(nvs_handle_t nvs, const char *key, const void *buf, size_t len)
{
    uint8_t *stored = malloc(len);
    size_t stored_len = len;

    if (stored == NULL) {
        return false;
    }
    const esp_err_t err = nvs_get_blob(nvs, key, stored, &stored_len);
    const bool other = err == ESP_ERR_NVS_INVALID_LENGTH ||
                       (err == ESP_OK && (stored_len != len || memcmp(stored, buf, len) != 0));

    mbedtls_platform_zeroize(stored, len);
    free(stored);
    return !other;
}

esp_err_t auth_nvs_load(auth_blob_t which, void *buf, size_t *len)
{
    nvs_handle_t nvs;
    esp_err_t err = nvs_open(NVS_NAMESPACE, NVS_READONLY, &nvs);

    if (err != ESP_OK && err != ESP_ERR_NVS_NOT_FOUND) {
        ESP_LOGE(TAG, "%s: the storage cannot be opened: %s", KEYS[which], esp_err_to_name(err));
        return ESP_ERR_INVALID_STATE;
    }
    if (err == ESP_OK) {
        err = nvs_get_blob(nvs, KEYS[which], buf, len);
        if (err == ESP_ERR_NVS_NOT_FOUND && which == AUTH_BLOB_PASSWORD) {
            err = missing_password(nvs);
        }
        nvs_close(nvs);
    }
    if (err == ESP_OK && which == AUTH_BLOB_PASSWORD) {
        repair_mark();
    }
    return err == ESP_ERR_NVS_NOT_FOUND ? ESP_ERR_NOT_FOUND : err;
}

esp_err_t auth_nvs_save(auth_blob_t which, const void *buf, size_t len)
{
    nvs_handle_t nvs;

    ESP_RETURN_ON_ERROR(nvs_open(NVS_NAMESPACE, NVS_READWRITE, &nvs), TAG, "nvs_open");
    esp_err_t err = nvs_set_blob(nvs, KEYS[which], buf, len);

    if (err == ESP_OK) {
        err = nvs_commit(nvs);
    }
    if (err == ESP_ERR_NVS_REMOVE_FAILED && stored_after_all(nvs, KEYS[which], buf, len)) {
        ESP_LOGW(TAG, "%s: stored, but the old value could not be removed", KEYS[which]);
        err = ESP_OK;
    }
    if (err == ESP_OK && which == AUTH_BLOB_PASSWORD) {
        const esp_err_t on_err = write_mark(nvs);

        if (on_err != ESP_OK) {
            // No error for the caller: the password is stored, so the login is on after a restart too.
            ESP_LOGW(TAG, "the password is stored without its mark (%s): if it is damaged later, the login is off",
                     esp_err_to_name(on_err));
        }
    }
    nvs_close(nvs);
    return err;
}

static esp_err_t erase_key(nvs_handle_t nvs, const char *key)
{
    const esp_err_t err = nvs_erase_key(nvs, key);

    if (err == ESP_ERR_NVS_NOT_FOUND) {
        return ESP_OK;
    }
    return err == ESP_OK ? nvs_commit(nvs) : err;
}

esp_err_t auth_nvs_erase(auth_blob_t which)
{
    nvs_handle_t nvs;

    ESP_RETURN_ON_ERROR(nvs_open(NVS_NAMESPACE, NVS_READWRITE, &nvs), TAG, "nvs_open");
    esp_err_t err = which == AUTH_BLOB_PASSWORD ? erase_key(nvs, KEY_ON) : ESP_OK;

    if (err == ESP_OK) {
        err = erase_key(nvs, KEYS[which]);
    }
    nvs_close(nvs);
    return err;
}
