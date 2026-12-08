#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/** What a header pin is used for on the board. Only BOARD_HEADER_USABLE pins can be wired to a radio. */
typedef enum {
    BOARD_HEADER_USABLE,
    BOARD_HEADER_ETHERNET,
    BOARD_HEADER_BUILTIN_RADIO,
    BOARD_HEADER_CONSOLE,
    BOARD_HEADER_JUMPER,
    BOARD_HEADER_STRAP,
    BOARD_HEADER_USB,
    BOARD_HEADER_LOW_VOLTAGE,
    BOARD_HEADER_ONBOARD_PART,
} board_header_use_t;

typedef struct {
    uint8_t gpio;       /**< P4 GPIO number, 0..54 */
    const char *label;  /**< as printed on the board or in its pinout, unique within the table */
    board_header_use_t use;
} board_header_pin_t;

typedef struct {
    const char *board_id;
    bool mapped;                    /**< false: the header is not mapped yet, no pin is usable */
    const char *source;             /**< where the table comes from, shown to the user */
    const board_header_pin_t *pins;
    size_t n;
} board_header_t;

/** The header table of a board (`board_id` as in targets.json), or NULL for an unknown id or NULL. */
const board_header_t *board_header_for(const char *board_id);

/** The entry of a GPIO on the header, or NULL when the GPIO is not on it (or `h` is NULL). */
const board_header_pin_t *board_header_find(const board_header_t *h, int gpio);

/** The fixed text of why a pin is not usable ("Ethernet", "boot strap", ...), or NULL for BOARD_HEADER_USABLE. */
const char *board_header_use_reason(board_header_use_t use);

#ifdef __cplusplus
}
#endif
