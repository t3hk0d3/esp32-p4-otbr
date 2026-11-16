#include "board_desc.h"

_Static_assert(sizeof(OTBR_BOARD_ID) - 1 <= sizeof(((board_desc_t *)0)->board_id), "OTBR_BOARD_ID fits board_id");
_Static_assert(sizeof(OTBR_RADIO_CHIP) - 1 <= sizeof(((board_desc_t *)0)->radio_chip), "OTBR_RADIO_CHIP fits radio_chip");

// The board descriptor of this image, right after esp_app_desc_t at BOARD_DESC_OFFSET (spec 3.4). The section is not
// KEEP in the linker script: CMakeLists.txt links with -u board_desc_app, so the symbol has external linkage.
const __attribute__((section(".rodata_custom_desc"))) board_desc_t board_desc_app = {
    .magic = BOARD_DESC_MAGIC,
    .format = BOARD_DESC_FORMAT,
    .reserved = 0,
    .board_id = OTBR_BOARD_ID,
    .radio_chip = OTBR_RADIO_CHIP,
};
