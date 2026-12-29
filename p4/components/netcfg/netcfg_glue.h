#pragma once

// Internal interfaces between the target-only files of netcfg (not part of the public API).

#include <stdbool.h>
#include "sdkconfig.h"
#include "esp_http_server.h"
#include "esp_eth_driver.h"
#include "esp_netif.h"
#include "lwip/ip6_addr.h"
#include "lwip/netif.h"
#include "netcfg_config.h"
#include "netcfg_ip6.h"
#include "netcfg_policy.h"
#include "netcfg_vlan.h"

struct sockaddr;

#define NETCFG_IFACE_NAME_MAX 12
#define NETCFG_DHCP_NAME_MAX 32 /* esp_netif_set_hostname refuses longer names (ESP_NETIF_HOSTNAME_MAX_SIZE) */
#define NETCFG_IP6_MAX CONFIG_LWIP_IPV6_NUM_ADDRESSES

/* ---- vlan_glue.c: driver-level 802.1Q ---- */

/** esp_netif driver glue of a tagged interface; esp_netif_attach() takes it as the io driver. */
typedef struct {
    esp_netif_driver_base_t base;
    esp_eth_handle_t eth;
    uint16_t vid;
} netcfg_vlan_glue_t;

void netcfg_vlan_glue_init(netcfg_vlan_glue_t *glue, esp_eth_handle_t eth, uint16_t vid);
/** Take over the Ethernet input path after all netifs are attached (the stock glue installs its own when it attaches). */
esp_err_t netcfg_vlan_install_demux(esp_eth_handle_t eth, const netcfg_demux_t *table, esp_netif_t *const netifs[NETCFG_MAX_IFACES]);
/** Frames dropped by the demux (unknown VLAN ID, no untagged interface, malformed). */
uint32_t netcfg_vlan_dropped(void);

/* ---- mcast_glue.c: Ethernet multicast filter (issue 88) ---- */

/** Bind the multicast group table to `eth`; called before the first netif is attached (creates the lock once). */
void netcfg_mcast_glue_init(esp_eth_handle_t eth);
/** esp_netif driver_set_mac_filter of every netcfg netif; `handle` is unused. */
esp_err_t netcfg_mcast_set_mac_filter(void *handle, const uint8_t *mac, size_t mac_len, bool add);
/** Join all-nodes ff02::1 (33:33:00:00:00:01): lwIP never does, and esp_netif's own add is lost (mcast_glue.c). */
esp_err_t netcfg_mcast_glue_join_all_nodes(void);
/** Free every filter slot, turn pass-all-multicast off, empty the table. */
esp_err_t netcfg_mcast_glue_reset(void);

/* ---- ifaces.c ---- */

typedef struct {
    char name[NETCFG_IFACE_NAME_MAX];
    uint16_t vlan;
    netcfg_roles_t roles;
    bool link;
    char ipv4[16];
    char ipv6[NETCFG_IP6_MAX][NETCFG_IP6_TEXT_MAX];
    size_t ipv6_count;
} netcfg_iface_state_t;

esp_err_t netcfg_ifaces_create(esp_eth_handle_t eth, const netcfg_config_t *cfg);
esp_err_t netcfg_ifaces_start(void);
/** Undo netcfg_ifaces_create/start, also after a failure half-way: a new config can be brought up afterwards. */
void netcfg_ifaces_destroy(void);
size_t netcfg_ifaces_state(netcfg_iface_state_t out[NETCFG_MAX_IFACES]);
/**
 * Roles of the VLAN of a connected socket, by its local address; false when it matches no interface. A mesh address (the
 * OpenThread netif) gives the roles of the backbone VLAN and sets `on_mesh`; `on_mesh` is false in every other case.
 */
bool netcfg_ifaces_socket_roles(int fd, netcfg_roles_t *roles, bool *on_mesh);
/**
 * Roles of the VLAN of a remote address (a UDP source): the interface a reply to it leaves on, by lwIP's own route lookup
 * (run in the tcpip task); a link-local address goes by its zone. False when no route or no interface matches. A route to
 * the OpenThread netif (a mesh address) gives the roles of the backbone VLAN and sets `on_mesh`.
 * That lookup answers "backbone" for a host in an IPv6 /64 of the other VLAN. With `connected` (the peer has a TCP
 * connection to the board, so its address is not forged and replies reach it) such a host gets the other VLAN's roles.
 */
bool netcfg_ifaces_peer_roles(const struct sockaddr *peer, bool connected, netcfg_roles_t *roles, bool *on_mesh);
/**
 * Roles of the VLAN of a request by its local address (netcfg_ifaces_socket_roles on the request's socket; a mesh address
 * gives the backbone VLAN's roles); false when it matches no interface.
 */
bool netcfg_ifaces_request_roles(httpd_req_t *req, netcfg_roles_t *roles);
/**
 * DHCP client name of the interfaces made from now on and of the existing ones; an interface with a running DHCP client
 * renews its lease to send it (the address stays). Returns the last error of an existing interface, the name is kept anyway.
 */
esp_err_t netcfg_ifaces_set_dhcp_name(const char *name);
/**
 * Roles of the VLAN of a netif; false when it is not one of netcfg's (or NULL). For any task and lwIP's thread: it reads
 * the interface table, which is fixed between netcfg_ifaces_create and netcfg_ifaces_destroy, and takes no lock.
 */
bool netcfg_ifaces_netif_roles(const esp_netif_t *netif, netcfg_roles_t *roles);
/** Number of VLANs of the running interfaces (0 before netcfg_ifaces_create and after netcfg_ifaces_destroy). */
size_t netcfg_ifaces_vlan_count(void);

/* ---- mdns_filter.c: what the mDNS library receives per VLAN ---- */

/** What the filter took from received mDNS packets since the boot. */
typedef struct {
    uint32_t dropped_responses; /**< responses on a VLAN without thread-backbone */
    uint32_t reflected_removed; /**< records (not packets) of the board's hostname with an address of its other VLAN */
    uint32_t malformed;         /**< handed on as is: does not parse, or too large; or dropped: no memory */
} netcfg_mdns_rx_counters_t;

void netcfg_mdns_rx_counters(netcfg_mdns_rx_counters_t *out);

/* ---- mdns_tx_filter.c: what mDNS sends per VLAN ---- */

/**
 * Packets the mDNS library sent, by what became of them, since the boot. `passed` and `rewritten` were handed to the
 * library's own write, which can still fail: they are not a count of packets on the wire.
 */
typedef struct {
    uint32_t passed;    /**< handed to the write as the original bytes */
    uint32_t rewritten; /**< handed to the write without the questions and records the VLAN's roles do not carry */
    uint32_t emptied;   /**< not sent: nothing was left, or only additional records */
    uint32_t malformed; /**< does not parse, or larger than the work buffer: sent as is with thread-backbone, else not sent */
    uint32_t left_out;  /**< records (not packets) that no longer fitted in a re-written packet */
} netcfg_mdns_tx_counters_t;

/** Create the filter's lock (once); called before the first netif is registered with mDNS. */
void netcfg_mdns_tx_init(void);
void netcfg_mdns_tx_counters(netcfg_mdns_tx_counters_t *out);

/* ---- ip6_hooks.c ---- */

/**
 * Tell the hooks which netif is the VLAN without thread-backbone (`other`, two VLANs) or NULL (one VLAN: no isolation to
 * apply), and which is the backbone. With `other_ip6_off` every IPv6 packet received on `other` is dropped. Called before the
 * Ethernet driver starts and after it stops.
 */
void netcfg_ip6_hooks_configure(esp_netif_t *other, esp_netif_t *backbone, bool other_ip6_off);
/** IPv6 packets on the VLAN with IPv6 off since the boot. */
typedef struct {
    uint32_t dropped; /**< received */
    uint32_t blocked; /**< the board wanted to send */
} netcfg_ip6_off_counters_t;

void netcfg_ip6_off_counters(netcfg_ip6_off_counters_t *out);
/**
 * The VLAN without thread-backbone when the /64 of `addr` is one of its own and of no other interface, else NULL (also with
 * one VLAN and for a link-local address). The route hook answers "backbone" for such a host when no source is given.
 * Anyone can send with such a source address: see `connected` of netcfg_ifaces_peer_roles. On the lwIP thread.
 */
struct netif *netcfg_ip6_hooks_other_if_only_there(const ip6_addr_t *addr);
/**
 * Let no IPv6 packet leave `netif`: lwIP's IPv6 output on it returns ERR_IF. Every start of the interface undoes it; a second
 * call changes nothing. ESP_ERR_INVALID_ARG for NULL. Hops to the lwIP thread.
 */
esp_err_t netcfg_ip6_hooks_block_output(esp_netif_t *netif);
/**
 * Add a configured address to `netif`. It is tentative until duplicate address detection passes; then IP_EVENT_GOT_IP6 is
 * posted. ESP_ERR_INVALID_STATE when another interface has an address in the same /64, ESP_ERR_NO_MEM when no address slot is
 * free, ESP_ERR_INVALID_ARG for NULLs. Hops to the lwIP thread.
 */
esp_err_t netcfg_ip6_hooks_add_static(esp_netif_t *netif, const esp_ip6_addr_t *addr);

/* ---- dns_glue.c: lwIP's DNS server slots ---- */

/**
 * Register lwIP's DNS server callback: from then on every DNS server lwIP's DHCP, PPP and router advertisement code sets
 * goes through netcfg_dns_target_slot. Once, after esp_netif_init(). ESP_ERR_INVALID_STATE when the callback is taken.
 */
esp_err_t netcfg_dns_glue_init(void);
/**
 * The one interface whose advertised DNS server is taken (the Thread backbone's); NULL for none. Called before the Ethernet
 * driver starts and after it stops, like netcfg_ip6_hooks_configure.
 */
void netcfg_dns_glue_configure(esp_netif_t *backbone);
/** Empty the last DNS slot if it holds an advertised server. Hops to the lwIP thread: never call it from there. */
esp_err_t netcfg_dns_glue_clear_advertised(void);
/** The DNS slots as address texts, "" for an empty one. Hops to the lwIP thread: never call it from there. */
esp_err_t netcfg_dns_glue_servers(char out[NETCFG_DNS_SLOTS][NETCFG_IP6_TEXT_MAX]);
