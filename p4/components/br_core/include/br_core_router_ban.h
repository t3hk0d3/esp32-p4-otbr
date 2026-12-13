#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include "esp_err.h"

#ifdef __cplusplus
extern "C" {
#endif

/* The router ban list: Thread extended addresses this board, as the leader, refuses as routers. This header holds the
 * types and the pure (host-tested) functions of router_ban.c; the runtime part (NVS, filter, release) builds on it. */

#define BR_CORE_ROUTER_BAN_MAX 16
#define BR_CORE_ROUTER_BAN_TEXT_LEN 16 /**< Hex digits of an extended address (without the terminator). */

typedef struct {
    uint8_t ext[8];
    uint32_t refused;        /**< Refusals so far; saturates at UINT32_MAX. */
    int64_t last_refused_us; /**< Uptime of the last refusal, 0 = never. */
} br_core_router_ban_entry_t;

typedef struct {
    br_core_router_ban_entry_t entries[BR_CORE_ROUTER_BAN_MAX];
    size_t count;
} br_core_router_ban_list_t;

typedef enum {
    BR_CORE_ROUTER_BAN_ADDED,
    BR_CORE_ROUTER_BAN_PRESENT,
    BR_CORE_ROUTER_BAN_FULL,
} br_core_router_ban_add_t;

typedef enum {
    BR_CORE_ROUTER_BAN_ACTIVE,
    BR_CORE_ROUTER_BAN_NOT_LEADER,
    BR_CORE_ROUTER_BAN_NOT_ATTACHED,
    BR_CORE_ROUTER_BAN_NOT_RUNNING,
} br_core_router_ban_state_t;

typedef enum {
    BR_CORE_ROUTER_BAN_RELEASE_NOT_ASKED,
    BR_CORE_ROUTER_BAN_RELEASE_DONE,
    BR_CORE_ROUTER_BAN_RELEASE_NOT_LEADER,
    BR_CORE_ROUTER_BAN_RELEASE_ID_UNKNOWN,
    BR_CORE_ROUTER_BAN_RELEASE_ID_NOT_IN_USE,
    BR_CORE_ROUTER_BAN_RELEASE_ID_OTHER_DEVICE,
    BR_CORE_ROUTER_BAN_RELEASE_BUSY,
    BR_CORE_ROUTER_BAN_RELEASE_FAILED,
} br_core_router_ban_release_t;

typedef struct {
    bool leader;
    int table_id;             /**< The ID the router table holds for the address, -1 when none. */
    int given_id;             /**< The caller's ID, -1 when none. */
    bool given_allocated;     /**< The given ID is allocated. */
    bool given_other_address; /**< The given ID's entry carries a known address that is not the banned one. */
} br_core_router_ban_release_in_t;

typedef struct {
    br_core_router_ban_list_t list;
    int router_id[BR_CORE_ROUTER_BAN_MAX]; /**< Per entry, -1 when none or unknown. */
    bool state_known;
    br_core_router_ban_state_t state;
    bool partial;
    int64_t now_us;
} br_core_router_ban_snapshot_t;

/** Which check refused an add with ESP_ERR_INVALID_ARG. */
typedef enum {
    BR_CORE_ROUTER_BAN_INVALID_NONE,
    BR_CORE_ROUTER_BAN_INVALID_OWN_ADDRESS, /**< This board's own extended address. */
    BR_CORE_ROUTER_BAN_INVALID_ROUTER_ID,   /**< A router ID outside -1..62, or this board's own one with release. */
} br_core_router_ban_invalid_t;

typedef struct {
    bool added; /**< False: already listed. */
    bool full;  /**< The list holds BR_CORE_ROUTER_BAN_MAX entries: set with ESP_ERR_NO_MEM, which storage can return too. */
    br_core_router_ban_release_t release;
    char release_error[24];               /**< The OpenThread error name when release is FAILED. */
    br_core_router_ban_invalid_t invalid; /**< Set whenever the add returns ESP_ERR_INVALID_ARG, else NONE. */
} br_core_router_ban_add_result_t;

/** Parses 16 hex digits (either case) of exactly @p len characters. ESP_ERR_INVALID_ARG otherwise; @p out is then
 *  untouched. */
esp_err_t br_core_router_ban_parse(const char *text, size_t len, uint8_t out[8]);

/** Writes the 16 lower-case hex digits of @p ext and a terminator. */
void br_core_router_ban_format(const uint8_t ext[8], char out[BR_CORE_ROUTER_BAN_TEXT_LEN + 1]);

/** Appends @p ext with zero counters; PRESENT when listed (nothing changes), FULL when no room. */
br_core_router_ban_add_t br_core_router_ban_list_add(br_core_router_ban_list_t *list, const uint8_t ext[8]);

/** Removes @p ext, keeping the others' order and counters. False when not listed. */
bool br_core_router_ban_list_remove(br_core_router_ban_list_t *list, const uint8_t ext[8]);

/** Index of @p ext, or -1. */
int br_core_router_ban_list_find(const br_core_router_ban_list_t *list, const uint8_t ext[8]);

/** Counts a refusal on entry @p index (saturating) and stamps @p now_us. An index outside the list does nothing. */
void br_core_router_ban_list_count_refusal(br_core_router_ban_list_t *list, int index, int64_t now_us);

/** The NVS blob: 8 bytes per entry. Returns the length written, 0 when @p cap is too small. */
size_t br_core_router_ban_to_blob(const br_core_router_ban_list_t *list, uint8_t *out, size_t cap);

/** Loads a blob into @p list (counters 0, duplicates dropped). ESP_ERR_INVALID_SIZE for a length that is not a
 *  multiple of 8 or above 8 * MAX; the list is then empty. */
esp_err_t br_core_router_ban_from_blob(br_core_router_ban_list_t *list, const uint8_t *blob, size_t len);

/** Whether the ban is in force: only while running, attached and the leader (checked in that order). */
br_core_router_ban_state_t br_core_router_ban_state(bool br_running, bool attached, bool is_leader);

/** Which router ID to release for a banned address. Checks in order: not leader, the table's ID, no given ID, given ID
 *  not allocated, given ID of another device. Writes @p id only when it returns RELEASE_DONE. */
br_core_router_ban_release_t br_core_router_ban_pick_release(const br_core_router_ban_release_in_t *in, uint8_t *id);

#ifdef __cplusplus
}
#endif
