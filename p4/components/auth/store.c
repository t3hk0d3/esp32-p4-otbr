#include "auth_priv.h"

esp_err_t auth_store_replace(const auth_ops_t *ops, auth_blob_t which, const void *buf, size_t len, bool empty)
{
    const esp_err_t err = ops->save(which, buf, len);

    if (err == ESP_OK) {
        return ESP_OK;
    }
    const esp_err_t erased = ops->erase(which);

    if (erased != ESP_OK && erased != ESP_ERR_NOT_FOUND) {
        return err;
    }
    return empty || ops->save(which, buf, len) == ESP_OK ? ESP_OK : ESP_ERR_NOT_FINISHED;
}
