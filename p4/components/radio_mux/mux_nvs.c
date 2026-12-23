// The channel registry in NVS: namespace radio_mux, two index keys and one blob per channel under
// radio_mux_nvs_key(id). The index a channel is listed in is radio_mux_nvs_index_of(its kind), for every write:
// RADIO_MUX_NVS_INDEX_CHANS ("chans") lists the built-in channel and the remembered USB channels, each with a channel
// blob (version 1, as older builds read it); RADIO_MUX_NVS_INDEX_WIRED lists the wired radios, each with a wired blob
// (version 1). An older build reads only "chans", so it never sees a wired radio (spec 5.6), and the wired radios are
// all still there after an upgrade again.
#include <stdio.h>
#include <string.h>

#include "esp_check.h"
#include "esp_log.h"
#include "nvs.h"
#include "radio_mux_priv.h"

static const char *TAG = "radio_mux";

#define NVS_NAMESPACE "radio_mux"
#define BLOB_VERSION 1
#define WIRED_BLOB_VERSION 1

// Version 1 of a channel's NVS blob. Read back by the same firmware layout; another version is ignored (defaults).
typedef struct {
    uint8_t version;
    uint8_t kind;
    uint8_t mode;
    uint8_t flow;
    uint32_t baud;
    radio_mux_proxy_settings_t proxy;
    radio_mux_fw_record_t fw;
    uint8_t fw_source;
    int64_t fw_at;
    int64_t first_seen, last_seen;
    uint16_t vid, pid;
    uint8_t driver;
    char serial[RADIO_MUX_SERIAL_MAX];
    char label[RADIO_MUX_LABEL_MAX];
    char id[RADIO_MUX_ID_MAX];
} chan_blob_t;
// A change of the layout above (or of a type in it) is a new blob version: the old blobs would be read wrongly.
_Static_assert(sizeof(chan_blob_t) == 336, "chan_blob_t changed: bump BLOB_VERSION (and read the old one) first");

// Version 1 of a wired radio's NVS blob: its definition (index, pins, label) and its channel settings. Read back by the
// same layout; another version, or one whose id and index disagree, is skipped at load (the radio is not listed).
typedef struct {
    uint8_t version;
    int8_t index; // 0: uart-1
    uint8_t mode;
    uint8_t flow;
    int8_t pins[RADIO_MUX_UART_ROLES]; // per radio_mux_uart_role_t; -1: not wired
    uint8_t fw_source;
    uint32_t baud;
    radio_mux_proxy_settings_t proxy;
    radio_mux_fw_record_t fw;
    int64_t fw_at;
    int64_t first_seen, last_seen;
    char label[RADIO_MUX_LABEL_MAX];
    char id[RADIO_MUX_ID_MAX];
} wired_blob_t;
// As chan_blob_t's: a change of the layout is a new version.
_Static_assert(sizeof(wired_blob_t) == 296, "wired_blob_t changed: bump WIRED_BLOB_VERSION (read the old one) first");
_Static_assert(RADIO_MUX_UART_ROLES == 5, "wired_blob_t holds five pins");

// USB channels "chans" lists that found no slot at load (wired radios took theirs; an older build remembered more
// dongles meanwhile): skipped for this boot, still stored, and kept in "chans" by every write of it (store_index).
// Written by mux_load_chans before the owner task starts, read by it after.
static char s_skipped[RADIO_MUX_CHANNELS_MAX][RADIO_MUX_ID_MAX];
static size_t s_n_skipped;

#define C6_LABEL RADIO_LABEL // without a built-in RCP described (radio_mux_set_builtin)

// The built-in channel's label: its descriptor's.
static const char *builtin_label(void)
{
    return g_mux.builtin && g_mux.builtin->label ? g_mux.builtin->label : C6_LABEL;
}

static void blob_from_chan(const struct radio_mux_chan *ch, chan_blob_t *b)
{
    memset(b, 0, sizeof(*b));
    b->version = BLOB_VERSION;
    b->kind = (uint8_t)ch->kind;
    b->mode = (uint8_t)ch->mode;
    b->flow = ch->flow ? 1 : 0;
    b->baud = ch->baud;
    b->proxy = ch->proxy;
    b->fw = ch->fw.rec;
    b->fw_source = (uint8_t)ch->fw.source;
    b->fw_at = ch->fw.at;
    b->first_seen = ch->first_seen;
    b->last_seen = ch->last_seen;
    b->vid = ch->usb.vid;
    b->pid = ch->usb.pid;
    b->driver = (uint8_t)ch->usb.driver;
    memcpy(b->serial, ch->usb.serial, sizeof(b->serial));
    memcpy(b->label, ch->label, sizeof(b->label));
    snprintf(b->id, sizeof(b->id), "%s", radio_mux_nvs_id(ch->id)); // the built-in: its stored id, as older builds read
}

// The channel settings both blob layouts hold. A value that is malformed or out of range keeps the channel's default.
static void settings_from(struct radio_mux_chan *ch, uint8_t mode_byte, uint32_t baud, uint8_t flow,
                          const radio_mux_proxy_settings_t *proxy, const radio_mux_fw_record_t *fw, uint8_t fw_source,
                          int64_t fw_at)
{
    const radio_mux_mode_t mode = (radio_mux_mode_t)mode_byte;

    if (mode == RADIO_MUX_MODE_OFF || mode == RADIO_MUX_MODE_OTBR || mode == RADIO_MUX_MODE_ZIGGURAT ||
            mode == RADIO_MUX_MODE_RCP_PROXY) {
        ch->mode = mode;
    }
    ch->baud = radio_mux_baud_ok(baud) ? baud : 0;
    ch->flow = flow != 0;
    if (radio_mux_proxy_check(proxy) == RADIO_MUX_PROXY_CHECK_OK) {
        ch->proxy = *proxy;
    }
    if (fw_source == RADIO_MUX_FW_SRC_PROBE || fw_source == RADIO_MUX_FW_SRC_PASSIVE) {
        ch->fw.rec = *fw;
        ch->fw.rec.version[sizeof(ch->fw.rec.version) - 1] = '\0';
        ch->fw.rec.chip[sizeof(ch->fw.rec.chip) - 1] = '\0';
        ch->fw.source = (radio_mux_fw_source_t)fw_source;
        ch->fw.at = fw_at;
    }
}

// A blob that is malformed or out of range keeps the channel's defaults for that part.
static void chan_from_blob(struct radio_mux_chan *ch, const chan_blob_t *b)
{
    settings_from(ch, b->mode, b->baud, b->flow, &b->proxy, &b->fw, b->fw_source, b->fw_at);
    ch->first_seen = b->first_seen;
    ch->last_seen = b->last_seen;
    ch->usb.vid = b->vid;
    ch->usb.pid = b->pid;
    ch->usb.driver = b->driver <= RADIO_MUX_DRV_CDC_ACM ? (radio_mux_driver_t)b->driver : RADIO_MUX_DRV_NONE;
    memcpy(ch->usb.serial, b->serial, sizeof(ch->usb.serial));
    ch->usb.serial[sizeof(ch->usb.serial) - 1] = '\0';
    memcpy(ch->label, b->label, sizeof(ch->label));
    ch->label[sizeof(ch->label) - 1] = '\0';
}

static void wired_blob_from_chan(const struct radio_mux_chan *ch, wired_blob_t *b)
{
    memset(b, 0, sizeof(*b));
    b->version = WIRED_BLOB_VERSION;
    b->index = ch->uart_index;
    b->mode = (uint8_t)ch->mode;
    b->flow = ch->flow ? 1 : 0;
    memcpy(b->pins, ch->uart_pins.pin, sizeof(b->pins));
    b->fw_source = (uint8_t)ch->fw.source;
    b->baud = ch->baud;
    b->proxy = ch->proxy;
    b->fw = ch->fw.rec;
    b->fw_at = ch->fw.at;
    b->first_seen = ch->first_seen;
    b->last_seen = ch->last_seen;
    memcpy(b->label, ch->label, sizeof(b->label));
    snprintf(b->id, sizeof(b->id), "%s", ch->id);
}

// A wired radio's record from its blob (the record has its defaults for the blob's id). The pins are taken as stored:
// the owner checks them against this build's header table before it opens the radio (uart_boot).
static void chan_from_wired_blob(struct radio_mux_chan *ch, const wired_blob_t *b)
{
    settings_from(ch, b->mode, b->baud, b->flow, &b->proxy, &b->fw, b->fw_source, b->fw_at);
    ch->first_seen = b->first_seen;
    ch->last_seen = b->last_seen;
    for (size_t r = 0; r < RADIO_MUX_UART_ROLES; r++) {
        ch->uart_pins.pin[r] = b->pins[r] < 0 ? -1 : b->pins[r];
    }
    memcpy(ch->label, b->label, sizeof(ch->label));
    ch->label[sizeof(ch->label) - 1] = '\0';
}

// Whether a channel of this id is listed (used) now.
static bool listed(const char *id)
{
    for (size_t i = 0; i < RADIO_MUX_CHANNELS_MAX; i++) {
        if (g_mux.chans[i].used && strcmp(radio_mux_nvs_id(g_mux.chans[i].id), id) == 0) {
            return true;
        }
    }
    return false;
}

// The index `key` (RADIO_MUX_NVS_INDEX_CHANS or RADIO_MUX_NVS_INDEX_WIRED): the ids, RADIO_MUX_ID_MAX bytes each, of
// every remembered channel whose kind radio_mux_nvs_index_of lists under that key, so "chans" never holds a wired
// radio and the wired index never a USB or built-in channel. "chans" keeps the USB channels skipped at load
// (s_skipped) after the listed ones while room is left (at most RADIO_MUX_CHANNELS_MAX ids, what every build reads).
static esp_err_t store_index(nvs_handle_t nvs, const char *key)
{
    char ids[RADIO_MUX_CHANNELS_MAX][RADIO_MUX_ID_MAX];
    size_t n = 0;

    memset(ids, 0, sizeof(ids));
    for (size_t i = 0; i < RADIO_MUX_CHANNELS_MAX; i++) {
        const struct radio_mux_chan *ch = &g_mux.chans[i];

        if (ch->used && ch->remembered && strcmp(radio_mux_nvs_index_of(ch->kind), key) == 0) {
            snprintf(ids[n++], RADIO_MUX_ID_MAX, "%s", radio_mux_nvs_id(ch->id));
        }
    }
    for (size_t k = 0; strcmp(key, RADIO_MUX_NVS_INDEX_CHANS) == 0 && k < s_n_skipped && n < RADIO_MUX_CHANNELS_MAX;
            k++) {
        if (!listed(s_skipped[k])) { // listed: it came back as a new channel and was stored as one
            memcpy(ids[n++], s_skipped[k], RADIO_MUX_ID_MAX); // terminated at load
        }
    }
    return n ? nvs_set_blob(nvs, key, ids, n * RADIO_MUX_ID_MAX) : nvs_erase_key(nvs, key);
}

// Writes the channel's blob (a wired radio's layout for kind UART) into the open handle; *fresh set when the channel is
// new to NVS (marked remembered): its index needs writing.
static esp_err_t set_chan(nvs_handle_t nvs, struct radio_mux_chan *ch, bool *fresh)
{
    char key[16];
    esp_err_t err;

    radio_mux_nvs_key(ch->id, key);
    if (ch->kind == RADIO_MUX_KIND_UART) {
        wired_blob_t b;

        wired_blob_from_chan(ch, &b);
        err = nvs_set_blob(nvs, key, &b, sizeof(b));
    } else {
        chan_blob_t b;

        blob_from_chan(ch, &b);
        err = nvs_set_blob(nvs, key, &b, sizeof(b));
    }
    if (err == ESP_OK && !ch->remembered) {
        ch->remembered = true;
        *fresh = true;
    }
    return err;
}

// Owner. Writes the blobs of chs[0..n) (NULL entries and repeats skipped), and the index of each kind that has one of
// them new to NVS, in one NVS handle with one commit. Not atomic: ESP-IDF writes each record at once (nvs_commit does
// not group them), so a reset can stop the store after any record. Each record is written whole, and they go in the
// order of radio_mux_store_order (a singleton first, then the channels turned off, then the rest) so that a cut leaves
// the safer state; the index goes last (a cut before it leaves a new channel's blob unlisted: not remembered). A
// failure leaves the remembered flags as they were.
esp_err_t mux_store_chan_list(struct radio_mux_chan *const *chs, size_t n)
{
    nvs_handle_t nvs;
    bool known[RADIO_MUX_CHANNELS_MAX];
    radio_mux_mode_t modes[RADIO_MUX_CHANNELS_MAX];
    size_t order[RADIO_MUX_CHANNELS_MAX];
    const char *index[2] = {NULL, NULL}; // the index keys to write: a fresh channel's radio_mux_nvs_index_of(kind)
    esp_err_t err = ESP_OK;

    if (n == 0 || n > RADIO_MUX_CHANNELS_MAX || chs[0] == NULL) {
        return ESP_ERR_INVALID_ARG;
    }
    ESP_RETURN_ON_ERROR(nvs_open(NVS_NAMESPACE, NVS_READWRITE, &nvs), TAG, "nvs_open");
    for (size_t i = 0; i < n; i++) {
        known[i] = chs[i] ? chs[i]->remembered : true;
        modes[i] = chs[i] ? chs[i]->mode : RADIO_MUX_MODE_OFF;
    }
    radio_mux_store_order(modes, n, order);
    for (size_t k = 0; k < n && err == ESP_OK; k++) {
        struct radio_mux_chan *ch = chs[order[k]];
        bool repeat = ch == NULL;

        for (size_t j = 0; j < k && !repeat; j++) {
            repeat = chs[order[j]] == ch;
        }
        bool fresh = false;

        if (!repeat) {
            err = set_chan(nvs, ch, &fresh);
        }
        if (fresh) {
            const char *key = radio_mux_nvs_index_of(ch->kind);
            const size_t at = !index[0] || strcmp(index[0], key) == 0 ? 0 : 1;

            index[at] = key;
        }
    }
    for (size_t k = 0; k < 2 && err == ESP_OK; k++) {
        err = index[k] ? store_index(nvs, index[k]) : ESP_OK;
    }
    err = err == ESP_OK ? nvs_commit(nvs) : err;
    nvs_close(nvs);
    if (err != ESP_OK) {
        for (size_t i = 0; i < n; i++) {
            if (chs[i]) {
                chs[i]->remembered = known[i];
            }
        }
    }
    ESP_RETURN_ON_ERROR(err, TAG, "storing %s and %u more", chs[0]->id, (unsigned)(n - 1));
    return ESP_OK;
}

// Owner. Writes the channel's blob, and the index when the channel is new to NVS.
esp_err_t mux_store_chan(struct radio_mux_chan *ch)
{
    return mux_store_chan_list(&ch, 1);
}

// Owner. Erases the channel's blob and drops it from the index. A failure leaves the channel remembered, so a retry
// erases again instead of reporting success while the record may survive.
esp_err_t mux_erase_chan(struct radio_mux_chan *ch)
{
    nvs_handle_t nvs;
    char key[16];

    if (!ch->remembered) {
        return ESP_OK;
    }
    ESP_RETURN_ON_ERROR(nvs_open(NVS_NAMESPACE, NVS_READWRITE, &nvs), TAG, "nvs_open");
    radio_mux_nvs_key(ch->id, key);
    esp_err_t err = nvs_erase_key(nvs, key);

    if (err == ESP_ERR_NVS_NOT_FOUND) {
        err = ESP_OK;
    }
    ch->remembered = false; // before the index write: the index leaves it out
    err = err == ESP_OK ? store_index(nvs, radio_mux_nvs_index_of(ch->kind)) : err;
    if (err == ESP_ERR_NVS_NOT_FOUND) {
        err = ESP_OK; // erasing an index that was already gone
    }
    err = err == ESP_OK ? nvs_commit(nvs) : err;
    nvs_close(nvs);
    if (err != ESP_OK) {
        ch->remembered = true;
    }
    ESP_RETURN_ON_ERROR(err, TAG, "erasing %s", ch->id);
    return ESP_OK;
}

void mux_chan_defaults(struct radio_mux_chan *ch, const char *id, radio_mux_kind_t kind)
{
    const int uart = kind == RADIO_MUX_KIND_UART ? radio_mux_uart_index(id) : -1;

    memset(ch, 0, sizeof(*ch));
    ch->used = true;
    snprintf(ch->id, sizeof(ch->id), "%s", id);
    ch->kind = kind;
    // A wired radio's port is its UART's for good (callers pass a valid "uart-N" id).
    if (kind == RADIO_MUX_KIND_UART) {
        ch->port = &g_mux.uart[uart < 0 ? 0 : uart];
    } else {
        ch->port = kind == RADIO_MUX_KIND_BUILTIN ? &g_mux.c6 : &g_mux.usb[0];
    }
    ch->uart_index = (int8_t)uart;
    for (size_t r = 0; r < RADIO_MUX_UART_ROLES; r++) {
        ch->uart_pins.pin[r] = -1;
    }
    ch->open_slot = -1;
    ch->mode = kind == RADIO_MUX_KIND_BUILTIN ? RADIO_MUX_MODE_OTBR : RADIO_MUX_MODE_OFF;
    radio_mux_proxy_defaults(&ch->proxy);
    ch->eff_mode = RADIO_MUX_MODE_UNAVAILABLE;
    ch->supported = true;
    if (kind == RADIO_MUX_KIND_USB && atomic_load(&g_mux.usb_external)) { // chan_state is absent (0) already
        snprintf(ch->reason, sizeof(ch->reason), "%s", g_mux.usb_ext_reason);
        snprintf(ch->chan_reason, sizeof(ch->chan_reason), "%s", g_mux.usb_ext_reason);
    } else {
        snprintf(ch->reason, sizeof(ch->reason), "not detected");
    }
}

// At load, before the owner task runs (so before any instance is bound and before radio_mux_otbr_channel answers) and
// before the dedupe (spec 5.12): with the maintenance jumper on now (radio_mux_set_jumper), a stored wired radio with a
// pin on the jumper's is locked and its stored mode becomes off (stored; a failed store leaves it off for this boot, as
// the dedupe does), so a mode stored on it does not start and nothing moves it elsewhere; the dedupe then keeps a
// singleton on the channel that still has it. uart_boot lists the radio in fault.
static void lock_wired(void)
{
    const board_header_t *hdr = board_header_for(OTBR_BOARD_ID);

    if (atomic_load(&g_mux.jumper_off) & MUX_JUMPER_OFF_NOW) {
        return;
    }
    for (size_t i = 0; i < RADIO_MUX_CHANNELS_MAX; i++) {
        struct radio_mux_chan *ch = &g_mux.chans[i];

        if (!ch->used || ch->kind != RADIO_MUX_KIND_UART || radio_mux_uart_jumper_hit(hdr, &ch->uart_pins) < 0) {
            continue;
        }
        ch->uart_locked = true; // uart_boot logs it
        if (ch->mode == RADIO_MUX_MODE_OFF) {
            continue;
        }
        ESP_LOGW(TAG, "%s: a pin on the maintenance jumper's while it is on: %s stored off", ch->id,
                 radio_mux_mode_name(ch->mode));
        ch->mode = RADIO_MUX_MODE_OFF;
        if (mux_store_chan(ch) != ESP_OK) {
            ESP_LOGW(TAG, "%s: storing off failed: off until the next boot's lock", ch->id);
        }
    }
}

// At load: a singleton (otbr, ziggurat) stored on more than one channel (a move's stores cut apart) keeps the first in
// slot order (the C6 is slot 0); the others are stored off. Then at most RADIO_MUX_USB_OPEN_MAX USB channels keep a
// mode other than off (older builds stored one per dongle): the most recently seen, or without a usable last_seen the
// one holding otbr, then ziggurat, then the lowest slot (radio_mux_usb_stored_limit); the others are stored off.
static void dedupe_singletons(void)
{
    radio_mux_mode_t modes[RADIO_MUX_CHANNELS_MAX];
    bool changed[RADIO_MUX_CHANNELS_MAX], over[RADIO_MUX_CHANNELS_MAX], usb[RADIO_MUX_CHANNELS_MAX];
    int64_t seen[RADIO_MUX_CHANNELS_MAX];

    for (size_t i = 0; i < RADIO_MUX_CHANNELS_MAX; i++) {
        modes[i] = g_mux.chans[i].used ? g_mux.chans[i].mode : RADIO_MUX_MODE_OFF;
        usb[i] = g_mux.chans[i].used && g_mux.chans[i].kind == RADIO_MUX_KIND_USB;
        seen[i] = g_mux.chans[i].used ? g_mux.chans[i].last_seen : 0;
    }
    const size_t dupes = radio_mux_singleton_dedupe(modes, changed, RADIO_MUX_CHANNELS_MAX);
    const size_t over_n = radio_mux_usb_stored_limit(modes, usb, seen, over, RADIO_MUX_CHANNELS_MAX,
                                                     RADIO_MUX_USB_OPEN_MAX);

    if (over_n + dupes == 0) {
        return;
    }
    for (size_t i = 0; i < RADIO_MUX_CHANNELS_MAX; i++) {
        struct radio_mux_chan *ch = &g_mux.chans[i];

        if (changed[i] || over[i]) {
            ch->mode = RADIO_MUX_MODE_OFF;
            ESP_LOGW(TAG, "%s: %s: stored off", ch->id,
                     changed[i] ? "stored in a mode another channel has (an interrupted move)" :
                     "another USB radio keeps its mode (one open at a time)");
            if (mux_store_chan(ch) != ESP_OK) {
                ESP_LOGW(TAG, "%s: storing off failed: off until the next boot's repair", ch->id);
            }
        }
    }
}

// The stored wired radios (RADIO_MUX_NVS_INDEX_WIRED) into the slots from `slot` on: they come right after the
// built-in channel, before the USB channels. Returns the next free slot. A blob that is unreadable, of another
// version, or whose id and index disagree is skipped (logged), as is a second radio on the same index. With `fill`
// false it only counts the slots the load would fill (no channel changed, nothing logged): the USB/IP preflight's.
static size_t load_wired(nvs_handle_t nvs, size_t slot, bool fill)
{
    char ids[RADIO_MUX_CHANNELS_MAX][RADIO_MUX_ID_MAX]; // room for more than this build has: a later build's index
    size_t len = sizeof(ids);
    bool taken[RADIO_MUX_UART_MAX] = {false};
    wired_blob_t b;
    const esp_err_t err = nvs_get_blob(nvs, RADIO_MUX_NVS_INDEX_WIRED, ids, &len);

    if (err != ESP_OK) {
        if (fill && err != ESP_ERR_NVS_NOT_FOUND) {
            ESP_LOGE(TAG, "reading the wired radios failed (%s): none listed", esp_err_to_name(err));
        }
        return slot;
    }
    for (size_t i = 0; i < len / RADIO_MUX_ID_MAX && slot < RADIO_MUX_CHANNELS_MAX; i++) {
        char key[16];
        size_t blen = sizeof(b);

        ids[i][RADIO_MUX_ID_MAX - 1] = '\0';
        const int index = radio_mux_uart_index(ids[i]);

        radio_mux_nvs_key(ids[i], key);
        if (index < 0 || taken[index] || nvs_get_blob(nvs, key, &b, &blen) != ESP_OK || blen != sizeof(b) ||
                b.version != WIRED_BLOB_VERSION || b.index != index || strncmp(b.id, ids[i], RADIO_MUX_ID_MAX) != 0) {
            if (fill) {
                ESP_LOGW(TAG, "stored wired radio %s unreadable: skipped", ids[i]);
            }
            continue;
        }
        if (!fill) {
            taken[index] = true;
            slot++;
            continue;
        }
        struct radio_mux_chan *ch = &g_mux.chans[slot++];

        mux_chan_defaults(ch, ids[i], RADIO_MUX_KIND_UART);
        chan_from_wired_blob(ch, &b);
        ch->present = true; // a wired radio has no presence signal: always present (the owner plugs it in)
        ch->remembered = true;
        taken[index] = true;
    }
    return slot;
}

// A record of the USB channels' index (RADIO_MUX_NVS_INDEX_CHANS): its blob into *b, and what the load makes of it.
static radio_mux_chans_rec_t read_chans_rec(nvs_handle_t nvs, const char *id, chan_blob_t *b)
{
    char key[16];
    size_t blen = sizeof(*b);

    radio_mux_nvs_key(id, key);
    if (nvs_get_blob(nvs, key, b, &blen) != ESP_OK || blen != sizeof(*b) || b->version != BLOB_VERSION ||
            strncmp(b->id, id, RADIO_MUX_ID_MAX) != 0) {
        return RADIO_MUX_CHANS_REC_UNREADABLE;
    }
    // The built-in's is stored as RADIO_MUX_BUILTIN_NVS_ID.
    return radio_mux_is_builtin_id(id) ? RADIO_MUX_CHANS_REC_BUILTIN : RADIO_MUX_CHANS_REC_USB;
}

// The USB channels' index into ids (each terminated) and what each record is (recs, read_chans_rec; *b is scratch).
// Returns how many ids; 0 when there is no index.
static size_t read_chans_index(nvs_handle_t nvs, char ids[RADIO_MUX_CHANNELS_MAX][RADIO_MUX_ID_MAX],
                               radio_mux_chans_rec_t recs[RADIO_MUX_CHANNELS_MAX], chan_blob_t *b)
{
    size_t len = RADIO_MUX_CHANNELS_MAX * RADIO_MUX_ID_MAX;

    if (nvs_get_blob(nvs, RADIO_MUX_NVS_INDEX_CHANS, ids, &len) != ESP_OK) {
        len = 0;
    }
    for (size_t i = 0; i < len / RADIO_MUX_ID_MAX; i++) {
        ids[i][RADIO_MUX_ID_MAX - 1] = '\0';
        recs[i] = read_chans_rec(nvs, ids[i], b);
    }
    return len / RADIO_MUX_ID_MAX;
}

// The built-in channel's settings and the remembered USB channels (RADIO_MUX_NVS_INDEX_CHANS) into the slots from
// `slot` on, as radio_mux_chans_listed picks them. A USB channel that finds no slot left (wired radios took theirs) is
// skipped for this boot: still stored, still in "chans" (s_skipped), nothing rewritten now.
static void load_chans_index(nvs_handle_t nvs, size_t slot)
{
    char ids[RADIO_MUX_CHANNELS_MAX][RADIO_MUX_ID_MAX];
    radio_mux_chans_rec_t recs[RADIO_MUX_CHANNELS_MAX];
    bool listed[RADIO_MUX_CHANNELS_MAX];
    chan_blob_t b;
    const size_t n = read_chans_index(nvs, ids, recs, &b);

    radio_mux_chans_listed(recs, n, slot < RADIO_MUX_CHANNELS_MAX ? RADIO_MUX_CHANNELS_MAX - slot : 0, listed);
    for (size_t i = 0; i < n; i++) {
        if (recs[i] == RADIO_MUX_CHANS_REC_USB && !listed[i]) {
            ESP_LOGW(TAG, "stored channel %s: no channel slot left (wired radios take theirs): not listed this boot, "
                     "still stored", ids[i]);
            memcpy(s_skipped[s_n_skipped++], ids[i], RADIO_MUX_ID_MAX); // at most RADIO_MUX_CHANNELS_MAX ids
            continue;
        }
        // Read again for its settings: the first read only told what the record is.
        if (recs[i] == RADIO_MUX_CHANS_REC_UNREADABLE || read_chans_rec(nvs, ids[i], &b) != recs[i]) {
            ESP_LOGW(TAG, "stored channel %s unreadable: skipped", ids[i]);
            continue;
        }
        const bool c6 = recs[i] == RADIO_MUX_CHANS_REC_BUILTIN;
        struct radio_mux_chan *ch = c6 ? &g_mux.chans[0] : &g_mux.chans[slot++];

        if (!c6) {
            mux_chan_defaults(ch, ids[i], RADIO_MUX_KIND_USB);
        }
        chan_from_blob(ch, &b);
        if (c6) { // the built-in's label is the firmware's: one stored by an older build never replaces it
            snprintf(ch->label, sizeof(ch->label), "%s", builtin_label());
        }
        ch->remembered = true;
    }
}

void mux_load_chans(void)
{
    nvs_handle_t nvs;

    s_n_skipped = 0;
    mux_chan_defaults(&g_mux.chans[0], RADIO_MUX_BUILTIN_ID, RADIO_MUX_KIND_BUILTIN); // listed by the owner task (c6_init)
    snprintf(g_mux.chans[0].label, sizeof(g_mux.chans[0].label), "%s", builtin_label());
    esp_err_t err = nvs_open(NVS_NAMESPACE, NVS_READONLY, &nvs);

    if (err != ESP_OK) {
        if (err != ESP_ERR_NVS_NOT_FOUND) { // not found: nothing stored yet
            ESP_LOGE(TAG, "reading the channels failed (%s): defaults", esp_err_to_name(err));
        }
        return;
    }
    // Slot 0 is the C6; then the wired radios; then the USB channels in what is left.
    load_chans_index(nvs, load_wired(nvs, 1, true));
    nvs_close(nvs);
    lock_wired(); // before the dedupe: a singleton on a locked radio and another channel stays on the other
    dedupe_singletons();
}

// The slot after the C6's and the stored wired radios' at load (load_wired without filling). Not inlined, nor is
// stored_usb_holder: their arrays are never on the stack together (radio_mux_stored_usb_stack runs on the main task).
static __attribute__((noinline)) size_t stored_wired_end(nvs_handle_t nvs)
{
    return load_wired(nvs, 1, false);
}

// radio_mux_stored_usb_stack on the open handle, with `room` channel slots left for the USB channels.
static __attribute__((noinline)) bool stored_usb_holder(nvs_handle_t nvs, size_t room, char *id, size_t cap,
                                                        radio_mux_mode_t *mode)
{
    char ids[RADIO_MUX_CHANNELS_MAX][RADIO_MUX_ID_MAX];
    radio_mux_chans_rec_t recs[RADIO_MUX_CHANNELS_MAX];
    bool listed[RADIO_MUX_CHANNELS_MAX];
    size_t at[RADIO_MUX_CHANNELS_MAX]; // modes[k]'s index in ids
    radio_mux_mode_t modes[RADIO_MUX_CHANNELS_MAX];
    bool changed[RADIO_MUX_CHANNELS_MAX], usb[RADIO_MUX_CHANNELS_MAX];
    int64_t seen[RADIO_MUX_CHANNELS_MAX] = {0};
    chan_blob_t b;
    size_t n = 1; // modes[0] is the C6
    const size_t n_ids = read_chans_index(nvs, ids, recs, &b); // never a wired radio

    radio_mux_chans_listed(recs, n_ids, room, listed);
    for (size_t i = 0; i < RADIO_MUX_CHANNELS_MAX; i++) {
        modes[i] = RADIO_MUX_MODE_OFF;
    }
    modes[0] = RADIO_MUX_MODE_OTBR;
    for (size_t i = 0; i < n_ids; i++) {
        const bool c6 = recs[i] == RADIO_MUX_CHANS_REC_BUILTIN;

        if ((!c6 && !listed[i]) || read_chans_rec(nvs, ids[i], &b) != recs[i]) {
            continue;
        }
        const radio_mux_mode_t m = (radio_mux_mode_t)b.mode;
        const bool valid = m == RADIO_MUX_MODE_OFF || m == RADIO_MUX_MODE_OTBR || m == RADIO_MUX_MODE_ZIGGURAT ||
                           m == RADIO_MUX_MODE_RCP_PROXY;

        if (c6) {
            modes[0] = valid ? m : RADIO_MUX_MODE_OTBR;
        } else if (n < RADIO_MUX_CHANNELS_MAX) {
            at[n] = i;
            seen[n] = b.last_seen;
            modes[n++] = valid ? m : RADIO_MUX_MODE_OFF;
        }
    }
    radio_mux_singleton_dedupe(modes, changed, n);
    for (size_t i = 0; i < n; i++) {
        usb[i] = i > 0;
    }
    radio_mux_usb_stored_limit(modes, usb, seen, changed, n, RADIO_MUX_USB_OPEN_MAX); // as at load: off when changed
    for (size_t i = 1; i < n; i++) {
        if (modes[i] == RADIO_MUX_MODE_OTBR || modes[i] == RADIO_MUX_MODE_ZIGGURAT) {
            if (id && cap > 0) {
                snprintf(id, cap, "%s", ids[at[i]]);
            }
            if (mode) {
                *mode = modes[i];
            }
            return true;
        }
    }
    return false;
}

// Any task, before or after the start: reads the stored blobs itself (the loaded records are not there before the start).
// Only the USB channels the load lists count: the stored wired radios take their slots first, then the USB records in
// index order while slots are left (radio_mux_chans_listed, as at load); one the load skips is not listed, so it holds
// nothing. The modes are deduplicated as at load: the C6 (slot 0, otbr when nothing is stored) and then the listed USB
// channels in index order; a USB channel whose singleton mode another channel has before it, or that the one-USB-mode
// rule turns off (radio_mux_usb_stored_limit, with each blob's last_seen), is stored off at load, so it does not count.
bool radio_mux_stored_usb_stack(char *id, size_t cap, radio_mux_mode_t *mode)
{
    nvs_handle_t nvs;

    if (nvs_open(NVS_NAMESPACE, NVS_READONLY, &nvs) != ESP_OK) {
        return false;
    }
    const size_t end = stored_wired_end(nvs);
    const bool held = stored_usb_holder(nvs, end < RADIO_MUX_CHANNELS_MAX ? RADIO_MUX_CHANNELS_MAX - end : 0, id, cap,
                                        mode);

    nvs_close(nvs);
    return held;
}
