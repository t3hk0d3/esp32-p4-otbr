#include "board_header.h"
#include <string.h>

/** Defined in boards.c. */
extern const board_header_t board_header_tables[];
extern const size_t board_header_table_count;

const board_header_t *board_header_for(const char *board_id)
{
    if (board_id == NULL) {
        return NULL;
    }
    for (size_t i = 0; i < board_header_table_count; i++) {
        if (strcmp(board_header_tables[i].board_id, board_id) == 0) {
            return &board_header_tables[i];
        }
    }
    return NULL;
}

const board_header_pin_t *board_header_find(const board_header_t *h, int gpio)
{
    if (h == NULL) {
        return NULL;
    }
    for (size_t i = 0; i < h->n; i++) {
        if (h->pins[i].gpio == gpio) {
            return &h->pins[i];
        }
    }
    return NULL;
}

const char *board_header_use_reason(board_header_use_t use)
{
    switch (use) {
    case BOARD_HEADER_ETHERNET:
        return "Ethernet";
    case BOARD_HEADER_BUILTIN_RADIO:
        return "built-in radio";
    case BOARD_HEADER_CONSOLE:
        return "console";
    case BOARD_HEADER_JUMPER:
        return "maintenance jumper";
    case BOARD_HEADER_STRAP:
        return "boot strap";
    case BOARD_HEADER_USB:
        return "USB";
    case BOARD_HEADER_LOW_VOLTAGE:
        return "1.8 V";
    case BOARD_HEADER_ONBOARD_PART:
        return "on-board part";
    case BOARD_HEADER_USABLE:
    default:
        return NULL;
    }
}
