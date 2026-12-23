#pragma once

// /device/channels bodies and decisions (spec docs/superpowers/specs/2026-11-06-radio-channel-mux-design.md, section
// API). Pure: host-tested in test_host/. Apart from device_api_priv.h so that the components that include that header
// by path do not need radio_mux.

#include <stdbool.h>
#include <stddef.h>
#include "esp_err.h"
#include "device_api_priv.h"
#include "radio_mux.h"

#ifdef __cplusplus
extern "C" {
#endif

// The GET body of RADIO_MUX_CHANNELS_MAX channels and every mode instance with every text at its longest (escaped,
// 19840 bytes); a host test checks it.
#define DEVICE_API_CHANNELS_BODY_MAX 20480
// One channel (the PUT reply), with "reboot" (1961 bytes at its longest).
#define DEVICE_API_CHANNEL_BODY_MAX 2048
// A PUT body: every field with the longest host fits several times over.
#define DEVICE_API_CHANNEL_PUT_MAX 512

/**
 * The GET /device/channels body: {"available_modes":["off",...],"channels":[<channel>...]}; available_modes lists the
 * modes in the snapshot's set (off, otbr, ziggurat, rcp-proxy: enum order; unavailable and invalid never), channels
 * are in snapshot order. A channel is
 * {"id","kind","label","mode","stored_mode","state","error","line":{"baud","flow_control"},
 *  "usb":{"vid","pid","serial","driver"}|null,
 *  "uart":{"port","pins":{"tx","rx","rts","cts","reset"}}|null,"caps":{"firmware_update","hw_reset","flow_control"},
 *  "rcp_proxy":{"direction","adapter","port","host","framing","state","peer","last_error"}|null,
 *  "firmware":{"type","version","chip","baud","source","at"}|null,
 *  "counters":{"frames_in","frames_out","bytes_in","bytes_out","drops","resets","rx_errors","uart_errors"}}.
 * kind "builtin", "usb" or "uart" (a radio wired to the header: usb is null, uart has its UART number, 2 + index, and its
 * pins, null for a role not wired; uart is null for the others); the top level ends with "uart_max":2 (after
 * "usb_open_max"); error, usb.serial, usb.driver, rcp_proxy.state, .peer and .last_error, firmware.version, .chip,
 * .baud (0) and .at (0: the clock was not set) are null when empty; error is the channel's reason, or, when it has none
 * and its proxy is in backoff, the proxy's last_error; usb.vid and .pid are 4 lowercase hex digits; usb is null for
 * the C6; rcp_proxy (the stored settings) is null for a USB device without a driver, where no mode runs; firmware is
 * null without a record. Returns the length, or -1 when `cap` is too small.
 */
int device_api_channels_json(char *buf, size_t cap, const radio_mux_snapshot_t *s);

/** One channel object as in device_api_channels_json; with `reboot`, ,"reboot":true closes it (the PUT reply). */
int device_api_channel_json(char *buf, size_t cap, const radio_mux_chan_info_t *c, bool reboot);

/** The 202 body of a move: {"moving":true,"moved_from":"<id>"} ("" or NULL: null). */
int device_api_channel_moving_json(char *buf, size_t cap, const char *moved_from);

/**
 * Parse a POST /device/channels body (add a wired radio): an object with "kind" ("uart", required), "label" (a string of
 * 1 to RADIO_MUX_LABEL_MAX - 1 bytes, required), "pins" (an object: "tx", "rx", "rts", "cts", "reset", each an integer
 * 0..54 or null; not given is null; required to be an object) and optionally "baud" (an accepted line speed) and
 * "flow_control" (boolean); other top-level keys are ignored. Fills `label`, `pins` (-1 for a role not given) and `line`
 * (zeroed, only has_baud/baud and has_flow/flow set, as radio_mux_uart_add reads it). Whether the pins make sense is the
 * mux's to refuse. ESP_ERR_INVALID_ARG with *bad_field naming the field: "body" (not a JSON object), "kind", "label",
 * "pins", "pins.<role>" (also an unknown role: "pins.<key>"), "baud", "flow_control"; *bad_field NULL on ESP_OK.
 */
esp_err_t device_api_channel_post_parse(const char *body, char label[RADIO_MUX_LABEL_MAX], radio_mux_uart_pins_t *pins,
                                        radio_mux_set_req_t *line, const char **bad_field);

/**
 * Parse a PUT /device/channels/{id} body: an object with any of "mode" (a settable mode name: not "unavailable"),
 * "baud" (an accepted line speed), "flow_control" (boolean), "rcp_proxy" (an object with any of "direction" listen|
 * connect, "adapter" tcp|udp, "port" 1..65535, "host" a string of at most 63 bytes, "framing" hdlc|raw, and "kick"
 * (boolean, never stored)), and, for a wired radio, "label" (as in POST) and "pins" (as in POST: has_pins, a role not
 * given or null is -1). Fields not given are not set (has_* false, their proxy_fields bit clear, the proxy values
 * the defaults). ESP_ERR_INVALID_ARG with *bad_field naming the field ("body" for a body that is not a JSON object,
 * "rcp_proxy.port" for a nested one, the key itself for an unknown key); *bad_field NULL on ESP_OK.
 */
esp_err_t device_api_channel_put_parse(const char *body, radio_mux_set_req_t *out, const char **bad_field);

/**
 * radio_mux_proxy_merge of the request's given settings over `stored`: NULL when the request gives none or the merged
 * settings pass, else the field to name in the 400 ("rcp_proxy.port", "rcp_proxy.host").
 */
const char *device_api_channel_proxy_refusal(const radio_mux_proxy_settings_t *stored, const radio_mux_set_req_t *req);

/**
 * The channel (in snapshot `s`) whose stored rcp-proxy settings listen on the adapter and port that channel `id` would
 * listen on after the PUT `req` (its stored settings with the request's over them; the request's mode, else its stored
 * one): another channel stored in rcp-proxy (present or not), direction listen, the same adapter and port. NULL when
 * there is none, or `id` would not listen in rcp-proxy (or is not in `s`). The PUT is then refused, 409 port_taken.
 */
const char *device_api_channel_port_conflict(const radio_mux_snapshot_t *s, const char *id, const radio_mux_set_req_t *req);

/**
 * HTTP status and error code of a radio_mux_set verdict: APPLY and APPLY_REBOOT 200, MOVE 202 (code NULL); 400
 * bad_value; 404 unknown_channel; 409 unavailable, not_available, incompatible, mode_taken,
 * probe_failed, busy, pin_unavailable, pin_taken, in_use, no_free_port, no_free_channel; 500 failed (also for a value out of range).
 */
void device_api_channel_refusal(radio_mux_verdict_t v, int *status, const char **code);

/** Default detail of a refusal (used when the mux gave no reason); "" for an accepted verdict. */
const char *device_api_channel_refusal_detail(radio_mux_verdict_t v);

/**
 * The detail of a refused POST (radio_mux_uart_add): the mux's `reason` when it gave one, else the verdict's default
 * (device_api_channel_refusal_detail); for REFUSE_PENDING (the radio may still be added) its own text.
 */
const char *device_api_channel_add_detail(radio_mux_verdict_t v, const char *reason);

/**
 * Reply of DELETE /device/channels/{id} from radio_mux_forget and radio_mux_started: ESP_OK 204; ESP_ERR_NOT_FOUND 404
 * unknown_channel; ESP_ERR_INVALID_STATE 409 in_use (the C6, a radio that is plugged in, or a wired radio whose mode is
 * not off or that is leased), or 503 not_started when
 * the mux is not running; anything else 500 failed.
 */
device_api_error_t device_api_channel_forget_error(esp_err_t err, bool mux_started);

/**
 * Whether the PUT changes where OpenThread runs (and so takes the long-operation slot first), as the mux's MOVE
 * verdict: mode otbr on `id` while another channel (`otbr_id`, from radio_mux_otbr_channel; NULL: none) has it (a move)
 * or none has it (a start), or another mode on the OTBR channel itself (a stop). In the mux's order: a change into or
 * out of a mode in `reboot_modes` (radio_mux_snapshot_t.reboot_modes) is APPLY_REBOOT, neither a start nor a stop:
 * `current` is the channel's mode now (otbr on a channel leaving ziggurat reboots).
 */
bool device_api_channel_is_move(const radio_mux_set_req_t *req, const char *id, const char *otbr_id,
                                uint32_t reboot_modes, radio_mux_mode_t current);

/**
 * Whether a start or move of Thread to `id` must first set its rcp-proxy off: the channel runs rcp-proxy (`current`),
 * which is how a new dongle is detected (spec 3.11: rcp-proxy, then otbr), and the mux leases only a channel nothing
 * runs on. The handler sets it off, asks for otbr, and puts rcp-proxy back when otbr is refused.
 */
bool device_api_channel_proxy_off_first(const radio_mux_set_req_t *req, const char *id, const char *otbr_id,
                                        uint32_t reboot_modes, radio_mux_mode_t current);

/**
 * A start, move or stop of Thread (device_api_channel_is_move) goes alone: with baud, flow_control or any rcp_proxy
 * setting (kick included) the PUT is refused, 400 bad_value with the returned detail, before anything is claimed or
 * stored (the mux refuses them with a move too: they would not be stored). The settings go in a request of their own,
 * before or after it. On a wired radio (`wired_pins`: its stored pins) a label, and pins that change them
 * (radio_mux_uart_is_rewire: the same pins again are no change), are refused the same way, with their own detail.
 * `wired_pins` NULL: the channel is not a wired radio, and a label or pins on it are the mux's to refuse. NULL when the
 * PUT may go on.
 */
const char *device_api_channel_move_refusal(const radio_mux_set_req_t *req, const char *id, const char *otbr_id,
                                            uint32_t reboot_modes, radio_mux_mode_t current,
                                            const radio_mux_uart_pins_t *wired_pins);

/**
 * While a move of Thread runs (`move_running`: br_core_move_running, or the long-operation slot held by RADIO_MOVE), a
 * mode PUT on any channel is refused, 409 busy with the returned detail. NULL when the PUT may go on.
 */
const char *device_api_channel_move_busy(const radio_mux_set_req_t *req, bool move_running);

/**
 * Whether the PUT retries OpenThread's failed start (br_core_retry_otbr): an accepted (APPLY) PUT of mode otbr on the
 * OTBR channel `otbr_id` while the board `mode` (br_core_mode_t) is RADIO_FAULT.
 */
bool device_api_channel_retry_otbr(const radio_mux_set_req_t *req, radio_mux_verdict_t v, const char *id,
                                   const char *otbr_id, int mode);

/** What br_core knows about OpenThread that the mux's channel list does not. */
typedef struct {
    const char *otbr_id;        // the channel stored in otbr (radio_mux_otbr_channel), NULL for none
    int mode;                   // br_core_mode_t
    const char *fault_reason;   // br_core's fault reason (RADIO_FAULT)
    bool moving;                // a move, start or stop of OpenThread runs (br_core_move_running)
    const char *refused_id;     // the channel whose stop of OpenThread was refused last (br_core_otbr_refusal), or NULL
    const char *refused_reason; // why ("drain_timeout")
} device_api_board_view_t;

/**
 * The board's view over the mux's, for the OTBR channel `b->otbr_id` that the mux lists running (its consumer is
 * attached): in RADIO_FAULT (OpenThread did not start on it) state fault with `fault_reason`; in STARTING outside a
 * move, start or stop (OpenThread is starting on it) state starting; otherwise, when it is `refused_id` and has no
 * reason of its own, `refused_reason` as its reason (it stays running: the stop was refused). Nothing else changes.
 */
void device_api_channels_overlay_board(radio_mux_snapshot_t *s, const device_api_board_view_t *b);

#ifdef __cplusplus
}
#endif
