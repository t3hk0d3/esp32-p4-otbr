#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "esp_log.h"
#include "esp_partition.h"
#include "esp_private/partition_linux.h"
#include "nvs.h"
#include "nvs_flash.h"
#include "unity.h"
#include "auth_priv.h"
#include "fake_ops.h"

/* The NVS of the linux target: ESP-IDF's code on an emulated flash. */

#define NO_FAILURE SIZE_MAX

static const uint8_t OLD[AUTH_RECORD_BLOB_LEN] = "the old password's record, 53 bytes with its salt";
static const uint8_t NEW[AUTH_RECORD_BLOB_LEN] = "the new password's record, 53 bytes with its salt";

static void empty_nvs(void)
{
    esp_partition_fail_after(NO_FAILURE, ESP_PARTITION_FAIL_AFTER_MODE_BOTH);
    nvs_flash_deinit();
    TEST_ASSERT_EQUAL(ESP_OK, nvs_flash_erase());
    TEST_ASSERT_EQUAL(ESP_OK, nvs_flash_init());
}

static void restart(void)
{
    esp_partition_fail_after(NO_FAILURE, ESP_PARTITION_FAIL_AFTER_MODE_BOTH);
    TEST_ASSERT_EQUAL(ESP_OK, nvs_flash_deinit());
    TEST_ASSERT_EQUAL(ESP_OK, nvs_flash_init());
}

static esp_err_t load_password(uint8_t out[AUTH_RECORD_BLOB_LEN])
{
    size_t len = AUTH_RECORD_BLOB_LEN;
    const esp_err_t err = auth_nvs_load(AUTH_BLOB_PASSWORD, out, &len);

    if (err == ESP_OK) {
        TEST_ASSERT_EQUAL(AUTH_RECORD_BLOB_LEN, len);
    }
    return err;
}

static void expect_password(const uint8_t *expected)
{
    uint8_t got[AUTH_RECORD_BLOB_LEN];

    TEST_ASSERT_EQUAL(ESP_OK, load_password(got));
    TEST_ASSERT_EQUAL_MEMORY(expected, got, sizeof(got));
}

/* Clears bits in the stored copy of these bytes, as worn flash does. */
static void damage(const uint8_t *bytes, size_t len)
{
    const esp_partition_t *part = esp_partition_find_first(ESP_PARTITION_TYPE_DATA, ESP_PARTITION_SUBTYPE_DATA_NVS, NULL);

    TEST_ASSERT_NOT_NULL(part);
    uint8_t *flash = malloc(part->size);

    TEST_ASSERT_NOT_NULL(flash);
    TEST_ASSERT_EQUAL(ESP_OK, esp_partition_read(part, 0, flash, part->size));
    const uint8_t *at = memmem(flash, part->size, bytes, len);

    TEST_ASSERT_NOT_NULL(at);
    const size_t offset = (size_t)(at - flash);
    const uint8_t zero[4] = {0};

    free(flash);
    TEST_ASSERT_EQUAL(ESP_OK, esp_partition_write(part, offset, zero, sizeof(zero)));
}

typedef esp_err_t (*op_t)(void);

static esp_err_t save_new(void)
{
    return auth_nvs_save(AUTH_BLOB_PASSWORD, NEW, sizeof(NEW));
}

static esp_err_t erase(void)
{
    return auth_nvs_erase(AUTH_BLOB_PASSWORD);
}

/* NVS with this password (NULL: none). The namespace is there either way, so that only the password is written. */
static void prepare(const uint8_t *password)
{
    empty_nvs();
    TEST_ASSERT_EQUAL(ESP_OK, auth_nvs_save(AUTH_BLOB_TOKENS, "t", 1));
    if (password != NULL) {
        TEST_ASSERT_EQUAL(ESP_OK, auth_nvs_save(AUTH_BLOB_PASSWORD, password, AUTH_RECORD_BLOB_LEN));
    }
}

static bool is_state(esp_err_t loaded, const uint8_t *got, const uint8_t *state)
{
    return state == NULL ? loaded == ESP_ERR_NOT_FOUND
           : loaded == ESP_OK && memcmp(got, state, AUTH_RECORD_BLOB_LEN) == 0;
}

/*
 * Cuts the power at every 4 bytes that `op` writes. The next boot must find the state before, the one after (NULL: no
 * password), or a login that is locked.
 */
static void cut_everywhere(op_t op, const uint8_t *before, const uint8_t *after)
{
    int found_before = 0;
    int found_after = 0;

    prepare(before);
    esp_partition_clear_stats();
    TEST_ASSERT_EQUAL(ESP_OK, op());
    const size_t words = esp_partition_get_write_bytes() / 4;

    TEST_ASSERT_GREATER_THAN(1, words);
    for (size_t written = 0; written <= words; written++) {
        uint8_t got[AUTH_RECORD_BLOB_LEN];

        prepare(before);
        esp_partition_fail_after(written, ESP_PARTITION_FAIL_AFTER_MODE_BOTH);
        op();
        restart();
        const esp_err_t loaded = load_password(got);

        if (is_state(loaded, got, before)) {
            found_before++;
        } else if (is_state(loaded, got, after)) {
            found_after++;
        } else {
            TEST_ASSERT_EQUAL(ESP_ERR_INVALID_CRC, loaded);
        }
    }
    TEST_ASSERT_GREATER_THAN(0, found_before);
    TEST_ASSERT_GREATER_THAN(0, found_after);
}

TEST_CASE("On empty NVS: every blob is ESP_ERR_NOT_FOUND, before and after the namespace exists", "[auth]")
{
    uint8_t buf[8];

    empty_nvs();
    for (int round = 0; round < 2; round++) {
        for (auth_blob_t which = AUTH_BLOB_PASSWORD; which <= AUTH_BLOB_SESSIONS; which++) {
            size_t len = sizeof(buf);

            TEST_ASSERT_EQUAL(ESP_ERR_NOT_FOUND, auth_nvs_load(which, buf, &len));
        }
        TEST_ASSERT_EQUAL(ESP_OK, auth_nvs_save(AUTH_BLOB_TOKENS, "t", 1));
        TEST_ASSERT_EQUAL(ESP_OK, auth_nvs_erase(AUTH_BLOB_TOKENS));
    }
}

TEST_CASE("On saved blobs: each is loaded after a restart with its length, and erased alone", "[auth]")
{
    char buf[16];
    size_t len = sizeof(buf);

    empty_nvs();
    TEST_ASSERT_EQUAL(ESP_OK, auth_nvs_save(AUTH_BLOB_PASSWORD, OLD, sizeof(OLD)));
    TEST_ASSERT_EQUAL(ESP_OK, auth_nvs_save(AUTH_BLOB_TOKENS, "tokens", 6));
    TEST_ASSERT_EQUAL(ESP_OK, auth_nvs_save(AUTH_BLOB_SESSIONS, "sessions", 8));
    restart();
    expect_password(OLD);
    TEST_ASSERT_EQUAL(ESP_OK, auth_nvs_load(AUTH_BLOB_TOKENS, buf, &len));
    TEST_ASSERT_EQUAL(6, len);
    TEST_ASSERT_EQUAL_MEMORY("tokens", buf, 6);

    TEST_ASSERT_EQUAL(ESP_OK, auth_nvs_erase(AUTH_BLOB_SESSIONS));
    len = sizeof(buf);
    TEST_ASSERT_EQUAL(ESP_ERR_NOT_FOUND, auth_nvs_load(AUTH_BLOB_SESSIONS, buf, &len));
    len = sizeof(buf);
    TEST_ASSERT_EQUAL(ESP_OK, auth_nvs_load(AUTH_BLOB_TOKENS, buf, &len));
    expect_password(OLD);
}

TEST_CASE("On an erased password: ESP_ERR_NOT_FOUND after a restart, and erasing again is ESP_OK", "[auth]")
{
    uint8_t got[AUTH_RECORD_BLOB_LEN];

    prepare(OLD);
    TEST_ASSERT_EQUAL(ESP_OK, erase());
    restart();
    TEST_ASSERT_EQUAL(ESP_ERR_NOT_FOUND, load_password(got));
    TEST_ASSERT_EQUAL(ESP_OK, erase());
}

TEST_CASE("On a damaged password: an error on every boot but never ESP_ERR_NOT_FOUND, until it is erased", "[auth]")
{
    uint8_t got[AUTH_RECORD_BLOB_LEN];

    prepare(OLD);
    damage(OLD, sizeof(OLD));
    for (int boot = 0; boot < 3; boot++) {
        restart();
        const esp_err_t err = load_password(got);

        TEST_ASSERT_NOT_EQUAL(ESP_OK, err);
        TEST_ASSERT_NOT_EQUAL(ESP_ERR_NOT_FOUND, err);
    }
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_CRC, load_password(got));
    TEST_ASSERT_EQUAL(ESP_OK, erase());
    restart();
    TEST_ASSERT_EQUAL(ESP_ERR_NOT_FOUND, load_password(got));
}

TEST_CASE("On a password longer than the buffer: an error of its own; on NVS that did not start: ESP_ERR_INVALID_STATE",
          "[auth]")
{
    uint8_t got[AUTH_RECORD_BLOB_LEN];
    size_t len = 4;

    prepare(OLD);
    esp_err_t err = auth_nvs_load(AUTH_BLOB_PASSWORD, got, &len);

    TEST_ASSERT_NOT_EQUAL(ESP_OK, err);
    TEST_ASSERT_NOT_EQUAL(ESP_ERR_NOT_FOUND, err);
    TEST_ASSERT_NOT_EQUAL(ESP_ERR_INVALID_STATE, err);
    TEST_ASSERT_EQUAL(ESP_OK, nvs_flash_deinit());
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_STATE, load_password(got));
    TEST_ASSERT_NOT_EQUAL(ESP_OK, save_new());
    TEST_ASSERT_NOT_EQUAL(ESP_OK, erase());
}

TEST_CASE("On a password without its mark: the load writes the mark, so that later damage locks", "[auth]")
{
    uint8_t got[AUTH_RECORD_BLOB_LEN];
    uint8_t on = 0;
    nvs_handle_t nvs;

    prepare(OLD);
    TEST_ASSERT_EQUAL(ESP_OK, nvs_open("auth", NVS_READWRITE, &nvs));
    TEST_ASSERT_EQUAL(ESP_OK, nvs_erase_key(nvs, "on"));
    TEST_ASSERT_EQUAL(ESP_OK, nvs_commit(nvs));
    nvs_close(nvs);
    restart();
    expect_password(OLD);
    TEST_ASSERT_EQUAL(ESP_OK, nvs_open("auth", NVS_READONLY, &nvs));
    TEST_ASSERT_EQUAL(ESP_OK, nvs_get_u8(nvs, "on", &on));
    nvs_close(nvs);
    TEST_ASSERT_EQUAL(1, on);

    damage(OLD, sizeof(OLD));
    restart();
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_CRC, load_password(got));
}

TEST_CASE("On a new password whose old one cannot be removed: ESP_OK, as a restart finds the new one", "[auth]")
{
    const esp_log_level_t level = esp_log_level_get("auth");
    int failed_removals = 0;

    esp_log_level_set("auth", ESP_LOG_NONE); // it warns about each
    for (size_t written = 0; written < 60; written++) {
        nvs_handle_t nvs;

        // What NVS itself says at this point.
        prepare(OLD);
        TEST_ASSERT_EQUAL(ESP_OK, nvs_open("auth", NVS_READWRITE, &nvs));
        esp_partition_fail_after(written, ESP_PARTITION_FAIL_AFTER_MODE_BOTH);
        const esp_err_t err = nvs_set_blob(nvs, "pw", NEW, sizeof(NEW));

        nvs_close(nvs);
        if (err != ESP_ERR_NVS_REMOVE_FAILED) {
            continue;
        }
        failed_removals++;
        prepare(OLD);
        esp_partition_fail_after(written, ESP_PARTITION_FAIL_AFTER_MODE_BOTH);
        TEST_ASSERT_EQUAL(ESP_OK, save_new());
        restart();
        expect_password(NEW);
    }
    esp_log_level_set("auth", level);
    TEST_ASSERT_GREATER_THAN(0, failed_removals);
}

static int s_erases;

static esp_err_t counted_erase(auth_blob_t which)
{
    s_erases++;
    return auth_nvs_erase(which);
}

TEST_CASE("On a full NVS: a logout still stays ended after a restart, and the other session stays valid", "[auth]")
{
    static const uint8_t filler[1500] = {1};
    char gone[AUTH_SESSION_ID_LEN + 1], other[AUTH_SESSION_ID_LEN + 1];
    uint8_t blob[AUTH_SESSIONS_BLOB_MAX];
    size_t len = sizeof(blob);
    auth_cred_id_t cred, ended;
    auth_ops_t ops = fake_ops;
    nvs_handle_t nvs;
    char key[16];

    fake_reset();
    ops.save = auth_nvs_save;
    ops.erase = counted_erase;
    s_erases = 0;
    empty_nvs();
    auth_session_restore(NULL, 0, fake_now());
    TEST_ASSERT_EQUAL(ESP_OK, auth_session_create(&ops, gone, &cred, &ended));
    TEST_ASSERT_EQUAL(ESP_OK, auth_session_create(&ops, other, &cred, &ended));
    TEST_ASSERT_EQUAL(ESP_OK, nvs_open("filler", NVS_READWRITE, &nvs));
    int n = 0;

    do {
        snprintf(key, sizeof(key), "b%d", n++);
    } while (nvs_set_blob(nvs, key, filler, sizeof(filler)) == ESP_OK);
    do {
        snprintf(key, sizeof(key), "i%d", n++);
    } while (nvs_set_u8(nvs, key, 1) == ESP_OK);
    nvs_close(nvs);
    TEST_ASSERT_NOT_EQUAL(ESP_OK, auth_nvs_save(AUTH_BLOB_TOKENS, filler, 42)); // no room for one more session

    TEST_ASSERT_EQUAL(ESP_OK, auth_session_end(&ops, gone, &ended));
    TEST_ASSERT_EQUAL(1, s_erases);
    restart();
    TEST_ASSERT_EQUAL(ESP_OK, auth_nvs_load(AUTH_BLOB_SESSIONS, blob, &len));
    auth_session_restore(blob, len, fake_now());
    TEST_ASSERT_FALSE(auth_session_peek(gone, fake_now(), &cred));
    TEST_ASSERT_TRUE(auth_session_peek(other, fake_now(), &cred));
    empty_nvs();
}

TEST_CASE("On a power cut anywhere in a write of the password: the old state, the new one, or locked", "[auth]")
{
    const esp_log_level_t level = esp_log_level_get("auth");

    esp_log_level_set("auth", ESP_LOG_NONE); // it warns about each cut
    cut_everywhere(save_new, NULL, NEW);
    cut_everywhere(save_new, OLD, NEW);
    cut_everywhere(erase, OLD, NULL);
    esp_log_level_set("auth", level);
}
