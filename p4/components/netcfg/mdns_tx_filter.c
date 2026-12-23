// Outgoing filter for mDNS (spec 5.13, VLAN roles stage 2). The mDNS library announces every service on every interface it
// is registered with and has no hook for a packet it sends. The linker option --wrap=mdns_priv_if_write (CMakeLists.txt)
// puts this file in front of the one function that sends: on a VLAN without both thread-backbone and thread-mgmt the
// questions and records its roles do not carry are taken out first (netcfg_dns_filter, the rules of netcfg_mdns.h).
//
// A packet that cannot be filtered is sent as it is on a VLAN with thread-backbone and withheld on one without
// (netcfg_mdns_tx_send_unparsed). The library makes such packets: when a record does not fit it does not take its write
// index back, so an overfull packet can hold damaged bytes after good records.
//
// LOCK: the library calls its write with its service lock held, from its own task and from tasks inside its API (removing a
// service sends the goodbye there). So nothing here may call a public mdns_* function or wait for a lock that a caller of
// that API can hold. The spike (branch spike/vlan-mdns-per-vlan) called mdns_hostname_get() here: the mDNS task locked
// itself out and the supervisor rebooted the board every 160 s. mdns_priv_get_global_hostname() takes no lock, and the
// name it returns stays valid while the library's lock is held. While the work buffer is locked only the filter and the
// real write run.
#include "esp_log.h"
#include "esp_netif.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "mdns.h"
#include "netcfg_dns.h"
#include "netcfg_glue.h"
#include "netcfg_mdns.h"

static const char *TAG = "netcfg_mdns";

#define PACKET_MAX 1460 /* MDNS_MAX_PACKET_SIZE of the library (private header) */
#define LOG_INTERVAL_US (60 * 1000 * 1000LL)

// Private symbols of espressif/mdns 1.14.1 (PATCHES.md entry 13; the version is pinned). The interface index is its mdns_if_t.
esp_netif_t *mdns_priv_get_esp_netif(size_t tcpip_if);
const char *mdns_priv_get_global_hostname(void);
size_t __real_mdns_priv_if_write(size_t tcpip_if, mdns_ip_protocol_t ip_protocol, const esp_ip_addr_t *ip, uint16_t port,
                                 uint8_t *data, size_t len);

static uint8_t s_work[PACKET_MAX]; /* the re-written packet, under s_work_lock */
static SemaphoreHandle_t s_work_lock;
static StaticSemaphore_t s_work_lock_buf;

static portMUX_TYPE s_counters_lock = portMUX_INITIALIZER_UNLOCKED;
static netcfg_mdns_tx_counters_t s_counters; /* under s_counters_lock, as s_malformed_logged_us */
static int64_t s_malformed_logged_us = -LOG_INTERVAL_US;

typedef struct {
    netcfg_roles_t roles;
    const char *hostname;
} keep_ctx_t;

void netcfg_mdns_tx_init(void)
{
    if (!s_work_lock) {
        s_work_lock = xSemaphoreCreateMutexStatic(&s_work_lock_buf);
    }
}

void netcfg_mdns_tx_counters(netcfg_mdns_tx_counters_t *out)
{
    taskENTER_CRITICAL(&s_counters_lock);
    *out = s_counters;
    taskEXIT_CRITICAL(&s_counters_lock);
}

static void count(uint32_t *counter, uint32_t n)
{
    taskENTER_CRITICAL(&s_counters_lock);
    *counter += n;
    taskEXIT_CRITICAL(&s_counters_lock);
}

static void report_malformed(const esp_netif_t *netif, size_t len, bool sent)
{
    const int64_t now = esp_timer_get_time();

    taskENTER_CRITICAL(&s_counters_lock);
    const uint32_t total = ++s_counters.malformed;
    const bool log = now - s_malformed_logged_us >= LOG_INTERVAL_US;

    if (log) {
        s_malformed_logged_us = now;
    }
    taskEXIT_CRITICAL(&s_counters_lock);
    if (log) {
        ESP_LOGW(TAG, "mDNS on %s: a packet of %u bytes cannot be filtered, %s (%u so far)",
                 esp_netif_get_desc((esp_netif_t *)netif), (unsigned)len, sent ? "sent as it is" : "not sent", (unsigned)total);
    }
}

static bool keep_entry(const netcfg_dns_entry_t *entry, void *arg)
{
    const keep_ctx_t *ctx = arg;

    return netcfg_mdns_record_allowed(netcfg_mdns_record_class(entry->name, entry->target, ctx->hostname), ctx->roles);
}

size_t __wrap_mdns_priv_if_write(size_t tcpip_if, mdns_ip_protocol_t ip_protocol, const esp_ip_addr_t *ip, uint16_t port,
                                 uint8_t *data, size_t len)
{
    const esp_netif_t *netif = mdns_priv_get_esp_netif(tcpip_if);
    keep_ctx_t ctx;

    if (!netcfg_ifaces_netif_roles(netif, &ctx.roles) || netcfg_mdns_tx_passthrough(ctx.roles)) {
        count(&s_counters.passed, 1);
        return __real_mdns_priv_if_write(tcpip_if, ip_protocol, ip, port, data, len);
    }
    ctx.hostname = mdns_priv_get_global_hostname();

    netcfg_dns_result_t result = NETCFG_DNS_MALFORMED; // also a packet larger than the library makes: it might not fit
    netcfg_dns_stats_t stats = {0};
    size_t new_len = 0;
    size_t written = len; // what the library calls success, also when all or part of the packet is held back on purpose

    xSemaphoreTake(s_work_lock, portMAX_DELAY);
    if (len <= sizeof(s_work)) {
        result = netcfg_dns_filter(data, len, s_work, sizeof(s_work), &new_len, keep_entry, &ctx, &stats);
    }
    if (result == NETCFG_DNS_REWRITTEN && !netcfg_mdns_tx_says_something(s_work, new_len)) {
        result = NETCFG_DNS_EMPTY; // only the additional records of a removed answer are left
    }
    if (result == NETCFG_DNS_REWRITTEN && __real_mdns_priv_if_write(tcpip_if, ip_protocol, ip, port, s_work, new_len) == 0) {
        written = 0;
    }
    xSemaphoreGive(s_work_lock);

    switch (result) {
    case NETCFG_DNS_UNCHANGED:
        count(&s_counters.passed, 1);
        return __real_mdns_priv_if_write(tcpip_if, ip_protocol, ip, port, data, len);
    case NETCFG_DNS_REWRITTEN:
        count(&s_counters.rewritten, 1);
        count(&s_counters.left_out, stats.left_out);
        break;
    case NETCFG_DNS_EMPTY:
        count(&s_counters.emptied, 1);
        break;
    default: {
        const bool send = netcfg_mdns_tx_send_unparsed(ctx.roles);

        report_malformed(netif, len, send);
        if (send) {
            return __real_mdns_priv_if_write(tcpip_if, ip_protocol, ip, port, data, len);
        }
        break;
    }
    }
    return written;
}
