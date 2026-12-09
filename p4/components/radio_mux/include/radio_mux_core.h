// Decisions of the radio channel mux. Pure: no ESP-IDF calls.
#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "board_header.h"
#include "esp_err.h"
#include "radio_board.h"

#ifdef __cplusplus
extern "C" {
#endif

// "usb-" + vid + "-" + pid + "-" + serial is cut to 47 characters; the buffer adds the NUL.
#define RADIO_MUX_ID_MAX 48
// The id of the board's built-in RCP channel: "builtin-<short>" of its radio chip (radio_board.h; radio_mux.h documents
// it with the API).
#define RADIO_MUX_BUILTIN_ID RADIO_BUILTIN_ID
// What the built-in channel is stored under in NVS (its key, and its id in the index and the blob): its id before the
// orchestrator, so a board updated from an older build, or back to one, reads its settings. "c6" on every board: an
// internal storage name, and a board never changes its radio chip.
#define RADIO_MUX_BUILTIN_NVS_ID "c6"
#define RADIO_MUX_CP210X_FLOW_LEN 16
#define RADIO_MUX_RULES_MAX 4
#define RADIO_MUX_PROXY_DEFAULT_PORT 6638
#define RADIO_MUX_PROXY_HOST_MAX 64

typedef enum {
    RADIO_MUX_MODE_UNAVAILABLE,
    RADIO_MUX_MODE_OFF,
    RADIO_MUX_MODE_OTBR,
    RADIO_MUX_MODE_ZIGGURAT,
    RADIO_MUX_MODE_RCP_PROXY,
    RADIO_MUX_MODE_INVALID,
} radio_mux_mode_t;

// One bit per mode, for a set of modes (radio_mux_available_modes).
#define RADIO_MUX_MODE_BIT(mode) (1u << (unsigned)(mode))

typedef enum {
    RADIO_MUX_FW_UNKNOWN,
    RADIO_MUX_FW_SPINEL,
    RADIO_MUX_FW_ZIGGURAT,
    RADIO_MUX_FW_ZNP,
    RADIO_MUX_FW_EZSP,
} radio_mux_fw_t;

// What a registered consumer declares about its mode. otbr is built in; off and rcp-proxy always apply.
typedef struct {
    radio_mux_mode_t mode;
    radio_mux_fw_t needs; // UNKNOWN = any firmware
    uint8_t limit;        // channels that may run the mode at once; 0 = no limit
    bool reboot_on_change;
} radio_mux_rule_t;

typedef struct {
    radio_mux_rule_t rules[RADIO_MUX_RULES_MAX];
    size_t n;
} radio_mux_rules_t;

typedef struct {
    const char *id;
    radio_mux_mode_t mode; // the stored mode
    bool present;
    bool supported;
    // Its device is open (the built-in channel whenever present). A present, supported channel that is not open is a
    // USB channel in standby: plugged in while other dongles take every open slot (spec 3.11).
    bool open;
    radio_mux_fw_t fw;
    // A wired radio (kind UART): never a USB channel to the orchestrator: no open slot, no standby switch, and the
    // one-USB-mode rule neither counts it nor turns it off (spec 5.3). false: the built-in channel or a USB one.
    bool wired;
} radio_mux_chan_view_t;

typedef enum {
    RADIO_MUX_KIND_BUILTIN,
    RADIO_MUX_KIND_USB,
    RADIO_MUX_KIND_UART, // a radio wired to the board header (spec 5.1); wire name "uart"
} radio_mux_kind_t;

typedef enum {
    RADIO_MUX_APPLY,
    RADIO_MUX_APPLY_REBOOT,
    RADIO_MUX_MOVE,
    RADIO_MUX_REFUSE_BAD_VALUE,
    RADIO_MUX_REFUSE_UNAVAILABLE,
    RADIO_MUX_REFUSE_NOT_AVAILABLE,
    RADIO_MUX_REFUSE_INCOMPATIBLE,
    RADIO_MUX_REFUSE_MODE_TAKEN,
    // radio_mux_set only, never from radio_mux_orch_check_bind (BUSY: only for a channel in reinit):
    RADIO_MUX_REFUSE_UNKNOWN_CHANNEL, // no channel with that id (404)
    RADIO_MUX_REFUSE_FAILED,          // the mux could not store or apply the change (not started, NVS, timeout: 500)
    RADIO_MUX_REFUSE_PROBE_FAILED,    // a move of otbr: the target's RCP probe failed, nothing changed (409 probe_failed)
    RADIO_MUX_REFUSE_BUSY,            // the channel or OpenThread is busy (a move or a radio job runs): try again (409)
    RADIO_MUX_REFUSE_PENDING,         // posted, but the owner did not answer in time: the change may still be applied (503)
    RADIO_MUX_REFUSE_USB_EXTERNAL,    // a mode on a USB channel while USB/IP owns the USB port (409 usbip_enabled)
    // A mode (rcp-proxy) on a standby USB channel: stored with the open channel it takes the slot from stored off in
    // the same commit; that one is closed and this one opened, without a reboot (radio_mux_orch_check_bind).
    RADIO_MUX_APPLY_SWITCH,
    // otbr on a standby USB channel whose firmware was never detected (409 undetected): it would move Thread with a
    // reboot onto a radio that may not be an OpenThread RCP. Set rcp-proxy first (it opens and detects it), then otbr.
    RADIO_MUX_REFUSE_UNDETECTED,
    // Wired radios (409): a pin this board refuses (not on the header, used by the board, header not mapped), a pin the
    // other wired radio uses, a delete or rewire while the stored mode is not off, both UARTs used, no channel slot.
    RADIO_MUX_REFUSE_PIN_UNAVAILABLE,
    RADIO_MUX_REFUSE_PIN_TAKEN,
    RADIO_MUX_REFUSE_IN_USE,
    RADIO_MUX_REFUSE_NO_FREE_PORT,
    RADIO_MUX_REFUSE_NO_FREE_CHANNEL,
} radio_mux_verdict_t;

// Whether a change is refused because the USB port is owned outside the mux (USB/IP): a mode change on a USB channel.
// Line and proxy settings (mode_change false), the built-in channel and wired radios are never refused.
bool radio_mux_usb_external_refuses(bool external, radio_mux_kind_t kind, bool mode_change);

/* ---- Wired UART radios (spec 5.1-5.6) ---- */

#define RADIO_MUX_UART_MAX 2       // wired radios at most: uart-1 on UART_NUM_2, uart-2 on UART_NUM_3
#define RADIO_MUX_UART_FIRST_NUM 2 // the UART number of index 0

typedef enum {
    RADIO_MUX_UART_ROLE_TX,
    RADIO_MUX_UART_ROLE_RX,
    RADIO_MUX_UART_ROLE_RTS,
    RADIO_MUX_UART_ROLE_CTS,
    RADIO_MUX_UART_ROLE_RESET,
    RADIO_MUX_UART_ROLES,
} radio_mux_uart_role_t;

// P4 GPIO numbers per role, -1 = not wired.
typedef struct {
    int8_t pin[RADIO_MUX_UART_ROLES];
} radio_mux_uart_pins_t;

typedef enum {
    RADIO_MUX_UART_PINS_OK,
    RADIO_MUX_UART_PINS_MISSING,     // tx or rx not given
    RADIO_MUX_UART_PINS_HALF_FLOW,   // rts without cts, or cts without rts
    RADIO_MUX_UART_PINS_TWICE,       // one GPIO in two roles
    RADIO_MUX_UART_PINS_UNAVAILABLE, // not on the header, used by the board (the jumper's while on), header not mapped
    RADIO_MUX_UART_PINS_TAKEN,       // used by the other wired radio
} radio_mux_uart_pins_check_t;

// The detection-found-nothing reason of a wired radio: nothing wired, or TX and RX not crossed.
#define RADIO_MUX_UART_NO_ANSWER_REASON "no answer: check board TX goes to radio RX and RX to TX, and the baud"

// The NVS index keys: the built-in and USB channels, and the wired radios (never in "chans", so a build without wired
// radios never reads a uart id from its index).
#define RADIO_MUX_NVS_INDEX_CHANS "chans"
#define RADIO_MUX_NVS_INDEX_WIRED "wired"

// "tx", "rx", "rts", "cts", "reset".
const char *radio_mux_uart_role_name(radio_mux_uart_role_t r);

// Index 0 or 1 -> "uart-1" or "uart-2"; the id back to its index, -1 for any other id (NULL included).
void radio_mux_uart_id(size_t index, char out[RADIO_MUX_ID_MAX]);
int radio_mux_uart_index(const char *id);

// The lowest index not used, RADIO_MUX_UART_MAX when both are.
size_t radio_mux_uart_free_index(const bool used[RADIO_MUX_UART_MAX]);

// Checks `want` against the board's header (NULL counts as not mapped) and the other wired radio's pins (`other` may
// be NULL). In order: MISSING (tx, then rx), HALF_FLOW (the one given), then each wired role in order: TWICE (the later
// role), UNAVAILABLE, TAKEN. A board whose header is not mapped gives UNAVAILABLE for the first wired role (tx). A
// maintenance jumper pin (BOARD_HEADER_JUMPER) is UNAVAILABLE while `jumper_on` (radio_mux_uart_jumper_on), usable
// otherwise (spec 5.12). `bad_role` (may be NULL) gets the role the result is about.
radio_mux_uart_pins_check_t radio_mux_uart_pins_check(const board_header_t *hdr, const radio_mux_uart_pins_t *want,
                                                      const radio_mux_uart_pins_t *other, bool jumper_on,
                                                      radio_mux_uart_role_t *bad_role);

// The text of a failed check, at most `cap` bytes with the NUL (RADIO_MUX_REASON_MAX is enough). `role` as the check
// gave it, `want` the pins checked, `hdr` the header (for the use's reason), `other_id` the other wired radio ("uart-2";
// NULL gives "another radio"). OK writes "". UNAVAILABLE on a jumper pin is the jumper's lock and refusal reason:
// "pins.<role>: GPIO <n> is used by the maintenance jumper (on in settings)".
void radio_mux_uart_pins_reason(radio_mux_uart_pins_check_t c, radio_mux_uart_role_t role,
                                const radio_mux_uart_pins_t *want, const board_header_t *hdr, const char *other_id,
                                char *out, size_t cap);

// Whether the maintenance jumper's pins are refused in a pins check (spec 5.12): for new pins (an add, a rewire) while
// the jumper is on now or after the restart; for stored pins (the boot's open, a reopen, a reset, a mode change's open)
// while it is on now only, so a wired radio running on a jumper pin keeps running until the restart.
bool radio_mux_uart_jumper_on(bool now, bool after_restart, bool new_pins);

// The first role (in role order) whose GPIO is a maintenance jumper pin (BOARD_HEADER_JUMPER) on `hdr`, or -1 (also
// for a NULL `hdr` or `pins`, and a header that is not mapped).
int radio_mux_uart_jumper_hit(const board_header_t *hdr, const radio_mux_uart_pins_t *pins);

// A change of a wired radio that may be locked (spec 5.12: the jumper on at the start and a stored pin on it). `rewire`:
// the change rewires it onto new pins its pins check accepted (so clear of the jumper's pins: the jumper is on while
// one is locked). While locked, a mode other than off without such a rewire is REFUSE_PIN_UNAVAILABLE; anything else
// is APPLY (radio_mux_set unlocks it with the rewire's new pins).
radio_mux_verdict_t radio_mux_uart_lock_verdict(bool locked, bool rewire, bool has_mode, radio_mux_mode_t mode);

// The verdict of a pins check for an add or a rewire: OK applies; UNAVAILABLE and TAKEN are PIN_UNAVAILABLE and
// PIN_TAKEN (409); MISSING, HALF_FLOW and TWICE are a malformed definition, BAD_VALUE.
radio_mux_verdict_t radio_mux_uart_pins_verdict(radio_mux_uart_pins_check_t c);

// Flow control needs both RTS and CTS wired; off always fits.
bool radio_mux_uart_flow_ok(bool flow, const radio_mux_uart_pins_t *pins);

// Whether a change's pins rewire a wired radio stored with `stored`: pins given (`has_pins`) and different from the
// stored ones in some role (any negative value counts as not wired, -1). Identical pins are no pins change: no IN_USE,
// no unplug and plug-in, nothing stored for them. `want` is not read when `has_pins` is false.
bool radio_mux_uart_is_rewire(const radio_mux_uart_pins_t *stored, bool has_pins, const radio_mux_uart_pins_t *want);

// The NVS index key a channel of `kind` is listed under: RADIO_MUX_NVS_INDEX_WIRED for UART, else "chans".
const char *radio_mux_nvs_index_of(radio_mux_kind_t kind);

typedef enum {
    RADIO_MUX_PROXY_LISTEN,
    RADIO_MUX_PROXY_CONNECT,
} radio_mux_proxy_dir_t;

typedef enum {
    RADIO_MUX_PROXY_TCP,
    RADIO_MUX_PROXY_UDP,
} radio_mux_proxy_adapter_t;

typedef enum {
    RADIO_MUX_PROXY_HDLC,
    RADIO_MUX_PROXY_RAW,
} radio_mux_proxy_framing_t;

// The stored settings of the rcp-proxy mode. rcp_proxy depends on radio_mux, never the reverse.
typedef struct {
    radio_mux_proxy_dir_t dir;
    radio_mux_proxy_adapter_t adapter;
    uint16_t port;
    char host[RADIO_MUX_PROXY_HOST_MAX];
    radio_mux_proxy_framing_t framing;
} radio_mux_proxy_settings_t;

// Bits of radio_mux_set_req_t.proxy_fields: which rcp_proxy settings a change gives.
#define RADIO_MUX_PROXY_F_DIR (1u << 0)
#define RADIO_MUX_PROXY_F_ADAPTER (1u << 1)
#define RADIO_MUX_PROXY_F_PORT (1u << 2)
#define RADIO_MUX_PROXY_F_HOST (1u << 3)
#define RADIO_MUX_PROXY_F_FRAMING (1u << 4)

// The state of a channel within its mode (spec section 3, Channels).
typedef enum {
    RADIO_MUX_STATE_IDLE,     // mode off, or not attached
    RADIO_MUX_STATE_STARTING, // detection or reopen in progress
    RADIO_MUX_STATE_RUNNING,  // the mode's consumer is attached
    RADIO_MUX_STATE_FAULT,    // with a reason
    RADIO_MUX_STATE_BUSY,     // a C6 job holds the radio
} radio_mux_state_t;

typedef enum {
    RADIO_MUX_FW_SRC_NONE,    // no record yet
    RADIO_MUX_FW_SRC_PROBE,   // firmware detection at plug-in
    RADIO_MUX_FW_SRC_PASSIVE, // reported by a running consumer (radio_mux_note_firmware)
} radio_mux_fw_source_t;

// Per-channel counters. drops: frames (raw: chunks) lost because the pool, the event queue or the raw ring was full;
// rx_errors: HDLC frames with a bad CRC or too long for a slot; uart_errors: receive errors the USB bridge itself
// reported (CH34x status packets with an overrun, parity, framing or receive error bit, radio_mux_ch34x_uart_error),
// and on a wired radio its UART's RX FIFO overflows only (bytes lost: the board fell behind). A wired radio's framing
// errors are not counted (the UART driver leaves their interrupt off; on, a line held low would raise one per
// character) and 8N1 has no parity: a wrong speed shows as rx_errors or as no answer.
typedef struct {
    uint32_t frames_in, frames_out;
    uint64_t bytes_in, bytes_out;
    uint32_t drops, resets, rx_errors, uart_errors;
} radio_mux_counters_t;

typedef enum {
    RADIO_MUX_POSTED,  // the event is in the queue: the consumer owns the slot
    RADIO_MUX_DROPPED, // the queue was full: the caller puts the slot back into the pool
} radio_mux_post_t;

// The attach state machine of one transport (spec section 3, Frames, events and copies: one attach path for boot,
// plug-in, return after GONE and mode change). The board code runs the action, then feeds the event it leads to.
typedef enum {
    RADIO_MUX_AS_ABSENT,    // no device
    RADIO_MUX_AS_PROBING,   // open in mode off, firmware detection running
    RADIO_MUX_AS_REOPENING, // detection over: close and reopen
    RADIO_MUX_AS_IDLE,      // open (or failed to open), no consumer attached
    RADIO_MUX_AS_ATTACHED,  // the stored mode's consumer is attached
    RADIO_MUX_AS_CLOSING,   // the device is being closed (unplug or release)
} radio_mux_attach_state_t;

typedef enum {
    RADIO_MUX_AEV_PLUG,          // a supported device appeared
    RADIO_MUX_AEV_DETECT_DONE,   // the detection gave its record
    RADIO_MUX_AEV_REOPENED,      // the reopen after detection finished (whether it opened or not)
    RADIO_MUX_AEV_MODE_SET,      // the stored mode changed
    RADIO_MUX_AEV_UNPLUG,        // the device went away
    RADIO_MUX_AEV_CLOSED,        // the close the machine asked for is done
    RADIO_MUX_AEV_ATTACH_FAILED, // the consumer's attach returned an error
    RADIO_MUX_AEV_RELEASE,       // close the device but keep it plugged in (standby: another dongle takes the slot)
} radio_mux_attach_ev_t;

typedef enum {
    RADIO_MUX_ACT_NONE,
    RADIO_MUX_ACT_PROBE,      // open the device in mode off and start detection
    RADIO_MUX_ACT_REOPEN,     // close and reopen the device at the channel's line settings
    RADIO_MUX_ACT_ATTACH,     // attach the stored mode's consumer
    RADIO_MUX_ACT_DETACH,     // post GONE and detach the consumer; the device stays open
    RADIO_MUX_ACT_REATTACH,   // post GONE, detach the old consumer, attach the stored mode's consumer
    RADIO_MUX_ACT_CLOSE,      // close the device (no consumer attached), then feed CLOSED
    RADIO_MUX_ACT_GONE_CLOSE, // post GONE, detach the consumer, close the device, then feed CLOSED
    RADIO_MUX_ACT_DEFER,      // keep the new device: it is probed once the old one is CLOSED
    RADIO_MUX_ACT_DETACH_CLOSE, // RELEASE: detach the consumer (its mode left the channel), close, then feed CLOSED
} radio_mux_attach_act_t;

typedef struct {
    radio_mux_attach_state_t state;
    bool plug_pending; // a PLUG came while CLOSING
} radio_mux_attach_t;

typedef enum {
    RADIO_MUX_DRV_NONE,
    RADIO_MUX_DRV_CP210X,
    RADIO_MUX_DRV_CH34X,
    RADIO_MUX_DRV_CDC_ACM,
} radio_mux_driver_t;

typedef enum {
    RADIO_MUX_BAUD_EXACT,
    RADIO_MUX_BAUD_CLOSE,
    RADIO_MUX_BAUD_FAR,
} radio_mux_baud_t;

// RADIO_MUX_BUILTIN_ID is the built-in channel. A USB channel is "usb-<vid>-<pid>", plus "-<serial>" when the device reports a serial
// string: lowercase 4-digit hex, serial reduced to [A-Za-z0-9], the whole id at most 47 characters. serial may be NULL.
void radio_mux_channel_id(uint16_t vid, uint16_t pid, const char *serial, char out[RADIO_MUX_ID_MAX]);

// Wire names: "unavailable", "off", "otbr", "ziggurat", "rcp-proxy". Anything else (NULL included) is INVALID.
radio_mux_mode_t radio_mux_mode_parse(const char *name);
// NULL for INVALID.
const char *radio_mux_mode_name(radio_mux_mode_t mode);
// "unknown", "spinel", "ziggurat", "znp", "ezsp".
const char *radio_mux_fw_name(radio_mux_fw_t fw);

// The modes the API offers: off always, plus every mode a rule registers (otbr, ziggurat, rcp-proxy). A set of
// RADIO_MUX_MODE_BIT; never unavailable or invalid.
uint32_t radio_mux_available_modes(const radio_mux_rules_t *rules);

// The modes whose rule has reboot_on_change (entering or leaving them reboots the board, radio_mux_decide's
// APPLY_REBOOT): a set of RADIO_MUX_MODE_BIT; never unavailable or invalid.
uint32_t radio_mux_reboot_modes(const radio_mux_rules_t *rules);

// Whether firmware of this type can run the mode. otbr needs spinel; off and rcp-proxy fit anything; a registered mode
// uses the type its registration declares; any other mode fits nothing.
bool radio_mux_fits(const radio_mux_rules_t *rules, radio_mux_mode_t mode, radio_mux_fw_t fw);

// The rule of a mode that has one: otbr (built in), or a registered consumer's. NULL for off, rcp-proxy and
// unregistered modes.
const radio_mux_rule_t *radio_mux_rule_of(const radio_mux_rules_t *rules, radio_mux_mode_t mode);

// The mode a channel takes once its firmware is detected: the stored mode when it fits, else OFF with the reason in
// `reason` (empty when the stored mode is kept). reason may be NULL.
radio_mux_mode_t radio_mux_after_detect(const radio_mux_rules_t *rules, radio_mux_mode_t stored, radio_mux_fw_t fw,
                                        char *reason, size_t reason_cap);

void radio_mux_proxy_defaults(radio_mux_proxy_settings_t *out);

// Device class 0x09: a USB hub. A hub is not a radio: it gets no driver and is not listed as a channel.
bool radio_mux_class_is_hub(uint8_t dev_class);

// A hub (device class 0x09) is NONE. Otherwise the VID/PID tables (CP210x, CH34x) first, then the CDC rule: an
// interface of class 0x0A plus either the device class or an interface of class 0x02. Anything else is NONE.
radio_mux_driver_t radio_mux_pick_driver(uint16_t vid, uint16_t pid, uint8_t dev_class,
                                         const uint8_t *intf_classes, size_t n_intf);

// "cp210x", "ch34x", "cdc_acm"; NULL for NONE.
const char *radio_mux_driver_name(radio_mux_driver_t d);

// Accepted line speeds: 38400, 57600, 115200, 230400, 460800, 921600, 1000000, 2000000.
bool radio_mux_baud_ok(uint32_t baud);

// EXACT when equal, CLOSE within 3 % (integer arithmetic), FAR otherwise (actual 0 included).
radio_mux_baud_t radio_mux_baud_verdict(uint32_t requested, uint32_t actual);

// CP210x SET_FLOW payload (CP210X_SERIAL_STATUS layout), four little-endian uint32: ulControlHandshake,
// ulFlowReplace, ulXonLimit, ulXoffLimit.
void radio_mux_cp210x_flow(bool on, uint8_t out[RADIO_MUX_CP210X_FLOW_LEN]);

// One step of the attach state machine. attach_wanted is radio_mux_attach_wanted for the channel as it is now; only
// REOPENED and MODE_SET read it. Events that do not apply to the state change nothing and return NONE; a PLUG while a
// device is open is ignored (one device per transport). RELEASE closes an open device as UNPLUG does, except that an
// attached consumer is detached (DETACH_CLOSE) rather than told the radio is gone; a PLUG during the close is deferred
// as after an unplug.
radio_mux_attach_act_t radio_mux_attach_next(radio_mux_attach_t *a, radio_mux_attach_ev_t ev, bool attach_wanted);

// Whether the consumer of the channel's stored mode attaches (R13): the channel is present and supported, a consumer
// is registered for the stored mode (never for off or unavailable) and the detected firmware fits it.
bool radio_mux_attach_wanted(const radio_mux_rules_t *rules, const radio_mux_chan_view_t *ch,
                             bool consumer_registered);

// Accounting of one RX_FRAME post that was tried without waiting (timeout 0): POSTED counts the frame and its bytes
// in; DROPPED (queue_full) counts a drop and tells the caller to put the slot back. Never waits.
radio_mux_post_t radio_mux_post_rx(bool queue_full, size_t len, radio_mux_counters_t *c);

// NVS key of a channel's settings blob: RADIO_MUX_BUILTIN_NVS_ID for the built-in channel (its id or its stored id),
// else "u" + 8 lowercase hex digits of the FNV-1a (32 bit) hash of the id.
void radio_mux_nvs_key(const char *id, char out[16]);
// The id a channel is stored under in NVS (the index and its blob): RADIO_MUX_BUILTIN_NVS_ID for the built-in channel,
// else the id itself.
const char *radio_mux_nvs_id(const char *id);
// Whether `id` names the built-in channel: RADIO_MUX_BUILTIN_ID, or RADIO_MUX_BUILTIN_NVS_ID as NVS stores it.
bool radio_mux_is_builtin_id(const char *id);

// What the consumer of a port gets: the C6 port always delivers and takes spinel frames (its SPI transport has no byte
// stream), whatever the consumer declares; a byte transport (USB) follows the consumer's `frames`.
bool radio_mux_port_frames(bool c6_port, bool consumer_frames);

// How long a USB write of n bytes may take: RADIO_MUX_TX_BASE_MS plus twice its time on the wire (10 bits a byte) at
// `baud`, rounded up. A baud of 0 (unknown) counts as the slowest accepted one, 38400.
#define RADIO_MUX_TX_BASE_MS 100
uint32_t radio_mux_tx_timeout_ms(size_t n, uint32_t baud);

// What radio_mux_tx returns for its transport's err: ESP_ERR_INVALID_STATE is radio_mux_tx's own answer for "not
// attached, nothing written" (its tx_ok and generation checks), so a transport's ESP_ERR_INVALID_STATE (the USB host
// library refusing a later chunk of a write while the device goes away: part may be written) becomes ESP_FAIL; every
// other err is returned as it is.
esp_err_t radio_mux_tx_transport_err(esp_err_t err);

// A CH34x status packet (the bridge's interrupt IN endpoint, e.g. `20 ff 0f aa`): byte 0 carries the UART state, whose
// transient bits (the ch34x driver's CH34X_UART_STATE_TRANSIENT_MASK: overrun, parity, framing, receive error) mean
// one UART error (as the driver's defines read it; not confirmed against a datasheet). Packets shorter than RADIO_MUX_CH34X_STATUS_LEN are not status packets.
#define RADIO_MUX_CH34X_STATUS_LEN 4
#define RADIO_MUX_CH34X_UART_ERR_MASK 0x07
// Whether the packet reports a UART error: false for no error bit, a short packet or NULL.
bool radio_mux_ch34x_uart_error(const uint8_t *pkt, size_t len);

// A USB dongle's reset is a close and reopen. One that gets nothing back is not reset forever: the
// RADIO_MUX_USB_DEAD_RESETS-th reset request in a row with nothing received in between (no RX frame, no raw byte) is
// not carried out; the channel goes to fault with RADIO_MUX_USB_DEAD_REASON and its consumer gets GONE. Unplug and
// replug, or a PUT of its mode, opens it again.
#define RADIO_MUX_USB_DEAD_RESETS 3
#define RADIO_MUX_USB_DEAD_REASON "no answer after 3 resets"
// The same rule on a wired radio (with or without a reset pin, spec 5.4), with the wiring hint of
// RADIO_MUX_UART_NO_ANSWER_REASON; rewiring it, a PUT of its mode or a restart opens it again.
#define RADIO_MUX_UART_DEAD_REASON "no answer after 3 resets: check board TX goes to radio RX and RX to TX, and the baud"

typedef struct {
    uint8_t unanswered; // reset requests since the last thing received
} radio_mux_reset_count_t;

// A reset request: counts it. True when it is the RADIO_MUX_USB_DEAD_RESETS-th in a row (give up, no reopen; the count
// starts again from 0), false when the device is to be reopened.
bool radio_mux_reset_count_request(radio_mux_reset_count_t *c);
// Something was received from the device, or a new attach starts: the count starts again from 0.
void radio_mux_reset_count_clear(radio_mux_reset_count_t *c);

// A USB close that failed (the CDC driver could not release the device: a transfer still in flight) leaves the device
// half closed; its handle is kept and closed again every RADIO_MUX_CLOSE_RETRY_MS, at most RADIO_MUX_CLOSE_RETRIES
// times (about 3 s), before the mux gives up and shows the channel in fault with RADIO_MUX_USB_CLOSE_FAILED_REASON.
// While such a close is pending, the port opens nothing.
#define RADIO_MUX_CLOSE_RETRY_MS 300
#define RADIO_MUX_CLOSE_RETRIES 10
#define RADIO_MUX_USB_CLOSE_PENDING_REASON "the previous USB close is still pending"
#define RADIO_MUX_USB_CLOSE_FAILED_REASON "USB close failed"

typedef enum {
    RADIO_MUX_CLOSE_IDLE,    // no close pending
    RADIO_MUX_CLOSE_WAIT,    // pending: the next try is not due yet
    RADIO_MUX_CLOSE_TRY,     // pending: close again now, then report the result
    RADIO_MUX_CLOSE_DONE,    // the close succeeded: nothing pending any more
    RADIO_MUX_CLOSE_GAVE_UP, // the last try failed: no more tries (reported once)
} radio_mux_close_act_t;

typedef struct {
    bool pending;
    bool gave_up;     // the retries are spent; the handle stays (it cannot be freed)
    uint8_t failures; // failed retries so far
    int64_t next_ms;  // when the next try is due
} radio_mux_close_retry_t;

// A close failed at now_ms: the first retry is due RADIO_MUX_CLOSE_RETRY_MS later.
void radio_mux_close_retry_start(radio_mux_close_retry_t *r, int64_t now_ms);
// What to do at now_ms: IDLE (nothing pending, or given up), WAIT or TRY.
radio_mux_close_act_t radio_mux_close_retry_due(const radio_mux_close_retry_t *r, int64_t now_ms);
// The result of a TRY: DONE (nothing pending), WAIT (the next try RADIO_MUX_CLOSE_RETRY_MS later) or, after the
// RADIO_MUX_CLOSE_RETRIES-th failure, GAVE_UP (once; later calls of _due say IDLE).
radio_mux_close_act_t radio_mux_close_retry_result(radio_mux_close_retry_t *r, int64_t now_ms, bool closed);

// A CDC_ACM_HOST_ERROR on the open device (a bulk IN or notification transfer failed: the driver stopped polling it)
// is answered by a reopen, at most one per RADIO_MUX_USB_ERROR_REOPEN_US per port. Whether a flagged error is handled
// now: flagged, and no reopen for an error yet (last_us 0) or the last one at least the period ago (a clock that went
// backwards counts as due).
#define RADIO_MUX_USB_ERROR_REOPEN_US 1000000
bool radio_mux_usb_error_due(bool flagged, int64_t last_us, int64_t now_us);

// Whether a reset through a handle is carried out: the handle's channel is on its transport (on_port), the handle is
// the transport's current attach or lease (current), and the channel is attached to a consumer or leased for OTBR (a
// move's or start's target: its RESET goes to the lease holder's queue, where its frames go).
bool radio_mux_reset_applies(radio_mux_attach_state_t state, bool leased, bool on_port, bool current);

// A USB channel slot as the eviction sees it (radio_mux_evict_pick).
typedef struct {
    bool used;
    bool present;
    bool on_port;    // the transport's current channel (open, probing or closing)
    bool remembered; // stored in NVS
    radio_mux_mode_t mode; // the stored mode
    int64_t last_seen;
} radio_mux_slot_view_t;

// Which of n USB channel slots a new device takes: the first unused one; else the unplugged one seen longest ago (not
// present, not on the transport) whose stored mode is off (a channel stored in otbr, rcp-proxy or ziggurat is never
// forgotten); for an unsupported device (for_unsupported: it is never stored), only a slot that is not remembered
// either. n when no slot can be had: the new device is not listed.
size_t radio_mux_evict_pick(const radio_mux_slot_view_t *slots, size_t n, bool for_unsupported);

// Whether a detection that found `detected` keeps the channel's record of `stored` instead: a detection that found
// nothing (unknown) never overwrites a known firmware (the RCP may only have been slow to boot); any known result
// replaces the record.
bool radio_mux_detect_keeps_record(radio_mux_fw_t stored, radio_mux_fw_t detected);
#define RADIO_MUX_DETECT_FAILED_REASON "the last firmware detection found nothing: the earlier record is kept"

// The reason a channel of `kind` in `state` shows for a failed last detection (`det_failed`) when nothing else gives
// one; NULL for none (also while it is starting). A wired radio: RADIO_MUX_UART_NO_ANSWER_REASON while it does not
// run; none while a consumer runs on it (rcp-proxy needs no detected firmware, and the proxy's own error then shows).
// Other kinds (a dongle whose earlier record was kept): RADIO_MUX_DETECT_FAILED_REASON, running or not.
const char *radio_mux_detect_failed_reason(radio_mux_kind_t kind, bool det_failed, radio_mux_state_t state);

/* ---- several USB radios (spec 3.11): which USB channels are open ---- */

// A USB channel as the open-slot decisions see it, in slot order (the lower index is the lower slot).
typedef struct {
    bool present;          // plugged in
    bool supported;        // a driver exists
    bool is_open;          // its device is open in a slot now
    bool by_mux;           // the mux owns it; false: USB/IP does (never opened by the mux)
    radio_mux_mode_t mode; // the stored mode
} radio_mux_usb_cand_t;

// Which USB channels are open, at most open_max (open_out[0..n), true for each; returns how many). Eligible: present,
// supported and owned by the mux. Filled in this order, each step while slots are left: the open ones stored in a mode
// other than off (kept), then the others stored in a mode other than off (lowest slot first), then the ones stored off,
// an open one before the others (so an open dongle in off is not swapped for a lower one), then lowest slot first.
size_t radio_mux_usb_open_set(const radio_mux_usb_cand_t *c, size_t n, size_t open_max, bool *open_out);

typedef enum {
    RADIO_MUX_USB_OPEN_FREE,    // a slot is free: open the target in it
    RADIO_MUX_USB_EVICT,        // every slot is taken: close *evict (stored off with the change) and open the target
    RADIO_MUX_USB_ALREADY_OPEN, // the target is open: the change applies in its slot
    RADIO_MUX_USB_STORE_ONLY,   // nothing opens: off on a channel not open, or a target the mux cannot open
} radio_mux_usb_switch_t;

// What setting USB channel `target` to `want` does to the open slots. STORE_ONLY for a target that is out of range,
// not present, unsupported or USB/IP-owned, and for off on one that is not open; ALREADY_OPEN for an open target;
// OPEN_FREE while fewer than open_max are open; else EVICT, *evict the open channel stored off with the lowest slot,
// or the open one with the lowest slot when none is off. *evict is n for every answer but EVICT (evict may be NULL).
radio_mux_usb_switch_t radio_mux_usb_admit(const radio_mux_usb_cand_t *c, size_t n, size_t open_max, size_t target,
                                           radio_mux_mode_t want, size_t *evict);

typedef enum {
    RADIO_MUX_USB_PLUG_LIST,    // the channel is in no slot: list the device (reconcile then decides whether it opens)
    RADIO_MUX_USB_PLUG_SAME,    // the channel's slot holds this plug-in already (open, or closed at the same address)
    RADIO_MUX_USB_PLUG_REPLACE, // its slot holds a failed device at another address: unplug that slot, then list
} radio_mux_usb_plug_t;

// A supported device announced for a channel: what its plug-in is. in_slot: the channel has a slot (open_slot >= 0);
// slot_busy: that slot is not idle with its transport closed (open, or still working); slot_addr: the address the
// channel was listed at; addr: the new device's. A busy slot is always SAME (a lost unplug of an open device is healed
// before: heal_lost_unplug).
radio_mux_usb_plug_t radio_mux_usb_plug_kind(bool in_slot, bool slot_busy, uint8_t slot_addr, uint8_t addr);

// The load-time rule while at most open_max USB channels are open: at most open_max USB channels (usb[i] true) keep
// a stored mode other than off; every other one becomes off (changed[i] set for it, cleared for the others). The ones
// kept are the most recently seen (last_seen[i], epoch seconds; the newest first) when every USB channel in a mode has
// a usable last_seen (above 0) and they differ; otherwise (the clock was never set, or a tie) the one holding otbr,
// then ziggurat, then the lowest slot. Other channels (the built-in one) never count and never change. Returns how
// many changed.
size_t radio_mux_usb_stored_limit(radio_mux_mode_t *modes, const bool *usb, const int64_t *last_seen, bool *changed,
                                  size_t n, size_t open_max);

// A record of the USB channels' NVS index ("chans") as the load reads it.
typedef enum {
    RADIO_MUX_CHANS_REC_UNREADABLE, // its blob is missing, of another version or for another id: skipped
    RADIO_MUX_CHANS_REC_BUILTIN,    // the built-in channel's settings: its slot is 0, it takes none of the room
    RADIO_MUX_CHANS_REC_USB,        // a USB channel's
} radio_mux_chans_rec_t;

// Which records of the "chans" index (recs[0..n), in index order) become USB channels at load: listed[i] for a USB
// record while any of `room` slots is left (the channel slots after the built-in's and the wired radios'), in index
// order; one that finds no slot left is skipped for this boot (still stored). The built-in's record and an unreadable
// one are never listed and take no room. Returns how many are listed. The load and the USB/IP preflight
// (radio_mux_stored_usb_stack) both decide by it, so the preflight sees only the channels the load lists.
size_t radio_mux_chans_listed(const radio_mux_chans_rec_t *recs, size_t n, size_t room, bool *listed);

// "idle", "starting", "running", "fault", "busy"; NULL for anything else.
const char *radio_mux_state_name(radio_mux_state_t state);
// "probe", "passive"; NULL for NONE.
const char *radio_mux_fw_source_name(radio_mux_fw_source_t src);

typedef enum {
    RADIO_MUX_PROXY_CHECK_OK,
    RADIO_MUX_PROXY_CHECK_BAD_KIND,  // an unknown direction, adapter or framing
    RADIO_MUX_PROXY_CHECK_BAD_PORT,  // 0, 80 or 179 (the board's own listeners)
    RADIO_MUX_PROXY_CHECK_NEED_HOST, // connect without a host
    RADIO_MUX_PROXY_CHECK_BAD_HOST,  // not an IPv4 or IPv6 literal, nor a DNS or .local name of at most 63 characters
} radio_mux_proxy_check_t;

// The one check of rcp_proxy settings (a PUT, the stored settings at load, rcp_proxy at attach): known direction,
// adapter and framing, then the port (1..65535 except 80 and 179), then a host for connect, then the host's syntax
// when one is given (in either direction: a host kept for a later switch to connect is valid). The framing is not
// checked against the adapter: it is kept with tcp for a later switch to udp.
radio_mux_proxy_check_t radio_mux_proxy_check(const radio_mux_proxy_settings_t *s);

// The settings a change leaves: `stored` with the fields of `given` that `fields` (RADIO_MUX_PROXY_F_* bits) names
// over it, into *out; then radio_mux_proxy_check on them. No field given: *out is `stored` and the result
// RADIO_MUX_PROXY_CHECK_OK (a change without rcp_proxy settings never fails on settings stored earlier).
radio_mux_proxy_check_t radio_mux_proxy_merge(const radio_mux_proxy_settings_t *stored, uint8_t fields,
                                              const radio_mux_proxy_settings_t *given, radio_mux_proxy_settings_t *out);

/* ---- the C6 over SPI (OpenThread's spi_frame.hpp) ---- */

// Every SPI transaction starts with a 5-byte header in both directions: the flag byte (pattern 0x02 in its low two
// bits, the reset bit 0x80), then the accept length and the data length, both uint16 little-endian.
#define RADIO_MUX_SPI_HDR_LEN 5
#define RADIO_MUX_SPI_FLAG_RESET 0x80
#define RADIO_MUX_SPI_FLAG_PATTERN 0x02
#define RADIO_MUX_SPI_PATTERN_MASK 0x03
// Accept length of a transaction that carries a frame of ours (as ESP-IDF's spinel SPI interface does): the frame's
// length, at least this many bytes.
#define RADIO_MUX_SPI_SMALL_ACCEPT 32
// Transactions are clocked in whole cache lines: the receive buffer is DMA'd into in place, without a bounce buffer.
#define RADIO_MUX_SPI_XFER_ALIGN 64

typedef struct {
    bool reset;          // the sender (re)started since its previous transaction
    uint16_t accept_len; // bytes of data the sender takes in this transaction
    uint16_t data_len;   // bytes of data the sender puts after the header
} radio_mux_spi_hdr_t;

void radio_mux_spi_hdr_encode(const radio_mux_spi_hdr_t *h, uint8_t out[RADIO_MUX_SPI_HDR_LEN]);
// false when the flag byte's pattern bits are not 0x02 (the RCP not ready: a floating or held MISO reads 0xFF or 0x00);
// *out is then left as it was.
bool radio_mux_spi_hdr_decode(const uint8_t in[RADIO_MUX_SPI_HDR_LEN], radio_mux_spi_hdr_t *out);

// What one full-duplex transaction gave, from the RCP's header (rx_hdr), the data length we sent (tx_len) and the
// accept length we sent (accept).
typedef struct {
    bool valid;     // pattern right and both lengths at most `frame_max`; nothing else is set when false
    bool rcp_reset; // the RCP's reset bit
    uint16_t rx_len; // the RCP sent a frame of this many bytes after the header; 0 = none (or more than we accepted)
    bool tx_taken;   // tx_len was 0, or the RCP accepted that much
} radio_mux_spi_result_t;

void radio_mux_spi_check(const uint8_t rx_hdr[RADIO_MUX_SPI_HDR_LEN], uint16_t tx_len, uint16_t accept,
                         uint16_t frame_max, radio_mux_spi_result_t *out);

// Bytes to clock for a transaction: the header plus the larger of tx_len and accept, rounded up to
// RADIO_MUX_SPI_XFER_ALIGN.
size_t radio_mux_spi_xfer_len(uint16_t tx_len, uint16_t accept);

// The C6's SPI slave re-arms after each transaction: its done callback raises INT, then queues the next transaction.
// Clocking again before that sees an unloaded slave (garbage headers, a misaligned stream). How long to wait before
// the next transaction: 0 when at least gap_us passed since the previous one ended at last_end_us (negative: none
// yet), else the rest of the gap. A clock that went backwards counts as "just ended" (the whole gap).
uint32_t radio_mux_spi_gap_wait_us(int64_t now_us, int64_t last_end_us, uint32_t gap_us);

/* ---- attach handles ---- */

// A consumer's handle (radio_mux_chan_t *, radio_mux.h) is one attach or lease, not the channel: the pointer value
// packs the channel's slot (low RADIO_MUX_HANDLE_SLOT_BITS bits) and the generation of that attach (the rest). It is
// never dereferenced. Every attach and lease takes the next generation; a transport accepts calls only through the
// handle of its current generation.
#define RADIO_MUX_HANDLE_SLOT_BITS 3
#define RADIO_MUX_HANDLE_SLOTS (1u << RADIO_MUX_HANDLE_SLOT_BITS)
// The largest generation that fits a 32-bit pointer next to the slot.
#define RADIO_MUX_GEN_MAX (UINT32_MAX >> RADIO_MUX_HANDLE_SLOT_BITS)

// The generation after `gen`: gen + 1, from RADIO_MUX_GEN_MAX (or anything above it) back to 1; never 0, which no
// handle carries (0 = no attach yet).
uint32_t radio_mux_gen_next(uint32_t gen);
// The handle value of slot `slot` (< RADIO_MUX_HANDLE_SLOTS) at generation `gen` (1..RADIO_MUX_GEN_MAX); 0 when either
// is out of range. Never 0 otherwise.
uintptr_t radio_mux_handle_pack(size_t slot, uint32_t gen);
// The slot and generation of handle value `h`; false (nothing set) for 0 or a generation of 0.
bool radio_mux_handle_unpack(uintptr_t h, size_t *slot, uint32_t *gen);
// Whether a handle of generation `gen` may use a transport whose current attach has generation `current`: equal, and
// not 0 (nothing attached to the transport yet).
bool radio_mux_handle_current(uint32_t gen, uint32_t current);

#ifdef __cplusplus
}
#endif
