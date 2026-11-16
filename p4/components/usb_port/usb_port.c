// The device side of the port speed setting: the stored value (NVS) and the USB host install both port owners (the
// radio mux and USB/IP) go through. The choice of speed is usb_port_core's (host tested).
#include "usb_port.h"

#include <stdatomic.h>

#include "esp_check.h"
#include "esp_log.h"
#include "hal/usb_dwc_ll.h"
#include "freertos/FreeRTOS.h"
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

static portMUX_TYPE s_hubs_lock = portMUX_INITIALIZER_UNLOCKED;
static usb_port_hubs_t s_hubs;
static atomic_bool s_installed;
static atomic_int s_active; // usb_port_speed_t, valid once s_installed

// The stored speed, or the board default when nothing (or an unknown value) is stored. An NVS error other than a
// missing namespace or key is returned, with `*speed` the board default.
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
    if (err == ESP_ERR_NVS_NOT_FOUND) {
        return ESP_OK;
    }
    if (err == ESP_ERR_NVS_INVALID_LENGTH) { // longer than any valid value
        ESP_LOGW(TAG, "stored speed is longer than %d bytes, using the board default", STORED_MAX - 1);
        return ESP_OK;
    }
    ESP_RETURN_ON_ERROR(err, TAG, "reading the speed");
    *speed = usb_port_speed_resolve(stored, OTBR_USB_FULL_SPEED);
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

void usb_port_hub_note(uint8_t addr, uint8_t dev_class)
{
    taskENTER_CRITICAL(&s_hubs_lock);
    usb_port_hubs_note(&s_hubs, addr, dev_class);
    taskEXIT_CRITICAL(&s_hubs_lock);
}

bool usb_port_hub_attached(void)
{
    uint8_t present[ADDRS_MAX];
    int n = 0;

    if (!atomic_load(&s_installed) || usb_host_device_addr_list_fill(sizeof(present), present, &n) != ESP_OK || n < 0) {
        return false;
    }
    taskENTER_CRITICAL(&s_hubs_lock);
    const bool hub = usb_port_hubs_attached(&s_hubs, present, (size_t)n);
    taskEXIT_CRITICAL(&s_hubs_lock);
    return hub;
}

// Makes the High-Speed OTG controller Full/Low-Speed only (the DWC core's HCFG.FSLSSupp). The host is installed, so
// the controller is clocked and out of reset, and the root port is not powered yet, so nothing has negotiated a speed.
// To be replaced by usb_host_config_t.fsls_only once the ESP-IDF USB DWC HAL supports it (on v6.1 esp-usb answers
// ESP_ERR_NOT_SUPPORTED).
// The register block: esp-usb's peripheral 0 (peripheral_map 0 or BIT0) is HAL port 0, which the P4's
// USB_DWC_LL_GET_HW(0) maps to USB_DWC_HS (0x50000000, esp32p4.peripherals.ld).
static void set_full_speed_only(void)
{
    usb_dwc_ll_hcfg_set_fsls_supp_only(&USB_DWC_HS);
}

esp_err_t usb_port_install(const usb_host_config_t *base)
{
    ESP_RETURN_ON_FALSE(base != NULL, ESP_ERR_INVALID_ARG, TAG, "no config");
    ESP_RETURN_ON_FALSE(base->peripheral_map == 0 || base->peripheral_map == BIT0, ESP_ERR_INVALID_ARG, TAG,
                        "only the High-Speed peripheral (0) is supported, not map 0x%x", base->peripheral_map);
    usb_host_config_t cfg = *base;
    usb_port_speed_t speed;

    cfg.root_port_unpowered = true;
    if (load_speed(&speed) != ESP_OK) {
        ESP_LOGW(TAG, "using the board default speed");
    }
    ESP_RETURN_ON_ERROR(usb_host_install(&cfg), TAG, "usb_host_install");
    if (speed == USB_PORT_SPEED_FULL) {
        set_full_speed_only();
    }
    esp_err_t err = usb_host_lib_set_root_port_power(true);
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "powering the root port: %s", esp_err_to_name(err));
        usb_host_uninstall();
        return err;
    }
    atomic_store(&s_active, (int)speed);
    atomic_store(&s_installed, true);
    ESP_LOGI(TAG, "USB host installed, port speed %s",
             speed == USB_PORT_SPEED_FULL ? USB_PORT_SPEED_NAME_FULL : USB_PORT_SPEED_NAME_HIGH);
    return ESP_OK;
}
