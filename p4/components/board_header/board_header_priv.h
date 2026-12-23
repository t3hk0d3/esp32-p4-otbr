#pragma once

// Between board_header.c and boards.c.

#include <stddef.h>
#include "board_header.h"

/** The header tables, one per board id of p4/targets/targets.json. */
extern const board_header_t board_header_tables[];
extern const size_t board_header_table_count;
