#include <string.h>
#include "unity.h"
#include "unity_test_runner.h"
#include "netcfg_mdns.h"
#include "netcfg_dns.h"

static netcfg_addr_t v4(uint8_t a, uint8_t b, uint8_t c, uint8_t d)
{
    netcfg_addr_t addr = {.is_v6 = false, .bytes = {a, b, c, d}};

    return addr;
}

static netcfg_addr_t v6(const uint8_t bytes[16])
{
    netcfg_addr_t addr = {.is_v6 = true};

    memcpy(addr.bytes, bytes, sizeof(addr.bytes));
    return addr;
}

static const uint8_t MGMT6[16] = {0x20, 0x01, 0x0d, 0xb8, 0, 0, 0, 10, 0, 0, 0, 0, 0, 0, 0, 1};
static const uint8_t BB6[16] = {0x20, 0x01, 0x0d, 0xb8, 0, 0, 0, 20, 0, 0, 0, 0, 0, 0, 0, 1};
static const uint8_t LL6[16] = {0xfe, 0x80, 0, 0, 0, 0, 0, 0, 0x02, 0x11, 0x22, 0xff, 0xfe, 0x33, 0x44, 0x55};
static const uint8_t PEER6[16] = {0x20, 0x01, 0x0d, 0xb8, 0, 0, 0, 20, 0, 0, 0, 0, 0, 0, 0, 0x99};
static const uint8_t MAPPED_MGMT[16] = {0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff, 10, 0, 10, 5};

TEST_CASE("On a VLAN with thread-backbone or thread-mgmt: mDNS runs on it", "[netcfg]")
{
    TEST_ASSERT_TRUE(netcfg_mdns_runs_on(NETCFG_ROLES_ALL));
    TEST_ASSERT_TRUE(netcfg_mdns_runs_on(NETCFG_ROLE_THREAD_MGMT | NETCFG_ROLE_THREAD_BACKBONE | NETCFG_ROLE_RCP_PROXY));
    TEST_ASSERT_TRUE(netcfg_mdns_runs_on(NETCFG_ROLE_THREAD_BACKBONE));
    TEST_ASSERT_TRUE(netcfg_mdns_runs_on(NETCFG_ROLE_THREAD_MGMT));
    TEST_ASSERT_TRUE(netcfg_mdns_runs_on(NETCFG_ROLE_ADMIN | NETCFG_ROLE_THREAD_MGMT));
}

TEST_CASE("On a VLAN with neither thread-backbone nor thread-mgmt: mDNS does not run on it", "[netcfg]")
{
    TEST_ASSERT_FALSE(netcfg_mdns_runs_on(NETCFG_ROLE_ADMIN | NETCFG_ROLE_RCP_PROXY | NETCFG_ROLE_USB_IP | NETCFG_ROLE_ZIGBEE));
    TEST_ASSERT_FALSE(netcfg_mdns_runs_on(NETCFG_ROLE_ADMIN));
    TEST_ASSERT_FALSE(netcfg_mdns_runs_on(NETCFG_ROLE_RCP_PROXY));
    TEST_ASSERT_FALSE(netcfg_mdns_runs_on(NETCFG_ROLE_USB_IP | NETCFG_ROLE_ZIGBEE));
    TEST_ASSERT_FALSE(netcfg_mdns_runs_on(0));
}

TEST_CASE("IPv4 source that is an address of the other interface: is our own announcement", "[netcfg]")
{
    const netcfg_addr_t src = v4(10, 0, 10, 5);
    const netcfg_addr_t input[] = {v4(10, 0, 20, 5)};
    const netcfg_addr_t other[] = {v4(10, 0, 10, 5)};

    TEST_ASSERT_TRUE(netcfg_mdns_source_is_foreign_own(&src, input, 1, other, 1));
}

TEST_CASE("IPv6 global source that is an address of the other interface: is our own announcement", "[netcfg]")
{
    const netcfg_addr_t src = v6(MGMT6);
    const netcfg_addr_t input[] = {v6(BB6)};
    const netcfg_addr_t other[] = {v6(MGMT6)};

    TEST_ASSERT_TRUE(netcfg_mdns_source_is_foreign_own(&src, input, 1, other, 1));
}

TEST_CASE("IPv6 link-local source that is only an address of the other interface: is our own announcement", "[netcfg]")
{
    const netcfg_addr_t src = v6(LL6);
    const netcfg_addr_t input[] = {v6(BB6)};
    const netcfg_addr_t other[] = {v6(MGMT6), v6(LL6)};

    TEST_ASSERT_TRUE(netcfg_mdns_source_is_foreign_own(&src, input, 1, other, 2));
}

TEST_CASE("IPv4-mapped IPv6 source that is an IPv4 address of the other interface: is our own announcement", "[netcfg]")
{
    const netcfg_addr_t src = v6(MAPPED_MGMT);
    const netcfg_addr_t other[] = {v4(10, 0, 10, 5)};

    TEST_ASSERT_TRUE(netcfg_mdns_source_is_foreign_own(&src, NULL, 0, other, 1));
}

TEST_CASE("Source that is an address of the interface it arrived on: is not ignored (normal loopback)", "[netcfg]")
{
    const netcfg_addr_t src = v4(10, 0, 20, 5);
    const netcfg_addr_t input[] = {v4(10, 0, 20, 5)};
    const netcfg_addr_t other[] = {v4(10, 0, 10, 5)};

    TEST_ASSERT_FALSE(netcfg_mdns_source_is_foreign_own(&src, input, 1, other, 1));
}

TEST_CASE("Source that is an address of both interfaces (shared link-local): is not ignored", "[netcfg]")
{
    const netcfg_addr_t src = v6(LL6);
    const netcfg_addr_t input[] = {v6(LL6)};
    const netcfg_addr_t other[] = {v6(LL6)};

    TEST_ASSERT_FALSE(netcfg_mdns_source_is_foreign_own(&src, input, 1, other, 1));
}

TEST_CASE("Source of another host: is not ignored", "[netcfg]")
{
    const netcfg_addr_t src4 = v4(10, 0, 20, 77);
    const netcfg_addr_t src6 = v6(PEER6);
    const netcfg_addr_t other[] = {v4(10, 0, 10, 5), v6(MGMT6)};

    TEST_ASSERT_FALSE(netcfg_mdns_source_is_foreign_own(&src4, NULL, 0, other, 2));
    TEST_ASSERT_FALSE(netcfg_mdns_source_is_foreign_own(&src6, NULL, 0, other, 2));
}

TEST_CASE("Unspecified source while another interface has no address yet: is not ignored", "[netcfg]")
{
    const netcfg_addr_t src4 = v4(0, 0, 0, 0);
    const uint8_t zero[16] = {0};
    const netcfg_addr_t src6 = v6(zero);
    const netcfg_addr_t other[] = {v4(0, 0, 0, 0), v6(zero)};

    TEST_ASSERT_FALSE(netcfg_mdns_source_is_foreign_own(&src4, NULL, 0, other, 2));
    TEST_ASSERT_FALSE(netcfg_mdns_source_is_foreign_own(&src6, NULL, 0, other, 2));
}

TEST_CASE("Same bytes in the other address family: is not ignored", "[netcfg]")
{
    const netcfg_addr_t src = v4(0x20, 0x01, 0x0d, 0xb8);
    const netcfg_addr_t other[] = {v6(MGMT6)};

    TEST_ASSERT_FALSE(netcfg_mdns_source_is_foreign_own(&src, NULL, 0, other, 1));
}

TEST_CASE("No addresses on the other interfaces: nothing is ignored", "[netcfg]")
{
    const netcfg_addr_t src = v4(10, 0, 10, 5);

    TEST_ASSERT_FALSE(netcfg_mdns_source_is_foreign_own(&src, NULL, 0, NULL, 0));
}

#define HOST "esp-otbr-aabbcc"

static netcfg_mdns_class_t class_of(const char *name, const char *target)
{
    return netcfg_mdns_record_class(name, target, HOST);
}

TEST_CASE("On the owner name <hostname>.local in any letter case: the class is hostname", "[netcfg]")
{
    TEST_ASSERT_EQUAL(NETCFG_MDNS_HOSTNAME, class_of("esp-otbr-aabbcc.local", NULL));
    TEST_ASSERT_EQUAL(NETCFG_MDNS_HOSTNAME, class_of("ESP-OTBR-AABBCC.LOCAL", NULL));
    TEST_ASSERT_EQUAL(NETCFG_MDNS_HOSTNAME, netcfg_mdns_record_class("esp-otbr-aabbcc.local", NULL, "Esp-OTBR-AAbbcc"));
}

TEST_CASE("On the owner name _meshcop._udp.local, an instance or a subtype below it: the class is meshcop", "[netcfg]")
{
    TEST_ASSERT_EQUAL(NETCFG_MDNS_MESHCOP, class_of("_meshcop._udp.local", NULL));
    TEST_ASSERT_EQUAL(NETCFG_MDNS_MESHCOP, class_of("my router._meshcop._udp.local", NULL));
    TEST_ASSERT_EQUAL(NETCFG_MDNS_MESHCOP, class_of("_x._sub._meshcop._udp.local", NULL));
    TEST_ASSERT_EQUAL(NETCFG_MDNS_MESHCOP, class_of("My Router._MeshCoP._UDP.local", NULL));
}

TEST_CASE("On the service list pointing to _meshcop._udp.local: the class is meshcop", "[netcfg]")
{
    TEST_ASSERT_EQUAL(NETCFG_MDNS_MESHCOP, class_of("_services._dns-sd._udp.local", "_meshcop._udp.local"));
}

TEST_CASE("On the service list pointing elsewhere or asked as a question: the class is other", "[netcfg]")
{
    TEST_ASSERT_EQUAL(NETCFG_MDNS_OTHER, class_of("_services._dns-sd._udp.local", "_trel._udp.local"));
    TEST_ASSERT_EQUAL(NETCFG_MDNS_OTHER, class_of("_services._dns-sd._udp.local", "x._meshcop._udp.local"));
    TEST_ASSERT_EQUAL(NETCFG_MDNS_OTHER, class_of("_services._dns-sd._udp.local", NULL));
}

TEST_CASE("On another host's name, another service or a reverse-lookup name: the class is other", "[netcfg]")
{
    TEST_ASSERT_EQUAL(NETCFG_MDNS_OTHER, class_of("printer.local", NULL));
    TEST_ASSERT_EQUAL(NETCFG_MDNS_OTHER, class_of("_trel._udp.local", NULL));
    TEST_ASSERT_EQUAL(NETCFG_MDNS_OTHER, class_of("abc._trel._udp.local", NULL));
    TEST_ASSERT_EQUAL(NETCFG_MDNS_OTHER, class_of("_http._tcp.local", "web._http._tcp.local"));
    TEST_ASSERT_EQUAL(NETCFG_MDNS_OTHER, class_of("5.20.0.10.in-addr.arpa", "esp-otbr-aabbcc.local"));
    TEST_ASSERT_EQUAL(NETCFG_MDNS_OTHER, class_of("_unknown._udp.local", NULL));
    TEST_ASSERT_EQUAL(NETCFG_MDNS_OTHER, class_of("", NULL));
}

TEST_CASE("On a name that only ends or starts like a board name: the class is other", "[netcfg]")
{
    TEST_ASSERT_EQUAL(NETCFG_MDNS_OTHER, class_of("xesp-otbr-aabbcc.local", NULL));
    TEST_ASSERT_EQUAL(NETCFG_MDNS_OTHER, class_of("esp-otbr-aabbcc.local.evil.local", NULL));
    TEST_ASSERT_EQUAL(NETCFG_MDNS_OTHER, class_of("sub.esp-otbr-aabbcc.local", NULL));
    TEST_ASSERT_EQUAL(NETCFG_MDNS_OTHER, class_of("esp-otbr-aabbcc", NULL));
    TEST_ASSERT_EQUAL(NETCFG_MDNS_OTHER, class_of("x_meshcop._udp.local", NULL));
}

TEST_CASE("On a NULL or empty hostname: no name is of class hostname", "[netcfg]")
{
    TEST_ASSERT_EQUAL(NETCFG_MDNS_OTHER, netcfg_mdns_record_class("esp-otbr-aabbcc.local", NULL, NULL));
    TEST_ASSERT_EQUAL(NETCFG_MDNS_OTHER, netcfg_mdns_record_class(".local", NULL, ""));
    TEST_ASSERT_EQUAL(NETCFG_MDNS_MESHCOP, netcfg_mdns_record_class("_meshcop._udp.local", NULL, NULL));
}

TEST_CASE("On a hostname record on a VLAN with thread-backbone or thread-mgmt: it is allowed", "[netcfg]")
{
    TEST_ASSERT_TRUE(netcfg_mdns_record_allowed(NETCFG_MDNS_HOSTNAME, NETCFG_ROLE_THREAD_BACKBONE));
    TEST_ASSERT_TRUE(netcfg_mdns_record_allowed(NETCFG_MDNS_HOSTNAME, NETCFG_ROLE_ADMIN | NETCFG_ROLE_THREAD_MGMT));
}

TEST_CASE("On a meshcop record on a VLAN with thread-mgmt: it is allowed", "[netcfg]")
{
    TEST_ASSERT_TRUE(netcfg_mdns_record_allowed(NETCFG_MDNS_MESHCOP, NETCFG_ROLE_THREAD_MGMT));
    TEST_ASSERT_TRUE(netcfg_mdns_record_allowed(NETCFG_MDNS_MESHCOP, NETCFG_ROLE_THREAD_MGMT | NETCFG_ROLE_THREAD_BACKBONE));
}

TEST_CASE("On a meshcop record on a backbone VLAN without thread-mgmt: it is refused", "[netcfg]")
{
    TEST_ASSERT_FALSE(netcfg_mdns_record_allowed(NETCFG_MDNS_MESHCOP, NETCFG_ROLE_THREAD_BACKBONE));
}

TEST_CASE("On another record on a VLAN with thread-backbone: it is allowed", "[netcfg]")
{
    TEST_ASSERT_TRUE(netcfg_mdns_record_allowed(NETCFG_MDNS_OTHER, NETCFG_ROLE_THREAD_BACKBONE));
}

TEST_CASE("On another record on a VLAN without thread-backbone: it is refused", "[netcfg]")
{
    TEST_ASSERT_FALSE(netcfg_mdns_record_allowed(NETCFG_MDNS_OTHER, NETCFG_ROLE_ADMIN | NETCFG_ROLE_THREAD_MGMT));
}

TEST_CASE("On roles with thread-backbone and thread-mgmt: a sent packet passes through", "[netcfg]")
{
    TEST_ASSERT_TRUE(netcfg_mdns_tx_passthrough(NETCFG_ROLES_ALL));
    TEST_ASSERT_TRUE(netcfg_mdns_tx_passthrough(NETCFG_ROLE_THREAD_BACKBONE | NETCFG_ROLE_THREAD_MGMT));
}

TEST_CASE("On any other roles: a sent packet does not pass through", "[netcfg]")
{
    TEST_ASSERT_FALSE(netcfg_mdns_tx_passthrough(NETCFG_ROLE_THREAD_BACKBONE));
    TEST_ASSERT_FALSE(netcfg_mdns_tx_passthrough(NETCFG_ROLE_THREAD_MGMT | NETCFG_ROLE_ADMIN));
    TEST_ASSERT_FALSE(netcfg_mdns_tx_passthrough(NETCFG_ROLE_ADMIN));
}

TEST_CASE("On an unparsed packet on a VLAN with thread-backbone: it is sent", "[netcfg]")
{
    TEST_ASSERT_TRUE(netcfg_mdns_tx_send_unparsed(NETCFG_ROLE_THREAD_BACKBONE));
    TEST_ASSERT_TRUE(netcfg_mdns_tx_send_unparsed(NETCFG_ROLE_ADMIN | NETCFG_ROLE_THREAD_BACKBONE));
}

TEST_CASE("On an unparsed packet on a VLAN without thread-backbone: it is not sent", "[netcfg]")
{
    TEST_ASSERT_FALSE(netcfg_mdns_tx_send_unparsed(NETCFG_ROLE_ADMIN | NETCFG_ROLE_THREAD_MGMT));
    TEST_ASSERT_FALSE(netcfg_mdns_tx_send_unparsed(0));
}

// A DNS header with these counts and nothing after it.
static bool says_something(uint16_t questions, uint16_t answers, uint16_t authority, uint16_t additional)
{
    const uint8_t header[12] = {0, 0, 0x84, 0, 0, (uint8_t)questions, 0, (uint8_t)answers, 0, (uint8_t)authority,
                                0, (uint8_t)additional
                               };

    return netcfg_mdns_tx_says_something(header, sizeof(header));
}

TEST_CASE("On a re-written packet with a question, an answer or an authority record: it says something", "[netcfg]")
{
    TEST_ASSERT_TRUE(says_something(1, 0, 0, 0));
    TEST_ASSERT_TRUE(says_something(0, 1, 0, 2));
    TEST_ASSERT_TRUE(says_something(0, 0, 1, 0));
}

TEST_CASE("On a re-written packet with additional records only: it says nothing", "[netcfg]")
{
    TEST_ASSERT_FALSE(says_something(0, 0, 0, 2));
    TEST_ASSERT_FALSE(says_something(0, 0, 0, 0));
}

TEST_CASE("On a re-written packet with a count above 255: it says something", "[netcfg]")
{
    const uint8_t header[12] = {0, 0, 0x84, 0, 0, 0, 1, 0, 0, 0, 0, 0}; // 256 answers

    TEST_ASSERT_TRUE(netcfg_mdns_tx_says_something(header, sizeof(header)));
}

TEST_CASE("On a packet shorter than a DNS header: it says nothing", "[netcfg]")
{
    const uint8_t header[11] = {0, 0, 0x84, 0, 0, 1, 0, 1, 0, 1, 0};

    TEST_ASSERT_FALSE(netcfg_mdns_tx_says_something(header, sizeof(header)));
}

// The record is on a board with these addresses: the input VLAN has BB6, LL6 and 10.0.20.5, the other one MGMT6, LL6 and
// 10.0.10.5.
static bool other_vlan_record(const char *name, uint16_t type, const uint8_t *addr, size_t addr_len, const char *hostname)
{
    const netcfg_addr_t input[] = {v4(10, 0, 20, 5), v6(BB6), v6(LL6)};
    const netcfg_addr_t other[] = {v4(10, 0, 10, 5), v6(MGMT6), v6(LL6)};

    return netcfg_mdns_is_other_vlan_record(name, type, addr, addr_len, hostname, input, 3, other, 3);
}

static const uint8_t MGMT4[4] = {10, 0, 10, 5};

TEST_CASE("On an A or AAAA of the hostname with an address of the other VLAN only: it is an other-VLAN record", "[netcfg]")
{
    TEST_ASSERT_TRUE(other_vlan_record("esp-otbr-aabbcc.local", NETCFG_DNS_TYPE_A, MGMT4, 4, HOST));
    TEST_ASSERT_TRUE(other_vlan_record("esp-otbr-aabbcc.local", NETCFG_DNS_TYPE_AAAA, MGMT6, 16, HOST));
    TEST_ASSERT_TRUE(other_vlan_record("esp-otbr-aabbcc.local", NETCFG_DNS_TYPE_A, MGMT4, 4, "ESP-OTBR-AABBCC"));
}

TEST_CASE("On a reflected name probe (AAAA in a query's authority section) with the other VLAN's address: it is an "
          "other-VLAN record, section and query bit are no input", "[netcfg]")
{
    TEST_ASSERT_TRUE(other_vlan_record("esp-otbr-aabbcc.local", NETCFG_DNS_TYPE_AAAA, MGMT6, 16, HOST));
}

TEST_CASE("On the hostname with a link-local address both VLANs have: it is not an other-VLAN record", "[netcfg]")
{
    TEST_ASSERT_FALSE(other_vlan_record("esp-otbr-aabbcc.local", NETCFG_DNS_TYPE_AAAA, LL6, 16, HOST));
}

TEST_CASE("On the hostname with a foreign address: it is not an other-VLAN record", "[netcfg]")
{
    const uint8_t peer4[4] = {10, 0, 10, 77};

    TEST_ASSERT_FALSE(other_vlan_record("esp-otbr-aabbcc.local", NETCFG_DNS_TYPE_A, peer4, 4, HOST));
    TEST_ASSERT_FALSE(other_vlan_record("esp-otbr-aabbcc.local", NETCFG_DNS_TYPE_AAAA, PEER6, 16, HOST));
}

TEST_CASE("On another name with an address of the other VLAN: it is not an other-VLAN record", "[netcfg]")
{
    TEST_ASSERT_FALSE(other_vlan_record("printer.local", NETCFG_DNS_TYPE_A, MGMT4, 4, HOST));
    TEST_ASSERT_FALSE(other_vlan_record("xesp-otbr-aabbcc.local", NETCFG_DNS_TYPE_AAAA, MGMT6, 16, HOST));
}

TEST_CASE("On a record of another type or without a whole address: it is not an other-VLAN record", "[netcfg]")
{
    TEST_ASSERT_FALSE(other_vlan_record("esp-otbr-aabbcc.local", NETCFG_DNS_TYPE_NSEC, MGMT6, 16, HOST));
    TEST_ASSERT_FALSE(other_vlan_record("esp-otbr-aabbcc.local", NETCFG_DNS_TYPE_SRV, NULL, 0, HOST));
    TEST_ASSERT_FALSE(other_vlan_record("esp-otbr-aabbcc.local", NETCFG_DNS_TYPE_A, NULL, 0, HOST));
    TEST_ASSERT_FALSE(other_vlan_record("esp-otbr-aabbcc.local", NETCFG_DNS_TYPE_A, MGMT6, 16, HOST));
    TEST_ASSERT_FALSE(other_vlan_record("esp-otbr-aabbcc.local", NETCFG_DNS_TYPE_AAAA, MGMT4, 4, HOST));
}

TEST_CASE("On a NULL or empty hostname: nothing is an other-VLAN record", "[netcfg]")
{
    TEST_ASSERT_FALSE(other_vlan_record("esp-otbr-aabbcc.local", NETCFG_DNS_TYPE_A, MGMT4, 4, NULL));
    TEST_ASSERT_FALSE(other_vlan_record(".local", NETCFG_DNS_TYPE_A, MGMT4, 4, ""));
}
