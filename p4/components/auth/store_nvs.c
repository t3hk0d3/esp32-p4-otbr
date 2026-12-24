/*
 * The stored blobs in NVS, namespace "auth".
 *
 * NVS reports a blob that fails its CRC as not found, which for the password would mean that the login is off. So the
 * key "on" is kept next to it: written after the password and erased before it. With "on" but no password, the password
 * was damaged. A password without "on" is a power cut between the two writes, and counts.
 */
#include "esp_check.h"
#include "esp_log.h"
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

esp_err_t auth_nvs_load(auth_blob_t which, void *buf, size_t *len)
{
    nvs_handle_t nvs;
    esp_err_t err = nvs_open(NVS_NAMESPACE, NVS_READONLY, &nvs);

    if (err == ESP_OK) {
        err = nvs_get_blob(nvs, KEYS[which], buf, len);
        if (err == ESP_ERR_NVS_NOT_FOUND && which == AUTH_BLOB_PASSWORD) {
            err = missing_password(nvs);
        }
        nvs_close(nvs);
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
    if (err == ESP_OK && which == AUTH_BLOB_PASSWORD) {
        esp_err_t on_err = nvs_set_u8(nvs, KEY_ON, 1);

        if (on_err == ESP_OK) {
            on_err = nvs_commit(nvs);
        }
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
