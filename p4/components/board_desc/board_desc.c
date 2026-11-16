#include "board_desc.h"
#include <string.h>
#include "esp_app_desc.h"
#include "esp_log.h"

static const char *TAG = "board_desc";

#define IMAGE_MAGIC 0xE9          // esp_image_header_t.magic (ESP_IMAGE_HEADER_MAGIC)
#define APP_DESC_MAGIC_OFFSET 0x20 // esp_app_desc_t.magic_word: image header (24) + segment header (8)

_Static_assert(BOARD_DESC_OFFSET == 24 + 8 + sizeof(esp_app_desc_t), "the descriptor follows esp_app_desc_t");

static uint32_t read_u32(const uint8_t *p)
{
    return (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24);
}

esp_err_t board_desc_check(const uint8_t *image_head, size_t len, const char *board_id)
{
    if (!image_head || !board_id) {
        return ESP_ERR_INVALID_ARG;
    }
    if (len < BOARD_DESC_END) {
        return ESP_ERR_INVALID_SIZE;
    }
    if (image_head[0] != IMAGE_MAGIC || read_u32(image_head + APP_DESC_MAGIC_OFFSET) != ESP_APP_DESC_MAGIC_WORD) {
        ESP_LOGE(TAG, "not an app image");
        return ESP_ERR_INVALID_VERSION;
    }
    const uint8_t *desc = image_head + BOARD_DESC_OFFSET;

    if (read_u32(desc + offsetof(board_desc_t, magic)) != BOARD_DESC_MAGIC) {
        // A release from before the descriptor: all of those are builds for the legacy board.
        if (strcmp(board_id, BOARD_DESC_LEGACY_BOARD) == 0) {
            return ESP_OK;
        }
        ESP_LOGE(TAG, "the image has no board descriptor (a release for %s), this board is %s", BOARD_DESC_LEGACY_BOARD,
                 board_id);
        return ESP_ERR_INVALID_ARG;
    }
    const uint16_t format = (uint16_t)(desc[offsetof(board_desc_t, format)] |
                                       (desc[offsetof(board_desc_t, format) + 1] << 8));

    if (format < BOARD_DESC_FORMAT) {
        ESP_LOGE(TAG, "board descriptor format %u", (unsigned)format);
        return ESP_ERR_INVALID_VERSION;
    }
    // Any format >= 1 keeps the format-1 prefix: board_id is read the same way.
    const char *image_board = (const char *)desc + offsetof(board_desc_t, board_id);
    const size_t field = sizeof(((board_desc_t *)0)->board_id);
    const size_t image_len = strnlen(image_board, field);

    if (strlen(board_id) != image_len || memcmp(board_id, image_board, image_len) != 0) {
        ESP_LOGE(TAG, "the image is for %.*s, this board is %s", (int)image_len, image_board, board_id);
        return ESP_ERR_INVALID_ARG;
    }
    return ESP_OK;
}
