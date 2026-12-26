// Incoming filter for mDNS (spec 5.13, VLAN roles stage 2). The mDNS library binds one UDP PCB to port 5353 and installs its
// receive callback with udp_recv(); lwIP has no input hook for IPv4 and the library offers no packet callback. The linker
// option --wrap=udp_recv (CMakeLists.txt) puts a filter in front of that callback. Its rules, in this order:
//
// 1. A datagram whose source is an address of another interface of the board is our own announcement coming back through a
//    reflector and is dropped (the library would read it as a host name conflict and rename the host):
//    netcfg_mdns_source_is_foreign_own().
// 2. A response on a VLAN without thread-backbone is dropped: the board looks for nothing there, it only answers queries.
// 3. A and AAAA records of the board's hostname with an address of its other VLAN are taken out of queries and responses, in
//    every section: netcfg_mdns_is_other_vlan_record(). They are our records of that VLAN, sent again by a gateway from its
//    own address, so rule 1 does not see them. Without this rule the spike's backbone VLAN went silent 15 s after boot; the
//    reflected queries (the board's own name probes) had to go as well as the responses.
//
// __wrap_mdns_priv_netif_get_other_interface() and __wrap_mdns_priv_pcb_set_duplicate() at the end keep a record that still
// gets through from switching a VLAN off.
//
// Everything else runs in lwIP's thread, like the callback it guards: the work buffers are static and have no lock. The library
// calls lwIP's thread and waits for it with its service lock held, so nothing here may call a public mdns_* function or wait
// for that lock.
#include <string.h>

#include "esp_log.h"
#include "esp_netif.h"
#include "esp_netif_net_stack.h"
#include "esp_timer.h"
#include "lwip/ip_addr.h"
#include "lwip/ip4.h"
#include "lwip/ip6.h"
#include "lwip/netif.h"
#include "lwip/pbuf.h"
#include "lwip/udp.h"
#include "mdns.h"
#include "netcfg_dns.h"
#include "netcfg_glue.h"
#include "netcfg_mdns.h"

static const char *TAG = "netcfg_mdns";

#define MDNS_PORT 5353
#define NETIF_SCAN_MAX 6 /* netifs whose addresses are compared: two Ethernet, OpenThread, loopback, spare */
#define ADDR_MAX (NETIF_SCAN_MAX * (1 + LWIP_IPV6_NUM_ADDRESSES))
#define PACKET_MAX 1472 /* UDP data of one 1500-byte Ethernet frame over IPv4; lwIP's reassembly is off */
#define REWRITTEN_MAX (2 * PACKET_MAX) /* names are written out in full (netcfg_dns.h) */
#define DNS_FLAGS_OFFSET 2
#define DNS_FLAG_RESPONSE 0x80 /* in the first of the two flag bytes */
#define LOG_INTERVAL_US (60 * 1000 * 1000LL)

// Private symbol of espressif/mdns 1.16.1 (PATCHES.md entry 13; the version is pinned).
const char *mdns_priv_get_global_hostname(void);

void __real_udp_recv(struct udp_pcb *pcb, udp_recv_fn recv, void *recv_arg);

// All of it is for lwIP's thread only, except that any task may read the counters.
static struct udp_pcb *s_pcb;
static udp_recv_fn s_recv;
static netcfg_addr_t s_input[1 + LWIP_IPV6_NUM_ADDRESSES];
static netcfg_addr_t s_other[ADDR_MAX]; /* the board's other VLAN first, then every other netif */
static uint8_t s_packet[PACKET_MAX];
static uint8_t s_rewritten[REWRITTEN_MAX];
static char s_hostname[MDNS_NAME_BUF_LEN];
static netcfg_mdns_rx_counters_t s_counters;
static int64_t s_malformed_logged_us = -LOG_INTERVAL_US;

typedef struct {
    size_t input_count; /* addresses in s_input */
    size_t vlan_count;  /* addresses of the other VLAN at the start of s_other */
} keep_ctx_t;

void netcfg_mdns_rx_counters(netcfg_mdns_rx_counters_t *out)
{
    *out = s_counters; // one writer, whole words: at worst the three are from two moments
}

// What is logged: a malformed packet at most once a minute, the first reflected record after the boot, and never a dropped
// response (other hosts' answers are normal traffic there). `net show` has all the counters.
static void count_malformed(const char *outcome)
{
    const int64_t now = esp_timer_get_time();

    s_counters.malformed++;
    if (now - s_malformed_logged_us >= LOG_INTERVAL_US) {
        s_malformed_logged_us = now;
        ESP_LOGW(TAG, "mDNS received: a packet %s (%u malformed so far)", outcome, (unsigned)s_counters.malformed);
    }
}

static void count_reflected(uint32_t records)
{
    if (s_counters.reflected_removed == 0) {
        ESP_LOGI(TAG, "mDNS received: a gateway reflects this board's own records between its VLANs, they are removed");
    }
    s_counters.reflected_removed += records;
}

static netcfg_addr_t from_ip(const ip_addr_t *ip)
{
    netcfg_addr_t addr = {0};

    if (IP_IS_V6(ip)) {
        addr.is_v6 = true;
        memcpy(addr.bytes, ip_2_ip6(ip)->addr, sizeof(addr.bytes));
    } else {
        memcpy(addr.bytes, &ip_2_ip4(ip)->addr, sizeof(ip_2_ip4(ip)->addr));
    }
    return addr;
}

static size_t collect(const struct netif *netif, netcfg_addr_t *out, size_t room)
{
    size_t count = 0;

    if (!ip4_addr_isany_val(*netif_ip4_addr(netif)) && count < room) {
        const ip_addr_t ip = IPADDR4_INIT(netif_ip4_addr(netif)->addr);

        out[count++] = from_ip(&ip);
    }
    for (int i = 0; i < LWIP_IPV6_NUM_ADDRESSES && count < room; i++) {
        if (ip6_addr_isvalid(netif_ip6_addr_state(netif, i))) {
            ip_addr_t ip;

            ip_addr_copy_from_ip6(ip, *netif_ip6_addr(netif, i));
            out[count++] = from_ip(&ip);
        }
    }
    return count;
}

static bool vlan_roles(struct netif *netif, netcfg_roles_t *roles)
{
    return netif && netcfg_ifaces_netif_roles(esp_netif_get_handle_from_netif_impl(netif), roles);
}

static bool is_response(const struct pbuf *p)
{
    const int flags = pbuf_try_get_at(p, DNS_FLAGS_OFFSET);

    return flags >= 0 && (flags & DNS_FLAG_RESPONSE);
}

// Cheap look before the packet is parsed: are the bytes of an address of the other VLAN (and not of this one) in it?
static bool may_hold_other_vlan(const struct pbuf *p, const keep_ctx_t *ctx)
{
    for (size_t i = 0; i < ctx->vlan_count; i++) {
        const netcfg_addr_t *addr = &s_other[i];

        if (!netcfg_mdns_source_is_foreign_own(addr, s_input, ctx->input_count, s_other, ctx->vlan_count)) {
            continue; // the shared link-local address
        }
        // a chain is not searched but parsed: an address could lie across two buffers (Ethernet delivers a single one)
        if (p->next || memmem(p->payload, p->len, addr->bytes, addr->is_v6 ? sizeof(addr->bytes) : sizeof(ip4_addr_t))) {
            return true;
        }
    }
    return false;
}

// The library's hostname is read without its lock. The library's task can be interrupted between freeing an old name and
// setting the new one, so the name is copied once, with a bound: the worst case is one packet compared with a wrong name.
static void copy_hostname(void)
{
    const char *name = mdns_priv_get_global_hostname();
    const size_t len = name ? strnlen(name, sizeof(s_hostname) - 1) : 0;

    if (len) {
        memcpy(s_hostname, name, len);
    }
    s_hostname[len] = '\0';
}

static bool keep_entry(const netcfg_dns_entry_t *entry, void *arg)
{
    const keep_ctx_t *ctx = arg;

    return !netcfg_mdns_is_other_vlan_record(entry->name, entry->type, entry->addr, entry->addr_len, s_hostname,
                                             s_input, ctx->input_count, s_other, ctx->vlan_count);
}

// A buffer with the first `len` bytes of s_rewritten as its data; NULL without memory. The library reads the destination
// address from the IP header right in front of the data, so the IP and UDP headers of the original go there too.
static struct pbuf *rewritten_pbuf(const struct pbuf *original, bool is_v6, size_t len)
{
    const size_t headers = (is_v6 ? IP6_HLEN : IP_HLEN) + UDP_HLEN;
    struct pbuf *out = pbuf_alloc(PBUF_RAW, (u16_t)(headers + len), PBUF_RAM);

    if (out) {
        memcpy(out->payload, (const uint8_t *)original->payload - headers, headers);
        memcpy((uint8_t *)out->payload + headers, s_rewritten, len);
        pbuf_remove_header(out, headers);
    }
    return out;
}

// Rule 3. Takes `p` over and returns the buffer for the library: `p` itself, a new one (`p` is freed), or NULL when there is
// nothing to hand on (`p` is freed).
static struct pbuf *without_reflected(struct pbuf *p, bool is_v6, keep_ctx_t *ctx)
{
    netcfg_dns_result_t result = NETCFG_DNS_MALFORMED; // also a packet larger than the work buffer
    netcfg_dns_stats_t stats = {0};
    struct pbuf *out = NULL;
    size_t len = 0;

    if (!may_hold_other_vlan(p, ctx)) {
        return p;
    }
    copy_hostname();
    if (p->tot_len <= sizeof(s_packet)) {
        pbuf_copy_partial(p, s_packet, p->tot_len, 0);
        // stats.left_out is not reported: records that no longer fit in s_rewritten, twice the size, are dropped silently
        result = netcfg_dns_filter(s_packet, p->tot_len, s_rewritten, sizeof(s_rewritten), &len, keep_entry, ctx, &stats);
    }
    if (result == NETCFG_DNS_UNCHANGED) {
        return p;
    }
    if (result == NETCFG_DNS_MALFORMED) { // the library has its own checks
        count_malformed("cannot be filtered, handed on as it is");
        return p;
    }
    if (result == NETCFG_DNS_REWRITTEN) {
        out = rewritten_pbuf(p, is_v6, len);
        if (!out) { // the original must not get through, it holds the reflected record
            count_malformed("is dropped, no memory for its filtered copy");
        }
    }
    pbuf_free(p);
    if (out || result == NETCFG_DNS_EMPTY) {
        count_reflected(stats.removed[NETCFG_DNS_QUESTION] + stats.removed[NETCFG_DNS_ANSWER] +
                        stats.removed[NETCFG_DNS_AUTHORITY] + stats.removed[NETCFG_DNS_ADDITIONAL]);
    }
    return out;
}

static void mdns_input_filter(void *arg, struct udp_pcb *pcb, struct pbuf *p, const ip_addr_t *addr, u16_t port)
{
    struct netif *input = ip_current_input_netif();
    const netcfg_addr_t src = from_ip(addr);
    keep_ctx_t ctx = {.input_count = input ? collect(input, s_input, sizeof(s_input) / sizeof(s_input[0])) : 0};
    netcfg_roles_t roles;
    struct netif *netif;

    NETIF_FOREACH(netif) {
        if (netif != input && vlan_roles(netif, &roles)) {
            ctx.vlan_count += collect(netif, s_other + ctx.vlan_count, ADDR_MAX - ctx.vlan_count);
        }
    }
    size_t other_count = ctx.vlan_count;

    NETIF_FOREACH(netif) {
        if (netif != input && !vlan_roles(netif, &roles)) {
            other_count += collect(netif, s_other + other_count, ADDR_MAX - other_count);
        }
    }
    if (netcfg_mdns_source_is_foreign_own(&src, s_input, ctx.input_count, s_other, other_count)) {
        pbuf_free(p);
        return;
    }
    if (vlan_roles(input, &roles)) { // not the OpenThread netif, whose packets the library ignores
        if (!(roles & NETCFG_ROLE_THREAD_BACKBONE) && is_response(p)) {
            pbuf_free(p);
            s_counters.dropped_responses++;
            return;
        }
        p = without_reflected(p, IP_IS_V6(addr), &ctx);
        if (!p) {
            return;
        }
    }
    s_recv(arg, pcb, p, addr, port);
}

// A record that gives a name of the board another address is a name conflict. If the address is lower than the interface's own,
// the board wins and the library looks no further. If it is higher, the library asks for the "other" interface: with the
// address of that one it takes the two for one network and switches one off until the other goes down. Two VLANs are never
// one network, and such a record is no conflict either: the library has to ignore the rest of the packet. So it needs the
// right "other" interface, and a set_duplicate() that does nothing.
//
// The library never sets the "other" of an interface registered with mdns_register_netif(), and then answers "none", which
// makes every higher address a conflict. With two interfaces the other one is the other slot: a free slot has no netif, and no
// address.
// Runs in the library's task, also under its lock: takes no lock and calls nothing.
_Static_assert(CONFIG_MDNS_MAX_INTERFACES == 2, "the other of two interfaces is tcpip_if ^ 1");

size_t __wrap_mdns_priv_netif_get_other_interface(size_t tcpip_if)
{
    return tcpip_if < CONFIG_MDNS_MAX_INTERFACES ? tcpip_if ^ 1 : CONFIG_MDNS_MAX_INTERFACES;
}

// Keeps the interface on. The original would switch it off as a duplicate of the other one.
void __wrap_mdns_priv_pcb_set_duplicate(size_t tcpip_if)
{
    (void)tcpip_if;
}

void __wrap_udp_recv(struct udp_pcb *pcb, udp_recv_fn recv, void *recv_arg)
{
    if (pcb && recv && pcb->local_port == MDNS_PORT && !s_pcb) {
        s_pcb = pcb;
        s_recv = recv;
        __real_udp_recv(pcb, mdns_input_filter, recv_arg);
    } else {
        if (pcb && pcb == s_pcb) { // the library removes or replaces its callback
            s_pcb = NULL;
            s_recv = NULL;
        }
        __real_udp_recv(pcb, recv, recv_arg);
    }
}
