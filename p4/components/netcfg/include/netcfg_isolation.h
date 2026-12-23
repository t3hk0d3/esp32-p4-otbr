#pragma once

// Decisions of the IPv6 isolation hooks (spec 5.13, rules 1 and 2; VLAN roles design, section 6.2). Pure; the hooks
// (ip6_hooks.c) classify the packet with lwIP and only apply the verdict. Host-tested in test_host/.
//
// "Off backbone" is the VLAN without thread-backbone (mgmt in today's split mode): it carries only traffic to and from the
// board itself. With one VLAN nothing is isolated.

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef enum {
    NETCFG_DEST_OF_INPUT_IF,   /**< unicast to an address of the interface the packet arrived on */
    NETCFG_DEST_OF_OTHER_ONLY, /**< unicast to an address of the VLAN off the backbone, packet arrived elsewhere */
    NETCFG_DEST_OF_OTHER_IF,   /**< unicast to an address of another interface of the device */
    NETCFG_DEST_MULTICAST_LINK, /**< multicast of link-local scope or smaller */
    NETCFG_DEST_MULTICAST_WIDE, /**< multicast of a larger scope */
    NETCFG_DEST_REMOTE,        /**< unicast to nobody on this device */
} netcfg_dest_kind_t;

/**
 * Drop a received packet? On the VLAN off the backbone only traffic to the device itself is kept: its own addresses and
 * link-scope multicast. On the other interfaces a packet is dropped when it is addressed to an address of that VLAN, or
 * when it would be forwarded (remote destination or wide multicast) out of it (`route_off_backbone`).
 */
bool netcfg_ip6_input_drop(bool input_off_backbone, netcfg_dest_kind_t dest, bool route_off_backbone);

/**
 * Drop a received UDP datagram by its destination port? The Thread backbone services stay off the VLAN without
 * thread-backbone: TREL (`trel_port`, 0 = TREL not built) arriving there is dropped, even when addressed to its own address.
 */
bool netcfg_ip6_udp_drop(bool input_off_backbone, uint16_t dest_port, uint16_t trel_port);

typedef enum {
    NETCFG_UDP_PORT_FOUND,   /**< a UDP header, `*dest_port` set */
    NETCFG_UDP_PORT_NONE,    /**< not UDP, or a packet lwIP never hands to a UDP socket */
    NETCFG_UDP_PORT_UNKNOWN, /**< more extension headers than the walk follows: it may be UDP */
} netcfg_udp_port_t;

/**
 * Find the UDP destination port of an IPv6 packet (`pkt` starts at the fixed header, `len` bytes are readable), as lwIP
 * finds the UDP header: behind any Hop-by-Hop, Routing, Destination Options and Fragment headers, all within `len`.
 * NONE when the packet is not UDP, the headers run past `len` (lwIP drops such a packet itself), or it is a
 * non-first fragment (without the first one, which carries the port, it is never reassembled). UNKNOWN when the chain
 * is longer than any real packet carries: lwIP would still follow it, so a caller filtering by port drops it.
 */
netcfg_udp_port_t netcfg_ip6_udp_dest_port(const uint8_t *pkt, size_t len, uint16_t *dest_port);

typedef enum {
    NETCFG_ROUTE_ORIGINAL, /**< use the answer of the original hook (lwIP's own routing follows if it is NULL) */
    NETCFG_ROUTE_OTHER,    /**< the netif of the VLAN off the backbone */
    NETCFG_ROUTE_BACKBONE, /**< the backbone netif: a source that is not the other VLAN's must never leave through it */
} netcfg_route_choice_t;

/**
 * Route of an IPv6 packet by its source address (two VLANs). A source of the VLAN off the backbone leaves through it. Any
 * other source never resolves to it: when the original hook says that VLAN, or says nothing and no other interface has the
 * destination on-link (lwIP would then pick a default router, possibly one learned on that VLAN), the backbone is
 * returned. With one VLAN the original answer stands.
 */
netcfg_route_choice_t netcfg_ip6_route_choice(bool two_vlans, bool src_off_backbone, bool original_off_backbone,
                                              bool original_is_null, bool dest_on_link_elsewhere);

#ifdef __cplusplus
}
#endif
