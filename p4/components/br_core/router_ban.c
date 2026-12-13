#include "br_core_router_ban.h"

#include <string.h>

#define EXT_LEN 8

static int hex_value(char c)
{
    if (c >= '0' && c <= '9') {
        return c - '0';
    }
    if (c >= 'a' && c <= 'f') {
        return c - 'a' + 10;
    }
    if (c >= 'A' && c <= 'F') {
        return c - 'A' + 10;
    }
    return -1;
}

esp_err_t br_core_router_ban_parse(const char *text, size_t len, uint8_t out[8])
{
    if (text == NULL || len != BR_CORE_ROUTER_BAN_TEXT_LEN) {
        return ESP_ERR_INVALID_ARG;
    }
    uint8_t parsed[EXT_LEN];
    for (size_t i = 0; i < EXT_LEN; i++) {
        int hi = hex_value(text[2 * i]);
        int lo = hex_value(text[2 * i + 1]);
        if (hi < 0 || lo < 0) {
            return ESP_ERR_INVALID_ARG;
        }
        parsed[i] = (uint8_t)(hi << 4 | lo);
    }
    memcpy(out, parsed, EXT_LEN);
    return ESP_OK;
}

void br_core_router_ban_format(const uint8_t ext[8], char out[BR_CORE_ROUTER_BAN_TEXT_LEN + 1])
{
    static const char digits[] = "0123456789abcdef";
    for (size_t i = 0; i < EXT_LEN; i++) {
        out[2 * i] = digits[ext[i] >> 4];
        out[2 * i + 1] = digits[ext[i] & 0x0f];
    }
    out[BR_CORE_ROUTER_BAN_TEXT_LEN] = '\0';
}

int br_core_router_ban_list_find(const br_core_router_ban_list_t *list, const uint8_t ext[8])
{
    for (size_t i = 0; i < list->count; i++) {
        if (memcmp(list->entries[i].ext, ext, EXT_LEN) == 0) {
            return (int)i;
        }
    }
    return -1;
}

br_core_router_ban_add_t br_core_router_ban_list_add(br_core_router_ban_list_t *list, const uint8_t ext[8])
{
    if (br_core_router_ban_list_find(list, ext) >= 0) {
        return BR_CORE_ROUTER_BAN_PRESENT;
    }
    if (list->count >= BR_CORE_ROUTER_BAN_MAX) {
        return BR_CORE_ROUTER_BAN_FULL;
    }
    br_core_router_ban_entry_t *entry = &list->entries[list->count++];
    memset(entry, 0, sizeof(*entry));
    memcpy(entry->ext, ext, EXT_LEN);
    return BR_CORE_ROUTER_BAN_ADDED;
}

bool br_core_router_ban_list_remove(br_core_router_ban_list_t *list, const uint8_t ext[8])
{
    int index = br_core_router_ban_list_find(list, ext);
    if (index < 0) {
        return false;
    }
    for (size_t i = (size_t)index; i + 1 < list->count; i++) {
        list->entries[i] = list->entries[i + 1];
    }
    list->count--;
    memset(&list->entries[list->count], 0, sizeof(list->entries[0]));
    return true;
}

void br_core_router_ban_list_count_refusal(br_core_router_ban_list_t *list, int index, int64_t now_us)
{
    if (index < 0 || (size_t)index >= list->count) {
        return;
    }
    br_core_router_ban_entry_t *entry = &list->entries[index];
    if (entry->refused < UINT32_MAX) {
        entry->refused++;
    }
    entry->last_refused_us = now_us;
}

size_t br_core_router_ban_to_blob(const br_core_router_ban_list_t *list, uint8_t *out, size_t cap)
{
    size_t need = list->count * EXT_LEN;
    if (cap < need) {
        return 0;
    }
    for (size_t i = 0; i < list->count; i++) {
        memcpy(out + i * EXT_LEN, list->entries[i].ext, EXT_LEN);
    }
    return need;
}

esp_err_t br_core_router_ban_from_blob(br_core_router_ban_list_t *list, const uint8_t *blob, size_t len)
{
    memset(list, 0, sizeof(*list));
    if (len % EXT_LEN != 0 || len > BR_CORE_ROUTER_BAN_MAX * EXT_LEN) {
        return ESP_ERR_INVALID_SIZE;
    }
    for (size_t i = 0; i < len / EXT_LEN; i++) {
        br_core_router_ban_list_add(list, blob + i * EXT_LEN);
    }
    return ESP_OK;
}

br_core_router_ban_state_t br_core_router_ban_state(bool br_running, bool attached, bool is_leader)
{
    if (!br_running) {
        return BR_CORE_ROUTER_BAN_NOT_RUNNING;
    }
    if (!attached) {
        return BR_CORE_ROUTER_BAN_NOT_ATTACHED;
    }
    return is_leader ? BR_CORE_ROUTER_BAN_ACTIVE : BR_CORE_ROUTER_BAN_NOT_LEADER;
}

br_core_router_ban_release_t br_core_router_ban_pick_release(const br_core_router_ban_release_in_t *in, uint8_t *id)
{
    if (!in->leader) {
        return BR_CORE_ROUTER_BAN_RELEASE_NOT_LEADER;
    }
    if (in->table_id >= 0) {
        *id = (uint8_t)in->table_id;
        return BR_CORE_ROUTER_BAN_RELEASE_DONE;
    }
    if (in->given_id < 0) {
        return BR_CORE_ROUTER_BAN_RELEASE_ID_UNKNOWN;
    }
    if (!in->given_allocated) {
        return BR_CORE_ROUTER_BAN_RELEASE_ID_NOT_IN_USE;
    }
    if (in->given_other_address) {
        return BR_CORE_ROUTER_BAN_RELEASE_ID_OTHER_DEVICE;
    }
    *id = (uint8_t)in->given_id;
    return BR_CORE_ROUTER_BAN_RELEASE_DONE;
}
