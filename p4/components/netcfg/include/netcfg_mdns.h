#pragma once

// mDNS rules of the board (spec 5.13): on which interface mDNS runs, which records a VLAN carries by its roles, and which
// received mDNS packets and records are our own announcements coming back through a reflector. Pure; the glue is in
// ifaces.c, mdns_filter.c and mdns_tx_filter.c. Host-tested in test_host/.

#include <stddef.h>
#include <stdbool.h>
#include <stdint.h>
#include "netcfg_policy.h"

#ifdef __cplusplus
extern "C" {
#endif

/** An IP address as bytes in network order: IPv4 in the first four bytes of `bytes`. */
typedef struct {
    bool is_v6;
    uint8_t bytes[16];
} netcfg_addr_t;

/**
 * Does mDNS run on a VLAN? With thread-backbone or thread-mgmt, yes; what such a VLAN carries is
 * netcfg_mdns_record_allowed. Any other VLAN is not registered with the mDNS library at all.
 */
bool netcfg_mdns_runs_on(netcfg_roles_t vlan_roles);

/** What a record is about, for the per-VLAN rules. */
typedef enum {
    NETCFG_MDNS_HOSTNAME, /**< <hostname>.local */
    NETCFG_MDNS_MESHCOP,  /**< _meshcop._udp.local, anything below it, and its entry in the service list */
    NETCFG_MDNS_OTHER,
} netcfg_mdns_class_t;

/**
 * The class of a question or record. `name` and `target` as in netcfg_dns_entry_t (`target` may be NULL); `hostname` is the
 * board's, without ".local", and may be NULL or empty (then nothing is of class hostname). Names compare without case.
 */
netcfg_mdns_class_t netcfg_mdns_record_class(const char *name, const char *target, const char *hostname);

/**
 * May a VLAN carry a question or record of this class? The hostname needs thread-backbone or thread-mgmt, meshcop
 * thread-mgmt, everything else thread-backbone. Questions are judged like records, so on a backbone VLAN without thread-mgmt
 * the board's own questions for _meshcop._udp are taken out too; nothing in the firmware browses it by mDNS today.
 */
bool netcfg_mdns_record_allowed(netcfg_mdns_class_t cls, netcfg_roles_t vlan_roles);

/** Is a sent packet never filtered? True on a VLAN with both thread-backbone and thread-mgmt. */
bool netcfg_mdns_tx_passthrough(netcfg_roles_t vlan_roles);

/**
 * Is a packet that cannot be filtered (it does not parse, or is too large) sent as it is? True with thread-backbone: only
 * _meshcop._udp is withheld there, and the mDNS library can damage the end of an overfull packet whose other records are
 * good. False without it: that VLAN carries next to nothing, so the packet could hold anything it must not.
 */
bool netcfg_mdns_tx_send_unparsed(netcfg_roles_t vlan_roles);

/**
 * Does a re-written packet still say anything? False when it holds no question, answer or authority record: additional
 * records alone (the hostname's addresses left over from a removed answer) answer nothing, so the packet is not sent.
 * False too for a packet shorter than a DNS header.
 */
bool netcfg_mdns_tx_says_something(const uint8_t *packet, size_t len);

/**
 * Is a received mDNS packet our own announcement coming back (a reflector between two VLANs)? True when the source is an
 * address of another interface of the device (`other`) and not also one of the interface it arrived on (`input`): the
 * latter is the normal loopback of our own multicast, which the mDNS library handles. IPv4-mapped IPv6 sources compare as
 * IPv4; unspecified addresses never match.
 */
bool netcfg_mdns_source_is_foreign_own(const netcfg_addr_t *src, const netcfg_addr_t *input, size_t input_count,
                                       const netcfg_addr_t *other, size_t other_count);

/**
 * Reflector rule for one record of a received packet: is it an A or AAAA record of the board's hostname with an address of
 * another interface (`other`) that is not also one of the input interface (`input`)? `addr` (4 or 16 bytes, may be NULL) and
 * `name` as in netcfg_dns_entry_t; `hostname` as in netcfg_mdns_record_class. The packet's source, the record's section and
 * the query/response bit play no part.
 */
bool netcfg_mdns_is_other_vlan_record(const char *name, uint16_t type, const uint8_t *addr, size_t addr_len,
                                      const char *hostname, const netcfg_addr_t *input, size_t input_count,
                                      const netcfg_addr_t *other, size_t other_count);

#ifdef __cplusplus
}
#endif
