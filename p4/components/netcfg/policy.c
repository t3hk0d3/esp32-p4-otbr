// Per-VLAN service policy by role and the small address helpers of the request-side mapping (spec 5.13). Pure.
#include "netcfg_policy.h"

#include <string.h>

#define IPV4_MAPPED_PREFIX_LEN 12
#define IPV4_LEN 4

// The roles that open each service (VLAN roles design, section 4), indexed by netcfg_service_t.
static const netcfg_roles_t s_service_roles[] = {
    [NETCFG_SVC_GUI] = NETCFG_ROLE_ADMIN,
    [NETCFG_SVC_DEVICE_API] = NETCFG_ROLE_ADMIN,
    [NETCFG_SVC_REST_READ] = NETCFG_ROLE_ADMIN | NETCFG_ROLE_THREAD_MGMT,
    [NETCFG_SVC_REST_WRITE] = NETCFG_ROLE_THREAD_MGMT,
    [NETCFG_SVC_RCP_PROXY] = NETCFG_ROLE_RCP_PROXY,
    [NETCFG_SVC_USBIP] = NETCFG_ROLE_USB_IP,
    [NETCFG_SVC_ZIGBEE] = NETCFG_ROLE_ZIGBEE,
};
_Static_assert(sizeof(s_service_roles) / sizeof(s_service_roles[0]) == NETCFG_SVC_ZIGBEE + 1,
               "one s_service_roles row per netcfg_service_t; NETCFG_SVC_ZIGBEE is the last service");

bool netcfg_policy_allows(netcfg_roles_t vlan_roles, netcfg_service_t svc)
{
    if ((size_t)svc >= sizeof(s_service_roles) / sizeof(s_service_roles[0])) {
        return false;
    }
    return (vlan_roles & s_service_roles[svc]) != 0;
}

bool netcfg_policy_conn_allowed(bool one_vlan, bool found, netcfg_roles_t vlan_roles, bool on_mesh, netcfg_service_t svc)
{
    if (netcfg_mesh_refused(on_mesh)) {
        return false;
    }
    if (one_vlan) {
        return true;
    }
    return found && netcfg_policy_allows(vlan_roles, svc);
}

bool netcfg_mesh_refused(bool on_mesh)
{
    return on_mesh;
}

bool netcfg_confirm_allowed(netcfg_roles_t vlan_roles)
{
    return (vlan_roles & NETCFG_ROLE_ADMIN) != 0;
}

bool netcfg_v4_from_mapped(const uint8_t ip6[16], esp_ip4_addr_t *out)
{
    static const uint8_t prefix[IPV4_MAPPED_PREFIX_LEN] = {0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff};

    if (memcmp(ip6, prefix, sizeof(prefix)) != 0) {
        return false;
    }
    memcpy(&out->addr, ip6 + IPV4_MAPPED_PREFIX_LEN, IPV4_LEN);
    return true;
}
