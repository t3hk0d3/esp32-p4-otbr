#include "unity.h"
#include "unity_test_runner.h"
#include "netcfg_policy.h"

// Policy by role (VLAN roles design, section 4).

#define ROLES_SPLIT_MGMT (NETCFG_ROLE_ADMIN | NETCFG_ROLE_RCP_PROXY | NETCFG_ROLE_USB_IP | NETCFG_ROLE_ZIGBEE)
#define ROLES_SPLIT_BACKBONE (NETCFG_ROLE_THREAD_MGMT | NETCFG_ROLE_THREAD_BACKBONE | NETCFG_ROLE_RCP_PROXY)

static const netcfg_service_t ALL_SERVICES[] = {
    NETCFG_SVC_GUI, NETCFG_SVC_DEVICE_API, NETCFG_SVC_REST_READ, NETCFG_SVC_REST_WRITE,
    NETCFG_SVC_RCP_PROXY, NETCFG_SVC_USBIP, NETCFG_SVC_ZIGBEE,
};
#define SERVICE_COUNT (sizeof(ALL_SERVICES) / sizeof(ALL_SERVICES[0]))

static const char *const SERVICE_NAMES[] = {"GUI", "DEVICE_API", "REST_READ", "REST_WRITE", "RCP_PROXY", "USBIP", "ZIGBEE"};

// Every service in `allowed` is allowed on a VLAN with `roles` (when `want` is true), or every service not in it is
// refused (when `want` is false).
static void assert_services(netcfg_roles_t roles, const netcfg_service_t *allowed, size_t allowed_count, bool want)
{
    for (size_t i = 0; i < SERVICE_COUNT; i++) {
        bool listed = false;

        for (size_t k = 0; k < allowed_count; k++) {
            listed = listed || allowed[k] == ALL_SERVICES[i];
        }
        if (listed == want) {
            TEST_ASSERT_EQUAL_MESSAGE(want, netcfg_policy_allows(roles, ALL_SERVICES[i]), SERVICE_NAMES[i]);
        }
    }
}

#define ALLOWS(roles, ...) do { \
        const netcfg_service_t list[] = {__VA_ARGS__}; \
        assert_services((roles), list, sizeof(list) / sizeof(list[0]), true); \
    } while (0)
#define REFUSES_ALL_BUT(roles, ...) do { \
        const netcfg_service_t list[] = {__VA_ARGS__}; \
        assert_services((roles), list, sizeof(list) / sizeof(list[0]), false); \
    } while (0)

/* ---- netcfg_policy_allows: one role ---- */

TEST_CASE("On a VLAN with admin only: allows GUI, DEVICE_API and REST_READ", "[netcfg]")
{
    ALLOWS(NETCFG_ROLE_ADMIN, NETCFG_SVC_GUI, NETCFG_SVC_DEVICE_API, NETCFG_SVC_REST_READ);
}

TEST_CASE("On a VLAN with admin only: refuses REST_WRITE, RCP_PROXY, USBIP and ZIGBEE", "[netcfg]")
{
    REFUSES_ALL_BUT(NETCFG_ROLE_ADMIN, NETCFG_SVC_GUI, NETCFG_SVC_DEVICE_API, NETCFG_SVC_REST_READ);
}

TEST_CASE("On a VLAN with thread-mgmt only: allows REST_READ and REST_WRITE", "[netcfg]")
{
    ALLOWS(NETCFG_ROLE_THREAD_MGMT, NETCFG_SVC_REST_READ, NETCFG_SVC_REST_WRITE);
}

TEST_CASE("On a VLAN with thread-mgmt only: refuses GUI, DEVICE_API, RCP_PROXY, USBIP and ZIGBEE", "[netcfg]")
{
    REFUSES_ALL_BUT(NETCFG_ROLE_THREAD_MGMT, NETCFG_SVC_REST_READ, NETCFG_SVC_REST_WRITE);
}

TEST_CASE("On a VLAN with zigbee only: allows ZIGBEE", "[netcfg]")
{
    ALLOWS(NETCFG_ROLE_ZIGBEE, NETCFG_SVC_ZIGBEE);
}

TEST_CASE("On a VLAN with zigbee only: refuses every other service, DEVICE_API included", "[netcfg]")
{
    REFUSES_ALL_BUT(NETCFG_ROLE_ZIGBEE, NETCFG_SVC_ZIGBEE);
    TEST_ASSERT_FALSE(netcfg_policy_allows(NETCFG_ROLE_ZIGBEE, NETCFG_SVC_DEVICE_API));
}

TEST_CASE("On a VLAN with thread-backbone only: refuses every service", "[netcfg]")
{
    for (size_t i = 0; i < SERVICE_COUNT; i++) {
        TEST_ASSERT_FALSE_MESSAGE(netcfg_policy_allows(NETCFG_ROLE_THREAD_BACKBONE, ALL_SERVICES[i]), SERVICE_NAMES[i]);
    }
}

TEST_CASE("On a VLAN with rcp-proxy only: allows RCP_PROXY", "[netcfg]")
{
    ALLOWS(NETCFG_ROLE_RCP_PROXY, NETCFG_SVC_RCP_PROXY);
}

TEST_CASE("On a VLAN with rcp-proxy only: refuses every other service", "[netcfg]")
{
    REFUSES_ALL_BUT(NETCFG_ROLE_RCP_PROXY, NETCFG_SVC_RCP_PROXY);
}

TEST_CASE("On a VLAN with usb-ip only: allows USBIP", "[netcfg]")
{
    ALLOWS(NETCFG_ROLE_USB_IP, NETCFG_SVC_USBIP);
}

TEST_CASE("On a VLAN with usb-ip only: refuses every other service", "[netcfg]")
{
    REFUSES_ALL_BUT(NETCFG_ROLE_USB_IP, NETCFG_SVC_USBIP);
}

TEST_CASE("On a VLAN with all six roles (today's single mode): allows every service", "[netcfg]")
{
    for (size_t i = 0; i < SERVICE_COUNT; i++) {
        TEST_ASSERT_TRUE_MESSAGE(netcfg_policy_allows(NETCFG_ROLES_ALL, ALL_SERVICES[i]), SERVICE_NAMES[i]);
    }
}

/* ---- netcfg_policy_allows: the roles of today's split mgmt and thread_bb give today's answers ---- */

TEST_CASE("On today's mgmt roles: GUI is allowed, as on mgmt today", "[netcfg]")
{
    TEST_ASSERT_TRUE(netcfg_policy_allows(ROLES_SPLIT_MGMT, NETCFG_SVC_GUI));
}

TEST_CASE("On today's mgmt roles: DEVICE_API is allowed, as on mgmt today", "[netcfg]")
{
    TEST_ASSERT_TRUE(netcfg_policy_allows(ROLES_SPLIT_MGMT, NETCFG_SVC_DEVICE_API));
}

TEST_CASE("On today's mgmt roles: REST_READ is allowed, as on mgmt today", "[netcfg]")
{
    TEST_ASSERT_TRUE(netcfg_policy_allows(ROLES_SPLIT_MGMT, NETCFG_SVC_REST_READ));
}

TEST_CASE("On today's mgmt roles: REST_WRITE is refused, as on mgmt today", "[netcfg]")
{
    TEST_ASSERT_FALSE(netcfg_policy_allows(ROLES_SPLIT_MGMT, NETCFG_SVC_REST_WRITE));
}

TEST_CASE("On today's mgmt roles: RCP_PROXY is allowed, as on mgmt today", "[netcfg]")
{
    TEST_ASSERT_TRUE(netcfg_policy_allows(ROLES_SPLIT_MGMT, NETCFG_SVC_RCP_PROXY));
}

TEST_CASE("On today's mgmt roles: USBIP is allowed, as on mgmt today", "[netcfg]")
{
    TEST_ASSERT_TRUE(netcfg_policy_allows(ROLES_SPLIT_MGMT, NETCFG_SVC_USBIP));
}

TEST_CASE("On today's mgmt roles: ZIGBEE is allowed, as DEVICE_API on mgmt today", "[netcfg]")
{
    TEST_ASSERT_TRUE(netcfg_policy_allows(ROLES_SPLIT_MGMT, NETCFG_SVC_ZIGBEE));
}

TEST_CASE("On today's thread_bb roles: GUI is refused, as on thread_bb today", "[netcfg]")
{
    TEST_ASSERT_FALSE(netcfg_policy_allows(ROLES_SPLIT_BACKBONE, NETCFG_SVC_GUI));
}

TEST_CASE("On today's thread_bb roles: DEVICE_API is refused, as on thread_bb today", "[netcfg]")
{
    TEST_ASSERT_FALSE(netcfg_policy_allows(ROLES_SPLIT_BACKBONE, NETCFG_SVC_DEVICE_API));
}

TEST_CASE("On today's thread_bb roles: REST_READ is allowed, as on thread_bb today", "[netcfg]")
{
    TEST_ASSERT_TRUE(netcfg_policy_allows(ROLES_SPLIT_BACKBONE, NETCFG_SVC_REST_READ));
}

TEST_CASE("On today's thread_bb roles: REST_WRITE is allowed, as on thread_bb today", "[netcfg]")
{
    TEST_ASSERT_TRUE(netcfg_policy_allows(ROLES_SPLIT_BACKBONE, NETCFG_SVC_REST_WRITE));
}

TEST_CASE("On today's thread_bb roles: RCP_PROXY is allowed, as on thread_bb today", "[netcfg]")
{
    TEST_ASSERT_TRUE(netcfg_policy_allows(ROLES_SPLIT_BACKBONE, NETCFG_SVC_RCP_PROXY));
}

TEST_CASE("On today's thread_bb roles: USBIP is refused, as on thread_bb today", "[netcfg]")
{
    TEST_ASSERT_FALSE(netcfg_policy_allows(ROLES_SPLIT_BACKBONE, NETCFG_SVC_USBIP));
}

TEST_CASE("On today's thread_bb roles: ZIGBEE is refused, as DEVICE_API on thread_bb today", "[netcfg]")
{
    TEST_ASSERT_FALSE(netcfg_policy_allows(ROLES_SPLIT_BACKBONE, NETCFG_SVC_ZIGBEE));
}

/* ---- netcfg_confirm_allowed ---- */

TEST_CASE("On a confirm from a VLAN with admin: allowed", "[netcfg]")
{
    TEST_ASSERT_TRUE(netcfg_confirm_allowed(NETCFG_ROLE_ADMIN));
    TEST_ASSERT_TRUE(netcfg_confirm_allowed(ROLES_SPLIT_MGMT));
    TEST_ASSERT_TRUE(netcfg_confirm_allowed(NETCFG_ROLES_ALL));
}

TEST_CASE("On a confirm from a VLAN without admin: refused", "[netcfg]")
{
    TEST_ASSERT_FALSE(netcfg_confirm_allowed(ROLES_SPLIT_BACKBONE));
    TEST_ASSERT_FALSE(netcfg_confirm_allowed((netcfg_roles_t)(NETCFG_ROLES_ALL & ~NETCFG_ROLE_ADMIN)));
    TEST_ASSERT_FALSE(netcfg_confirm_allowed(0));
}

/* ---- netcfg_v4_from_mapped ---- */

TEST_CASE("On an IPv4-mapped IPv6 local address: the IPv4 address is extracted", "[netcfg]")
{
    const uint8_t mapped[16] = {0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff, 192, 168, 7, 9};
    const uint8_t native[16] = {0xfd, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff, 192, 168, 7, 9};
    esp_ip4_addr_t out = {0};

    TEST_ASSERT_TRUE(netcfg_v4_from_mapped(mapped, &out));
    TEST_ASSERT_EQUAL_HEX8_ARRAY(((const uint8_t[]) {
        192, 168, 7, 9
    }), (const uint8_t *)&out.addr, 4);
    TEST_ASSERT_FALSE(netcfg_v4_from_mapped(native, &out));
}

/* ---- netcfg_policy_conn_allowed: the decision of netcfg_peer_allowed (UDP sources) and netcfg_socket_allowed ---- */

TEST_CASE("On a local address on the mesh: refused, whatever the config and whether the interface is found", "[netcfg]")
{
    for (int one_vlan = 0; one_vlan <= 1; one_vlan++) {
        for (int found = 0; found <= 1; found++) {
            TEST_ASSERT_FALSE(netcfg_policy_conn_allowed(one_vlan, found, NETCFG_ROLES_ALL, true, NETCFG_SVC_RCP_PROXY));
            TEST_ASSERT_FALSE(netcfg_policy_conn_allowed(one_vlan, found, NETCFG_ROLES_ALL, true, NETCFG_SVC_USBIP));
        }
    }
}

TEST_CASE("On one VLAN and a source off the mesh: allowed, whether the interface is found or not", "[netcfg]")
{
    TEST_ASSERT_TRUE(netcfg_policy_conn_allowed(true, true, NETCFG_ROLES_ALL, false, NETCFG_SVC_RCP_PROXY));
    TEST_ASSERT_TRUE(netcfg_policy_conn_allowed(true, false, 0, false, NETCFG_SVC_RCP_PROXY));
    TEST_ASSERT_TRUE(netcfg_policy_conn_allowed(true, false, 0, false, NETCFG_SVC_USBIP));
}

TEST_CASE("On two VLANs and a source on no known interface: refused", "[netcfg]")
{
    TEST_ASSERT_FALSE(netcfg_policy_conn_allowed(false, false, NETCFG_ROLES_ALL, false, NETCFG_SVC_RCP_PROXY));
    TEST_ASSERT_FALSE(netcfg_policy_conn_allowed(false, false, 0, false, NETCFG_SVC_USBIP));
}

TEST_CASE("On two VLANs and a source on a known interface: the answer of netcfg_policy_allows for its roles", "[netcfg]")
{
    static const netcfg_roles_t roles[] = {ROLES_SPLIT_MGMT, ROLES_SPLIT_BACKBONE, NETCFG_ROLE_ADMIN | NETCFG_ROLE_THREAD_MGMT,
                                           NETCFG_ROLE_THREAD_BACKBONE, NETCFG_ROLE_USB_IP
                                          };

    for (size_t r = 0; r < sizeof(roles) / sizeof(roles[0]); r++) {
        for (size_t i = 0; i < SERVICE_COUNT; i++) {
            TEST_ASSERT_EQUAL_MESSAGE(netcfg_policy_allows(roles[r], ALL_SERVICES[i]),
                                      netcfg_policy_conn_allowed(false, true, roles[r], false, ALL_SERVICES[i]), SERVICE_NAMES[i]);
        }
    }
    // Today's split answers for the two non-HTTP services.
    TEST_ASSERT_TRUE(netcfg_policy_conn_allowed(false, true, ROLES_SPLIT_MGMT, false, NETCFG_SVC_RCP_PROXY));
    TEST_ASSERT_TRUE(netcfg_policy_conn_allowed(false, true, ROLES_SPLIT_BACKBONE, false, NETCFG_SVC_RCP_PROXY));
    TEST_ASSERT_TRUE(netcfg_policy_conn_allowed(false, true, ROLES_SPLIT_MGMT, false, NETCFG_SVC_USBIP));
    TEST_ASSERT_FALSE(netcfg_policy_conn_allowed(false, true, ROLES_SPLIT_BACKBONE, false, NETCFG_SVC_USBIP));
}

TEST_CASE("On a local address on the OpenThread netif: the connection is refused", "[netcfg]")
{
    TEST_ASSERT_TRUE(netcfg_mesh_refused(true));
}

TEST_CASE("On a local address on an Ethernet interface: the connection is not refused", "[netcfg]")
{
    TEST_ASSERT_FALSE(netcfg_mesh_refused(false));
}

/* ---- netcfg_policy_allows: a service past the table ---- */

TEST_CASE("On a service past the last one: refused, even with every role", "[netcfg]")
{
    TEST_ASSERT_FALSE(netcfg_policy_allows(NETCFG_ROLES_ALL, (netcfg_service_t)(NETCFG_SVC_ZIGBEE + 1)));
    TEST_ASSERT_FALSE(netcfg_policy_allows(NETCFG_ROLES_ALL, (netcfg_service_t) -1));
}
