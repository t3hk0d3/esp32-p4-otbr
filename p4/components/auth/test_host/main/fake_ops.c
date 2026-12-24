#include <string.h>
#include "fake_ops.h"

fake_t fake;

static esp_err_t fake_random(void *buf, size_t len)
{
    uint8_t *out = buf;
    const uint32_t call = ++fake.randoms;

    for (size_t i = 0; i < len; i++) {
        out[i] = (uint8_t)(i < 4 ? call >> (8 * i) : i);
    }
    return fake.random_err;
}

static uint64_t fake_mono_ms(void)
{
    return fake.mono_ms;
}

static int64_t fake_wall_s(void)
{
    return fake.wall_s;
}

static esp_err_t fake_load(auth_blob_t which, void *buf, size_t *len)
{
    const fake_blob_t *blob = &fake.blob[which];

    if (fake.load_err != ESP_OK) {
        return fake.load_err;
    }
    if (!blob->present) {
        return ESP_ERR_NOT_FOUND;
    }
    if (blob->len > *len) {
        *len = blob->len;
        return ESP_ERR_INVALID_SIZE;
    }
    memcpy(buf, blob->data, blob->len);
    *len = blob->len;
    return fake.load_err_of[which];
}

static esp_err_t fake_save(auth_blob_t which, const void *buf, size_t len)
{
    fake.saves++;
    if (fake.save_err != ESP_OK) {
        return fake.save_err;
    }
    if (fake.save_err_of[which] != ESP_OK) {
        return fake.save_err_of[which];
    }
    if (fake.full_until_erased || len > FAKE_BLOB_MAX) {
        return ESP_ERR_NO_MEM;
    }
    fake.blob[which].present = true;
    fake.blob[which].len = len;
    memcpy(fake.blob[which].data, buf, len);
    return ESP_OK;
}

static esp_err_t fake_erase(auth_blob_t which)
{
    fake.erases++;
    if (fake.erase_err != ESP_OK) {
        return fake.erase_err;
    }
    if (fake.erase_err_of[which] != ESP_OK) {
        return fake.erase_err_of[which];
    }
    fake.full_until_erased = false;
    memset(&fake.blob[which], 0, sizeof(fake.blob[which]));
    return ESP_OK;
}

const auth_ops_t fake_ops = {
    .random = fake_random,
    .mono_ms = fake_mono_ms,
    .wall_s = fake_wall_s,
    .load = fake_load,
    .save = fake_save,
    .erase = fake_erase,
};

void fake_reset(void)
{
    memset(&fake, 0, sizeof(fake));
    fake.mono_ms = 1000;
    fake.wall_s = -1;
}

auth_now_t fake_now(void)
{
    return (auth_now_t) {
        .mono_ms = fake.mono_ms, .wall_s = fake.wall_s
    };
}

void fake_advance_s(uint32_t seconds)
{
    fake.mono_ms += (uint64_t)seconds * 1000;
    if (fake.wall_s >= 0) {
        fake.wall_s += seconds;
    }
}
