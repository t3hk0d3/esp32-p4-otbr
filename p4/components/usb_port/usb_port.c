// The device side of the port speed setting: the stored value (NVS) and the USB host install both port owners (the
// radio mux and USB/IP) go through. The choice of speed and the port watcher's decisions are usb_port_core's (host
// tested). The watcher (plan docs/superpowers/plans/2026-12-02-usb-port-recovery.md) keeps the port usable without a
// restart: it lists the hubs, power-cycles the root port when a hub stops answering (a hub whose interrupt endpoint
// failed without a disconnect waits for a removal the port never reports), and keeps the Full-Speed-only bit that a
// root port recovery clears.
#include "usb_port.h"

#include <stdatomic.h>

#include "esp_check.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "hal/usb_dwc_ll.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "freertos/task.h"
#include "nvs.h"

static const char *TAG = "usb_port";

#define NVS_NAMESPACE "usb_port"
#define NVS_KEY "speed"
#define STORED_MAX 8 // "high" or "full" and the NUL, with room to tell a longer value apart

#ifndef OTBR_USB_FULL_SPEED
#error "OTBR_USB_FULL_SPEED is a board fact from tools/target.cmake"
#endif

#define ADDRS_MAX 16 // devices the USB host lists (the host allows 127 addresses; a board has a handful)
#define WATCH_TASK_STACK 3584
#define WATCH_TASK_PRIORITY 5 // below the USB lib and driver tasks (7): the watcher only polls
#define WATCH_CLIENT_EVENT_MSGS 8
#define WATCH_EVENTS_SLICE_MS 50 // the watcher's event handling slice while it waits

static atomic_bool s_installed;
static atomic_int s_active; // usb_port_speed_t, valid once s_installed

// Root port power: who holds the port off (USB_PORT_HOLDER_*, usb_port_power_change), under s_power_lock. The port
// owner (USB/IP's device reset) and the watcher's cycle each hold it on their own; it is on again once both let go.
static SemaphoreHandle_t s_power_lock;
static uint8_t s_holders;
static int64_t s_watch_off_ms; // watcher task only: when its cycle powered the port off
// HCFG is also written by the HCD's interrupt (on the USB lib task's core, where the watcher runs too): its bit is
// set with interrupts masked on this core.
static portMUX_TYPE s_hcfg_mux = portMUX_INITIALIZER_UNLOCKED;
static int64_t s_last_cycle_ms = -1;

static atomic_bool s_hub_seen; // the watcher's last poll listed a hub

// Watcher task only: its USB host client and the one hub status request it may have in flight. The device stays open
// while the request is in flight (a device cannot be closed under a transfer); the completion is seen in
// usb_host_client_handle_events on this task.
static usb_host_client_handle_t s_client;
static usb_transfer_t *s_status_xfer;
static usb_device_handle_t s_status_dev;
static uint8_t s_status_addr;
static bool s_status_in_flight;
static bool s_status_ok;
static usb_port_hub_fails_t s_hub_fails;

// The stored speed, or the board default when nothing (or an unknown value) is stored. An NVS error other than a
// missing namespace or key, or a value that is no speed string, is returned, with `*speed` the board default.
static esp_err_t load_speed(usb_port_speed_t *speed)
{
    char stored[STORED_MAX];
    size_t len = sizeof(stored);
    nvs_handle_t handle;

    *speed = usb_port_speed_resolve(NULL, OTBR_USB_FULL_SPEED);
    esp_err_t err = nvs_open(NVS_NAMESPACE, NVS_READONLY, &handle);
    if (err == ESP_ERR_NVS_NOT_FOUND) { // the namespace does not exist before the first write
        return ESP_OK;
    }
    ESP_RETURN_ON_ERROR(err, TAG, "reading the speed: nvs_open");
    err = nvs_get_str(handle, NVS_KEY, stored, &len);
    nvs_close(handle);
    ESP_RETURN_ON_ERROR(usb_port_speed_from_nvs(err, stored, OTBR_USB_FULL_SPEED, speed), TAG, "reading the speed");
    return ESP_OK;
}

esp_err_t usb_port_speed_get(usb_port_speed_t *stored_or_default, usb_port_speed_t *active)
{
    usb_port_speed_t speed;
    esp_err_t err = load_speed(&speed);

    if (stored_or_default != NULL) {
        *stored_or_default = speed;
    }
    if (active != NULL) {
        *active = atomic_load(&s_installed) ? (usb_port_speed_t)atomic_load(&s_active) : speed;
    }
    return err;
}

esp_err_t usb_port_speed_set(usb_port_speed_t speed)
{
    ESP_RETURN_ON_FALSE(speed == USB_PORT_SPEED_HIGH || speed == USB_PORT_SPEED_FULL, ESP_ERR_INVALID_ARG, TAG,
                        "speed %d", (int)speed);
    nvs_handle_t handle;

    ESP_RETURN_ON_ERROR(nvs_open(NVS_NAMESPACE, NVS_READWRITE, &handle), TAG, "nvs_open");
    esp_err_t err = nvs_set_str(handle, NVS_KEY,
                                speed == USB_PORT_SPEED_FULL ? USB_PORT_SPEED_NAME_FULL : USB_PORT_SPEED_NAME_HIGH);
    if (err == ESP_OK) {
        err = nvs_commit(handle);
    }
    nvs_close(handle);
    return err;
}

bool usb_port_hub_attached(void)
{
    return atomic_load(&s_installed) && atomic_load(&s_hub_seen);
}

// Makes the High-Speed OTG controller Full/Low-Speed only (the DWC core's HCFG.FSLSSupp). Called while the root port
// is not powered (install, and every power-on: a root port recovery soft-resets the core and clears the bit), or by
// the watcher with nothing listed, so nothing has negotiated a speed.
// To be replaced by usb_host_config_t.fsls_only once the ESP-IDF USB DWC HAL supports it (on v6.1.1 esp-usb answers
// ESP_ERR_NOT_SUPPORTED).
// The register block: esp-usb's peripheral 0 (peripheral_map 0 or BIT0) is HAL port 0, which the P4's
// USB_DWC_LL_GET_HW(0) maps to USB_DWC_HS (0x50000000, esp32p4.peripherals.ld).
static void set_full_speed_only(void)
{
    taskENTER_CRITICAL(&s_hcfg_mux);
    usb_dwc_ll_hcfg_set_fsls_supp_only(&USB_DWC_HS);
    taskEXIT_CRITICAL(&s_hcfg_mux);
}

static bool port_connected(void)
{
    return usb_dwc_ll_hprt_get_conn_status(&USB_DWC_HS);
}

// The root port is enabled at High-Speed (the speed field is valid only on an enabled port).
static bool port_high_speed(void)
{
    return USB_DWC_HS.hprt_reg.prtena && usb_dwc_ll_hprt_get_speed(&USB_DWC_HS) == USB_DWC_SPEED_HIGH;
}

static bool full_speed_only(void)
{
    return USB_DWC_HS.hcfg_reg.fslssupp != 0;
}

static bool speed_full(void)
{
    return (usb_port_speed_t)atomic_load(&s_active) == USB_PORT_SPEED_FULL;
}

// Powers the root port on, the bit set first at speed full. The caller holds s_power_lock.
static esp_err_t power_on_locked(void)
{
    if (speed_full()) {
        set_full_speed_only();
    }
    return usb_host_lib_set_root_port_power(true);
}

// `holder` takes the port off or lets go; the port changes only for the first holder and the last (a failed change is
// undone, so the holder tries again). The caller holds s_power_lock.
static esp_err_t holder_power_locked(uint8_t holder, bool on)
{
    esp_err_t err = ESP_OK;

    switch (usb_port_power_change(&s_holders, holder, on)) {
    case USB_PORT_POWER_OFF:
        err = usb_host_lib_set_root_port_power(false);
        if (err != ESP_OK) {
            s_holders = (uint8_t)(s_holders & ~holder);
        }
        break;
    case USB_PORT_POWER_ON:
        err = power_on_locked();
        if (err != ESP_OK) {
            s_holders = (uint8_t)(s_holders | holder);
        }
        break;
    case USB_PORT_POWER_NONE:
        break;
    }
    return err;
}

esp_err_t usb_port_root_port_power(bool on)
{
    ESP_RETURN_ON_FALSE(s_power_lock != NULL, ESP_ERR_INVALID_STATE, TAG, "not installed");
    xSemaphoreTake(s_power_lock, portMAX_DELAY);
    const esp_err_t err = holder_power_locked(USB_PORT_HOLDER_OWNER, on);
    xSemaphoreGive(s_power_lock);
    return err;
}

static uint8_t holders_now(void)
{
    xSemaphoreTake(s_power_lock, portMAX_DELAY);
    const uint8_t holders = s_holders;
    xSemaphoreGive(s_power_lock);
    return holders;
}

/* ---- the watcher ---- */

static int64_t now_ms(void)
{
    return esp_timer_get_time() / 1000;
}

static void status_xfer_cb(usb_transfer_t *xfer)
{
    s_status_ok = xfer->status == USB_TRANSFER_STATUS_COMPLETED && xfer->actual_num_bytes >= USB_SETUP_PACKET_SIZE + 2;
    s_status_in_flight = false;
}

// Closes the status request's device once nothing is in flight on it.
static void status_dev_release(void)
{
    if (s_status_dev != NULL && !s_status_in_flight) {
        usb_host_device_close(s_client, s_status_dev);
        s_status_dev = NULL;
    }
}

static void client_event_cb(const usb_host_client_event_msg_t *msg, void *arg)
{
    (void)arg;
    if (msg->event == USB_HOST_CLIENT_EVENT_DEV_GONE && msg->dev_gone.dev_hdl == s_status_dev) {
        status_dev_release(); // in flight: closed once the transfer completes (it does, with an error)
    }
}

// Handles this client's events for `ms` (the watcher's sleep, so completions and DEV_GONE are seen meanwhile).
static void handle_events_for(int64_t ms)
{
    const int64_t end = now_ms() + ms;

    for (int64_t left = ms; left > 0; left = end - now_ms()) {
        usb_host_client_handle_events(s_client, pdMS_TO_TICKS(left < WATCH_EVENTS_SLICE_MS ? left :
                                                              WATCH_EVENTS_SLICE_MS));
        status_dev_release();
    }
}

// The device at `addr` (a hub, or the root port's direct child) answers a standard GET_STATUS within
// USB_PORT_HUB_STATUS_TIMEOUT_MS. A request still in flight from an earlier poll counts as a failure of its device (no
// new request); another device then waits for the next poll.
static bool device_answers(uint8_t addr, bool *checked)
{
    *checked = true;
    if (s_status_in_flight) {
        *checked = (addr == s_status_addr);
        return false;
    }
    status_dev_release();
    if (usb_host_device_open(s_client, addr, &s_status_dev) != ESP_OK) {
        s_status_dev = NULL;
        return false;
    }
    usb_setup_packet_t *setup = (usb_setup_packet_t *)s_status_xfer->data_buffer;

    USB_SETUP_PACKET_INIT_GET_STATUS(setup);
    s_status_xfer->num_bytes = USB_SETUP_PACKET_SIZE + 2;
    s_status_xfer->device_handle = s_status_dev;
    s_status_xfer->bEndpointAddress = 0;
    s_status_xfer->callback = status_xfer_cb;
    s_status_xfer->context = NULL;
    s_status_addr = addr;
    s_status_ok = false;
    s_status_in_flight = true;
    if (usb_host_transfer_submit_control(s_client, s_status_xfer) != ESP_OK) {
        s_status_in_flight = false;
        status_dev_release();
        return false;
    }
    const int64_t end = now_ms() + USB_PORT_HUB_STATUS_TIMEOUT_MS;

    while (s_status_in_flight && now_ms() < end) {
        usb_host_client_handle_events(s_client, pdMS_TO_TICKS(WATCH_EVENTS_SLICE_MS));
    }
    const bool ok = !s_status_in_flight && s_status_ok;

    status_dev_release();
    return ok;
}

// The listed devices with their class (a device that cannot be opened now is left out). The device of a status
// request in flight is open already: its class is read through that handle.
static size_t list_devices(usb_port_dev_t *devs, size_t cap)
{
    uint8_t addrs[ADDRS_MAX];
    int n = 0;
    size_t count = 0;

    if (usb_host_device_addr_list_fill(sizeof(addrs), addrs, &n) != ESP_OK || n < 0) {
        return 0;
    }
    for (int i = 0; i < n && count < cap; i++) {
        usb_device_handle_t dev = NULL;
        const bool reuse = s_status_dev != NULL && addrs[i] == s_status_addr;
        const usb_device_desc_t *dd = NULL;
        usb_device_info_t info;

        if (reuse) {
            dev = s_status_dev;
        } else if (usb_host_device_open(s_client, addrs[i], &dev) != ESP_OK) {
            continue;
        }
        if (usb_host_get_device_descriptor(dev, &dd) == ESP_OK && dd != NULL && usb_host_device_info(dev, &info) == ESP_OK) {
            devs[count++] = (usb_port_dev_t) {
                .addr = addrs[i], .dev_class = dd->bDeviceClass, .root_child = info.parent.dev_hdl == NULL
            };
        }
        if (!reuse) {
            usb_host_device_close(s_client, dev);
        }
    }
    return count;
}

static bool watch_holding(void)
{
    return (holders_now() & USB_PORT_HOLDER_WATCH) != 0;
}

// The second half of a watcher cycle: its hold let go once the port was off USB_PORT_POWER_OFF_MIN_MS and no device is
// known (powered on before the old devices are freed, the stale ones would never be); the port comes on unless the
// owner still holds it. Logged once it waited USB_PORT_POWER_FREE_WAIT_MS; tried again on every call until it
// succeeds.
static void watch_power_on_check(bool *warned)
{
    usb_host_lib_info_t info = {0};
    const int64_t off_ms = now_ms() - s_watch_off_ms;

    if (!watch_holding() || off_ms < USB_PORT_POWER_OFF_MIN_MS) {
        return;
    }
    if (usb_host_lib_info(&info) == ESP_OK && info.num_devices == 0) {
        xSemaphoreTake(s_power_lock, portMAX_DELAY);
        const esp_err_t err = holder_power_locked(USB_PORT_HOLDER_WATCH, true);
        xSemaphoreGive(s_power_lock);
        if (err == ESP_OK) {
            ESP_LOGI(TAG, "root port on again after %lld ms", (long long)off_ms);
        }
    } else if (off_ms >= USB_PORT_POWER_FREE_WAIT_MS && !*warned) {
        *warned = true;
        ESP_LOGW(TAG, "root port still off after %lld ms: %d devices not freed yet", (long long)off_ms,
                 info.num_devices);
    }
}

// Whether `addr` (0: any) is still listed and no listed device is gone-but-not-freed: a device the USB host knows but
// does not list means esp-usb already saw a disconnect and its own recovery of the port runs; powering the port off
// then would make esp-usb abort when that device is freed (root_port_recycle finds an unpowered port).
static bool cycle_safe_locked(uint8_t addr)
{
    uint8_t addrs[ADDRS_MAX];
    int n = 0;
    usb_host_lib_info_t info = {0};
    bool listed = addr == 0;

    if (usb_host_device_addr_list_fill(sizeof(addrs), addrs, &n) != ESP_OK || n < 0 ||
            usb_host_lib_info(&info) != ESP_OK || info.num_devices > n) {
        return false;
    }
    for (int i = 0; i < n && !listed; i++) {
        listed = addrs[i] == addr;
    }
    return listed;
}

// Powers the root port off, then on again with the bit set (watch_power_on_check), handling events meanwhile so the
// owners close their gone devices and this client's status request completes. `stuck` is the device that stopped
// answering (0 for the speed): the cycle is skipped when it left or esp-usb is already recovering the port.
static void watch_cycle(const char *why, uint8_t stuck)
{
    bool warned = false;

    xSemaphoreTake(s_power_lock, portMAX_DELAY);
    if (!cycle_safe_locked(stuck)) {
        xSemaphoreGive(s_power_lock);
        ESP_LOGI(TAG, "root port power cycle (%s) skipped: the device left or the port is recovering", why);
        return;
    }
    ESP_LOGW(TAG, "root port power cycle: %s", why);
    s_last_cycle_ms = now_ms();
    const esp_err_t err = holder_power_locked(USB_PORT_HOLDER_WATCH, false);
    xSemaphoreGive(s_power_lock);
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "root port off: %s", esp_err_to_name(err));
        return;
    }
    s_watch_off_ms = now_ms();
    while (watch_holding() && now_ms() - s_watch_off_ms < USB_PORT_POWER_FREE_WAIT_MS + USB_PORT_WATCH_POLL_MS) {
        handle_events_for(WATCH_EVENTS_SLICE_MS);
        watch_power_on_check(&warned);
    }
    // Still held: the next polls keep trying (watch_task).
}

static void watch_poll(void)
{
    usb_port_dev_t devs[ADDRS_MAX];
    usb_port_hub_check_t checks[USB_PORT_HUBS_MAX];
    size_t n_checks = 0;
    const size_t n = list_devices(devs, ADDRS_MAX);
    usb_host_lib_info_t info = {0};

    atomic_store(&s_hub_seen, usb_port_hubs_from_list(devs, n));
    if (holders_now() != 0) {
        return; // the port is held off: nothing to probe or decide
    }
    // Hubs, and the root port's direct child whatever its class: on the DEV-KITs the H3 switch can put a hub in place
    // of a direct device with no disconnect, and only that device's silence tells.
    for (size_t i = 0; i < n && n_checks < USB_PORT_HUBS_MAX; i++) {
        bool checked;

        if (devs[i].dev_class != USB_PORT_CLASS_HUB && !devs[i].root_child) {
            continue;
        }
        const bool ok = device_answers(devs[i].addr, &checked);

        if (checked) {
            checks[n_checks++] = (usb_port_hub_check_t) {
                .addr = devs[i].addr, .ok = ok
            };
        }
    }
    const uint8_t stuck = usb_port_hub_fails_update(&s_hub_fails, checks, n_checks);
    bool stuck_is_hub = false;

    for (size_t i = 0; i < n; i++) {
        stuck_is_hub = stuck_is_hub || (devs[i].addr == stuck && devs[i].dev_class == USB_PORT_CLASS_HUB);
    }
    (void)usb_host_lib_info(&info);
    const usb_port_watch_in_t in = {
        .speed_full = speed_full(),
        .bit_set = full_speed_only(),
        .connected = port_connected(),
        .port_high_speed = port_high_speed(),
        .owner_off = holders_now() != 0,
        .n_devices = (size_t)info.num_devices,
        .stuck_addr = stuck,
        .stuck_is_hub = stuck_is_hub,
        .now_ms = now_ms(),
        .last_cycle_ms = s_last_cycle_ms,
    };
    char why[48];

    switch (usb_port_watch_decide(&in, why, sizeof(why))) {
    case USB_PORT_WATCH_SET_BIT:
        xSemaphoreTake(s_power_lock, portMAX_DELAY);
        if (s_holders == 0 && !port_connected()) { // still nothing connected
            set_full_speed_only();
            ESP_LOGI(TAG, "Full-Speed-only bit set again (cleared by a root port recovery, nothing on the port)");
        }
        xSemaphoreGive(s_power_lock);
        break;
    case USB_PORT_WATCH_CYCLE:
        s_hub_fails = (usb_port_hub_fails_t) {
            0
        };
        watch_cycle(why, stuck);
        break;
    case USB_PORT_WATCH_NONE:
        break;
    }
}

static void watch_task(void *arg)
{
    (void)arg;
    bool warned = false;

    for (;;) {
        handle_events_for(USB_PORT_WATCH_POLL_MS);
        if (watch_holding()) {
            watch_power_on_check(&warned); // a cycle whose devices took long to be freed
            continue;
        }
        warned = false;
        watch_poll();
    }
}

// The watcher's client and task. Its failure leaves the port without the watcher (logged), not without USB.
static void watch_start(void)
{
    const usb_host_client_config_t client_cfg = {
        .is_synchronous = false,
        .max_num_event_msg = WATCH_CLIENT_EVENT_MSGS,
        .async = {.client_event_callback = client_event_cb, .callback_arg = NULL},
    };

    if (usb_host_client_register(&client_cfg, &s_client) != ESP_OK) {
        ESP_LOGW(TAG, "port watcher: no USB host client");
        return;
    }
    if (usb_host_transfer_alloc(USB_SETUP_PACKET_SIZE + 2, 0, &s_status_xfer) != ESP_OK) {
        ESP_LOGW(TAG, "port watcher: no transfer");
        usb_host_client_deregister(s_client);
        return;
    }
    if (xTaskCreatePinnedToCore(watch_task, "usb_port_watch", WATCH_TASK_STACK, NULL, WATCH_TASK_PRIORITY, NULL,
                                xPortGetCoreID()) != pdPASS) {
        ESP_LOGW(TAG, "port watcher: no task");
        usb_host_transfer_free(s_status_xfer);
        usb_host_client_deregister(s_client);
    }
}

esp_err_t usb_port_install(const usb_host_config_t *base)
{
    ESP_RETURN_ON_FALSE(base != NULL, ESP_ERR_INVALID_ARG, TAG, "no config");
    ESP_RETURN_ON_FALSE(base->peripheral_map == 0 || base->peripheral_map == BIT0, ESP_ERR_INVALID_ARG, TAG,
                        "only the High-Speed peripheral (0) is supported, not map 0x%x", base->peripheral_map);
    usb_host_config_t cfg = *base;
    usb_port_speed_t speed;

    if (s_power_lock == NULL) {
        s_power_lock = xSemaphoreCreateMutex();
        ESP_RETURN_ON_FALSE(s_power_lock != NULL, ESP_ERR_NO_MEM, TAG, "power lock");
    }
    cfg.root_port_unpowered = true;
    if (load_speed(&speed) != ESP_OK) {
        ESP_LOGW(TAG, "using the board default speed");
    }
    ESP_RETURN_ON_ERROR(usb_host_install(&cfg), TAG, "usb_host_install");
    atomic_store(&s_active, (int)speed);
    xSemaphoreTake(s_power_lock, portMAX_DELAY);
    esp_err_t err = power_on_locked();
    xSemaphoreGive(s_power_lock);
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "powering the root port: %s", esp_err_to_name(err));
        usb_host_uninstall();
        return err;
    }
    atomic_store(&s_installed, true);
    ESP_LOGI(TAG, "USB host installed, port speed %s",
             speed == USB_PORT_SPEED_FULL ? USB_PORT_SPEED_NAME_FULL : USB_PORT_SPEED_NAME_HIGH);
    watch_start();
    return ESP_OK;
}
