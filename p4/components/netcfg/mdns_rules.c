// mDNS rules of the board (spec 5.13). Pure.
#include "netcfg_mdns.h"

#include <string.h>
#include <strings.h>

#include "netcfg_dns.h"

#define IPV4_LEN 4
#define IPV6_LEN 16

#define LOCAL_SUFFIX ".local"
#define MESHCOP_NAME "_meshcop._udp.local"
#define SERVICES_NAME "_services._dns-sd._udp.local"

bool netcfg_mdns_runs_on(netcfg_roles_t vlan_roles)
{
    return (vlan_roles & (NETCFG_ROLE_THREAD_BACKBONE | NETCFG_ROLE_THREAD_MGMT)) != 0;
}

static bool is_hostname(const char *name, const char *hostname)
{
    if (!hostname || hostname[0] == '\0') {
        return false;
    }
    const size_t len = strlen(hostname);

    return strncasecmp(name, hostname, len) == 0 && strcasecmp(name + len, LOCAL_SUFFIX) == 0;
}

// The service itself or a name below it, by whole labels.
static bool is_meshcop(const char *name)
{
    const size_t len = strlen(name);
    const size_t service = strlen(MESHCOP_NAME);

    if (len < service || strcasecmp(name + len - service, MESHCOP_NAME) != 0) {
        return false;
    }
    return len == service || name[len - service - 1] == '.';
}

netcfg_mdns_class_t netcfg_mdns_record_class(const char *name, const char *target, const char *hostname)
{
    if (is_hostname(name, hostname)) {
        return NETCFG_MDNS_HOSTNAME;
    }
    if (is_meshcop(name)) {
        return NETCFG_MDNS_MESHCOP;
    }
    if (target && strcasecmp(name, SERVICES_NAME) == 0 && strcasecmp(target, MESHCOP_NAME) == 0) {
        return NETCFG_MDNS_MESHCOP;
    }
    return NETCFG_MDNS_OTHER;
}

bool netcfg_mdns_record_allowed(netcfg_mdns_class_t cls, netcfg_roles_t vlan_roles)
{
    switch (cls) {
    case NETCFG_MDNS_HOSTNAME:
        return (vlan_roles & (NETCFG_ROLE_THREAD_BACKBONE | NETCFG_ROLE_THREAD_MGMT)) != 0;
    case NETCFG_MDNS_MESHCOP:
        return (vlan_roles & NETCFG_ROLE_THREAD_MGMT) != 0;
    default:
        return (vlan_roles & NETCFG_ROLE_THREAD_BACKBONE) != 0;
    }
}

bool netcfg_mdns_tx_passthrough(netcfg_roles_t vlan_roles)
{
    return (vlan_roles & NETCFG_ROLE_THREAD_BACKBONE) != 0 && (vlan_roles & NETCFG_ROLE_THREAD_MGMT) != 0;
}

bool netcfg_mdns_tx_send_unparsed(netcfg_roles_t vlan_roles)
{
    return (vlan_roles & NETCFG_ROLE_THREAD_BACKBONE) != 0;
}

bool netcfg_mdns_tx_says_something(const uint8_t *packet, size_t len)
{
    enum { HEADER_LEN = 12, COUNTS_AT = 4, SAYING_COUNTS = 6 }; // question, answer and authority counts, 2 bytes each

    if (len < HEADER_LEN) {
        return false;
    }
    for (size_t i = 0; i < SAYING_COUNTS; i++) {
        if (packet[COUNTS_AT + i] != 0) {
            return true;
        }
    }
    return false;
}

// Mapped IPv6 forms become IPv4.
static netcfg_addr_t normalize(const netcfg_addr_t *addr)
{
    netcfg_addr_t out = {0};
    esp_ip4_addr_t v4;

    if (addr->is_v6 && netcfg_v4_from_mapped(addr->bytes, &v4)) {
        memcpy(out.bytes, &v4.addr, IPV4_LEN);
        return out;
    }
    return *addr;
}

static bool is_unspecified(const netcfg_addr_t *addr)
{
    const size_t len = addr->is_v6 ? IPV6_LEN : IPV4_LEN;

    for (size_t i = 0; i < len; i++) {
        if (addr->bytes[i] != 0) {
            return false;
        }
    }
    return true;
}

static bool in_list(const netcfg_addr_t *src, const netcfg_addr_t *list, size_t count)
{
    for (size_t i = 0; i < count; i++) {
        const netcfg_addr_t candidate = normalize(&list[i]);
        const size_t len = src->is_v6 ? IPV6_LEN : IPV4_LEN;

        if (candidate.is_v6 == src->is_v6 && memcmp(candidate.bytes, src->bytes, len) == 0) {
            return true;
        }
    }
    return false;
}

bool netcfg_mdns_source_is_foreign_own(const netcfg_addr_t *src, const netcfg_addr_t *input, size_t input_count,
                                       const netcfg_addr_t *other, size_t other_count)
{
    const netcfg_addr_t source = normalize(src);

    if (is_unspecified(&source)) {
        return false;
    }
    return in_list(&source, other, other_count) && !in_list(&source, input, input_count);
}

bool netcfg_mdns_is_other_vlan_record(const char *name, uint16_t type, const uint8_t *addr, size_t addr_len,
                                      const char *hostname, const netcfg_addr_t *input, size_t input_count,
                                      const netcfg_addr_t *other, size_t other_count)
{
    const bool is_a = type == NETCFG_DNS_TYPE_A && addr_len == IPV4_LEN;
    const bool is_aaaa = type == NETCFG_DNS_TYPE_AAAA && addr_len == IPV6_LEN;

    if (!addr || !(is_a || is_aaaa) || !is_hostname(name, hostname)) {
        return false;
    }
    netcfg_addr_t record = {.is_v6 = is_aaaa};

    memcpy(record.bytes, addr, addr_len);
    // the same question as for a packet's source: an address of another interface that the input one does not also have
    return netcfg_mdns_source_is_foreign_own(&record, input, input_count, other, other_count);
}
