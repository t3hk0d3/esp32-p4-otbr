// The router ban list at run time (spec section 7, block br_core): the list in NVS (namespace `thread`, key
// `router_bans`) and in RAM, the address solicit filter OpenThread asks before it grants a router ID, and the optional
// release of a listed device's router ID. The list itself, its blob and the decisions are in router_ban.c.
//
// Locks, outermost first: the OpenThread lock, s_store_mutex (NVS writes), s_list_lock (the RAM list and its counters).
// The filter runs on the OpenThread task with the OpenThread lock held and takes only s_list_lock, which never waits on
// anything else.
#include <stdbool.h>
#include <stdint.h>
#include <string.h>

#include "br_core.h"
#include "br_core_priv.h"
#include "esp_check.h"
#include "esp_log.h"
#include "esp_openthread.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "nvs.h"
#include "openthread/error.h"
#include "openthread/link.h"
#include "openthread/thread.h"
#include "openthread/thread_ftd.h"
#include "ot_port_solicit_filter.h"

static const char *TAG = "br_core";

#define ROUTER_BAN_NVS_NAMESPACE "thread"
#define ROUTER_BAN_NVS_KEY "router_bans"
#define ROUTER_BAN_BLOB_MAX (8 * BR_CORE_ROUTER_BAN_MAX)
#define ROUTER_ID_MAX 62

// The RAM list; its members change only with s_store_mutex held (after the NVS write), its counters also from the
// filter. Read and written only inside s_list_lock.
static br_core_router_ban_list_t s_list;
static portMUX_TYPE s_list_lock = portMUX_INITIALIZER_UNLOCKED;
static StaticSemaphore_t s_store_mutex_buf;
static SemaphoreHandle_t s_store_mutex; // serialises copy, NVS write and RAM update in add and remove
// A write failed, so the stored list may differ from RAM (NVS can fail after it wrote the new blob). The next add or
// remove then writes the RAM list again even when it changes nothing. Read and written with s_store_mutex held.
static bool s_store_uncertain;

static bool ext_is_zero(const uint8_t ext[8])
{
    static const uint8_t zero[8];

    return memcmp(ext, zero, sizeof(zero)) == 0;
}

// On the OpenThread task with the OpenThread lock held: no blocking, no NVS, no lwIP, no OpenThread lock.
static bool router_ban_filter(void *context, const uint8_t ext_address[8])
{
    (void)context;
    const int64_t now_us = esp_timer_get_time();
    bool first = false;

    taskENTER_CRITICAL(&s_list_lock);
    const int index = br_core_router_ban_list_find(&s_list, ext_address);
    if (index >= 0) {
        first = s_list.entries[index].refused == 0;
        br_core_router_ban_list_count_refusal(&s_list, index, now_us);
    }
    taskEXIT_CRITICAL(&s_list_lock);

    if (first) {
        char text[BR_CORE_ROUTER_BAN_TEXT_LEN + 1];

        br_core_router_ban_format(ext_address, text);
        ESP_LOGI(TAG, "router ban: refused a router ID to %s (logged once)", text);
    }
    return index >= 0;
}

static void copy_list(br_core_router_ban_list_t *out)
{
    taskENTER_CRITICAL(&s_list_lock);
    *out = s_list;
    taskEXIT_CRITICAL(&s_list_lock);
}

static esp_err_t write_list(const br_core_router_ban_list_t *list);

// Writes `list` to NVS and notes whether the stored list is now known to match it. With s_store_mutex held.
static esp_err_t store_list(const br_core_router_ban_list_t *list)
{
    const esp_err_t err = write_list(list);

    s_store_uncertain = err != ESP_OK;
    return err;
}

// Writes `list` to NVS; an empty list erases the key.
static esp_err_t write_list(const br_core_router_ban_list_t *list)
{
    uint8_t blob[ROUTER_BAN_BLOB_MAX];
    const size_t len = br_core_router_ban_to_blob(list, blob, sizeof(blob));
    nvs_handle_t handle;

    ESP_RETURN_ON_FALSE(len == 8 * list->count, ESP_ERR_INVALID_SIZE, TAG, "router ban blob");
    ESP_RETURN_ON_ERROR(nvs_open(ROUTER_BAN_NVS_NAMESPACE, NVS_READWRITE, &handle), TAG, "nvs_open");
    esp_err_t err;
    if (list->count == 0) {
        err = nvs_erase_key(handle, ROUTER_BAN_NVS_KEY);
        if (err == ESP_ERR_NVS_NOT_FOUND) {
            err = ESP_OK;
        }
    } else {
        err = nvs_set_blob(handle, ROUTER_BAN_NVS_KEY, blob, len);
    }
    if (err == ESP_OK) {
        err = nvs_commit(handle);
    }
    nvs_close(handle);
    return err;
}

void core_router_ban_load(void)
{
    if (!s_store_mutex) { // once, before any HTTP handler can run
        s_store_mutex = xSemaphoreCreateMutexStatic(&s_store_mutex_buf);
    }
    if (g_storage_degraded) {
        return;
    }

    nvs_handle_t handle;
    uint8_t blob[ROUTER_BAN_BLOB_MAX];
    size_t len = sizeof(blob);
    br_core_router_ban_list_t list;

    const esp_err_t open_err = nvs_open(ROUTER_BAN_NVS_NAMESPACE, NVS_READONLY, &handle);
    if (open_err != ESP_OK) {
        if (open_err != ESP_ERR_NVS_NOT_FOUND) { // the namespace does not exist before the first write
            ESP_LOGW(TAG, "reading the router ban list: nvs_open: %s, using an empty list", esp_err_to_name(open_err));
        }
        return;
    }
    const esp_err_t err = nvs_get_blob(handle, ROUTER_BAN_NVS_KEY, blob, &len);
    nvs_close(handle);
    if (err == ESP_ERR_NVS_NOT_FOUND) {
        return;
    }
    if (err != ESP_OK) { // ESP_ERR_NVS_INVALID_LENGTH: longer than 16 entries
        ESP_LOGW(TAG, "reading the router ban list: %s, using an empty list", esp_err_to_name(err));
        return;
    }
    if (len == 0) {
        return;
    }
    if (br_core_router_ban_from_blob(&list, blob, len) != ESP_OK) {
        ESP_LOGW(TAG, "stored router ban list does not parse (%u bytes), using an empty list", (unsigned)len);
        return;
    }

    taskENTER_CRITICAL(&s_list_lock);
    s_list = list;
    taskEXIT_CRITICAL(&s_list_lock);
    if (list.count > 0) {
        ot_port_set_address_solicit_filter(router_ban_filter, NULL);
        ESP_LOGI(TAG, "router ban list: %u entries", (unsigned)list.count);
    }
}

// With the OpenThread lock held: what pick_release needs about `ext` and `given_id` from the router table.
static void read_release_inputs(otInstance *instance, const uint8_t ext[8], int given_id,
                                br_core_router_ban_release_in_t *in)
{
    in->table_id = -1;
    in->given_id = given_id;
    in->given_allocated = false;
    in->given_other_address = false;
    for (int id = 0; id <= ROUTER_ID_MAX; id++) {
        otRouterInfo info;

        if (otThreadGetRouterInfo(instance, (uint16_t)id, &info) != OT_ERROR_NONE || !info.mAllocated) {
            continue;
        }
        const bool known = !ext_is_zero(info.mExtAddress.m8); // all zeros: the table does not know the address
        const bool same = known && memcmp(info.mExtAddress.m8, ext, 8) == 0;
        if (same && in->table_id < 0) {
            in->table_id = id;
        }
        if (id == given_id) {
            in->given_allocated = true;
            in->given_other_address = known && !same;
        }
    }
}

esp_err_t br_core_router_ban_add(const uint8_t ext[8], bool release, int router_id,
                                 br_core_router_ban_add_result_t *result)
{
    ESP_RETURN_ON_FALSE(ext && result, ESP_ERR_INVALID_ARG, TAG, "no address or result output");
    memset(result, 0, sizeof(*result));
    result->release = BR_CORE_ROUTER_BAN_RELEASE_NOT_ASKED;
    if (router_id < -1 || router_id > ROUTER_ID_MAX) {
        result->invalid = BR_CORE_ROUTER_BAN_INVALID_ROUTER_ID;
        ESP_LOGE(TAG, "router id %d out of range", router_id);
        return ESP_ERR_INVALID_ARG;
    }
    ESP_RETURN_ON_FALSE(!g_storage_degraded, ESP_ERR_INVALID_STATE, TAG, "storage is unavailable");
    ESP_RETURN_ON_FALSE(s_store_mutex, ESP_ERR_INVALID_STATE, TAG, "br_core_note_storage_init was not called");

    const esp_err_t lock_err = core_ot_lock_while(core_ot_usable, LEADER_LOCK_MS);
    const bool locked = lock_err == ESP_OK;
    otInstance *instance = locked ? esp_openthread_get_instance() : NULL;
    otDeviceRole role = OT_DEVICE_ROLE_DISABLED;

    if (locked) {
        role = otThreadGetDeviceRole(instance);
        if (memcmp(otLinkGetExtendedAddress(instance)->m8, ext, 8) == 0) {
            core_ot_unlock();
            result->invalid = BR_CORE_ROUTER_BAN_INVALID_OWN_ADDRESS;
            ESP_LOGW(TAG, "router ban: this board's own address cannot be listed");
            return ESP_ERR_INVALID_ARG;
        }
        // router_id is only read with release (spec section 5), so only then can it be this board's own.
        if (release && router_id >= 0 && (role == OT_DEVICE_ROLE_ROUTER || role == OT_DEVICE_ROLE_LEADER) &&
                router_id == (int)(otThreadGetRloc16(instance) >> 10)) {
            core_ot_unlock();
            result->invalid = BR_CORE_ROUTER_BAN_INVALID_ROUTER_ID;
            ESP_LOGW(TAG, "router ban: router id %d is this board's own", router_id);
            return ESP_ERR_INVALID_ARG;
        }
    }

    // The mutex covers the copy, the NVS write and the RAM update, so concurrent callers cannot interleave them. The
    // filter may count refusals meanwhile: RAM gets the same add, not the copy.
    br_core_router_ban_list_t copy;
    esp_err_t err = ESP_OK;
    bool was_empty = false;

    xSemaphoreTake(s_store_mutex, portMAX_DELAY);
    copy_list(&copy);
    const br_core_router_ban_add_t outcome = br_core_router_ban_list_add(&copy, ext);
    if (outcome == BR_CORE_ROUTER_BAN_FULL) {
        result->full = true;
        err = ESP_ERR_NO_MEM;
    } else if (outcome == BR_CORE_ROUTER_BAN_PRESENT) {
        if (s_store_uncertain) {
            err = store_list(&copy); // the RAM list as it is: an earlier failed write may have left another one stored
        }
    } else {
        err = store_list(&copy);
        if (err == ESP_OK) {
            taskENTER_CRITICAL(&s_list_lock);
            was_empty = s_list.count == 0;
            br_core_router_ban_list_add(&s_list, ext);
            taskEXIT_CRITICAL(&s_list_lock);
            if (was_empty) {
                ot_port_set_address_solicit_filter(router_ban_filter, NULL);
            }
        }
    }
    xSemaphoreGive(s_store_mutex);
    if (err != ESP_OK) {
        if (locked) {
            core_ot_unlock();
        }
        if (result->full) {
            ESP_LOGW(TAG, "router ban: the list is full (%d entries)", BR_CORE_ROUTER_BAN_MAX);
        } else {
            ESP_LOGE(TAG, "router ban: storing the list: %s", esp_err_to_name(err));
        }
        return err;
    }
    result->added = outcome == BR_CORE_ROUTER_BAN_ADDED;

    char text[BR_CORE_ROUTER_BAN_TEXT_LEN + 1];
    br_core_router_ban_format(ext, text);
    if (result->added) {
        ESP_LOGI(TAG, "router ban: %s listed", text);
    }

    if (!release) {
        if (locked) {
            core_ot_unlock();
        }
        return ESP_OK;
    }
    if (!locked) {
        result->release = lock_err == ESP_ERR_TIMEOUT ? BR_CORE_ROUTER_BAN_RELEASE_BUSY
                          : BR_CORE_ROUTER_BAN_RELEASE_NOT_LEADER;
        return ESP_OK;
    }

    br_core_router_ban_release_in_t in = {
        .leader = core_br_running() && role == OT_DEVICE_ROLE_LEADER,
        .table_id = -1,
        .given_id = router_id,
    };
    if (in.leader) {
        read_release_inputs(instance, ext, router_id, &in);
    }
    uint8_t id = 0;
    result->release = br_core_router_ban_pick_release(&in, &id);
    otError ot_err = OT_ERROR_NONE;
    if (result->release == BR_CORE_ROUTER_BAN_RELEASE_DONE) {
        ot_err = otThreadReleaseRouterId(instance, id);
        if (ot_err != OT_ERROR_NONE) {
            result->release = BR_CORE_ROUTER_BAN_RELEASE_FAILED;
            strlcpy(result->release_error, otThreadErrorToString(ot_err), sizeof(result->release_error));
        }
    }
    core_ot_unlock();

    if (result->release == BR_CORE_ROUTER_BAN_RELEASE_DONE) {
        ESP_LOGI(TAG, "router ban: released router id %u of %s", (unsigned)id, text);
    } else if (result->release == BR_CORE_ROUTER_BAN_RELEASE_FAILED) {
        ESP_LOGW(TAG, "router ban: releasing router id %u of %s: %s", (unsigned)id, text, result->release_error);
    }
    return ESP_OK;
}

esp_err_t br_core_router_ban_remove(const uint8_t ext[8])
{
    ESP_RETURN_ON_FALSE(ext, ESP_ERR_INVALID_ARG, TAG, "no address");
    ESP_RETURN_ON_FALSE(!g_storage_degraded, ESP_ERR_INVALID_STATE, TAG, "storage is unavailable");
    ESP_RETURN_ON_FALSE(s_store_mutex, ESP_ERR_INVALID_STATE, TAG, "br_core_note_storage_init was not called");

    br_core_router_ban_list_t copy;
    esp_err_t err = ESP_OK;

    xSemaphoreTake(s_store_mutex, portMAX_DELAY);
    copy_list(&copy);
    if (!br_core_router_ban_list_remove(&copy, ext)) {
        if (s_store_uncertain) {
            // The RAM list as it is: an earlier failed write may have left this address stored. A failure here stays
            // noted for the next call; the caller's answer is still "not listed".
            const esp_err_t store_err = store_list(&copy);

            if (store_err != ESP_OK) {
                ESP_LOGE(TAG, "router ban: storing the list again: %s", esp_err_to_name(store_err));
            }
        }
        err = ESP_ERR_NOT_FOUND;
    } else {
        err = store_list(&copy);
        if (err == ESP_OK) {
            taskENTER_CRITICAL(&s_list_lock);
            br_core_router_ban_list_remove(&s_list, ext);
            const bool now_empty = s_list.count == 0;
            taskEXIT_CRITICAL(&s_list_lock);
            if (now_empty) {
                ot_port_set_address_solicit_filter(NULL, NULL);
            }
        }
    }
    xSemaphoreGive(s_store_mutex);
    if (err == ESP_ERR_NOT_FOUND) {
        return err; // not logged: a caller's mistake, answered with 404
    }
    ESP_RETURN_ON_ERROR(err, TAG, "router ban: storing the list");

    char text[BR_CORE_ROUTER_BAN_TEXT_LEN + 1];
    br_core_router_ban_format(ext, text);
    ESP_LOGI(TAG, "router ban: %s removed", text);
    return ESP_OK;
}

void br_core_router_ban_read(br_core_router_ban_snapshot_t *out)
{
    if (!out) {
        return;
    }
    memset(out, 0, sizeof(*out));
    for (size_t i = 0; i < BR_CORE_ROUTER_BAN_MAX; i++) {
        out->router_id[i] = -1;
    }

    const esp_err_t lock_err = core_ot_lock_while(core_ot_usable, STATUS_LOCK_MS);
    copy_list(&out->list);
    out->now_us = esp_timer_get_time();

    if (lock_err == ESP_ERR_TIMEOUT) {
        out->partial = true;
        out->state_known = false;
        return;
    }
    out->state_known = true;
    if (lock_err != ESP_OK) {
        out->state = BR_CORE_ROUTER_BAN_NOT_RUNNING;
        return;
    }

    otInstance *instance = esp_openthread_get_instance();
    const otDeviceRole role = otThreadGetDeviceRole(instance);
    const bool attached = role == OT_DEVICE_ROLE_CHILD || role == OT_DEVICE_ROLE_ROUTER || role == OT_DEVICE_ROLE_LEADER;

    out->state = br_core_router_ban_state(core_br_running(), attached, role == OT_DEVICE_ROLE_LEADER);
    if (out->state == BR_CORE_ROUTER_BAN_ACTIVE && out->list.count > 0) {
        for (int id = 0; id <= ROUTER_ID_MAX; id++) {
            otRouterInfo info;

            if (otThreadGetRouterInfo(instance, (uint16_t)id, &info) != OT_ERROR_NONE || !info.mAllocated ||
                    ext_is_zero(info.mExtAddress.m8)) {
                continue;
            }
            const int index = br_core_router_ban_list_find(&out->list, info.mExtAddress.m8);
            if (index >= 0 && out->router_id[index] < 0) {
                out->router_id[index] = id;
            }
        }
    }
    core_ot_unlock();
}
