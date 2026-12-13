// Shared between br_core.c (the OpenThread state machine's operations, the boot, the C6 jobs) and br_core_radio.c
// (OpenThread on a radio mux channel). Not part of br_core's API.
#pragma once

#include <stdatomic.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "esp_err.h"
#include "esp_netif.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "freertos/task.h"
#include "mode_fsm.h"
#include "radio_mux.h"

#define BOOT_WAIT_MS 180000
// Longest a stop waits for the open OpenThread sessions. The web server's callback waits end within ~0.25 s of the
// REST flag going off, so this only bounds a session held by slow HTTP I/O or a stuck OpenThread call.
#define SESSION_DRAIN_MS 45000
#define BRINGUP_WAIT_MS 60000
#define STATUS_LOCK_MS 100
#define LEADER_LOCK_MS 1000 // the PUT /device/thread and br_core_router_ban_add wait for the OpenThread lock

typedef struct {
    StaticSemaphore_t mutex_storage;
    SemaphoreHandle_t mutex;     // guards the fields below
    // Two waiters never share one binary semaphore: a give wakes only one of them, the other waits out its timeout.
    SemaphoreHandle_t boot_done; // br_core_start's wait: the boot's radio is settled (NO_RADIO, a fault, br_radio's op)
    SemaphoreHandle_t init_done; // core_radio_ot_start's wait: the OpenThread task's init ended (ready, fault, parked)
    SemaphoreHandle_t loop_done; // given by the OpenThread task when it left the main loop for a firmware push
    SemaphoreHandle_t bringup_done; // given when the border router task ended
    SemaphoreHandle_t sessions_done; // given when the last open OpenThread session closed
    esp_netif_t *backbone;
    esp_netif_t *ot_netif;
    TaskHandle_t ot_task;
    char fault_reason[64];
    bool rcp_compatible;       // OpenThread accepted the C6's RCP at its last start on the C6 (set_compatible)
    bool rcp_compatible_known; // OpenThread has judged the C6's RCP this boot (false: Thread never ran on the C6)
    bool ot_ready;             // OpenThread runs and takes calls; cleared before a push tears it down
    bool ot_initialised;       // esp_openthread_init succeeded and not yet torn down
    bool init_abandoned;       // OpenThread's start was abandoned half-way (its SPI driver stays registered): only a reboot restarts it
    bool address_seen;
    bool bringup_started;
    bool border_router_up;
    bool loop_running;
    bool push_pending;         // a firmware push asked the OpenThread task to leave its main loop
    uint32_t ot_sessions;      // open br_core_ot_session_begin sessions; teardown waits for 0
    bool started;
    bool mdns_started;
    char mdns_hostname[64]; // as given to br_core_mdns_start, for the retry in br_core_start
    char mdns_instance[64];
} core_state_t;

extern core_state_t g_core;
extern bool g_storage_degraded; // storage_init failed: OpenThread does not start
extern mode_fsm_t g_fsm;        // the only owner of the board mode

/* ---- br_core.c ---- */

void core_set_reason(const char *reason);
// Radio fault: the Thread REST API off, the reason, RADIO_FAULT; br_core_start's wait ends.
void core_enter_fault(const char *reason);
// Stops everything OpenThread owns (main loop, border router, netif, esp_openthread_deinit). Not from the OT task.
void core_teardown_openthread(void);
// After ot_ready was cleared: false when sessions stay open longer than `wait_ms`.
bool core_wait_sessions_closed(uint32_t wait_ms);
bool core_ot_ready_now(void);
// OpenThread takes calls (every mode but RADIO_FAULT) / OpenThread is ready and the mode is BR_RUNNING.
bool core_ot_usable(void);
bool core_br_running(void);
// Opens an OpenThread session and takes the OpenThread lock within `wait_ms` while `usable()` holds (before and after
// the wait). ESP_ERR_INVALID_STATE when it does not hold or no session opens, ESP_ERR_TIMEOUT when the lock was not
// free in time; nothing stays open on either. On ESP_OK the caller ends with core_ot_unlock.
esp_err_t core_ot_lock_while(bool (*usable)(void), uint32_t wait_ms);
// Releases the OpenThread lock taken by core_ot_lock_while and ends its session.
void core_ot_unlock(void);
esp_err_t core_start_ot_task(void);
// ot_log.c / br_core.c: OpenThread's log level follows the OPENTHREAD component level.
void br_core_ot_log_start(void);        // registers the level listener (br_core_start)
void br_core_ot_log_apply_locked(void); // otLoggingSetLevel with the level in force; the OpenThread lock must be held
void core_ot_log_push(void);            // applies the level now, from the applying task, when OpenThread can be called
bool core_backbone_has_ip6(void);
// The C6's rcp.compatible verdict (known from now on), whatever channel OpenThread runs on.
void core_set_c6_compatible(bool compatible);

/* ---- br_core_router_ban.c ---- */

// Loads the stored router ban list into RAM and registers the filter when it is not empty (br_core_note_storage_init,
// before OpenThread starts). Nothing is read when storage is degraded.
void core_router_ban_load(void);

/* ---- br_core_radio.c ---- */

// The channel OpenThread runs on (NULL when stopped), and whether it went (detached or GONE).
radio_mux_chan_t *core_radio_chan(void);
bool core_radio_gone(void);
// esp_openthread_mux_set for that channel (before every esp_openthread_init).
void core_radio_mux_set(void);
// Wakes br_radio: it acts on the orchestrator's latest input (and a move, a retry).
void core_radio_notify(void);
// mode_fsm's mode_changed op: Thread's new state to the orchestrator (its reason follows from br_radio). Never blocks.
void core_radio_mode_changed(br_core_mode_t mode);
// The boot of the OTBR channel (from br_core_start).
void core_radio_boot(void);
// OpenThread stopped (no session drain) and its channel forgotten.
void core_radio_stop_openthread(void);
#ifdef OTBR_TEST_BUILD
// ot_start_abandon: whether the start on channel `id` is to end as an abandoned one (the setting is used up then).
bool core_test_take_start_abandon(const char *id);
#endif
// The mode_fsm channel operations.
esp_err_t core_radio_probe_channel(const char *id, char *err, size_t cap);
esp_err_t core_radio_ot_start(const char *id);
esp_err_t core_radio_ot_stop(void);
esp_err_t core_radio_store_otbr(const char *from, const char *to);
