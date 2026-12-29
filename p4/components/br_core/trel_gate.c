#include "trel_gate.h"

#include <assert.h>
#include <string.h>

#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "mdns.h"

static struct {
    StaticSemaphore_t mutex_storage;
    SemaphoreHandle_t mutex; // never deleted; held while the notifier runs
    bool open;
    mdns_browse_notify_t notifier; // ESP-IDF's trel_browse_notifier
} s_gate;

// --wrap=mdns_browse_new (CMakeLists.txt); its only caller in the image is otPlatTrelEnable.
mdns_browse_t *__real_mdns_browse_new(const char *service, const char *proto, mdns_browse_notify_t notifier);
mdns_browse_t *__wrap_mdns_browse_new(const char *service, const char *proto, mdns_browse_notify_t notifier);

void trel_gate_init(void)
{
    s_gate.mutex = xSemaphoreCreateMutexStatic(&s_gate.mutex_storage);
}

// On the mDNS task, without the library's service lock.
static void gated_notifier(mdns_result_t *result)
{
    xSemaphoreTake(s_gate.mutex, portMAX_DELAY);
    if (s_gate.open) {
        s_gate.notifier(result);
    }
    xSemaphoreGive(s_gate.mutex);
}

mdns_browse_t *__wrap_mdns_browse_new(const char *service, const char *proto, mdns_browse_notify_t notifier)
{
    if (!service || !proto || !notifier || strcmp(service, "_trel") != 0 || strcmp(proto, "_udp") != 0) {
        return __real_mdns_browse_new(service, proto, notifier);
    }
    assert(s_gate.mutex);
    // Open before the browse exists: the library passes cached peers on at once. It stays open when the library refuses:
    // a browse whose delete failed still exists and goes on calling gated_notifier.
    xSemaphoreTake(s_gate.mutex, portMAX_DELAY);
    s_gate.notifier = notifier;
    s_gate.open = true;
    xSemaphoreGive(s_gate.mutex);
    return __real_mdns_browse_new(service, proto, gated_notifier);
}

bool trel_gate_close(uint32_t wait_ms)
{
    if (xSemaphoreTake(s_gate.mutex, pdMS_TO_TICKS(wait_ms)) != pdTRUE) {
        return false;
    }
    s_gate.open = false;
    xSemaphoreGive(s_gate.mutex);
    return true;
}
