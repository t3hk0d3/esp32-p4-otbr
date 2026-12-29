// lwIP's DNS server slots (VLAN roles design, section 6.5): every write of lwIP's DHCP, PPP and router advertisement
// code goes through netcfg_dns_target_slot (ip6_rules.c), which keeps the IPv4 servers in their slots and lets one
// server advertised on the Thread backbone's network into the last one. This file converts, calls and logs.
//
// ESP-IDF v6.1.1 facts this relies on (components/lwip/lwip/src and components/esp_netif/lwip):
// - core/dns.c dns_setserver_with_netif: with a callback registered lwIP writes nothing itself, the callback does. It
//   can be registered once (dns_setserver_callback). dns_setserver writes a slot directly and never comes here:
//   esp_netif's own writes (a static IPv4 config, clearing the slots at a DHCP client start) use it.
// - core/ipv6/nd6.c, RDNSS option: the servers of an advertisement come as slot 0, 1, ...; lifetime 0 comes as a NULL
//   server for each slot that holds the address.
// - netif/ppp/ppp.c cdns: clears a slot with the IPv4 any-address, which is a write and not a removal.
// - An emptied slot holds the IPv4 any-address, so its type alone does not say that it holds an IPv4 server.
//
// - components/openthread (the prebuilt libopenthread_br.a, esp_openthread_dns_upstream_resolver.cpp): a lookup of a Thread
//   device goes to every server esp_netif_get_dns_info names, all at once, and the first answer wins; the IPv4
//   any-address is skipped. lwIP's own resolver asks them one after the other. Seen on a board, 2026-12-24.
//
// The slots live on the lwIP thread, and the static functions below run there: no netcfg lock, no waiting. The
// netcfg_dns_glue_* functions are called from other tasks: init, clear_advertised and servers hop to the lwIP thread,
// configure only sets the variables below.
#include <string.h>

#include "esp_check.h"
#include "esp_log.h"
#include "esp_netif.h"
#include "esp_netif_net_stack.h"
#include "esp_timer.h"
#include "lwip/dns.h"
#include "lwip/ip_addr.h"
#include "lwip/netif.h"
#include "netcfg_glue.h"
#include "netcfg_ip6.h"

#if !CONFIG_LWIP_DNS_SETSERVER_WITH_NETIF || CONFIG_LWIP_IPV6_RDNSS_MAX_DNS_SERVERS < 1
#error "The DNS glue needs CONFIG_LWIP_DNS_SETSERVER_WITH_NETIF and CONFIG_LWIP_IPV6_RDNSS_MAX_DNS_SERVERS from p4/sdkconfig.defaults: an existing p4/sdkconfig (p4/sdkconfig.test for a test build) keeps its values: delete it and build again (docs/development.md)."
#endif

_Static_assert(NETCFG_DNS_SLOTS == CONFIG_LWIP_DNS_MAX_SERVERS, "netcfg's DNS slots are lwIP's");

static const char *TAG = "netcfg_dns";

#define LAST_SLOT (NETCFG_DNS_SLOTS - 1)
#define LOG_INTERVAL_US (60 * 1000000LL)

// Set while the Ethernet driver is stopped, so before any advertisement is received, as the hooks' netifs (ip6_hooks.c).
static struct netif *volatile s_backbone;
// For the log only. Not guarded: netcfg_dns_glue_configure writes it while the driver is stopped.
static char s_backbone_name[NETCFG_IFACE_NAME_MAX];

static bool holds_ipv4(const ip_addr_t *slot)
{
    return IP_IS_V4_VAL(*slot) && !ip_addr_isany_val(*slot);
}

static bool holds_advertised(const ip_addr_t *slot)
{
    return IP_IS_V6_VAL(*slot) && !ip_addr_isany_val(*slot);
}

// The address as text, "" for the any-address of an empty slot.
static void server_text(const ip_addr_t *server, char out[NETCFG_IP6_TEXT_MAX])
{
    out[0] = '\0';
    if (holds_ipv4(server)) {
        ip4addr_ntoa_r(ip_2_ip4(server), out, NETCFG_IP6_TEXT_MAX);
    } else if (holds_advertised(server)) {
        esp_ip6_addr_t addr = {0};

        memcpy(addr.addr, ip_2_ip6(server)->addr, sizeof(addr.addr));
        netcfg_ip6_addr_text(&addr, out);
    }
}

// Advertisements come from any host of the network, so a change of the last slot is logged at most once in LOG_INTERVAL_US.
static void log_last_slot_change(const ip_addr_t *before, const ip_addr_t *after)
{
    static bool s_logged;
    static int64_t s_logged_us;
    const bool advertised = holds_advertised(after);
    const int64_t now_us = esp_timer_get_time();
    char text[NETCFG_IP6_TEXT_MAX];

    if (ip_addr_eq(before, after) || (!advertised && !holds_advertised(before)) ||
            (s_logged && now_us - s_logged_us < LOG_INTERVAL_US)) {
        return;
    }
    s_logged = true;
    s_logged_us = now_us;
    server_text(advertised ? after : before, text);
    if (advertised) {
        ESP_LOGI(TAG, "%s from router advertisements on %s", text, s_backbone_name);
    } else {
        ESP_LOGI(TAG, "%s removed", text);
    }
}

// No DNS server has such an address. The any-address would also empty the slot.
static bool unusable(const ip_addr_t *server)
{
    return IP_IS_V6_VAL(*server) && (ip_addr_isany_val(*server) || ip_addr_isloopback(server) || ip_addr_ismulticast(server));
}

// One write to the slots; `server` NULL is a removal.
static void write_server(bool from_backbone, int slot, const ip_addr_t *server)
{
    const ip_addr_t before = *dns_getserver(LAST_SLOT);
    const bool removal = server == NULL; // IP_IS_V4(NULL) is true: look at the pointer first
    const int target = netcfg_dns_target_slot(!removal && IP_IS_V4_VAL(*server), removal, slot, from_backbone, holds_ipv4(&before));

    if (target < 0 || (!removal && unusable(server))) {
        return;
    }
    dns_setserver((u8_t)target, server);
    log_last_slot_change(&before, dns_getserver(LAST_SLOT));
}

// lwIP's callback (dns_setserver_callback_t).
static void on_dns_write(struct netif *netif, u8_t slot, const ip_addr_t *server)
{
    write_server(netif != NULL && netif == s_backbone, slot, server);
}

static esp_err_t register_callback(void *ctx)
{
    return dns_setserver_callback(on_dns_write) == ERR_OK ? ESP_OK : ESP_ERR_INVALID_STATE;
}

esp_err_t netcfg_dns_glue_init(void)
{
    ESP_RETURN_ON_ERROR(esp_netif_tcpip_exec(register_callback, NULL), TAG, "lwIP's DNS server callback is taken");
    return ESP_OK;
}

void netcfg_dns_glue_configure(esp_netif_t *backbone)
{
    s_backbone = NULL;
    strlcpy(s_backbone_name, backbone ? esp_netif_get_desc(backbone) : "", sizeof(s_backbone_name));
    s_backbone = backbone ? esp_netif_get_netif_impl(backbone) : NULL;
}

// A removal of the last slot, as an advertisement on the backbone with lifetime 0 makes it.
static esp_err_t remove_advertised(void *ctx)
{
    write_server(true, LAST_SLOT, NULL);
    return ESP_OK;
}

esp_err_t netcfg_dns_glue_clear_advertised(void)
{
    return esp_netif_tcpip_exec(remove_advertised, NULL);
}

static esp_err_t read_servers(void *ctx)
{
    char (*out)[NETCFG_IP6_TEXT_MAX] = ctx;

    for (int i = 0; i < NETCFG_DNS_SLOTS; i++) {
        server_text(dns_getserver((u8_t)i), out[i]);
    }
    return ESP_OK;
}

esp_err_t netcfg_dns_glue_servers(char out[NETCFG_DNS_SLOTS][NETCFG_IP6_TEXT_MAX])
{
    return esp_netif_tcpip_exec(read_servers, out);
}

/* ---- What OpenThread's resolver sees (--wrap=esp_netif_get_dns_info, CMakeLists.txt) ---- */

esp_err_t __real_esp_netif_get_dns_info(esp_netif_t *netif, esp_netif_dns_type_t type, esp_netif_dns_info_t *dns);

static bool has_ipv4_server(esp_netif_t *netif, esp_netif_dns_type_t type)
{
    esp_netif_dns_info_t dns = {0};

    return __real_esp_netif_get_dns_info(netif, type, &dns) == ESP_OK && dns.ip.type == ESP_IPADDR_TYPE_V4 &&
           dns.ip.u_addr.ip4.addr != 0;
}

// Answers an empty slot in place of the advertised server while there is an IPv4 one. Runs in the caller's task.
esp_err_t __wrap_esp_netif_get_dns_info(esp_netif_t *netif, esp_netif_dns_type_t type, esp_netif_dns_info_t *dns)
{
    const esp_err_t err = __real_esp_netif_get_dns_info(netif, type, dns);

    if (err != ESP_OK || (int)type != LAST_SLOT) {
        return err;
    }
    const bool ipv4_before = has_ipv4_server(netif, ESP_NETIF_DNS_MAIN) || has_ipv4_server(netif, ESP_NETIF_DNS_BACKUP);

    if (netcfg_dns_hidden_fallback((int)type, dns->ip.type == ESP_IPADDR_TYPE_V6, ipv4_before)) {
        *dns = (esp_netif_dns_info_t) {
            .ip.type = ESP_IPADDR_TYPE_V4
        };
    }
    return ESP_OK;
}
