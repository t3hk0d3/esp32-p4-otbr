#pragma once

// Pure helpers of device_api (no esp_http_server, no OpenThread): host-tested in test_host/.

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include "esp_err.h"

#ifdef __cplusplus
extern "C" {
#endif

/* ---- json_out.c: bounded JSON writer ---- */

typedef struct {
    char *buf;
    size_t cap;
    size_t len;
    bool overflow; /**< the output did not fit; buf holds a truncated, NUL-terminated prefix */
} json_out_t;

void json_out_init(json_out_t *w, char *buf, size_t cap);
/** Append raw text (keys, punctuation). */
void json_out_raw(json_out_t *w, const char *text);
/** Append a quoted, escaped string; NULL writes null. */
void json_out_str(json_out_t *w, const char *text);
void json_out_uint(json_out_t *w, uint32_t value);
void json_out_u64(json_out_t *w, uint64_t value);
void json_out_int(json_out_t *w, int32_t value);
void json_out_bool(json_out_t *w, bool value);

/* ---- json_err.c: error bodies and esp_err mapping ---- */

typedef struct {
    int http_status;
    const char *code; /**< short machine-readable error code */
    const char *detail; /**< default human-readable detail, NULL when the caller supplies one */
} device_api_error_t;

/** `{"error": code, "detail": detail}`. Returns the length, or -1 when it does not fit `cap` (nothing is truncated). */
int device_api_error_json(char *buf, size_t cap, const char *code, const char *detail);

/** Status line text for the codes device_api sends, e.g. 409 -> "409 Conflict". */
const char *device_api_status_line(int http_status);

/** Error of a bundle update (esp_br_ota_from_httpd, esp_br_http_ota). */
device_api_error_t device_api_map_ota_error(esp_err_t err);

/**
 * Error of the GitHub update's bundle step (esp_br_http_ota): as device_api_map_ota_error, except ESP_ERR_INVALID_ARG
 * (a redirect without Location: the server's fault, as POST /device/update takes no arguments) is 502 transfer_failed.
 */
device_api_error_t device_api_map_update_bundle_error(esp_err_t err);

/**
 * GET /device/sniffer.pcap without a channel: the capture uses the channel of the active dataset. http_status 0 = go on;
 * 503 "busy" when the OpenThread state could not be read (retry; the dataset is unknown, not absent); 400 "no_channel"
 * when it was read and there is no dataset.
 */
device_api_error_t device_api_pcap_default_channel_error(bool ot_state_valid, bool has_dataset);

/** Error of builtin_rcp_push_firmware (RADIO_MUX_ERR_PEER_CONNECTED, the proxy's refusal: 409 "c6_busy"). */
device_api_error_t device_api_map_push_error(esp_err_t err);

/**
 * Error of builtin_rcp_rom_recover: ESP_ERR_NOT_SUPPORTED (no jumper) 412, RADIO_MUX_ERR_PEER_CONNECTED 409 "c6_busy",
 * ESP_ERR_INVALID_STATE 409, anything else 502.
 */
device_api_error_t device_api_map_recover_error(esp_err_t err);

/**
 * The 412 "no_jumper" of POST /device/radio/recover and GET /device/radio/log. `jumper_on` is the running state of the
 * maintenance jumper setting: on, the detail says the jumper is not detected; off, that it is off in settings.
 */
device_api_error_t device_api_no_jumper_error(bool jumper_on);

/**
 * Whole reply of POST /device/radio/recover from the result of builtin_rcp_rom_recover and the state after the restart.
 * `err` ESP_OK: *http_status 200 and `{"recovered":true,"rcp":<installed version | "no rcp firmware" | "unknown">,"mode":<mode name>,
 * "detail":<text>}` (BR_RUNNING: the RCP in its slot runs; otherwise `fault_reason` and, without RCP firmware, the upload hint; the restart finding no RCP firmware is not a failure of the recovery); otherwise the mapped error and its
 * `{"error","detail"}` body (`err_detail` replaces the default detail when not empty). Returns the body length, -1 if it does not fit.
 * `thread_on_c6` false (OpenThread runs on another channel, or none): the board mode and `fault_reason` are that
 * channel's, so the detail describes only the C6 (its RCP firmware in the slot, or the upload hint); "mode" stays the
 * board mode.
 */
int device_api_recover_reply(esp_err_t err, const char *err_detail, int mode, bool thread_on_c6, const char *fault_reason,
                             bool rcp_known, const char *rcp_installed, char *buf, size_t cap, int *http_status);

/**
 * Why a C6 job (POST /device/radio/firmware, /device/radio/recover, an update that installs the RCP) is refused before
 * it starts: "OpenThread is being moved to another radio" while a move runs (`moving`, whatever the channel); in board
 * mode `mode`, "a capture is running" (SNIFFER) or "the border router is starting" (STARTING), only when the job stops
 * OpenThread (`thread_on_c6`: Thread is stored on the built-in channel); NULL (allowed) otherwise. With Thread on
 * another channel the mode is that channel's, and the job leaves it alone.
 */
const char *device_api_radio_job_busy(int mode, bool thread_on_c6, bool moving);

/**
 * Whether POST /device/radio/recover keeps waiting before it reads the board mode for its reply: while Thread is on the
 * C6 (`thread_on_c6`) and still STARTING. The recovery returns once the C6 is ready or in fault; Thread acts on that
 * (its start, or RADIO_FAULT "no rcp firmware") a moment later on its own task.
 */
bool device_api_recover_waits(int mode, bool thread_on_c6);

/** Error of netcfg_set_trial (PUT /device/network): ESP_ERR_INVALID_ARG 400 "invalid_config" (the caller puts the field in detail). */
device_api_error_t device_api_map_network_set_error(esp_err_t err);

/** Error of netcfg_confirm: ESP_ERR_INVALID_STATE 409 "no_trial", ESP_ERR_NOT_ALLOWED 403 "wrong_interface". */
device_api_error_t device_api_map_network_confirm_error(esp_err_t err);

/* ---- limits.c: request validation before anything destructive happens ---- */

/** Content-Length check: 0 = acceptable, 400 for a missing/zero length, 413 for more than `max` bytes. */
int device_api_length_check(size_t len, size_t max);

/**
 * Check a from_url / ota url: error.http_status 0 = acceptable (http:// or https://, the latter verified against the
 * certificate bundle), or 400 "invalid_request" (empty, other scheme, no host).
 */
device_api_error_t device_api_check_url(const char *url);

/** `{"installed": "<version>"}` or `{"installed": null}` when `known` is false or the version is empty. -1 if it does not fit. */
int device_api_installed_json(char *buf, size_t cap, bool known, const char *version);

/* ---- query.c: query string parameters ---- */

/**
 * Value of `key` in a raw URL query ("a=1&b=x%20y"), percent-decoded ('+' stays '+'), NUL-terminated in `out`.
 * ESP_ERR_NOT_FOUND without the key, ESP_ERR_INVALID_SIZE if the value does not fit `cap`, ESP_ERR_INVALID_ARG for a
 * bad percent escape or NULL arguments. A key without '=' has the empty value.
 */
esp_err_t device_api_query_value(const char *query, const char *key, char *out, size_t cap);

/** As device_api_query_value, parsed as a decimal number in [min, max]; ESP_ERR_INVALID_ARG if it is not one. */
esp_err_t device_api_query_uint(const char *query, const char *key, uint32_t min, uint32_t max, uint32_t *out);

/* ---- long_op.c: one long operation at a time ---- */

typedef enum {
    DEVICE_API_OP_OTA,        /**< bundle update (upload or URL) */
    DEVICE_API_OP_RADIO_PUSH, /**< RCP firmware push */
    DEVICE_API_OP_ROM_RECOVER, /**< ROM recovery of the C6 base image; shares the slot with OTA and the push */
    DEVICE_API_OP_UPDATE_CHECK, /**< versions.txt fetch of GET /device/update?check=true; shares the slot (one HTTP client) */
    DEVICE_API_OP_PCAP,       /**< pcap stream; independent of the others */
    DEVICE_API_OP_RADIO_MOVE, /**< OpenThread moving to another radio channel (PUT /device/channels 202); shared slot */
} device_api_op_t;

/**
 * True and the operation is recorded when nothing conflicts: OTA, RADIO_PUSH, ROM_RECOVER, UPDATE_CHECK and RADIO_MOVE
 * exclude each other and themselves.
 */
bool device_api_op_try_begin(device_api_op_t op);
/**
 * True while an OTA, a firmware push, a ROM recovery or a move holds the shared slot (a successful OTA keeps it until
 * the reboot). False for an update check: it changes nothing and never defers a reboot.
 */
bool device_api_op_long_running(void);
/** True while `op` (not PCAP) holds the shared slot (a read). */
bool device_api_op_holds(device_api_op_t op);
/** True while a capture stream holds the pcap slot (a read: the slot is not taken). */
bool device_api_op_pcap_running(void);
/** Release the operation. An OTA that succeeded is deliberately never released: the update waits for its reboot. */
void device_api_op_end(device_api_op_t op);
/** Text for the 409 that follows a refused device_api_op_try_begin(op). */
const char *device_api_op_busy_detail(device_api_op_t op);

/* ---- status_json.c: GET /device/status ---- */

/** pd_state of a status whose OpenThread part could not be read (the OpenThread lock was busy): pd.state is null. */
#define DEVICE_API_PD_STATE_UNKNOWN (-2)

#define DEVICE_API_MAX_IPV6 6
#define DEVICE_API_ADDR_LEN 48

#define DEVICE_API_TREL_PEERS_MAX 8
#define DEVICE_API_TREL_PREF_NONE (-1) /**< the neighbour does not use that radio: written as null */

typedef struct {
    char ext_address[17];
    char ext_pan_id[17];
    bool same_network;
    bool neighbor;     /**< false: "preference" is null */
    int16_t pref_154;  /**< 0..255 or DEVICE_API_TREL_PREF_NONE */
    int16_t pref_trel; /**< 0..255 or DEVICE_API_TREL_PREF_NONE */
    char address[48]; /**< "[ipv6]:port" */
} device_api_trel_peer_t;

/** TREL part of the status (a copy of br_core_trel_t). */
typedef struct {
    bool built;       /**< false: "trel" is null */
    bool enabled;
    bool state_valid; /**< false: active, peers, peers_other and the counters are null, peer_list is empty */
    bool active;
    uint32_t peers;       /**< of the board's Thread network */
    uint32_t peers_other; /**< of other Thread networks */
    uint64_t tx_packets, tx_failures, rx_packets;
    size_t peer_count;
    device_api_trel_peer_t peer_list[DEVICE_API_TREL_PEERS_MAX];
} device_api_trel_t;

/**
 * Thread identity of the status: JSON null unless the mode is BR_RUNNING; null fields and "partial" without the state;
 * null fields but the role without an active dataset (the rest would be OpenThread's defaults).
 */
typedef struct {
    bool present;     /**< the mode is BR_RUNNING; false: "thread" is null */
    bool valid;       /**< OpenThread's state was read; false: every field is null and "partial" is true */
    bool has_dataset; /**< with valid: an active dataset is stored; false: all but role are null (no "partial") */
    int role;         /**< otDeviceRole; a value device_api_role_name does not know is written as null */
    char network_name[17];
    uint8_t channel;
    uint16_t pan_id;
    uint8_t ext_pan_id[8];
} device_api_thread_status_t;

typedef struct {
    int mode;                   /**< br_core_mode_t */
    const char *app_version;
    int app_slot;
    bool rcp_installed_known;   /**< false: the probe failed, rcp.installed is null */
    const char *rcp_installed;  /**< "" = no valid RCP firmware */
    bool rcp_compatible;
    bool rcp_compatible_known;  /**< false: OpenThread never ran on the C6 this boot, rcp.compatible is null */
    bool jumper_present;
    bool jumper_enabled;        /**< the stored maintenance jumper setting (applies at the next restart) */
    bool jumper_restart_required; /**< the stored setting differs from the running one */
    const char *radio_chip;     /**< RADIO_CHIP_ID of this build ("esp32c6"/"esp32c5") */
    const char *radio_wrong_chip; /**< the chip found when the radio is another family; NULL or "" = none (field absent) */
    bool jumper_recovery_failed; /**< a ROM recovery failed and none worked since */
    const char *base_expected;
    const char *base_installed;
    const char *ipv4;           /**< "" = none */
    char ipv6[DEVICE_API_MAX_IPV6][DEVICE_API_ADDR_LEN];
    size_t ipv6_count;
    int pd_state;               /**< otBorderRoutingDhcp6PdState; -1 = border router not initialised; DEVICE_API_PD_STATE_UNKNOWN = not read (JSON null) */
    const char *pd_prefix;
    bool sniffer_active;
    bool sniffer_ended_by_fault;
    uint8_t sniffer_channel;
    uint32_t sniffer_frames;
    uint32_t sniffer_drops;
    uint32_t sniffer_elapsed_s;
    uint32_t sniffer_duration_s;
    const char *fault_reason;   /**< "" = none (JSON null) */
    bool storage_ok;            /**< false: NVS did not initialise (degraded boot) */
    bool routing_started;       /**< false: routing is not running, "routing" is null */
    int routing_method;         /**< routing_method_t */
    int routing_omr_mode;       /**< routing_omr_mode_t */
    uint8_t routing_announced_count;
    uint8_t routing_peers_established; /**< written only with ROUTING_METHOD_BGP (null otherwise) */
    uint8_t routing_peers_configured;  /**< written only with ROUTING_METHOD_BGP (null otherwise) */
    device_api_trel_t trel;
    device_api_thread_status_t thread;
    uint32_t uptime_s;          /**< seconds since boot */
    const char *otbr_channel;   /**< id of the channel stored in mode otbr; NULL or "" = none (JSON null) */
    const char *zigbee_channel; /**< id of the channel in mode ziggurat; NULL or "" = none (JSON null) */
} device_api_status_t;

/** Size of the buffer of the /device/status body (the handler's, and the host test's widest-case check). */
#define STATUS_BODY_MAX 3072

/** Name of an otDeviceRole: "disabled", "detached", "child", "router", "leader"; NULL for any other value. */
const char *device_api_role_name(int role);

/** Name of a br_core_mode_t: "STARTING", "BR_RUNNING", "SNIFFER", "RADIO_FAULT", "NO_RADIO" ("UNKNOWN" otherwise). */
const char *device_api_mode_name(int mode);

/** The /device/status body. Returns its length, or -1 when `cap` is too small. */
int device_api_status_json(char *buf, size_t cap, const device_api_status_t *status);

/* ---- topology.c: POST /device/topology ---- */

typedef struct {
    int status;      /**< 202, 409, 500 or 503 */
    const char *error; /**< error code; NULL on 202 */
    char detail[64];   /**< error detail; "" on 202 */
} device_api_topology_reply_t;

/**
 * Reply of POST /device/topology. Checks in order: `mode`, a br_core_mode_t (not BR_RUNNING: 409 busy "mode <MODE>"),
 * `long_op_busy` (409 busy with `long_op_detail`), `pcap_busy` (409 busy with `pcap_detail`), then `start_err`, the
 * result of mesh_scan_start: ESP_OK and ESP_ERR_INVALID_STATE (a scan already runs; the caller joins it) 202;
 * ESP_ERR_NOT_ALLOWED (the mode left BR_RUNNING; the caller re-reads it and passes it as `mode`) 409 busy
 * "mode <MODE>"; ESP_ERR_NOT_FINISHED 409 busy; ESP_ERR_NO_MEM 500 no_memory; ESP_ERR_NOT_SUPPORTED (mesh_scan never
 * initialised) 503 busy "topology scan unavailable"; anything else (ESP_ERR_TIMEOUT, ESP_FAIL) 503 busy
 * "OpenThread is busy, retry".
 */
void device_api_topology_start_reply(esp_err_t start_err, int mode, bool long_op_busy, const char *long_op_detail,
                                     bool pcap_busy, const char *pcap_detail, device_api_topology_reply_t *out);

#ifdef __cplusplus
}
#endif
