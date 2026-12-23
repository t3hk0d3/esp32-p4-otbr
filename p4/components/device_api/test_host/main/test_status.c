#include <stdio.h>
#include <string.h>
#include "unity.h"
#include "unity_test_runner.h"
#include "br_core_mode.h"
#include "device_api_priv.h"
#include "routing_types.h"

static device_api_status_t sample(void)
{
    device_api_status_t s = {
        .mode = 1,
        .app_version = "0.1.0",
        .app_slot = 1,
        .rcp_installed_known = true,
        .rcp_installed = "1.2.3",
        .rcp_compatible = true,
        .rcp_compatible_known = true,
        .jumper_present = true,
        .jumper_enabled = true,
        .base_expected = "b1",
        .base_installed = "b0",
        .ipv4 = "192.168.1.5",
        .pd_state = 2,
        .pd_prefix = "fd00:1::/64",
        .sniffer_active = false,
        .sniffer_channel = 15,
        .sniffer_frames = 7,
        .sniffer_drops = 1,
        .sniffer_elapsed_s = 3,
        .sniffer_duration_s = 600,
        .fault_reason = "",
        .storage_ok = true,
        .otbr_channel = "builtin-c6",
    };
    strcpy(s.ipv6[0], "fe80::1");
    strcpy(s.ipv6[1], "fd00::2");
    s.ipv6_count = 2;
    return s;
}

static char body[2048];

static void render(const device_api_status_t *s)
{
    TEST_ASSERT_GREATER_THAN(0, device_api_status_json(body, sizeof(body), s));
}

TEST_CASE("On any mode: the mode name is written", "[device_api]")
{
    const char *names[] = {"STARTING", "BR_RUNNING", "SNIFFER", "RADIO_FAULT", "NO_RADIO"};

    for (int m = 0; m < 5; m++) {
        device_api_status_t s = sample();
        s.mode = m;
        render(&s);
        char want[48];
        snprintf(want, sizeof(want), "\"mode\":\"%s\"", names[m]);
        TEST_ASSERT_NOT_NULL(strstr(body, want));
    }
}

TEST_CASE("On a healthy status: versions and the slot are written", "[device_api]")
{
    device_api_status_t s = sample();

    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"app\":{\"version\":\"0.1.0\",\"slot\":1}"));
}

TEST_CASE("On an installed RCP: rcp has installed and compatible only", "[device_api]")
{
    device_api_status_t s = sample();

    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"rcp\":{\"installed\":\"1.2.3\",\"compatible\":true}"));
    TEST_ASSERT_NULL(strstr(body, "outdated"));
    TEST_ASSERT_NULL(strstr(body, "resync"));
}

TEST_CASE("On no valid RCP firmware: rcp.installed is an empty string", "[device_api]")
{
    device_api_status_t s = sample();

    s.rcp_installed = "";
    s.rcp_compatible = false;
    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"rcp\":{\"installed\":\"\",\"compatible\":false}"));
}

TEST_CASE("On a C6 that OpenThread never judged this boot: rcp.compatible is null", "[device_api]")
{
    device_api_status_t s = sample();

    s.rcp_compatible = false;
    s.rcp_compatible_known = false;
    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"rcp\":{\"installed\":\"1.2.3\",\"compatible\":null}"));
}

TEST_CASE("On a failed probe: rcp.installed is null", "[device_api]")
{
    device_api_status_t s = sample();

    s.rcp_installed_known = false;
    s.rcp_installed = "";
    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"rcp\":{\"installed\":null,"));
}

TEST_CASE("On the jumper: presence and the base versions are written", "[device_api]")
{
    device_api_status_t s = sample();

    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"jumper\":{\"present\":true,\"enabled\":true,\"restart_required\":false,\"base_expected\":\"b1\",\"base_installed\":\"b0\",\"recovery_failed\":false}"));
}

TEST_CASE("On Ethernet addresses: the IPv4 address and the IPv6 list are written", "[device_api]")
{
    device_api_status_t s = sample();

    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"eth\":{\"ipv4\":\"192.168.1.5\",\"ipv6\":[\"fe80::1\",\"fd00::2\"]}"));
}

TEST_CASE("On no Ethernet address: ipv4 is null and ipv6 an empty list", "[device_api]")
{
    device_api_status_t s = sample();

    s.ipv4 = "";
    s.ipv6_count = 0;
    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"eth\":{\"ipv4\":null,\"ipv6\":[]}"));
}

TEST_CASE("On a PD state and prefix: the state name and the prefix are written", "[device_api]")
{
    device_api_status_t s = sample();

    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"pd\":{\"state\":\"running\",\"prefix\":\"fd00:1::/64\"}"));
    s.pd_state = -1;
    s.pd_prefix = "";
    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"pd\":{\"state\":\"uninitialized\",\"prefix\":null}"));
    s.pd_state = 0;
    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"state\":\"disabled\""));
}

TEST_CASE("On a PD state that could not be read (OpenThread lock busy): pd.state and pd.prefix are null", "[device_api]")
{
    device_api_status_t s = sample();

    s.pd_state = DEVICE_API_PD_STATE_UNKNOWN;
    s.pd_prefix = "";
    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"pd\":{\"state\":null,\"prefix\":null}"));
}

TEST_CASE("On sniffer stats: every field of the stats is written", "[device_api]")
{
    device_api_status_t s = sample();

    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"sniffer\":{\"active\":false,\"ended_by_fault\":false,\"channel\":15,\"frames\":7,"
                                "\"drops\":1,\"elapsed_s\":3,\"duration_s\":600}"));
}

TEST_CASE("On RADIO_FAULT: fault_reason carries the reason", "[device_api]")
{
    device_api_status_t s = sample();

    s.mode = 3;
    s.fault_reason = "no rcp firmware";
    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"fault_reason\":\"no rcp firmware\""));
    s.fault_reason = "rcp incompatible";
    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"fault_reason\":\"rcp incompatible\""));
}

TEST_CASE("On a healthy storage: storage_ok is true", "[device_api]")
{
    device_api_status_t s = sample();

    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"storage_ok\":true"));
}

TEST_CASE("On a degraded boot (NVS did not initialise): storage_ok is false", "[device_api]")
{
    device_api_status_t s = sample();

    s.storage_ok = false;
    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"storage_ok\":false"));
}

TEST_CASE("On no fault: fault_reason is null", "[device_api]")
{
    device_api_status_t s = sample();

    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"fault_reason\":null"));
}

TEST_CASE("On a buffer too small for the body: returns -1", "[device_api]")
{
    device_api_status_t s = sample();
    char small[64];

    TEST_ASSERT_EQUAL(-1, device_api_status_json(small, sizeof(small), &s));
}

TEST_CASE("On a failed ROM recovery: jumper.recovery_failed is true", "[device_api]")
{
    device_api_status_t s = sample();

    s.jumper_recovery_failed = true;
    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"recovery_failed\":true"));
}

TEST_CASE("On a build without TREL: trel is null", "[device_api]")
{
    device_api_status_t s = sample();

    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"trel\":null,\"otbr_channel\":\"builtin-c6\",\"zigbee_channel\""));
}

TEST_CASE("On a board in NO_RADIO: mode NO_RADIO, otbr_channel as stored, right after trel", "[device_api]")
{
    device_api_status_t s = sample();

    s.mode = BR_MODE_NO_RADIO;
    s.otbr_channel = "usb-10c4-ea60-0001";
    s.fault_reason = "radio unplugged (usb-10c4-ea60-0001)";
    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"mode\":\"NO_RADIO\""));
    TEST_ASSERT_NOT_NULL(strstr(body, "\"trel\":null,\"otbr_channel\":\"usb-10c4-ea60-0001\","));
    TEST_ASSERT_NOT_NULL(strstr(body, "\"fault_reason\":\"radio unplugged (usb-10c4-ea60-0001)\""));
}

TEST_CASE("On no channel stored in otbr: otbr_channel is null", "[device_api]")
{
    device_api_status_t s = sample();

    s.mode = BR_MODE_NO_RADIO;
    s.otbr_channel = "";
    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"otbr_channel\":null,"));
    s.otbr_channel = NULL;
    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"otbr_channel\":null,"));
}

TEST_CASE("On TREL whose state could not be read: enabled is written, the rest is null", "[device_api]")
{
    device_api_status_t s = sample();

    s.trel.built = true;
    s.trel.enabled = true;
    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"trel\":{\"enabled\":true,\"active\":null,\"peers\":null,\"peers_other\":null,"
                                "\"tx_packets\":null,\"tx_failures\":null,\"rx_packets\":null,\"peer_list\":[]}"));
}

/* Two peers: a neighbour of this network (both radios) and a peer of another network (no preference). */
static device_api_status_t trel_two_networks(void)
{
    device_api_status_t s = sample();

    s.trel = (device_api_trel_t) {
        .built = true, .enabled = true, .state_valid = true, .active = true, .peers = 1, .peers_other = 1,
        .tx_packets = 5000000000ULL, .tx_failures = 1, .rx_packets = 17, .peer_count = 2,
    };
    s.trel.peer_list[0] = (device_api_trel_peer_t) {
        .same_network = true, .neighbor = true, .pref_154 = 230, .pref_trel = 55,
    };
    strcpy(s.trel.peer_list[0].ext_address, "1a2b3c4d5e6f7081");
    strcpy(s.trel.peer_list[0].ext_pan_id, "adf0d025c4b51f00");
    strcpy(s.trel.peer_list[0].address, "[fe80::1]:12390");
    s.trel.peer_list[1] = (device_api_trel_peer_t) {
        .pref_154 = DEVICE_API_TREL_PREF_NONE, .pref_trel = DEVICE_API_TREL_PREF_NONE,
    };
    strcpy(s.trel.peer_list[1].ext_address, "9f8e7d6c5b4a3921");
    strcpy(s.trel.peer_list[1].ext_pan_id, "5965b57e30c0def4");
    strcpy(s.trel.peer_list[1].address, "[fe80::2]:12390");
    return s;
}

TEST_CASE("On TREL peers of both networks: state, counters and both peer counts are written", "[device_api]")
{
    device_api_status_t s = trel_two_networks();

    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"trel\":{\"enabled\":true,\"active\":true,\"peers\":1,\"peers_other\":1,"
                                "\"tx_packets\":5000000000,\"tx_failures\":1,\"rx_packets\":17,\"peer_list\":["));
}

TEST_CASE("On TREL peers of both networks: each entry has ext_pan_id, same_network and preference", "[device_api]")
{
    device_api_status_t s = trel_two_networks();

    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"peer_list\":[{\"ext_address\":\"1a2b3c4d5e6f7081\",\"ext_pan_id\":\"adf0d025c4b51f00\","
                                "\"same_network\":true,\"preference\":{\"ieee802154\":230,\"trel\":55},"
                                "\"address\":\"[fe80::1]:12390\"},"));
}

TEST_CASE("On a TREL peer that is not a neighbour: preference is null", "[device_api]")
{
    device_api_status_t s = trel_two_networks();

    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "{\"ext_address\":\"9f8e7d6c5b4a3921\",\"ext_pan_id\":\"5965b57e30c0def4\","
                                "\"same_network\":false,\"preference\":null,\"address\":\"[fe80::2]:12390\"}]}"));
}

TEST_CASE("On a TREL neighbour that never used 15.4: preference.ieee802154 is null", "[device_api]")
{
    device_api_status_t s = trel_two_networks();

    s.trel.peer_list[0].pref_154 = DEVICE_API_TREL_PREF_NONE;
    s.trel.peer_list[0].pref_trel = 255;
    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"preference\":{\"ieee802154\":null,\"trel\":255}"));
}

TEST_CASE("On TREL switched off: enabled false, active false", "[device_api]")
{
    device_api_status_t s = sample();

    s.trel = (device_api_trel_t) {
        .built = true, .enabled = false, .state_valid = true, .active = false,
    };
    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"trel\":{\"enabled\":false,\"active\":false,\"peers\":0,"));
}

TEST_CASE("On a full status (8 TREL peers, 6 IPv6 addresses, BGP routing): fits the 3072-byte handler buffer", "[device_api]")
{
    device_api_status_t s = sample();
    char full[3072];

    for (size_t i = 0; i < DEVICE_API_MAX_IPV6; i++) {
        strcpy(s.ipv6[i], "2001:db8:1234:5678:9abc:def0:1234:5678");
    }
    s.ipv6_count = DEVICE_API_MAX_IPV6;
    s.routing_started = true;
    s.routing_method = ROUTING_METHOD_BGP;
    s.routing_omr_mode = ROUTING_OMR_CUSTOM;
    s.otbr_channel = "usb-ffff-ffff-0123456789abcdef0123456789abcdef0"; // 47 characters, the longest id
    s.routing_announced_count = UINT8_MAX;
    s.routing_peers_established = UINT8_MAX;
    s.routing_peers_configured = UINT8_MAX;
    s.trel = (device_api_trel_t) {
        .built = true, .enabled = true, .state_valid = true, .active = true, .peers = UINT16_MAX,
        .peers_other = UINT16_MAX, .peer_count = 8,
        .tx_packets = UINT64_MAX, .tx_failures = UINT64_MAX, .rx_packets = UINT64_MAX,
    };
    for (size_t i = 0; i < DEVICE_API_TREL_PEERS_MAX; i++) {
        s.trel.peer_list[i] = (device_api_trel_peer_t) {
            .same_network = false, .neighbor = true, .pref_154 = 255, .pref_trel = 255,
        };
        strcpy(s.trel.peer_list[i].ext_address, "1a2b3c4d5e6f7081");
        strcpy(s.trel.peer_list[i].ext_pan_id, "5965b57e30c0def4");
        strcpy(s.trel.peer_list[i].address, "[2001:db8:1234:5678:9abc:def0:1234:5678]:12390");
    }
    TEST_ASSERT_GREATER_THAN(0, device_api_status_json(full, sizeof(full), &s)); // 2505 bytes on 2026-11-03
}

TEST_CASE("routing bgp: renders method, counts and peers", "[routing]")
{
    device_api_status_t s = sample();

    s.routing_started = true;
    s.routing_method = ROUTING_METHOD_BGP;
    s.routing_omr_mode = ROUTING_OMR_CUSTOM;
    s.routing_announced_count = 2;
    s.routing_peers_established = 1;
    s.routing_peers_configured = 2;
    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"routing\":{\"method\":\"bgp\",\"omr_mode\":\"custom\",\"announced_count\":2,"
                                "\"peers_established\":1,\"peers_configured\":2}"));
}

TEST_CASE("routing ripng: peer fields are null", "[routing]")
{
    device_api_status_t s = sample();

    s.routing_started = true;
    s.routing_method = ROUTING_METHOD_RIPNG;
    s.routing_omr_mode = ROUTING_OMR_AUTO;
    s.routing_announced_count = 1;
    s.routing_peers_established = 1; // a stale figure: not written outside bgp
    s.routing_peers_configured = 2;
    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"routing\":{\"method\":\"ripng\",\"omr_mode\":\"auto\",\"announced_count\":1,"
                                "\"peers_established\":null,\"peers_configured\":null}"));
}

TEST_CASE("routing not started: routing is null", "[routing]")
{
    device_api_status_t s = sample();

    s.routing_started = false;
    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"routing\":null"));
    TEST_ASSERT_NOT_NULL(strstr(body, "\"pd\":{\"state\":\"running\",\"prefix\":\"fd00:1::/64\"}"));
}

TEST_CASE("On a channel running ziggurat: zigbee_channel is its id", "[device_api]")
{
    device_api_status_t s = sample();

    s.zigbee_channel = "usb-303a:1001";
    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"zigbee_channel\":\"usb-303a:1001\""));
}

TEST_CASE("On no channel running ziggurat: zigbee_channel is null", "[device_api]")
{
    device_api_status_t s = sample();

    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"zigbee_channel\":null"));
    s.zigbee_channel = "";
    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"zigbee_channel\":null"));
}

TEST_CASE("On a wrong radio chip found: radio_chip names this build's chip and radio_wrong_chip the one found", "[device_api]")
{
    device_api_status_t s = sample();

    s.radio_chip = "esp32c6";
    s.radio_wrong_chip = "esp32c5";
    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"radio_chip\":\"esp32c6\""));
    TEST_ASSERT_NOT_NULL(strstr(body, "\"radio_wrong_chip\":\"esp32c5\""));
}

TEST_CASE("On no wrong radio chip: radio_chip is written and radio_wrong_chip is absent", "[device_api]")
{
    device_api_status_t s = sample();

    s.radio_chip = "esp32c6";
    s.radio_wrong_chip = "";
    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"radio_chip\":\"esp32c6\""));
    TEST_ASSERT_NULL(strstr(body, "radio_wrong_chip"));
    s.radio_wrong_chip = NULL;
    render(&s);
    TEST_ASSERT_NULL(strstr(body, "radio_wrong_chip"));
}

TEST_CASE("On the jumper setting changed since boot: enabled is the stored value, restart_required true", "[device_api]")
{
    device_api_status_t s = sample();

    s.jumper_enabled = false;
    s.jumper_restart_required = true;
    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"jumper\":{\"present\":true,\"enabled\":false,\"restart_required\":true,"));
}

/* ---- thread ---- */

static device_api_thread_status_t thread_sample(void)
{
    device_api_thread_status_t t = {
        .present = true,
        .valid = true,
        .has_dataset = true,
        .role = 3,
        .network_name = "ha-thread-bbc1",
        .channel = 15,
        .pan_id = 0xbbc1,
        .ext_pan_id = {0x59, 0x65, 0xb5, 0x7e, 0x30, 0xc0, 0xde, 0xf4},
    };
    return t;
}

TEST_CASE("On a mode other than BR_RUNNING: thread is null", "[device_api]")
{
    for (int m = 0; m < 5; m++) {
        if (m == BR_MODE_BR_RUNNING) {
            continue;
        }
        device_api_status_t s = sample();
        s.mode = m;
        s.thread = thread_sample();
        s.thread.present = false; /* the handler sets present from the mode */
        render(&s);
        TEST_ASSERT_NOT_NULL(strstr(body, "\"thread\":null"));
    }
}

TEST_CASE("On BR_RUNNING with OpenThread's state read: thread has the five fields", "[device_api]")
{
    device_api_status_t s = sample();

    s.thread = thread_sample();
    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"thread\":{\"role\":\"router\",\"network_name\":\"ha-thread-bbc1\",\"channel\":15,"
                                      "\"pan_id\":\"0xbbc1\",\"ext_pan_id\":\"5965b57e30c0def4\"}"));
}

TEST_CASE("On BR_RUNNING with OpenThread's state read: pan_id keeps 4 lowercase hex digits", "[device_api]")
{
    device_api_status_t s = sample();

    s.thread = thread_sample();
    s.thread.pan_id = 0x00ab;
    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"pan_id\":\"0x00ab\""));
}

TEST_CASE("On BR_RUNNING with OpenThread's state read: ext_pan_id has 16 lowercase hex digits", "[device_api]")
{
    device_api_status_t s = sample();

    s.thread = thread_sample();
    memcpy(s.thread.ext_pan_id, (uint8_t[]){0x00, 0x0a, 0xff, 0x01, 0xab, 0xcd, 0x00, 0x10}, 8);
    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"ext_pan_id\":\"000aff01abcd0010\""));
}

TEST_CASE("On BR_RUNNING with OpenThread's state read: no partial key", "[device_api]")
{
    device_api_status_t s = sample();

    s.thread = thread_sample();
    render(&s);
    TEST_ASSERT_NULL(strstr(body, "partial"));
}

TEST_CASE("On BR_RUNNING with OpenThread's lock not free in time: the five fields are null", "[device_api]")
{
    device_api_status_t s = sample();

    s.thread = thread_sample();
    s.thread.valid = false;
    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"thread\":{\"role\":null,\"network_name\":null,\"channel\":null,"
                                      "\"pan_id\":null,\"ext_pan_id\":null,"));
}

TEST_CASE("On BR_RUNNING with OpenThread's lock not free in time: partial is true", "[device_api]")
{
    device_api_status_t s = sample();

    s.thread = thread_sample();
    s.thread.valid = false;
    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"ext_pan_id\":null,\"partial\":true}"));
}

TEST_CASE("On BR_RUNNING with OpenThread's state read but no dataset: role, and the other four fields null", "[device_api]")
{
    device_api_status_t s = sample();

    s.thread = thread_sample();
    s.thread.role = 1; /* detached */
    s.thread.has_dataset = false;
    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"thread\":{\"role\":\"detached\",\"network_name\":null,\"channel\":null,"
                                      "\"pan_id\":null,\"ext_pan_id\":null}"));
}

TEST_CASE("On BR_RUNNING with OpenThread's state read but no dataset: no partial key", "[device_api]")
{
    device_api_status_t s = sample();

    s.thread = thread_sample();
    s.thread.has_dataset = false;
    render(&s);
    TEST_ASSERT_NULL(strstr(body, "partial"));
}

TEST_CASE("On a network name with a quote, a backslash or a control byte: it is escaped", "[device_api]")
{
    device_api_status_t s = sample();

    s.thread = thread_sample();
    strcpy(s.thread.network_name, "a\"b\\c\x01");
    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"network_name\":\"a\\\"b\\\\c\\u0001\""));
}

TEST_CASE("On a network name of 16 bytes: all 16 bytes are written", "[device_api]")
{
    device_api_status_t s = sample();

    s.thread = thread_sample();
    strcpy(s.thread.network_name, "0123456789abcdef");
    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"network_name\":\"0123456789abcdef\""));
}

TEST_CASE("On the widest status (widest thread object plus the widest existing case): the body fits STATUS_BODY_MAX", "[device_api]")
{
    device_api_status_t s = sample();
    char full[STATUS_BODY_MAX];

    for (size_t i = 0; i < DEVICE_API_MAX_IPV6; i++) {
        strcpy(s.ipv6[i], "2001:db8:1234:5678:9abc:def0:1234:5678");
    }
    s.ipv6_count = DEVICE_API_MAX_IPV6;
    s.routing_started = true;
    s.routing_method = ROUTING_METHOD_BGP;
    s.routing_omr_mode = ROUTING_OMR_CUSTOM;
    s.otbr_channel = "usb-ffff-ffff-0123456789abcdef0123456789abcdef0";
    s.radio_chip = "esp32c6";
    s.radio_wrong_chip = "esp32c5";
    s.routing_announced_count = UINT8_MAX;
    s.routing_peers_established = UINT8_MAX;
    s.routing_peers_configured = UINT8_MAX;
    s.trel = (device_api_trel_t) {
        .built = true, .enabled = true, .state_valid = true, .active = true, .peers = UINT16_MAX,
        .peers_other = UINT16_MAX, .peer_count = 8,
        .tx_packets = UINT64_MAX, .tx_failures = UINT64_MAX, .rx_packets = UINT64_MAX,
    };
    for (size_t i = 0; i < DEVICE_API_TREL_PEERS_MAX; i++) {
        s.trel.peer_list[i] = (device_api_trel_peer_t) {
            .same_network = false, .neighbor = true, .pref_154 = 255, .pref_trel = 255,
        };
        strcpy(s.trel.peer_list[i].ext_address, "1a2b3c4d5e6f7081");
        strcpy(s.trel.peer_list[i].ext_pan_id, "5965b57e30c0def4");
        strcpy(s.trel.peer_list[i].address, "[2001:db8:1234:5678:9abc:def0:1234:5678]:12390");
    }
    s.thread = thread_sample();
    s.thread.role = 4;
    strcpy(s.thread.network_name, "\x01\x01\x01\x01\x01\x01\x01\x01\x01\x01\x01\x01\x01\x01\x01\x01"); /* each byte escapes to 6 */
    s.thread.channel = 26;
    s.thread.pan_id = 0xffff;
    memset(s.thread.ext_pan_id, 0xff, 8);
    s.uptime_s = UINT32_MAX;
    TEST_ASSERT_GREATER_THAN(0, device_api_status_json(full, sizeof(full), &s));
}

TEST_CASE("On disabled, detached, child, router, leader: the role name", "[device_api]")
{
    const char *names[] = {"disabled", "detached", "child", "router", "leader"};

    for (int r = 0; r < 5; r++) {
        TEST_ASSERT_EQUAL_STRING(names[r], device_api_role_name(r));
    }
}

TEST_CASE("On a role value outside the five: the role name is NULL", "[device_api]")
{
    TEST_ASSERT_NULL(device_api_role_name(-1));
    TEST_ASSERT_NULL(device_api_role_name(5));
}

TEST_CASE("On an unknown role: role is null in the body", "[device_api]")
{
    device_api_status_t s = sample();

    s.thread = thread_sample();
    s.thread.role = 9;
    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"thread\":{\"role\":null,\"network_name\":\"ha-thread-bbc1\""));
}

/* ---- uptime_s ---- */

TEST_CASE("On any mode: uptime_s is written as an unsigned integer", "[device_api]")
{
    for (int m = 0; m < 5; m++) {
        device_api_status_t s = sample();
        s.mode = m;
        s.uptime_s = 3661;
        render(&s);
        TEST_ASSERT_NOT_NULL(strstr(body, ",\"uptime_s\":3661}"));
    }
}

TEST_CASE("On uptime_s 0: uptime_s is 0", "[device_api]")
{
    device_api_status_t s = sample();

    s.uptime_s = 0;
    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, ",\"uptime_s\":0}"));
}

TEST_CASE("On the largest uptime_s: all digits are written", "[device_api]")
{
    device_api_status_t s = sample();

    s.uptime_s = UINT32_MAX;
    render(&s);
    TEST_ASSERT_NOT_NULL(strstr(body, ",\"uptime_s\":4294967295}"));
}
