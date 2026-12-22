#pragma once

// Per-VLAN service policy by role (spec 5.13 rule 3; VLAN roles design, section 4). Pure; host-tested in test_host/.

#include <stdbool.h>
#include <stdint.h>
#include "netcfg_config.h"

#ifdef __cplusplus
extern "C" {
#endif

typedef enum {
    NETCFG_SVC_GUI,         /**< static files and Web GUI endpoints */
    NETCFG_SVC_DEVICE_API,  /**< /device/ * */
    NETCFG_SVC_REST_READ,   /**< Thread REST GET / HEAD */
    NETCFG_SVC_REST_WRITE,  /**< every other Thread REST method */
    NETCFG_SVC_RCP_PROXY,   /**< the RCP proxy's listen sockets and UDP sources (netcfg_socket_allowed, netcfg_peer_allowed) */
    NETCFG_SVC_USBIP,       /**< the USB/IP server's listen socket and its clients (netcfg_socket_allowed, netcfg_peer_allowed_as) */
    NETCFG_SVC_ZIGBEE,      /**< the Zigbee coordinator's WebSocket for ZHA (/zigbee) */
    NETCFG_SVC_COUNT,       /**< number of services, not a service: policy.c's table has a row per service before it */
} netcfg_service_t;

/**
 * Policy by role: may a VLAN with `vlan_roles` serve `svc`? GUI and DEVICE_API need admin, REST_READ admin or thread-mgmt,
 * REST_WRITE thread-mgmt, RCP_PROXY rcp-proxy, USBIP usb-ip, ZIGBEE zigbee. thread-backbone alone allows nothing.
 */
bool netcfg_policy_allows(netcfg_roles_t vlan_roles, netcfg_service_t svc);

/**
 * The decision for a non-HTTP connection or datagram source (netcfg_socket_allowed, netcfg_peer_allowed): `found` and
 * `vlan_roles` say which VLAN it belongs to, `on_mesh` whether it is on the OpenThread netif. The mesh is refused in every
 * config; otherwise a config of one VLAN (`one_vlan`) allows everything (also when no interface matches); with two VLANs
 * an unknown interface is refused and the policy decides by the VLAN's roles.
 */
bool netcfg_policy_conn_allowed(bool one_vlan, bool found, netcfg_roles_t vlan_roles, bool on_mesh, netcfg_service_t svc);

/** Must a connection be refused because its local address is on the OpenThread netif (the mesh)? The same in every config. */
bool netcfg_mesh_refused(bool on_mesh);

/** A trial is confirmed only by a request that arrived on a VLAN with admin. */
bool netcfg_confirm_allowed(netcfg_roles_t vlan_roles);

/** The IPv4 address inside an IPv4-mapped IPv6 address (::ffff:a.b.c.d, 16 bytes) as a network-order address; false if it is not one. */
bool netcfg_v4_from_mapped(const uint8_t ip6[16], esp_ip4_addr_t *out);

#ifdef __cplusplus
}
#endif
