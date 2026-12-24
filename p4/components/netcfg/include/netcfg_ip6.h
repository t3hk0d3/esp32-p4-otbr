#pragma once

// IPv6 decisions of a VLAN (VLAN roles design, section 6.5): what a mode means for an interface and where lwIP's DNS
// server writes go. Pure; the glue applies them. Host-tested in test_host/.

#include <stdbool.h>
#include "netcfg_config.h"

#ifdef __cplusplus
extern "C" {
#endif

/** DNS server slots of lwIP (CONFIG_LWIP_DNS_MAX_SERVERS); the last one takes the advertised server. */
#define NETCFG_DNS_SLOTS 3

/** How an interface is set up for IPv6. It gets a link-local address unless `drop_all`. */
typedef struct {
    bool autoconfig;  /**< addresses from router advertisements */
    bool static_addr; /**< the configured address is added */
    bool drop_all;    /**< no IPv6: everything received is dropped, nothing is sent */
} netcfg_ip6_plan_t;

/** The plan of a mode; a value that is none of the three is treated as off. */
netcfg_ip6_plan_t netcfg_ip6_plan(netcfg_ip6_mode_t mode);

/** The IPv6 mode of the VLAN without thread-backbone; slaac with one VLAN. */
netcfg_ip6_mode_t netcfg_ip6_other_mode(const netcfg_config_t *cfg);

/**
 * The DNS slot a write of lwIP goes to, or -1 to drop it. An IPv4 server keeps its `slot`. An advertised (IPv6) server is
 * taken from the Thread backbone's network only: the first one of an advertisement (slot 0) goes into the last slot, the
 * further ones are dropped, and so is everything while the last slot holds an IPv4 server. A `removal` (no server, so
 * `is_ipv4` is false) empties the last slot only when lwIP names that slot. A `slot` outside the slots is dropped.
 */
int netcfg_dns_target_slot(bool is_ipv4, bool removal, int slot, bool from_backbone, bool last_slot_ipv4);

/**
 * Is the server in `slot` to be left out for a resolver that asks every server at once (OpenThread's for Thread devices)?
 * True for the advertised (IPv6) server in the last slot while a slot before it has an IPv4 server (`ipv4_before`): it is a
 * fallback, and asked together with the others its answer could win.
 */
bool netcfg_dns_hidden_fallback(int slot, bool is_ipv6, bool ipv4_before);

#ifdef __cplusplus
}
#endif
