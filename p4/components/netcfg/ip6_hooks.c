// IPv6 isolation hooks (spec 5.13, rules 1 and 2). The prebuilt libopenthread_br.a defines lwip_hook_ip6_input and
// lwip_hook_ip6_route (strong symbols that replace IDF's weak defaults), so they are chained with the linker option
// --wrap (CMakeLists.txt; validated in Phase 0) instead of being redefined. The wrappers classify the packet with lwIP and
// apply the verdicts of isolation.c; everything else goes to the original hook. IPv4 needs nothing here: forwarding is off
// (CONFIG_LWIP_IP_FORWARD=n) and ESP-IDF's ip4_route_src_hook already routes by source address.
//
// Also the lwIP side of a VLAN's IPv6 mode (VLAN roles design, section 6.5): the input drop and the output block of an off
// VLAN, and the address of a static one. The hooks and everything named on_lwip_* run on the lwIP thread: no netcfg lock,
// no waiting.
//
// ESP-IDF v6.1.1 facts this relies on (components/lwip/lwip/src/core):
// - ipv6/ip6.c ip6_input: the input hook runs right after the version check, before the packet is looked at any further.
// - ipv6/ip6.c, ip6_frag.c, nd6.c: every IPv6 packet leaves through netif->output_ip6, and the caller keeps the pbuf.
// - netif.c netif_add (every interface start) sets output_ip6 again.
// - netif.c netif_add_ip6_address leaves the address tentative and finds an address that is already there.
#include <string.h>

#include "esp_check.h"
#include "lwip/ip6.h"
#include "lwip/ip6_addr.h"
#include "lwip/netif.h"
#include "lwip/pbuf.h"
#include "lwip/prot/ip6.h"
#include "sdkconfig.h"
#include "esp_netif.h"
#include "esp_netif_net_stack.h"
#include "netcfg_glue.h"
#include "netcfg_isolation.h"

static const char *TAG = "netcfg_ip6";

// Set once, before the Ethernet driver starts and so before any packet is received. `s_other` is the VLAN without
// thread-backbone (mgmt in today's split mode); NULL with one VLAN, when nothing is isolated.
static struct netif *volatile s_other;
static struct netif *volatile s_backbone;
static volatile bool s_other_ip6_off; // `s_other` has no IPv6

// What the off VLAN's drop and block took, for the on-board tests. Written on the lwIP thread only.
static volatile uint32_t s_off_dropped;
static volatile uint32_t s_off_blocked;

void netcfg_ip6_off_counters(netcfg_ip6_off_counters_t *out)
{
    out->dropped = s_off_dropped;
    out->blocked = s_off_blocked;
}

void netcfg_ip6_hooks_configure(esp_netif_t *other, esp_netif_t *backbone, bool other_ip6_off)
{
    s_other_ip6_off = other_ip6_off;
    s_backbone = backbone ? esp_netif_get_netif_impl(backbone) : NULL;
    s_other = other ? esp_netif_get_netif_impl(other) : NULL;
}

int __real_lwip_hook_ip6_input(struct pbuf *p, struct netif *inp);
struct netif *__real_lwip_hook_ip6_route(const ip6_addr_t *src, const ip6_addr_t *dest);

static bool netif_has_addr(struct netif *netif, const ip6_addr_t *addr)
{
    for (int i = 0; i < LWIP_IPV6_NUM_ADDRESSES; i++) {
        if (ip6_addr_isvalid(netif_ip6_addr_state(netif, i)) && ip6_addr_cmp_zoneless(netif_ip6_addr(netif, i), addr)) {
            return true;
        }
    }
    return false;
}

static netcfg_dest_kind_t classify(struct netif *inp, const ip6_addr_t *dest)
{
    if (ip6_addr_ismulticast(dest)) {
        return ip6_addr_multicast_scope(dest) <= IP6_MULTICAST_SCOPE_LINK_LOCAL ? NETCFG_DEST_MULTICAST_LINK : NETCFG_DEST_MULTICAST_WIDE;
    }
    if (netif_has_addr(inp, dest)) {
        return NETCFG_DEST_OF_INPUT_IF;
    }
    if (netif_has_addr(s_other, dest)) {
        return NETCFG_DEST_OF_OTHER_ONLY;
    }
    struct netif *other;

    NETIF_FOREACH(other) {
        if (other != inp && netif_has_addr(other, dest)) {
            return NETCFG_DEST_OF_OTHER_IF;
        }
    }
    return NETCFG_DEST_REMOTE;
}

#if CONFIG_OPENTHREAD_RADIO_TREL
#define TREL_PORT CONFIG_OPENTHREAD_TREL_PORT
#else
#define TREL_PORT 0
#endif

// UDP port rules (netcfg_ip6_udp_drop). The UDP header is looked for behind any extension headers, as lwIP finds it;
// a chain too long to follow may hide a TREL datagram, so on the other VLAN it is dropped too when TREL is built.
static bool udp_drop(const struct pbuf *p, bool input_off_backbone)
{
    uint16_t dest_port;

    if (!input_off_backbone) {
        return false;
    }
    switch (netcfg_ip6_udp_dest_port(p->payload, p->len, &dest_port)) {
    case NETCFG_UDP_PORT_FOUND:
        return netcfg_ip6_udp_drop(true, dest_port, TREL_PORT);
    case NETCFG_UDP_PORT_UNKNOWN:
        return TREL_PORT != 0;
    default:
        return false;
    }
}

int __wrap_lwip_hook_ip6_input(struct pbuf *p, struct netif *inp)
{
    struct netif *other = s_other;

    if (other && inp == other && s_other_ip6_off) {
        s_off_dropped = s_off_dropped + 1;
        pbuf_free(p);
        return 1; // eaten
    }
    if (other && p->len >= IP6_HLEN) { // a shorter packet is dropped by ip6_input itself
        const struct ip6_hdr *header = p->payload;
        ip6_addr_t dest;

        ip6_addr_copy_from_packed(dest, header->dest);
        const netcfg_dest_kind_t kind = classify(inp, &dest);
        // ip6_forward routes with an unspecified source: ask the same question, only when the packet could be forwarded.
        const bool forwardable = kind == NETCFG_DEST_REMOTE || kind == NETCFG_DEST_MULTICAST_WIDE;
        const bool route_off_backbone = inp != other && forwardable && ip6_route(IP6_ADDR_ANY6, &dest) == other;

        if (netcfg_ip6_input_drop(inp == other, kind, route_off_backbone) || udp_drop(p, inp == other)) {
            pbuf_free(p);
            return 1; // eaten
        }
    }
    return __real_lwip_hook_ip6_input(p, inp);
}

// Does an interface other than `other` have `dest` on-link? lwIP finds those itself (static addresses imply their /64), so a
// NULL answer is left alone.
static bool on_link_elsewhere(const ip6_addr_t *dest, const struct netif *other)
{
    struct netif *netif;

    NETIF_FOREACH(netif) {
        for (int i = 0; netif != other && netif_is_up(netif) && i < LWIP_IPV6_NUM_ADDRESSES; i++) {
            if (ip6_addr_isvalid(netif_ip6_addr_state(netif, i)) && netif_ip6_addr_isstatic(netif, i) &&
                    ip6_addr_netcmp_zoneless(dest, netif_ip6_addr(netif, i))) {
                return true;
            }
        }
    }
    return false;
}

struct netif *__wrap_lwip_hook_ip6_route(const ip6_addr_t *src, const ip6_addr_t *dest)
{
    struct netif *other = s_other;

    if (!other) {
        return __real_lwip_hook_ip6_route(src, dest);
    }
    if (src && netif_has_addr(other, src)) {
        return other; // replies leave by the interface they belong to
    }
    // No other source may resolve to the other VLAN, also when the original hook says nothing and lwIP would pick a
    // default router learned there (isolation.c).
    struct netif *original = __real_lwip_hook_ip6_route(src, dest);

    switch (netcfg_ip6_route_choice(true, false, original == other, original == NULL, original == NULL && on_link_elsewhere(dest, other))) {
    case NETCFG_ROUTE_BACKBONE:
        return s_backbone;
    case NETCFG_ROUTE_OTHER:
        return other;
    default:
        return original;
    }
}

// Does `netif` have a valid address, not a link-local one, in the /64 of `addr`?
static bool has_prefix_of(const struct netif *netif, const ip6_addr_t *addr)
{
    for (int i = 0; i < LWIP_IPV6_NUM_ADDRESSES; i++) {
        if (ip6_addr_isvalid(netif_ip6_addr_state(netif, i)) && !ip6_addr_islinklocal(netif_ip6_addr(netif, i)) &&
                ip6_addr_netcmp_zoneless(addr, netif_ip6_addr(netif, i))) {
            return true;
        }
    }
    return false;
}

struct netif *netcfg_ip6_hooks_other_if_only_there(const ip6_addr_t *addr)
{
    struct netif *other = s_other;
    struct netif *netif;

    if (!other || ip6_addr_islinklocal(addr) || !has_prefix_of(other, addr)) {
        return NULL;
    }
    NETIF_FOREACH(netif) {
        if (netif != other && has_prefix_of(netif, addr)) {
            return NULL;
        }
    }
    return other;
}

/* ---- IPv6 mode of an interface ---- */

static err_t blocked_output(struct netif *netif, struct pbuf *p, const ip6_addr_t *dest)
{
    s_off_blocked = s_off_blocked + 1;
    return ERR_IF;
}

static esp_err_t on_lwip_block_output(void *ctx)
{
    struct netif *netif = ctx;

    netif->output_ip6 = blocked_output;
    return ESP_OK;
}

esp_err_t netcfg_ip6_hooks_block_output(esp_netif_t *netif)
{
    struct netif *impl = netif ? esp_netif_get_netif_impl(netif) : NULL;

    ESP_RETURN_ON_FALSE(impl, ESP_ERR_INVALID_ARG, TAG, "no interface");
    return esp_netif_tcpip_exec(on_lwip_block_output, impl);
}

// Does an interface other than `own` have an address in the /64 of `addr`? In any state: a tentative or duplicate address
// says as much about the network of that interface as a valid one.
static bool prefix_elsewhere(const ip6_addr_t *addr, const struct netif *own)
{
    struct netif *netif;

    NETIF_FOREACH(netif) {
        for (int i = 0; netif != own && i < LWIP_IPV6_NUM_ADDRESSES; i++) {
            if (!ip6_addr_isinvalid(netif_ip6_addr_state(netif, i)) && ip6_addr_netcmp_zoneless(addr, netif_ip6_addr(netif, i))) {
                return true;
            }
        }
    }
    return false;
}

typedef struct {
    struct netif *netif;
    ip6_addr_t addr;
} static_addr_t;

static esp_err_t on_lwip_add_static(void *ctx)
{
    const static_addr_t *request = ctx;

    if (prefix_elsewhere(&request->addr, request->netif)) {
        return ESP_ERR_INVALID_STATE;
    }
    return netif_add_ip6_address(request->netif, &request->addr, NULL) == ERR_OK ? ESP_OK : ESP_ERR_NO_MEM;
}

esp_err_t netcfg_ip6_hooks_add_static(esp_netif_t *netif, const esp_ip6_addr_t *addr)
{
    static_addr_t request = {.netif = netif ? esp_netif_get_netif_impl(netif) : NULL};

    ESP_RETURN_ON_FALSE(request.netif && addr, ESP_ERR_INVALID_ARG, TAG, "no interface or address");
    memcpy(request.addr.addr, addr->addr, sizeof(request.addr.addr)); // the zone stays 0: the address is not link-local
    return esp_netif_tcpip_exec(on_lwip_add_static, &request);
}
