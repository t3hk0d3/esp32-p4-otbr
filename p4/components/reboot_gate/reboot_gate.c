#include "reboot_gate.h"
#include "reboot_gate_core.h"

#include <stdatomic.h>

#include "esp_log.h"
#include "esp_ota_ops.h"
#include "esp_system.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

static const char *TAG = "reboot_gate";

#define RETRY_MS 2000

typedef bool (*busy_fn_t)(void);

static _Atomic(busy_fn_t) s_busy;
static esp_timer_handle_t s_timer;
static atomic_bool s_logged;
static atomic_int s_request; // reboot_gate_request_t

static void on_timer(void *arg);

void reboot_gate_set_busy(bool (*busy)(void))
{
    if (!s_timer) {
        const esp_timer_create_args_t args = {.callback = on_timer, .name = "reboot_gate"};
        if (esp_timer_create(&args, &s_timer) != ESP_OK) {
            s_timer = NULL;
            ESP_LOGE(TAG, "cannot create the reboot timer: reboots wait in their caller");
        }
    }
    atomic_store(&s_busy, busy);
}

bool reboot_gate_busy(void)
{
    const busy_fn_t busy = atomic_load(&s_busy);
    return busy && busy();
}

// As br_core/validity.c: a reset in this state makes the bootloader go back to the image from before the update.
static bool image_unconfirmed(void)
{
    esp_ota_img_states_t state;

    return esp_ota_get_state_partition(esp_ota_get_running_partition(), &state) == ESP_OK &&
           state == ESP_OTA_IMG_PENDING_VERIFY;
}

static const char *waits_for(void)
{
    return reboot_gate_waits_for((reboot_gate_request_t)atomic_load(&s_request), reboot_gate_busy(), image_unconfirmed());
}

static void on_timer(void *arg)
{
    (void)arg;
    const char *reason = waits_for();

    if (reason) {
        if (!atomic_exchange(&s_logged, true)) {
            ESP_LOGW(TAG, "reboot deferred: %s", reason);
        }
        esp_timer_start_once(s_timer, (uint64_t)RETRY_MS * 1000);
        return;
    }
    ESP_LOGW(TAG, "rebooting");
    esp_restart();
}

static void restart_as(reboot_gate_request_t request, uint32_t delay_ms)
{
    int now = atomic_load(&s_request);

    while (!atomic_compare_exchange_weak(&s_request, &now, (int)reboot_gate_merge((reboot_gate_request_t)now, request))) {
    }
    if (s_timer) {
        esp_err_t err = esp_timer_start_once(s_timer, (uint64_t)delay_ms * 1000);
        if (err == ESP_OK || err == ESP_ERR_INVALID_STATE) { // INVALID_STATE: a reboot is already scheduled
            return;
        }
    }
    // No timer (reboot_gate_set_busy not called or the timer could not be created): wait here.
    vTaskDelay(pdMS_TO_TICKS(delay_ms));
    while (waits_for()) {
        vTaskDelay(pdMS_TO_TICKS(RETRY_MS));
    }
    esp_restart();
}

void reboot_gate_restart(uint32_t delay_ms)
{
    restart_as(REBOOT_GATE_SOON, delay_ms);
}

void reboot_gate_restart_when_confirmed(uint32_t delay_ms)
{
    restart_as(REBOOT_GATE_WHEN_CONFIRMED, delay_ms);
}
