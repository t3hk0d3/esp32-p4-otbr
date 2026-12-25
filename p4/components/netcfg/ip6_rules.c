// IPv6 decisions of a VLAN (VLAN roles design, section 6.5). Pure.
#include "netcfg_ip6.h"

#define LAST_DNS_SLOT (NETCFG_DNS_SLOTS - 1)

netcfg_ip6_plan_t netcfg_ip6_plan(netcfg_ip6_mode_t mode)
{
    switch (mode) {
    case NETCFG_IP6_SLAAC:
        return (netcfg_ip6_plan_t) {
            .autoconfig = true
        };
    case NETCFG_IP6_STATIC:
        return (netcfg_ip6_plan_t) {
            .static_addr = true
        };
    default:
        return (netcfg_ip6_plan_t) {
            .drop_all = true
        };
    }
}

netcfg_ip6_mode_t netcfg_ip6_other_mode(const netcfg_config_t *cfg)
{
    int backbone, other, admin;

    netcfg_pick_vlans(cfg, &backbone, &other, &admin);
    return other < 0 ? NETCFG_IP6_SLAAC : cfg->vlans[other].ip6.mode;
}

int netcfg_dns_target_slot(bool is_ipv4, bool removal, int slot, bool from_backbone, bool last_slot_ipv4)
{
    if (slot < 0 || slot > LAST_DNS_SLOT || (is_ipv4 && removal)) {
        return -1;
    }
    if (is_ipv4) {
        return slot;
    }
    if (!from_backbone || last_slot_ipv4) {
        return -1;
    }
    /* lwIP numbers the servers of an advertisement from 0; it removes one by the slot it finds the address in */
    const int wanted = removal ? LAST_DNS_SLOT : 0;

    return slot == wanted ? LAST_DNS_SLOT : -1;
}

bool netcfg_dns_hidden_fallback(int slot, bool is_ipv6, bool ipv4_before)
{
    return slot == LAST_DNS_SLOT && is_ipv6 && ipv4_before;
}
