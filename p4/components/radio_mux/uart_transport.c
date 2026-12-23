// UART transport of the mux: radio modules wired to the board header (spec 5.1-5.4), one UART per wired radio's port
// (RADIO_MUX_UART_FIRST_NUM + uart_index: uart-1 on UART2, uart-2 on UART3). A byte transport like USB: the port's RX
// task hands what arrives to mux_rx_bytes (HDLC-decoded or raw, per rx_mode) under rx_lock; senders write under
// tx_lock. Only the owner task opens, changes the line, closes, pulses the reset pin and frees. Policy is the owner's:
// when to reset, the dead-radio count, RESET and its answer deadline, the fault texts.
//
// The choices spec section 6 leaves to the builder:
// - Receive through the driver, no ISR of our own: its interrupt moves the RX FIFO into its RX ring and queues an
//   event when the FIFO holds 120 bytes or the line has idled for 10 symbols (the driver's defaults; ~0.2 ms at 460800
//   baud). The RX task wakes on the event and reads everything buffered, UART_RX_CHUNK bytes at a time. RX and CTS are
//   pulled up and the break interrupt is off, so nothing wired, or a module without power, leaves the line quiet or
//   feeds the decoder garbage at the normal interrupt rate: never an interrupt storm or a log line per error.
// - UART_RX_BUF_SIZE 4096, the driver's RX ring: how far the RX task may fall behind before the FIFO overflows, ~89 ms
//   at 460800 baud and ~20 ms at 2 Mbaud. It feeds the decoder, not a frame store, so it need not hold a whole frame.
// - UART_RX_WAIT_MS 100, the RX task's wait for an event. Received bytes never wait on it (each FIFO fill or idle line
//   wakes the task); it only bounds a close whose wakeup found the event queue full.
// - UART_RX_TASK_PRIORITY, the C6 task's (CONFIG_OPENTHREAD_TASK_PRIORITY + 1): it feeds the OpenThread or Zigbee task
//   as the C6 task does, so it runs ahead of them. On NET_CORE, never MGMT_CORE (board_cores.h); it installs the
//   driver, so the UART interrupt is allocated on NET_CORE too.
// - Transmit without a TX ring: a write fills the 128-byte TX FIFO and waits for it to drain (TX_DONE interrupt) before
//   the next fill, so every write ends within radio_mux_tx_timeout_ms even while the radio holds CTS (uart_write_bytes
//   would wait for ever then). The gap between fills is one task wakeup, a byte or two on the line.
// - UART_RTS_THRESH 122: with flow control on, RTS is released at 122 bytes in the RX FIFO, two above the level at
//   which the interrupt empties it, so RTS acts only when the interrupt is late; a radio that stops within 6 bytes
//   never overruns the FIFO.
// - UART_RESET_PULSE_MS 20 (10 to 20 ms with the 100 Hz tick), as the C6's: far above the reset pulse the module chips
//   need (microseconds). The pin is open-drain (spec 5.4): released is high impedance, the module's pull-up holds it
//   high, and the module's own reset button still works.
// - Buffers (frame pool, decoder discard, HDLC TX buffer, raw and detection ring) in PSRAM: no DMA touches them (the
//   driver moves the FIFOs by CPU), and code runs from PSRAM (CONFIG_SPIRAM_XIP_FROM_PSRAM), so flash writes never
//   stall the receive path; the ~39 KB per wired radio stay out of internal RAM. Allocated at the first open and kept
//   until uart_transport_free (after a delete), as the USB slots keep theirs.
// - The answer deadline after a reset is the owner's: this file only pulses.
#include <stdatomic.h>
#include <stdio.h>
#include <string.h>

#include "board_cores.h"
#include "driver/gpio.h"
#include "driver/uart.h"
#include "esp_check.h"
#include "esp_heap_caps.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"
#include "freertos/ringbuf.h"
#include "freertos/semphr.h"
#include "freertos/task.h"
#include "hal/uart_ll.h" // UART_INTR_BRK_DET
#include "radio_mux_priv.h"
#include "sdkconfig.h"
#include "soc/soc_caps.h"

static const char *TAG = "radio_mux";

#define UART_RX_TASK_NAME "radio_mux_uart?" // '?': the radio's number (radio_mux_uart1, radio_mux_uart2)
#define UART_RX_TASK_STACK 4096
#define UART_RX_TASK_PRIORITY (CONFIG_OPENTHREAD_TASK_PRIORITY + 1) // the C6 task's: ahead of the consumer it feeds
#define UART_RX_BUF_SIZE 4096
#define UART_EVENT_QUEUE_LEN 16
#define UART_RX_CHUNK 256 // on the RX task's stack
#define UART_RX_WAIT_MS 100
#define UART_RTS_THRESH 122
#define UART_RESET_PULSE_MS 20
#define UART_ERR_LOG_US (10 * 1000 * 1000) // at most one RX overflow warning per 10 s per port, as USB's
#define UART_BUF_CAPS (MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT)
#define UART_TX_CAP RADIO_MUX_HDLC_ENCODED_MAX(RADIO_MUX_FRAME_MAX)
#define FLOW_PINS_REASON "flow control needs RTS and CTS wired"

// At least `ms`: pdMS_TO_TICKS rounds down (15 ms is one tick at 100 Hz).
#define TICKS_AT_LEAST(ms) ((TickType_t)(((ms) + portTICK_PERIOD_MS - 1) / portTICK_PERIOD_MS))

_Static_assert(RADIO_MUX_UART_FIRST_NUM + RADIO_MUX_UART_MAX <= SOC_UART_HP_NUM, "every wired radio has a HP UART");
#ifdef CONFIG_ESP_CONSOLE_UART_NUM
_Static_assert(RADIO_MUX_UART_FIRST_NUM > CONFIG_ESP_CONSOLE_UART_NUM, "the console's UART is never a wired radio's");
#endif
_Static_assert(UART_RX_BUF_SIZE > SOC_UART_FIFO_LEN, "the driver wants an RX ring larger than the FIFO");
_Static_assert(UART_RTS_THRESH < SOC_UART_FIFO_LEN, "the RTS threshold lies inside the FIFO");
_Static_assert(RADIO_MUX_UART_MAX <= 9, "one digit in the RX task's name");

// One wired radio's transport state, s_slots[p->uart_index]. Owner only unless a field says otherwise.
typedef struct {
    uint32_t baud; // the line's: senders read it under tx_lock (radio_mux_tx_timeout_ms), the owner writes it under it
    bool flow;
    bool pins_ours;        // the open configured p->uart_pins: the teardown returns them to their reset state
    bool installed;        // the RX task installed the driver (the owner reads it after `sig`)
    QueueHandle_t events;  // the driver's event queue: the RX task waits on it, the owner's close sends its wakeup
    SemaphoreHandle_t sig; // RX task -> owner: its start result is in; later: it has left its loop for good
    atomic_bool stop;      // owner -> RX task: leave the loop
    esp_err_t start_err;   // RX task -> owner, before `sig`: what bring_up returned
    char start_msg[RADIO_MUX_REASON_MAX]; // and why it failed
} uart_slot_t;

static uart_slot_t s_slots[RADIO_MUX_UART_MAX];

static bool port_ok(const mux_port_t *p)
{
    return p && p->kind == RADIO_MUX_KIND_UART && p->uart_index >= 0 && p->uart_index < RADIO_MUX_UART_MAX;
}

static uart_slot_t *slot_of(const mux_port_t *p)
{
    return &s_slots[p->uart_index];
}

static uart_port_t num_of(const mux_port_t *p)
{
    return (uart_port_t)(RADIO_MUX_UART_FIRST_NUM + p->uart_index);
}

/* ---- the line (owner, or the RX task's bring-up) ---- */

// Baud, read back: a divider far off fails; the fractional divider's rounding (under 0.1 % for every accepted baud from
// the 80 MHz source clock) passes without a word. Then flow control: hardware RTS/CTS when `flow`; otherwise CTS is
// ignored and RTS, when wired, held asserted (low), so a radio that uses flow control still sends. `err` says why on a
// failure.
static esp_err_t set_line(uart_port_t num, const radio_mux_uart_pins_t *pins, uint32_t baud, bool flow, char *err,
                          size_t cap)
{
    uint32_t back = 0;
    esp_err_t ret = uart_set_baudrate(num, baud);

    if (ret != ESP_OK) {
        snprintf(err, cap, "baud %lu not accepted: %s", (unsigned long)baud, esp_err_to_name(ret));
        return ret;
    }
    if (uart_get_baudrate(num, &back) == ESP_OK && radio_mux_baud_verdict(baud, back) == RADIO_MUX_BAUD_FAR) {
        snprintf(err, cap, "baud %lu read back as %lu", (unsigned long)baud, (unsigned long)back);
        return ESP_ERR_INVALID_RESPONSE;
    }
    ret = uart_set_hw_flow_ctrl(num, flow ? UART_HW_FLOWCTRL_CTS_RTS : UART_HW_FLOWCTRL_DISABLE, UART_RTS_THRESH);
    if (ret == ESP_OK && !flow && pins->pin[RADIO_MUX_UART_ROLE_RTS] >= 0) {
        ret = uart_set_rts(num, 1); // 1: RTS low, asserted
    }
    if (ret != ESP_OK) {
        snprintf(err, cap, "flow control failed: %s", esp_err_to_name(ret));
    }
    return ret;
}

/* ---- the RX task (NET_CORE) ---- */

// Before the loop, so on NET_CORE: the driver (its interrupt is allocated on the calling core), 8N1, the pins, the
// line. A failure leaves what it installed to the owner's teardown; start_msg says why.
static esp_err_t bring_up(mux_port_t *p)
{
    uart_slot_t *u = slot_of(p);
    const uart_port_t num = num_of(p);
    const int8_t *pin = p->uart_pins.pin;
    const uart_config_t cfg = {
        .baud_rate = (int)u->baud,
        .data_bits = UART_DATA_8_BITS,
        .parity = UART_PARITY_DISABLE,
        .stop_bits = UART_STOP_BITS_1,
        .flow_ctrl = UART_HW_FLOWCTRL_DISABLE, // set_line sets it
        .source_clk = UART_SCLK_DEFAULT,
    };
    esp_err_t ret = uart_driver_install(num, UART_RX_BUF_SIZE, 0, UART_EVENT_QUEUE_LEN, &u->events, 0);

    if (ret != ESP_OK) {
        snprintf(u->start_msg, sizeof(u->start_msg), "UART%d driver: %s", (int)num, esp_err_to_name(ret));
        return ret;
    }
    u->installed = true;
    // No break interrupt: a line held low (a module without power clamps its TX) would raise one per character time.
    // A break means nothing to HDLC; its NUL bytes reach the decoder like any garbage.
    ret = uart_disable_intr_mask(num, UART_INTR_BRK_DET);
    if (ret != ESP_OK) {
        snprintf(u->start_msg, sizeof(u->start_msg), "UART%d break interrupt off: %s", (int)num, esp_err_to_name(ret));
        return ret;
    }
    ret = uart_param_config(num, &cfg);
    if (ret != ESP_OK) {
        snprintf(u->start_msg, sizeof(u->start_msg), "baud %lu not accepted: %s", (unsigned long)u->baud,
                 esp_err_to_name(ret));
        return ret;
    }
    ret = uart_set_pin(num, pin[RADIO_MUX_UART_ROLE_TX], pin[RADIO_MUX_UART_ROLE_RX], pin[RADIO_MUX_UART_ROLE_RTS],
                       pin[RADIO_MUX_UART_ROLE_CTS]);
    if (ret != ESP_OK) {
        snprintf(u->start_msg, sizeof(u->start_msg), "pins not routed: %s", esp_err_to_name(ret));
        return ret;
    }
    // Idle levels where nothing drives the line: an RX with nothing on it reads a quiet line, not noise, and a CTS with
    // nothing on it holds TX (no bytes into a radio that is not there).
    ret = gpio_pullup_en((gpio_num_t)pin[RADIO_MUX_UART_ROLE_RX]);
    if (ret == ESP_OK && pin[RADIO_MUX_UART_ROLE_CTS] >= 0) {
        ret = gpio_pullup_en((gpio_num_t)pin[RADIO_MUX_UART_ROLE_CTS]);
    }
    if (ret != ESP_OK) {
        snprintf(u->start_msg, sizeof(u->start_msg), "pull-up on RX or CTS: %s", esp_err_to_name(ret));
        return ret;
    }
    return set_line(num, &p->uart_pins, u->baud, u->flow, u->start_msg, sizeof(u->start_msg));
}

// An RX FIFO overflow (bytes lost: the RX task fell behind by more than the driver's ring) counts one uart_errors; the
// warning, with the total, at most once per UART_ERR_LOG_US, so a noisy line never floods the log. Other events count
// nothing: data, a full ring (the drain that follows empties it), the owner's stop wakeup; no parity (8N1) and no
// break (bring_up) events come.
static void note_event(mux_port_t *p, const uart_event_t *ev)
{
    if (ev->type != UART_FIFO_OVF) {
        return;
    }
    taskENTER_CRITICAL(&p->lock);
    const uint32_t total = ++p->ctr.uart_errors;
    taskEXIT_CRITICAL(&p->lock);
    const int64_t now = esp_timer_get_time();

    if (p->uart_err_log_us != 0 && now - p->uart_err_log_us < UART_ERR_LOG_US) {
        return;
    }
    p->uart_err_log_us = now;
    char id[RADIO_MUX_ID_MAX];

    radio_mux_uart_id((size_t)p->uart_index, id);
    ESP_LOGW(TAG, "%s: UART%d RX FIFO overflow, %lu so far", id, (int)num_of(p), (unsigned long)total);
}

// Everything the driver holds, to the receive path, `cap` bytes at a time, each under rx_lock.
static void drain(mux_port_t *p, uint8_t *buf, size_t cap)
{
    for (;;) {
        const int n = uart_read_bytes(num_of(p), buf, cap, 0);

        if (n <= 0) {
            return;
        }
        xSemaphoreTake(p->rx_lock, portMAX_DELAY);
        mux_rx_bytes(p, buf, (size_t)n);
        xSemaphoreGive(p->rx_lock);
        if ((size_t)n < cap) {
            return;
        }
    }
}

// One per open UART. bring_up, its result to the owner through `sig`; then the driver's events and what arrived, to the
// receive path, until the owner's close sets `stop`. It leaves holding no lock and gives `sig` as its last touch of
// anything shared, then deletes itself; the owner deletes the driver after that (stop_rx_task).
static void rx_task(void *arg)
{
    mux_port_t *p = arg;
    uart_slot_t *u = slot_of(p);
    uint8_t chunk[UART_RX_CHUNK];
    const esp_err_t up = bring_up(p);

    u->start_err = up;
    xSemaphoreGive(u->sig);
    if (up != ESP_OK) {
        vTaskDelete(NULL); // the owner tears down what bring_up left
    }
    while (!atomic_load(&u->stop)) {
        uart_event_t ev;

        if (xQueueReceive(u->events, &ev, TICKS_AT_LEAST(UART_RX_WAIT_MS)) == pdTRUE) {
            note_event(p, &ev);
        }
        drain(p, chunk, sizeof(chunk));
    }
    xSemaphoreGive(u->sig);
    vTaskDelete(NULL);
}

/* ---- owner ---- */

// The RX task leaves its loop. Returns once it no longer touches the driver or the port. Its loop ends within one
// event wait and one drain; the owner holds no lock it takes here.
static void stop_rx_task(mux_port_t *p)
{
    uart_slot_t *u = slot_of(p);
    const uart_event_t wake = {.type = UART_EVENT_MAX}; // no event of the driver's: the task only looks at `stop`

    atomic_store(&u->stop, true);
    xQueueSend(u->events, &wake, 0); // a full queue keeps the task awake anyway
    xSemaphoreTake(u->sig, portMAX_DELAY);
    p->uart_rx_task = NULL;
}

// The RX task stopped or never started: the driver goes (esp_intr_free frees its interrupt on NET_CORE through an IPC
// call) and every pin the open configured goes back to its reset state (no pull-down, input and output off, the pull-up
// gpio_reset_pin selects).
static void teardown(mux_port_t *p)
{
    uart_slot_t *u = slot_of(p);

    if (u->installed) {
        const esp_err_t err = uart_driver_delete(num_of(p));

        if (err != ESP_OK) {
            ESP_LOGW(TAG, "UART%d driver delete: %s", (int)num_of(p), esp_err_to_name(err));
        }
        u->installed = false;
        u->events = NULL;
    }
    for (size_t r = 0; r < RADIO_MUX_UART_ROLES; r++) {
        if (u->pins_ours && p->uart_pins.pin[r] >= 0) {
            gpio_reset_pin((gpio_num_t)p->uart_pins.pin[r]);
        }
        p->uart_pins.pin[r] = -1;
    }
    u->pins_ours = false;
}

// The reset pin, when wired: an open-drain output, released (high impedance). The level is latched before the pin
// becomes an output, so the open never pulls it low.
static esp_err_t reset_pin_release(const mux_port_t *p)
{
    const int pin = p->uart_pins.pin[RADIO_MUX_UART_ROLE_RESET];

    if (pin < 0) {
        return ESP_OK;
    }
    if (!GPIO_IS_VALID_OUTPUT_GPIO(pin)) { // before the shift: a pin out of range would be undefined there
        return ESP_ERR_INVALID_ARG;
    }
    const uint64_t mask = 1ULL << pin;
    const gpio_config_t od = {
        .pin_bit_mask = mask,
        .mode = GPIO_MODE_OUTPUT_OD,
        .pull_up_en = GPIO_PULLUP_DISABLE, // high impedance: the module's pull-up holds the line
        .pull_down_en = GPIO_PULLDOWN_DISABLE,
        .intr_type = GPIO_INTR_DISABLE,
    };

    ESP_RETURN_ON_ERROR(gpio_set_level((gpio_num_t)pin, 1), TAG, "reset pin level");
    return gpio_config(&od);
}

// The port's frame pool, the decoder's discard buffer, the HDLC TX buffer and the byte ring, in PSRAM: whichever is
// missing (uart_transport_free keeps a pool a consumer still holds slots of). Kept until uart_transport_free.
static esp_err_t alloc_bufs(mux_port_t *p)
{
    if (!p->tx_buf) {
        p->tx_buf = heap_caps_malloc(UART_TX_CAP, UART_BUF_CAPS);
        p->tx_cap = p->tx_buf ? UART_TX_CAP : 0;
    }
    if (!p->discard) {
        p->discard = heap_caps_malloc(MUX_SLOT_SIZE, UART_BUF_CAPS);
    }
    if (!p->ring) {
        p->ring = xRingbufferCreateWithCaps(MUX_RX_RING_SIZE, RINGBUF_TYPE_BYTEBUF, UART_BUF_CAPS);
    }
    if (!p->pool.slots) {
        uint8_t *slots = heap_caps_malloc((size_t)MUX_SLOT_SIZE * RADIO_MUX_POOL_SLOTS, UART_BUF_CAPS);

        if (slots) {
            taskENTER_CRITICAL(&p->lock);
            radio_mux_pool_init(&p->pool, slots, MUX_SLOT_SIZE, RADIO_MUX_POOL_SLOTS);
            taskEXIT_CRITICAL(&p->lock);
        }
    }
    return p->tx_buf && p->discard && p->ring && p->pool.slots ? ESP_OK : ESP_ERR_NO_MEM;
}

esp_err_t uart_transport_open(mux_port_t *p, const radio_mux_uart_pins_t *pins, uint32_t baud, bool flow, char *err,
                              size_t cap)
{
    err[0] = '\0';
    if (!port_ok(p)) {
        snprintf(err, cap, "not a wired radio's port");
        return ESP_ERR_INVALID_ARG;
    }
    if (!pins || pins->pin[RADIO_MUX_UART_ROLE_TX] < 0 || pins->pin[RADIO_MUX_UART_ROLE_RX] < 0) {
        snprintf(err, cap, "TX and RX must be wired");
        return ESP_ERR_INVALID_ARG;
    }
    if (!radio_mux_uart_flow_ok(flow, pins)) {
        snprintf(err, cap, "%s", FLOW_PINS_REASON);
        return ESP_ERR_INVALID_ARG;
    }
    if (p->uart_open) {
        snprintf(err, cap, "already open");
        return ESP_ERR_INVALID_STATE;
    }
    uart_slot_t *u = slot_of(p);
    char id[RADIO_MUX_ID_MAX];
    char name[] = UART_RX_TASK_NAME;
    TaskHandle_t task = NULL;
    esp_err_t ret;

    if (!u->sig) {
        u->sig = xSemaphoreCreateBinary(); // kept for good, like the port's locks
    }
    if (!u->sig || alloc_bufs(p) != ESP_OK) {
        snprintf(err, cap, "out of memory for the wired radio buffers");
        return ESP_ERR_NO_MEM;
    }
    p->uart_pins = *pins;
    u->pins_ours = true; // from here on every failure goes through teardown
    u->baud = baud;
    u->flow = flow;
    ret = reset_pin_release(p);
    if (ret != ESP_OK) {
        snprintf(err, cap, "reset pin GPIO %d: %s", pins->pin[RADIO_MUX_UART_ROLE_RESET], esp_err_to_name(ret));
        teardown(p);
        return ret;
    }
    atomic_store(&u->stop, false);
    u->start_err = ESP_FAIL;
    u->start_msg[0] = '\0';
    name[sizeof(name) - 2] = (char)('1' + p->uart_index);
    if (xTaskCreatePinnedToCore(rx_task, name, UART_RX_TASK_STACK, p, UART_RX_TASK_PRIORITY, &task, NET_CORE) !=
            pdPASS) {
        snprintf(err, cap, "out of memory for the RX task");
        teardown(p);
        return ESP_ERR_NO_MEM;
    }
    xSemaphoreTake(u->sig, portMAX_DELAY); // bring_up's result (nothing in it waits)
    if (u->start_err != ESP_OK) {
        snprintf(err, cap, "%s", u->start_msg);
        teardown(p); // the task deleted itself after `sig`
        return u->start_err;
    }
    p->uart_rx_task = task;
    xSemaphoreTake(p->tx_lock, portMAX_DELAY);
    p->uart_open = true;
    xSemaphoreGive(p->tx_lock);
    radio_mux_uart_id((size_t)p->uart_index, id);
    ESP_LOGI(TAG, "%s: UART%d open (%lu baud, flow control %s; GPIO TX %d, RX %d, RTS %d, CTS %d, reset %d)", id,
             (int)num_of(p), (unsigned long)baud, flow ? "on" : "off", pins->pin[RADIO_MUX_UART_ROLE_TX],
             pins->pin[RADIO_MUX_UART_ROLE_RX], pins->pin[RADIO_MUX_UART_ROLE_RTS], pins->pin[RADIO_MUX_UART_ROLE_CTS],
             pins->pin[RADIO_MUX_UART_ROLE_RESET]);
    return ESP_OK;
}

esp_err_t uart_transport_line(mux_port_t *p, uint32_t baud, bool flow, char *err, size_t cap)
{
    err[0] = '\0';
    if (!uart_transport_is_open(p)) {
        snprintf(err, cap, "not open");
        return ESP_ERR_INVALID_STATE;
    }
    uart_slot_t *u = slot_of(p);
    const uart_port_t num = num_of(p);
    esp_err_t ret = ESP_ERR_INVALID_ARG;

    if (!radio_mux_uart_flow_ok(flow, &p->uart_pins)) {
        snprintf(err, cap, "%s", FLOW_PINS_REASON);
    } else {
        xSemaphoreTake(p->tx_lock, portMAX_DELAY); // no sender inside the driver while the line changes
        // What was written leaves at the old settings first (bounded: a radio holding CTS keeps the FIFO full). Bytes
        // still in the FIFO would leave at the new baud (uart_set_baudrate keeps them): the line is not changed then,
        // and the close below resets the FIFO.
        ret = uart_wait_tx_done(num, TICKS_AT_LEAST(radio_mux_tx_timeout_ms(SOC_UART_FIFO_LEN, u->baud)));
        if (ret != ESP_OK) {
            snprintf(err, cap, "TX did not drain at %lu baud: %s", (unsigned long)u->baud, esp_err_to_name(ret));
        } else {
            ret = set_line(num, &p->uart_pins, baud, flow, err, cap);
        }
        if (ret == ESP_OK) {
            u->baud = baud;
            u->flow = flow;
        }
        xSemaphoreGive(p->tx_lock);
    }
    if (ret != ESP_OK) {
        uart_transport_close(p); // as usb_transport_line: the owner's line_dev counts on a failure closing
    }
    return ret;
}

void uart_transport_close(mux_port_t *p)
{
    if (!port_ok(p)) {
        return;
    }
    const bool was_open = p->uart_open;

    if (was_open) {
        xSemaphoreTake(p->tx_lock, portMAX_DELAY); // a sender inside the driver leaves within its TX timeout
        p->uart_open = false;
        xSemaphoreGive(p->tx_lock);
    }
    if (p->uart_rx_task) {
        stop_rx_task(p);
    }
    teardown(p);
    if (was_open) {
        char id[RADIO_MUX_ID_MAX];

        radio_mux_uart_id((size_t)p->uart_index, id);
        ESP_LOGI(TAG, "%s: UART%d closed, its pins released", id, (int)num_of(p));
    }
}

bool uart_transport_is_open(const mux_port_t *p)
{
    return port_ok(p) && p->uart_open;
}

esp_err_t uart_transport_write(mux_port_t *p, const uint8_t *data, size_t n)
{
    if (!uart_transport_is_open(p)) {
        return ESP_ERR_INVALID_STATE;
    }
    if (n == 0) {
        return ESP_OK;
    }
    const uart_port_t num = num_of(p);
    const int64_t deadline_us = esp_timer_get_time() + (int64_t)radio_mux_tx_timeout_ms(n, slot_of(p)->baud) * 1000;
    size_t done = 0;

    for (;;) {
        const int put = uart_tx_chars(num, (const char *)data + done, (uint32_t)(n - done));

        if (put < 0) {
            return ESP_FAIL;
        }
        done += (size_t)put;
        if (done >= n) {
            return ESP_OK;
        }
        const int64_t left_us = deadline_us - esp_timer_get_time();

        if (left_us <= 0) {
            return ESP_ERR_TIMEOUT;
        }
        // The FIFO is full: wait until it has gone out (TX_DONE interrupt), then fill it again.
        uart_wait_tx_done(num, TICKS_AT_LEAST((left_us + 999) / 1000));
    }
}

esp_err_t uart_transport_reset_pulse(mux_port_t *p)
{
    if (!uart_transport_is_open(p)) {
        return ESP_ERR_INVALID_STATE;
    }
    const int pin = p->uart_pins.pin[RADIO_MUX_UART_ROLE_RESET];

    if (pin < 0) {
        return ESP_ERR_NOT_SUPPORTED;
    }
    ESP_RETURN_ON_ERROR(gpio_set_level((gpio_num_t)pin, 0), TAG, "reset pin low");
    vTaskDelay(TICKS_AT_LEAST(UART_RESET_PULSE_MS));
    return gpio_set_level((gpio_num_t)pin, 1); // released: high impedance (open-drain)
}

void uart_transport_free(mux_port_t *p)
{
    if (!port_ok(p) || p->uart_open) {
        return;
    }
    uint8_t *slots = NULL;

    xSemaphoreTake(p->tx_lock, portMAX_DELAY); // senders use tx_buf under it
    uint8_t *tx = p->tx_buf;

    p->tx_buf = NULL;
    p->tx_cap = 0;
    xSemaphoreGive(p->tx_lock);
    xSemaphoreTake(p->rx_lock, portMAX_DELAY); // the receive path's decoder and ring (mux_set_rx, detection)
    p->rx_mode = MUX_RX_DISCARD;                // nothing may reach the ring or decoder being freed
    xSemaphoreTake(p->ev_lock, portMAX_DELAY); // consumers' ring takes (radio_mux_read_raw, radio_mux_poll's rearm)
    const RingbufHandle_t ring = p->ring;

    p->ring = NULL;
    xSemaphoreGive(p->ev_lock);
    if (p->dec_slot) {
        mux_slot_put(p, p->dec_slot + MUX_SLOT_HDR);
        p->dec_slot = NULL;
    }
    uint8_t *discard = p->discard;

    p->discard = NULL;
    taskENTER_CRITICAL(&p->lock);
    if (p->pool.slots && p->pool.in_use == 0) {
        slots = p->pool.slots;
        memset(&p->pool, 0, sizeof(p->pool));
    }
    const uint32_t held = p->pool.in_use;
    taskEXIT_CRITICAL(&p->lock);
    xSemaphoreGive(p->rx_lock);
    if (ring) {
        vRingbufferDeleteWithCaps(ring);
    }
    heap_caps_free(tx);
    heap_caps_free(discard);
    heap_caps_free(slots);
    if (held > 0) {
        char id[RADIO_MUX_ID_MAX];

        radio_mux_uart_id((size_t)p->uart_index, id);
        ESP_LOGW(TAG, "%s: %lu frame slots still held: the pool stays for the next open", id, (unsigned long)held);
    }
}
