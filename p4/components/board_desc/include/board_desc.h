#pragma once

#include <stddef.h>
#include <stdint.h>
#include "esp_err.h"

#ifdef __cplusplus
extern "C" {
#endif

/** "OTBD" read as little-endian bytes 'O' 'T' 'B' 'D'. */
#define BOARD_DESC_MAGIC 0x4442544FU
#define BOARD_DESC_FORMAT 1
/** Where `.rodata_custom_desc` lands in an app image: image header (24) + segment header (8) + esp_app_desc_t (256). */
#define BOARD_DESC_OFFSET 0x120
#define BOARD_DESC_END (BOARD_DESC_OFFSET + sizeof(board_desc_t))
/** The only board of the releases from before the descriptor: an image without it is accepted only there. */
#define BOARD_DESC_LEGACY_BOARD "ESP32-P4-WIFI6-POE-ETH"

/**
 * The board descriptor every P4 app image carries in `.rodata_custom_desc` (spec 3.4), little-endian. Strings are
 * NUL-padded; a value that fills its field has no NUL. Later formats keep this layout as their prefix and may only
 * append.
 */
typedef struct {
    uint32_t magic;     /**< BOARD_DESC_MAGIC */
    uint16_t format;    /**< BOARD_DESC_FORMAT */
    uint16_t reserved;
    char board_id[32];  /**< OTBR_BOARD_ID */
    char radio_chip[16]; /**< OTBR_RADIO_CHIP */
} board_desc_t;

_Static_assert(sizeof(board_desc_t) == 56, "board descriptor is 56 bytes");

/**
 * Whether the app image that starts with `image_head` may be installed on the board `board_id`.
 *
 * @param image_head the first `len` bytes of the app image
 * @param len        at least BOARD_DESC_END
 * @param board_id   this board's id (OTBR_BOARD_ID)
 * @return ESP_OK: the descriptor names `board_id`, or there is none and `board_id` is BOARD_DESC_LEGACY_BOARD;
 *         ESP_ERR_INVALID_ARG: the image is for another board (logged with both ids), also a NULL argument;
 *         ESP_ERR_INVALID_VERSION: not an app image (byte 0 is not 0xE9, or no ESP_APP_DESC_MAGIC_WORD at 0x20), or a
 *         descriptor of format 0;
 *         ESP_ERR_INVALID_SIZE: `len` < BOARD_DESC_END.
 */
esp_err_t board_desc_check(const uint8_t *image_head, size_t len, const char *board_id);

#ifdef __cplusplus
}
#endif
