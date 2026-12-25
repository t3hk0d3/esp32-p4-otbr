#pragma once

// Network configuration of the board (spec 5.13, VLAN roles design): types, defaults, validation and the JSON form used
// by /device/network and NVS. Pure code, host-tested in test_host/.

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include "esp_err.h"
#include "esp_netif_ip_addr.h"

#ifdef __cplusplus
extern "C" {
#endif

#define NETCFG_VLAN_UNTAGGED 0
#define NETCFG_VLAN_MIN 1
#define NETCFG_VLAN_MAX 4094
/** Most VLANs (netifs) a configuration has; CONFIG_MDNS_MAX_INTERFACES and NETCFG_MAX_IFACES equal it. */
#define NETCFG_VLANS_MAX 2
/** Longest JSON text netcfg_from_json looks at; a longer text is rejected before it is parsed. */
#define NETCFG_JSON_MAX 1024

/** What a VLAN carries: a set of NETCFG_ROLE_* bits. */
typedef uint8_t netcfg_roles_t;

#define NETCFG_ROLE_ADMIN ((netcfg_roles_t)1u << 0)           /**< "admin": web UI, the device API, trial confirm */
#define NETCFG_ROLE_THREAD_MGMT ((netcfg_roles_t)1u << 1)     /**< "thread-mgmt": the Thread REST API */
#define NETCFG_ROLE_THREAD_BACKBONE ((netcfg_roles_t)1u << 2) /**< "thread-backbone": the OpenThread backbone */
#define NETCFG_ROLE_RCP_PROXY ((netcfg_roles_t)1u << 3)       /**< "rcp-proxy" */
#define NETCFG_ROLE_USB_IP ((netcfg_roles_t)1u << 4)          /**< "usb-ip" */
#define NETCFG_ROLE_ZIGBEE ((netcfg_roles_t)1u << 5)          /**< "zigbee": the /zigbee WebSocket */
#define NETCFG_ROLES_ALL ((netcfg_roles_t)0x3f)

/** IPv6 of a VLAN: "slaac" (0, so a zeroed VLAN has it), "static" (one configured address) or "off" (no IPv6). */
typedef enum {
    NETCFG_IP6_SLAAC = 0,
    NETCFG_IP6_STATIC,
    NETCFG_IP6_OFF,
} netcfg_ip6_mode_t;

/** Longest address text and its terminator (eight groups of four digits). */
#define NETCFG_IP6_TEXT_MAX 40

typedef struct {
    netcfg_ip6_mode_t mode;
    esp_ip6_addr_t addr; /**< the address of static, network byte order, zone 0; unused with the other modes */
} netcfg_ip6_cfg_t;

typedef struct {
    uint16_t vlan; /**< 0 = untagged */
    bool dhcp;
    esp_ip4_addr_t addr, mask, gw, dns; /**< static IPv4 (dhcp == false); gw and dns 0 = none */
    netcfg_roles_t roles;
    netcfg_ip6_cfg_t ip6;
} netcfg_vlan_cfg_t;

typedef struct {
    netcfg_vlan_cfg_t vlans[NETCFG_VLANS_MAX]; /**< the first `count` are used, in the order given; the order has no meaning */
    size_t count;
    bool trel; /**< Thread Radio Encapsulation Link on the backbone interface; changes apply live, without a trial */
} netcfg_config_t;

/**
 * Parse an IPv6 address: hex groups with at most one "::" for one or more zero groups; no zone, prefix length, brackets,
 * dotted IPv4 tail or spaces. True writes `out` (network byte order, zone 0); false leaves it as it was, also for NULLs.
 */
bool netcfg_ip6_addr_parse(const char *text, esp_ip6_addr_t *out);

/** The RFC 5952 text of an address; the zone is not written. */
void netcfg_ip6_addr_text(const esp_ip6_addr_t *addr, char buf[NETCFG_IP6_TEXT_MAX]);

/** The wire name of a mode ("slaac", "static", "off"); NULL for any other value. */
const char *netcfg_ip6_mode_name(netcfg_ip6_mode_t mode);

/** Build-time defaults: one untagged DHCPv4 VLAN with every role and IPv6 slaac, TREL on. */
void netcfg_defaults(netcfg_config_t *out);

/**
 * Check a configuration. ESP_OK, or ESP_ERR_INVALID_ARG with `*bad_field` (may be NULL) naming the first offending field,
 * a static string: "vlans" (not 1..NETCFG_VLANS_MAX VLANs, not exactly one thread-backbone, no admin),
 * "vlans[<i>].vlan" (out of range; for the second of two untagged VLANs or of equal IDs), "vlans[<i>].roles" (empty, an
 * unknown bit, or one VLAN without all six), "vlans[<i>].ipv4.addr" (also the second of two static addresses in one
 * subnet), "vlans[<i>].ipv4.mask" (not contiguous), "vlans[<i>].ipv4.gw", "vlans[<i>].ipv4.dns", "vlans[<i>].ipv6.mode"
 * (not one of the three, or static / off on the VLAN with thread-backbone), "vlans[<i>].ipv6.addr" (static: not in
 * 2000::/3 or fc00::/7, or an interface ID of zero). A VLAN's own fields are checked in the order vlan, ipv4, roles, ipv6.
 */
esp_err_t netcfg_validate(const netcfg_config_t *cfg, const char **bad_field);

/** True when both configurations describe the same network: the same set of VLANs (in any order), the same TREL. */
bool netcfg_equal(const netcfg_config_t *a, const netcfg_config_t *b);

/** True when the configurations differ in `trel` and nothing else: such a change is applied live, without a trial. */
bool netcfg_diff_only_trel(const netcfg_config_t *a, const netcfg_config_t *b);

/**
 * Parse and validate a JSON configuration, of the new shape (`vlans`) or of today's (`mode` with `single`, or `mgmt` and
 * `thread_bb`, mapped to their roles). `out` is filled with the defaults first, and a missing "trel" means true (configs
 * stored before TREL existed). ESP_OK, or ESP_ERR_INVALID_ARG with `*bad_field` (may be NULL), a static string: "json"
 * (not a JSON object, or longer than NETCFG_JSON_MAX), "trel" (not a boolean), and
 * - new shape: "vlans" (not an array of 1..NETCFG_VLANS_MAX, both "mode" and "vlans", or neither), "vlans[<i>]" (not an
 *   object, or an unknown key), "vlans[<i>].vlan", "vlans[<i>].ipv4" (missing or malformed), "vlans[<i>].ipv4.addr" ...,
 *   "vlans[<i>].ipv6" (optional, without it slaac; not an object, no "mode", or a key other than "mode" and "addr"),
 *   "vlans[<i>].ipv6.mode" (not "slaac", "static" or "off"), "vlans[<i>].ipv6.addr" (static without a parsable address,
 *   or an "addr" with another mode), "vlans[<i>].roles" (missing, not an array, a repeated or unknown role), and the names
 *   of netcfg_validate;
 * - today's shape: today's names, "mode", "single" / "mgmt" / "thread_bb" (section missing or not an object), "vlan",
 *   "ipv4", "ipv4.addr", "ipv4.mask", "ipv4.gw", "ipv4.dns", "ipv6" (a section has that key: today's shape cannot set it).
 */
esp_err_t netcfg_from_json(const char *json, netcfg_config_t *out, const char **bad_field);

/** netcfg_from_json for a change request: a missing "trel" keeps `base->trel` instead of meaning true. */
esp_err_t netcfg_from_json_over(const char *json, const netcfg_config_t *base, netcfg_config_t *out, const char **bad_field);

/** JSON text of the configuration in the new shape (API output, every VLAN with its "ipv6"); the caller frees it with free().
 * NULL when out of memory. */
char *netcfg_to_json(const netcfg_config_t *cfg);

/**
 * JSON text to store: today's shape when it can express the configuration (one VLAN with every role, or two VLANs with
 * exactly today's split roles, in either order, written mgmt first; every VLAN slaac), so released firmware reads it; the
 * new shape otherwise, without "ipv6" for a slaac VLAN. The caller frees it with free(). NULL when out of memory.
 */
char *netcfg_to_stored_json(const netcfg_config_t *cfg);

/** Index of the VLAN with thread-backbone among the first `count`; -1 when none has it. */
int netcfg_backbone_index(const netcfg_config_t *cfg);

/** Interface name of VLAN `index`: "eth" for the only VLAN; with two, "thread_bb" for the one with thread-backbone and "mgmt"
 * for the other. NULL for an index past `count`. */
const char *netcfg_vlan_name(const netcfg_config_t *cfg, size_t index);

/**
 * Which VLANs the runtime lookups mean, by index among the first `count`, -1 for none; never by list order. `backbone`: the
 * one with thread-backbone (netcfg_backbone_index). `other`: with two VLANs the one without thread-backbone, -1 with one
 * VLAN (or without a backbone). `admin`: the one with admin, and when both have it the one without thread-backbone.
 */
void netcfg_pick_vlans(const netcfg_config_t *cfg, int *backbone, int *other, int *admin);

/** Where `role` is carried: "single" (the only VLAN), "mgmt" or "thread_bb" (one of two VLANs), "both" or "none". */
const char *netcfg_role_iface_name(const netcfg_config_t *cfg, netcfg_roles_t role);

/** The wire name of one role ("admin", "thread-mgmt", ...); NULL unless `one_role` is exactly one NETCFG_ROLE_* bit. */
const char *netcfg_role_name(netcfg_roles_t one_role);

#ifdef __cplusplus
}
#endif
