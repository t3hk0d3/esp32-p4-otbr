#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "board_desc.h"
#include "esp_app_desc.h"
#include "esp_log.h"
#include "unity.h"
#include "unity_test_runner.h"

#define THIS_BOARD "ESP32-P4-WIFI6-DEV-KIT"
#define OTHER_BOARD "ESP32-P4-NANO"
#define APP_DESC_MAGIC_OFFSET 0x20

/* ---- image fixture ---- */

static uint8_t s_head[BOARD_DESC_END];

static void put_u32(uint8_t *p, uint32_t v)
{
    p[0] = (uint8_t)v;
    p[1] = (uint8_t)(v >> 8);
    p[2] = (uint8_t)(v >> 16);
    p[3] = (uint8_t)(v >> 24);
}

/** An app image head (0xE9, app description magic) without a descriptor. */
static void app_head(void)
{
    memset(s_head, 0xA5, sizeof(s_head));
    s_head[0] = 0xE9;
    put_u32(s_head + APP_DESC_MAGIC_OFFSET, ESP_APP_DESC_MAGIC_WORD);
}

/** An app image head whose descriptor has `format` and names `board_id` (copied over at most 32 bytes). */
static void app_head_for(const char *board_id, uint16_t format)
{
    uint8_t *d = s_head + BOARD_DESC_OFFSET;

    app_head();
    memset(d, 0, sizeof(board_desc_t));
    put_u32(d, BOARD_DESC_MAGIC);
    d[4] = (uint8_t)format;
    d[5] = (uint8_t)(format >> 8);
    memcpy(d + 8, board_id, strnlen(board_id, 32));
    memcpy(d + 40, "esp32c6", 7);
}

/* ---- log capture ---- */

static char s_log[1024];

static int capture_log(const char *fmt, va_list ap)
{
    size_t used = strlen(s_log);
    int n = vsnprintf(s_log + used, sizeof(s_log) - used, fmt, ap);

    return n;
}

static esp_err_t check_logged(size_t len, const char *board_id)
{
    s_log[0] = '\0';
    vprintf_like_t prev = esp_log_set_vprintf(capture_log);
    esp_err_t err = board_desc_check(s_head, len, board_id);

    esp_log_set_vprintf(prev);
    return err;
}

/* ---- tests ---- */

TEST_CASE("With an image whose descriptor names this board: returns ESP_OK", "[board_desc]")
{
    app_head_for(THIS_BOARD, BOARD_DESC_FORMAT);
    TEST_ASSERT_EQUAL(ESP_OK, board_desc_check(s_head, sizeof(s_head), THIS_BOARD));
}

TEST_CASE("With an image whose descriptor names another board: returns ESP_ERR_INVALID_ARG", "[board_desc]")
{
    app_head_for(OTHER_BOARD, BOARD_DESC_FORMAT);
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, board_desc_check(s_head, sizeof(s_head), THIS_BOARD));
}

TEST_CASE("With an image whose descriptor names another board: logs both board ids", "[board_desc]")
{
    app_head_for(OTHER_BOARD, BOARD_DESC_FORMAT);
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, check_logged(sizeof(s_head), THIS_BOARD));
    TEST_ASSERT_NOT_NULL(strstr(s_log, OTHER_BOARD));
    TEST_ASSERT_NOT_NULL(strstr(s_log, THIS_BOARD));
}

TEST_CASE("With an app image without the descriptor, on ESP32-P4-WIFI6-POE-ETH: returns ESP_OK", "[board_desc]")
{
    app_head();
    TEST_ASSERT_EQUAL(ESP_OK, board_desc_check(s_head, sizeof(s_head), BOARD_DESC_LEGACY_BOARD));
}

TEST_CASE("With an app image without the descriptor, on any other board: returns ESP_ERR_INVALID_ARG", "[board_desc]")
{
    app_head();
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, check_logged(sizeof(s_head), THIS_BOARD));
    TEST_ASSERT_NOT_NULL(strstr(s_log, BOARD_DESC_LEGACY_BOARD));
    TEST_ASSERT_NOT_NULL(strstr(s_log, THIS_BOARD));
}

TEST_CASE("With bytes that are not an app image (no 0xE9): returns ESP_ERR_INVALID_VERSION", "[board_desc]")
{
    app_head_for(THIS_BOARD, BOARD_DESC_FORMAT);
    s_head[0] = 0xE8;
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_VERSION, board_desc_check(s_head, sizeof(s_head), THIS_BOARD));
}

TEST_CASE("With bytes that are not an app image (no app description magic): returns ESP_ERR_INVALID_VERSION", "[board_desc]")
{
    app_head_for(THIS_BOARD, BOARD_DESC_FORMAT);
    s_head[APP_DESC_MAGIC_OFFSET] ^= 1;
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_VERSION, board_desc_check(s_head, sizeof(s_head), THIS_BOARD));
}

TEST_CASE("With fewer bytes than the descriptor's end: returns ESP_ERR_INVALID_SIZE", "[board_desc]")
{
    app_head_for(THIS_BOARD, BOARD_DESC_FORMAT);
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_SIZE, board_desc_check(s_head, BOARD_DESC_END - 1, THIS_BOARD));
}

TEST_CASE("With a descriptor of format 2 that keeps the format-1 prefix: accepts this board", "[board_desc]")
{
    app_head_for(THIS_BOARD, 2);
    TEST_ASSERT_EQUAL(ESP_OK, board_desc_check(s_head, sizeof(s_head), THIS_BOARD));
}

TEST_CASE("With a descriptor of format 2 that keeps the format-1 prefix: refuses another board", "[board_desc]")
{
    app_head_for(OTHER_BOARD, 2);
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, board_desc_check(s_head, sizeof(s_head), THIS_BOARD));
}

TEST_CASE("With a board_id that fills all 32 bytes without a NUL: compares the 32 bytes and no more", "[board_desc]")
{
    static const char full[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZ012345";

    _Static_assert(sizeof(full) == 33, "32 characters");
    app_head_for(full, BOARD_DESC_FORMAT);
    s_head[BOARD_DESC_OFFSET + 40] = 'X'; /* the byte after the field is not a NUL either */
    TEST_ASSERT_EQUAL(ESP_OK, board_desc_check(s_head, sizeof(s_head), full));
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, board_desc_check(s_head, sizeof(s_head), "ABCDEFGHIJKLMNOPQRSTUVWXYZ012345X"));
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, board_desc_check(s_head, sizeof(s_head), "ABCDEFGHIJKLMNOPQRSTUVWXYZ01234"));
}

void app_main(void)
{
    UNITY_BEGIN();
    unity_run_all_tests();
    int failures = (int)UNITY_END();
    exit(failures == 0 ? 0 : 1);
}
