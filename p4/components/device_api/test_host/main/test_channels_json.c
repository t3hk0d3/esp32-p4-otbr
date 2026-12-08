#include <stdio.h>
#include <string.h>
#include "unity.h"
#include "unity_test_runner.h"
#include "cJSON.h"
#include "br_core_mode.h"
#include "channels_json.h"
#include "device_api_priv.h"
#include "rcp_sync.h"

static char body[DEVICE_API_CHANNELS_BODY_MAX];

// off, otbr and rcp-proxy: what a build without Zigbee registers.
#define MODES_BUILT_IN (RADIO_MUX_MODE_BIT(RADIO_MUX_MODE_OFF) | RADIO_MUX_MODE_BIT(RADIO_MUX_MODE_OTBR) | \
                        RADIO_MUX_MODE_BIT(RADIO_MUX_MODE_RCP_PROXY))

/* The C6 in otbr, running, with a probed firmware record. */
static radio_mux_chan_info_t c6_chan(void)
{
    radio_mux_chan_info_t c = {
        .kind = RADIO_MUX_KIND_BUILTIN,
        .present = true,
        .supported = true,
        .mode = RADIO_MUX_MODE_OTBR,
        .stored_mode = RADIO_MUX_MODE_OTBR,
        .state = RADIO_MUX_STATE_RUNNING,
        .line = {.baud = 460800, .flow_control = false},
        .caps = {.firmware_update = true, .hw_reset = true, .flow_control = false},
        .firmware = {.rec = {.type = RADIO_MUX_FW_SPINEL, .baud = 0}, .source = RADIO_MUX_FW_SRC_PASSIVE, .at = 1762430000},
        .counters = {.frames_in = 10, .frames_out = 9, .bytes_in = 1000, .bytes_out = 900, .drops = 1, .resets = 2, .rx_errors = 3, .uart_errors = 4},
        .chan_state = RADIO_MUX_CS_READY,
        .open = true,
    };

    strcpy(c.id, "builtin-c6");
    strcpy(c.mode_state, "running");
    strcpy(c.label, "ESP32-C6 (built-in)");
    strcpy(c.firmware.rec.version, "1.4.0");
    strcpy(c.firmware.rec.chip, "esp32c6");
    radio_mux_proxy_defaults(&c.proxy);
    return c;
}

/* A plugged-in dongle in rcp-proxy with a connected peer (as device_api fills it from rcp_proxy). */
static radio_mux_chan_info_t usb_chan(void)
{
    radio_mux_chan_info_t c = {
        .kind = RADIO_MUX_KIND_USB,
        .present = true,
        .supported = true,
        .mode = RADIO_MUX_MODE_RCP_PROXY,
        .stored_mode = RADIO_MUX_MODE_RCP_PROXY,
        .state = RADIO_MUX_STATE_RUNNING,
        .line = {.baud = 115200, .flow_control = true},
        .usb = {.vid = 0x10c4, .pid = 0xea60, .driver = RADIO_MUX_DRV_CP210X},
        .caps = {.firmware_update = false, .hw_reset = false, .flow_control = true},
        .proxy_state = "connected",
        .firmware = {.rec = {.type = RADIO_MUX_FW_ZNP, .baud = 115200}, .source = RADIO_MUX_FW_SRC_PROBE, .at = 0},
        .chan_state = RADIO_MUX_CS_READY,
        .open = true,
    };

    strcpy(c.id, "usb-10c4-ea60-abc123");
    strcpy(c.mode_state, "connected");
    strcpy(c.label, "Sonoff Zigbee 3.0 USB Dongle Plus");
    strcpy(c.usb.serial, "abc123");
    strcpy(c.firmware.rec.version, "20240710");
    radio_mux_proxy_defaults(&c.proxy);
    c.proxy.dir = RADIO_MUX_PROXY_CONNECT;
    c.proxy.adapter = RADIO_MUX_PROXY_UDP;
    c.proxy.port = 9999;
    strcpy(c.proxy.host, "host.local");
    c.proxy.framing = RADIO_MUX_PROXY_RAW;
    strcpy(c.proxy_peer, "192.168.1.20:9999");
    return c;
}

static int render_one(const radio_mux_chan_info_t *c)
{
    static radio_mux_snapshot_t s;

    memset(&s, 0, sizeof(s));
    s.available_modes = MODES_BUILT_IN;
    s.n = 1;
    s.chans[0] = *c;
    return device_api_channels_json(body, sizeof(body), &s);
}

/* ---- the orchestrator's view: channel_state, channel_reason, mode_state, mode_reason, modes ---- */

// The four fields of the one channel rendered into `body` (after its counters).
static const char *orchestrator_fields(void)
{
    const char *at = strstr(body, "\"channel_state\":");

    TEST_ASSERT_NOT_NULL(at);
    return at;
}

TEST_CASE("On a ready channel whose instance runs: channel_state ready, its mode_state, no reasons", "[device_api]")
{
    const radio_mux_chan_info_t c = c6_chan();

    TEST_ASSERT_GREATER_THAN(0, render_one(&c));
    TEST_ASSERT_EQUAL_STRING("\"channel_state\":\"ready\",\"channel_reason\":null,\"mode_state\":\"running\","
                             "\"mode_reason\":null,\"open\":true,\"usb_owner\":null}],\"usbip\":false,\"usb_open_max\":1,\"uart_max\":2,"
                             "\"modes\":[]}", orchestrator_fields());
}

TEST_CASE("On an absent dongle stored in otbr: channel_state absent, Thread's state and reason", "[device_api]")
{
    radio_mux_chan_info_t c = usb_chan();

    c.present = false;
    c.open = false;
    c.mode = RADIO_MUX_MODE_UNAVAILABLE;
    c.stored_mode = RADIO_MUX_MODE_OTBR;
    c.chan_state = RADIO_MUX_CS_ABSENT;
    strcpy(c.mode_state, "no_radio");
    strcpy(c.mode_reason, "radio unplugged (usb-10c4-ea60-abc123)");
    TEST_ASSERT_GREATER_THAN(0, render_one(&c));
    TEST_ASSERT_EQUAL_STRING("\"channel_state\":\"absent\",\"channel_reason\":null,\"mode_state\":\"no_radio\","
                             "\"mode_reason\":\"radio unplugged (usb-10c4-ea60-abc123)\",\"open\":false,\"usb_owner\":\"mux\"}],"
                             "\"usbip\":false,\"usb_open_max\":1,\"uart_max\":2,\"modes\":[]}",
                             orchestrator_fields());
}

TEST_CASE("On the C6 in its boot steps: channel_state reinit with the work, nothing reported yet", "[device_api]")
{
    radio_mux_chan_info_t c = c6_chan();

    c.chan_state = RADIO_MUX_CS_REINIT;
    c.work = RADIO_MUX_WORK_BOOT_STEPS;
    strcpy(c.chan_reason, "boot steps");
    c.mode_state[0] = '\0';
    TEST_ASSERT_GREATER_THAN(0, render_one(&c));
    TEST_ASSERT_EQUAL_STRING("\"channel_state\":\"reinit\",\"channel_reason\":\"boot steps\",\"mode_state\":null,"
                             "\"mode_reason\":null,\"open\":true,\"usb_owner\":null}],\"usbip\":false,\"usb_open_max\":1,\"uart_max\":2,"
                             "\"modes\":[]}", orchestrator_fields());
}

TEST_CASE("On the C6 in a firmware fault: channel_state fault with its reason", "[device_api]")
{
    radio_mux_chan_info_t c = c6_chan();

    c.chan_state = RADIO_MUX_CS_FAULT;
    c.fault_kind = RADIO_MUX_FAULT_FIRMWARE;
    strcpy(c.chan_reason, "no RCP firmware on the C6");
    strcpy(c.mode_state, "fault");
    strcpy(c.mode_reason, "no rcp firmware");
    TEST_ASSERT_GREATER_THAN(0, render_one(&c));
    TEST_ASSERT_EQUAL_STRING("\"channel_state\":\"fault\",\"channel_reason\":\"no RCP firmware on the C6\","
                             "\"mode_state\":\"fault\",\"mode_reason\":\"no rcp firmware\",\"open\":true,\"usb_owner\":null}],"
                             "\"usbip\":false,\"usb_open_max\":1,\"uart_max\":2,\"modes\":[]}",
                             orchestrator_fields());
}

TEST_CASE("On a channel stored off: mode_state and mode_reason null", "[device_api]")
{
    radio_mux_chan_info_t c = usb_chan();

    c.mode = RADIO_MUX_MODE_OFF;
    c.stored_mode = RADIO_MUX_MODE_OFF;
    strcpy(c.mode_state, "stale");
    TEST_ASSERT_GREATER_THAN(0, render_one(&c));
    TEST_ASSERT_NOT_NULL(strstr(body, "\"mode_state\":null,\"mode_reason\":null,"));
}

/* ---- several USB radios (spec 3.11): standby, open, usb_owner, usb_open_max ---- */

TEST_CASE("On a standby dongle: mode off, its stored_mode, channel_state standby with the open id, open false",
          "[device_api]")
{
    radio_mux_chan_info_t c = usb_chan();

    c.mode = RADIO_MUX_MODE_OFF;
    c.stored_mode = RADIO_MUX_MODE_RCP_PROXY;
    c.state = RADIO_MUX_STATE_IDLE;
    c.chan_state = RADIO_MUX_CS_STANDBY;
    strcpy(c.chan_reason, "usb-1a86-55d4 is open");
    c.mode_state[0] = '\0';
    c.open = false;
    TEST_ASSERT_GREATER_THAN(0, render_one(&c));
    TEST_ASSERT_NOT_NULL(strstr(body, "\"mode\":\"off\",\"stored_mode\":\"rcp-proxy\",\"state\":\"idle\","));
    TEST_ASSERT_EQUAL_STRING("\"channel_state\":\"standby\",\"channel_reason\":\"usb-1a86-55d4 is open\","
                             "\"mode_state\":null,\"mode_reason\":null,\"open\":false,\"usb_owner\":\"mux\"}],"
                             "\"usbip\":false,\"usb_open_max\":1,\"uart_max\":2,\"modes\":[]}", orchestrator_fields());
}

TEST_CASE("On the channels body: usb_open_max is RADIO_MUX_USB_OPEN_MAX (1)", "[device_api]")
{
    static radio_mux_snapshot_t s;

    memset(&s, 0, sizeof(s));
    TEST_ASSERT_GREATER_THAN(0, device_api_channels_json(body, sizeof(body), &s));
    TEST_ASSERT_EQUAL(1, RADIO_MUX_USB_OPEN_MAX);
    TEST_ASSERT_NOT_NULL(strstr(body, ",\"usb_open_max\":1,\"uart_max\":2,"));
}

TEST_CASE("On a USB channel while USB/IP owns the host: usb_owner usbip; the built-in channel: usb_owner null",
          "[device_api]")
{
    static radio_mux_snapshot_t s;

    memset(&s, 0, sizeof(s));
    s.usb_external = true;
    s.n = 2;
    s.chans[0] = c6_chan();
    s.chans[1] = usb_chan();
    s.chans[1].usb_owner = RADIO_MUX_USB_OWNER_USBIP;
    TEST_ASSERT_GREATER_THAN(0, device_api_channels_json(body, sizeof(body), &s));
    TEST_ASSERT_NOT_NULL(strstr(body, "\"open\":true,\"usb_owner\":null},{\"id\":\"usb-10c4-ea60-abc123\""));
    TEST_ASSERT_NOT_NULL(strstr(body, "\"usb_owner\":\"usbip\"}],\"usbip\":true,"));
    TEST_ASSERT_NULL(strstr(body, "\"usb_owner\":\"mux\""));
}

TEST_CASE("On Thread with no channel stored in otbr: modes lists it with channel null and no_radio", "[device_api]")
{
    static radio_mux_snapshot_t s;

    memset(&s, 0, sizeof(s));
    s.available_modes = MODES_BUILT_IN;
    s.n_modes = 1;
    s.modes[0] = (radio_mux_mode_info_t) {
        .mode = RADIO_MUX_MODE_OTBR, .chan = -1, .reboot_on_change = false,
    };
    TEST_ASSERT_GREATER_THAN(0, device_api_channels_json(body, sizeof(body), &s));
    TEST_ASSERT_EQUAL_STRING("{\"available_modes\":[\"off\",\"otbr\",\"rcp-proxy\"],\"channels\":[],\"usbip\":false,\"usb_open_max\":1,\"uart_max\":2,\"modes\":["
                             "{\"mode\":\"otbr\",\"channel\":null,\"state\":\"no_radio\","
                             "\"reason\":\"no channel in otbr\",\"reboot_on_change\":false}]}", body);
}

TEST_CASE("On two channels in rcp-proxy: modes lists one proxy instance per channel with its state", "[device_api]")
{
    static radio_mux_snapshot_t s;

    memset(&s, 0, sizeof(s));
    s.available_modes = MODES_BUILT_IN;
    s.n = 2;
    s.chans[0] = c6_chan();
    s.chans[0].stored_mode = RADIO_MUX_MODE_RCP_PROXY;
    strcpy(s.chans[0].mode_state, "listening");
    s.chans[1] = usb_chan();
    strcpy(s.chans[1].mode_reason, "x");
    s.n_modes = 2;
    s.modes[0] = (radio_mux_mode_info_t) {
        .mode = RADIO_MUX_MODE_RCP_PROXY, .chan = 0
    };
    s.modes[1] = (radio_mux_mode_info_t) {
        .mode = RADIO_MUX_MODE_RCP_PROXY, .chan = 1
    };
    TEST_ASSERT_GREATER_THAN(0, device_api_channels_json(body, sizeof(body), &s));
    TEST_ASSERT_NOT_NULL(strstr(body, "\"modes\":["
                                "{\"mode\":\"rcp-proxy\",\"channel\":\"builtin-c6\",\"state\":\"listening\",\"reason\":null,"
                                "\"reboot_on_change\":false},"
                                "{\"mode\":\"rcp-proxy\",\"channel\":\"usb-10c4-ea60-abc123\",\"state\":\"connected\","
                                "\"reason\":\"x\",\"reboot_on_change\":false}]}"));
}

TEST_CASE("On Zigbee with no channel stored in ziggurat: modes lists it idle, reboot_on_change true", "[device_api]")
{
    static radio_mux_snapshot_t s;

    memset(&s, 0, sizeof(s));
    s.n_modes = 1;
    s.modes[0] = (radio_mux_mode_info_t) {
        .mode = RADIO_MUX_MODE_ZIGGURAT, .chan = -1, .reboot_on_change = true
    };
    TEST_ASSERT_GREATER_THAN(0, device_api_channels_json(body, sizeof(body), &s));
    TEST_ASSERT_NOT_NULL(strstr(body, "{\"mode\":\"ziggurat\",\"channel\":null,\"state\":\"idle\","
                                "\"reason\":\"no channel in ziggurat\",\"reboot_on_change\":true}"));
}

/* ---- device_api_channels_json ---- */

TEST_CASE("On the registry snapshot: the C6 has the spec's fields in order, usb null", "[device_api]")
{
    const radio_mux_chan_info_t c = c6_chan();

    TEST_ASSERT_GREATER_THAN(0, render_one(&c));
    TEST_ASSERT_EQUAL_STRING(
        "{\"available_modes\":[\"off\",\"otbr\",\"rcp-proxy\"],\"channels\":[{\"id\":\"builtin-c6\",\"kind\":\"builtin\",\"label\":\"ESP32-C6 (built-in)\",\"mode\":\"otbr\","
        "\"stored_mode\":\"otbr\",\"state\":\"running\",\"error\":null,"
        "\"line\":{\"baud\":460800,\"flow_control\":false},\"usb\":null,\"uart\":null,"
        "\"caps\":{\"firmware_update\":true,\"hw_reset\":true,\"flow_control\":false},"
        "\"rcp_proxy\":{\"direction\":\"listen\",\"adapter\":\"tcp\",\"port\":6638,\"host\":\"\",\"framing\":\"hdlc\","
        "\"state\":null,\"peer\":null,\"last_error\":null},"
        "\"firmware\":{\"type\":\"spinel\",\"version\":\"1.4.0\",\"chip\":\"esp32c6\",\"baud\":null,\"source\":\"passive\","
        "\"at\":1762430000},"
        "\"counters\":{\"frames_in\":10,\"frames_out\":9,\"bytes_in\":1000,\"bytes_out\":900,\"drops\":1,\"resets\":2,"
        "\"rx_errors\":3,\"uart_errors\":4},"
        "\"channel_state\":\"ready\",\"channel_reason\":null,\"mode_state\":\"running\",\"mode_reason\":null,"
        "\"open\":true,\"usb_owner\":null}],\"usbip\":false,\"usb_open_max\":1,\"uart_max\":2,\"modes\":[]}",
        body);
}

TEST_CASE("On the registry snapshot: a dongle in rcp-proxy has usb, the proxy's state and peer, firmware", "[device_api]")
{
    const radio_mux_chan_info_t c = usb_chan();

    TEST_ASSERT_GREATER_THAN(0, render_one(&c));
    TEST_ASSERT_EQUAL_STRING(
        "{\"available_modes\":[\"off\",\"otbr\",\"rcp-proxy\"],\"channels\":[{\"id\":\"usb-10c4-ea60-abc123\",\"kind\":\"usb\",\"label\":\"Sonoff Zigbee 3.0 USB Dongle Plus\","
        "\"mode\":\"rcp-proxy\",\"stored_mode\":\"rcp-proxy\",\"state\":\"running\",\"error\":null,"
        "\"line\":{\"baud\":115200,\"flow_control\":true},"
        "\"usb\":{\"vid\":\"10c4\",\"pid\":\"ea60\",\"serial\":\"abc123\",\"driver\":\"cp210x\"},\"uart\":null,"
        "\"caps\":{\"firmware_update\":false,\"hw_reset\":false,\"flow_control\":true},"
        "\"rcp_proxy\":{\"direction\":\"connect\",\"adapter\":\"udp\",\"port\":9999,\"host\":\"host.local\",\"framing\":\"raw\","
        "\"state\":\"connected\",\"peer\":\"192.168.1.20:9999\",\"last_error\":null},"
        "\"firmware\":{\"type\":\"znp\",\"version\":\"20240710\",\"chip\":null,\"baud\":115200,\"source\":\"probe\",\"at\":null},"
        "\"counters\":{\"frames_in\":0,\"frames_out\":0,\"bytes_in\":0,\"bytes_out\":0,\"drops\":0,\"resets\":0,"
        "\"rx_errors\":0,\"uart_errors\":0},"
        "\"channel_state\":\"ready\",\"channel_reason\":null,\"mode_state\":\"connected\",\"mode_reason\":null,"
        "\"open\":true,\"usb_owner\":\"mux\"}],\"usbip\":false,\"usb_open_max\":1,\"uart_max\":2,\"modes\":[]}",
        body);
}

TEST_CASE("On the registry snapshot: channels in snapshot order, comma-separated", "[device_api]")
{
    static radio_mux_snapshot_t s;

    memset(&s, 0, sizeof(s));
    s.n = 2;
    s.chans[0] = c6_chan();
    s.chans[1] = usb_chan();
    TEST_ASSERT_GREATER_THAN(0, device_api_channels_json(body, sizeof(body), &s));
    const char *first = strstr(body, "{\"id\":\"builtin-c6\"");
    const char *second = strstr(body, ",{\"id\":\"usb-10c4-ea60-abc123\"");

    TEST_ASSERT_NOT_NULL(first);
    TEST_ASSERT_NOT_NULL(second);
    TEST_ASSERT_TRUE(first < second);
}

TEST_CASE("On no channel (before the mux starts): an empty list", "[device_api]")
{
    static radio_mux_snapshot_t s;

    memset(&s, 0, sizeof(s));
    TEST_ASSERT_GREATER_THAN(0, device_api_channels_json(body, sizeof(body), &s));
    TEST_ASSERT_EQUAL_STRING("{\"available_modes\":[],\"channels\":[],\"usbip\":false,\"usb_open_max\":1,\"uart_max\":2,\"modes\":[]}", body);
}

TEST_CASE("On a build with every consumer: available_modes lists off, otbr, ziggurat, rcp-proxy in enum order",
          "[device_api]")
{
    static radio_mux_snapshot_t s;

    memset(&s, 0, sizeof(s));
    s.available_modes = MODES_BUILT_IN | RADIO_MUX_MODE_BIT(RADIO_MUX_MODE_ZIGGURAT);
    TEST_ASSERT_GREATER_THAN(0, device_api_channels_json(body, sizeof(body), &s));
    TEST_ASSERT_EQUAL_STRING("{\"available_modes\":[\"off\",\"otbr\",\"ziggurat\",\"rcp-proxy\"],\"channels\":[],\"usbip\":false,\"usb_open_max\":1,\"uart_max\":2,\"modes\":[]}",
                             body);
}

TEST_CASE("On only off set: available_modes renders [\"off\"]", "[device_api]")
{
    static radio_mux_snapshot_t s;

    memset(&s, 0, sizeof(s));
    s.available_modes = RADIO_MUX_MODE_BIT(RADIO_MUX_MODE_OFF);
    TEST_ASSERT_GREATER_THAN(0, device_api_channels_json(body, sizeof(body), &s));
    TEST_ASSERT_EQUAL_STRING("{\"available_modes\":[\"off\"],\"channels\":[],\"usbip\":false,\"usb_open_max\":1,\"uart_max\":2,\"modes\":[]}", body);
}

TEST_CASE("On unavailable and invalid bits set: they are never listed", "[device_api]")
{
    static radio_mux_snapshot_t s;

    memset(&s, 0, sizeof(s));
    s.available_modes = RADIO_MUX_MODE_BIT(RADIO_MUX_MODE_OFF) | RADIO_MUX_MODE_BIT(RADIO_MUX_MODE_UNAVAILABLE) |
                        RADIO_MUX_MODE_BIT(RADIO_MUX_MODE_INVALID);
    TEST_ASSERT_GREATER_THAN(0, device_api_channels_json(body, sizeof(body), &s));
    TEST_ASSERT_EQUAL_STRING("{\"available_modes\":[\"off\"],\"channels\":[],\"usbip\":false,\"usb_open_max\":1,\"uart_max\":2,\"modes\":[]}", body);
}

TEST_CASE("On an unplugged dongle: mode unavailable, stored_mode the mode it returns to", "[device_api]")
{
    radio_mux_chan_info_t c = usb_chan();

    c.present = false;
    c.mode = RADIO_MUX_MODE_UNAVAILABLE;
    c.stored_mode = RADIO_MUX_MODE_OTBR;
    c.state = RADIO_MUX_STATE_IDLE;
    c.proxy_state = NULL;
    c.proxy_peer[0] = '\0';
    strcpy(c.reason, "not detected");
    TEST_ASSERT_GREATER_THAN(0, render_one(&c));
    TEST_ASSERT_NOT_NULL(strstr(body, "\"mode\":\"unavailable\",\"stored_mode\":\"otbr\",\"state\":\"idle\","
                                "\"error\":\"not detected\""));
}

TEST_CASE("On a channel not in rcp-proxy: rcp_proxy holds the stored settings, state and peer null", "[device_api]")
{
    radio_mux_chan_info_t c = usb_chan();

    c.mode = RADIO_MUX_MODE_OFF;
    c.stored_mode = RADIO_MUX_MODE_OFF;
    c.state = RADIO_MUX_STATE_IDLE;
    c.proxy_state = NULL;
    c.proxy_peer[0] = '\0';
    TEST_ASSERT_GREATER_THAN(0, render_one(&c));
    TEST_ASSERT_NOT_NULL(strstr(body, "\"rcp_proxy\":{\"direction\":\"connect\",\"adapter\":\"udp\",\"port\":9999,"
                                "\"host\":\"host.local\",\"framing\":\"raw\",\"state\":null,\"peer\":null,"
                                "\"last_error\":null}"));
}

TEST_CASE("On a proxy without a peer: state written, peer null", "[device_api]")
{
    radio_mux_chan_info_t c = usb_chan();

    c.proxy_state = "listening";
    c.proxy_peer[0] = '\0';
    TEST_ASSERT_GREATER_THAN(0, render_one(&c));
    TEST_ASSERT_NOT_NULL(strstr(body, "\"state\":\"listening\",\"peer\":null,\"last_error\":null}"));
}

TEST_CASE("On a proxy in backoff after a failed open: last_error says why and is the channel's error", "[device_api]")
{
    radio_mux_chan_info_t c = usb_chan();

    c.proxy_state = "backoff";
    c.proxy_peer[0] = '\0';
    strcpy(c.proxy_last_error, "tcp port 6638: Address already in use");
    TEST_ASSERT_GREATER_THAN(0, render_one(&c));
    TEST_ASSERT_NOT_NULL(strstr(body, "\"state\":\"running\",\"error\":\"tcp port 6638: Address already in use\","));
    TEST_ASSERT_NOT_NULL(strstr(body, "\"state\":\"backoff\",\"peer\":null,"
                                "\"last_error\":\"tcp port 6638: Address already in use\"}"));
}

TEST_CASE("On a proxy that is not in backoff: last_error is shown, the channel's error stays its own", "[device_api]")
{
    radio_mux_chan_info_t c = usb_chan();

    c.proxy_state = "connecting";
    strcpy(c.proxy_last_error, "host.local does not resolve");
    TEST_ASSERT_GREATER_THAN(0, render_one(&c));
    TEST_ASSERT_NOT_NULL(strstr(body, "\"state\":\"running\",\"error\":null,"));
    TEST_ASSERT_NOT_NULL(strstr(body, "\"last_error\":\"host.local does not resolve\"}"));
}

TEST_CASE("On a proxy in backoff while the channel has a reason of its own: the reason stays the error", "[device_api]")
{
    radio_mux_chan_info_t c = usb_chan();

    c.proxy_state = "backoff";
    strcpy(c.proxy_last_error, "connect timed out");
    strcpy(c.reason, "flow control not supported");
    TEST_ASSERT_GREATER_THAN(0, render_one(&c));
    TEST_ASSERT_NOT_NULL(strstr(body, "\"error\":\"flow control not supported\","));
}

TEST_CASE("On a USB device without a driver: rcp_proxy and firmware null, usb driver null", "[device_api]")
{
    radio_mux_chan_info_t c = usb_chan();

    c.supported = false;
    c.mode = RADIO_MUX_MODE_UNAVAILABLE;
    c.stored_mode = RADIO_MUX_MODE_OFF;
    c.state = RADIO_MUX_STATE_IDLE;
    c.usb.driver = RADIO_MUX_DRV_NONE;
    c.usb.serial[0] = '\0';
    c.proxy_state = NULL;
    c.proxy_peer[0] = '\0';
    c.firmware.source = RADIO_MUX_FW_SRC_NONE;
    TEST_ASSERT_GREATER_THAN(0, render_one(&c));
    TEST_ASSERT_NOT_NULL(strstr(body, "\"usb\":{\"vid\":\"10c4\",\"pid\":\"ea60\",\"serial\":null,\"driver\":null}"));
    TEST_ASSERT_NOT_NULL(strstr(body, "\"rcp_proxy\":null,\"firmware\":null,\"counters\":"));
}

TEST_CASE("On a channel without a firmware record: firmware null", "[device_api]")
{
    radio_mux_chan_info_t c = c6_chan();

    c.firmware.source = RADIO_MUX_FW_SRC_NONE;
    TEST_ASSERT_GREATER_THAN(0, render_one(&c));
    TEST_ASSERT_NOT_NULL(strstr(body, "\"firmware\":null,\"counters\":"));
}

TEST_CASE("On a firmware record with an empty version and chip (ZNP without SYS_VERSION): both null", "[device_api]")
{
    radio_mux_chan_info_t c = usb_chan();

    c.firmware.rec.version[0] = '\0';
    c.firmware.rec.chip[0] = '\0';
    TEST_ASSERT_GREATER_THAN(0, render_one(&c));
    TEST_ASSERT_NOT_NULL(strstr(body, "\"firmware\":{\"type\":\"znp\",\"version\":null,\"chip\":null,"));
}

TEST_CASE("On a move that ended in a drain timeout: the target shows state fault, error drain_timeout", "[device_api]")
{
    radio_mux_chan_info_t c = usb_chan();

    c.mode = RADIO_MUX_MODE_OFF;
    c.stored_mode = RADIO_MUX_MODE_OFF;
    c.state = RADIO_MUX_STATE_FAULT;
    strcpy(c.reason, "drain_timeout");
    TEST_ASSERT_GREATER_THAN(0, render_one(&c));
    TEST_ASSERT_NOT_NULL(strstr(body, "\"state\":\"fault\",\"error\":\"drain_timeout\""));
}

TEST_CASE("On a channel being moved to (leased): state starting", "[device_api]")
{
    radio_mux_chan_info_t c = usb_chan();

    c.mode = RADIO_MUX_MODE_OTBR;
    c.stored_mode = RADIO_MUX_MODE_OFF;
    c.state = RADIO_MUX_STATE_STARTING;
    TEST_ASSERT_GREATER_THAN(0, render_one(&c));
    TEST_ASSERT_NOT_NULL(strstr(body, "\"mode\":\"otbr\",\"stored_mode\":\"off\",\"state\":\"starting\""));
}

TEST_CASE("On a label with quotes: it is escaped", "[device_api]")
{
    radio_mux_chan_info_t c = usb_chan();

    strcpy(c.label, "a \"b\"");
    TEST_ASSERT_GREATER_THAN(0, render_one(&c));
    TEST_ASSERT_NOT_NULL(strstr(body, "\"label\":\"a \\\"b\\\"\""));
}

TEST_CASE("On the largest snapshot (8 channels and 12 instances, every text at its longest): fits "
          "DEVICE_API_CHANNELS_BODY_MAX, one channel DEVICE_API_CHANNEL_BODY_MAX",
          "[device_api]")
{
    static radio_mux_snapshot_t s;

    memset(&s, 0, sizeof(s));
    s.available_modes = MODES_BUILT_IN | RADIO_MUX_MODE_BIT(RADIO_MUX_MODE_ZIGGURAT);
    s.n = RADIO_MUX_CHANNELS_MAX;
    for (size_t i = 0; i < RADIO_MUX_CHANNELS_MAX; i++) {
        radio_mux_chan_info_t c = usb_chan();

        memset(c.id, 'i', sizeof(c.id) - 1);
        c.id[sizeof(c.id) - 1] = '\0';
        memset(c.label, '"', sizeof(c.label) - 1); // escaped: twice as long on the wire
        c.label[sizeof(c.label) - 1] = '\0';
        memset(c.reason, '"', sizeof(c.reason) - 1);
        c.reason[sizeof(c.reason) - 1] = '\0';
        memset(c.usb.serial, 's', sizeof(c.usb.serial) - 1);
        c.usb.serial[sizeof(c.usb.serial) - 1] = '\0';
        memset(c.proxy.host, 'h', sizeof(c.proxy.host) - 1);
        c.proxy.host[sizeof(c.proxy.host) - 1] = '\0';
        memset(c.proxy_peer, 'p', sizeof(c.proxy_peer) - 1);
        c.proxy_peer[sizeof(c.proxy_peer) - 1] = '\0';
        memset(c.proxy_last_error, '"', sizeof(c.proxy_last_error) - 1);
        c.proxy_last_error[sizeof(c.proxy_last_error) - 1] = '\0';
        // Device text is printable ASCII (detect.c filters it): '"' and '\\' are the worst, 2 bytes each escaped.
        for (size_t k = 0; k + 1 < sizeof(c.firmware.rec.version); k++) {
            c.firmware.rec.version[k] = k % 2 ? '\\' : '"';
        }
        c.firmware.rec.version[sizeof(c.firmware.rec.version) - 1] = '\0';
        for (size_t k = 0; k + 1 < sizeof(c.firmware.rec.chip); k++) {
            c.firmware.rec.chip[k] = k % 2 ? '"' : '\\';
        }
        c.firmware.rec.chip[sizeof(c.firmware.rec.chip) - 1] = '\0';
        c.firmware.at = INT64_MAX;
        c.counters = (radio_mux_counters_t) {
            UINT32_MAX, UINT32_MAX, UINT64_MAX, UINT64_MAX, UINT32_MAX, UINT32_MAX, UINT32_MAX, UINT32_MAX,
        };
        c.line.baud = 2000000;
        c.chan_state = RADIO_MUX_CS_FAULT;
        memset(c.chan_reason, '"', sizeof(c.chan_reason) - 1);
        c.chan_reason[sizeof(c.chan_reason) - 1] = '\0';
        memset(c.mode_state, '"', sizeof(c.mode_state) - 1);
        c.mode_state[sizeof(c.mode_state) - 1] = '\0';
        memset(c.mode_reason, '"', sizeof(c.mode_reason) - 1);
        c.mode_reason[sizeof(c.mode_reason) - 1] = '\0';
        s.chans[i] = c;
    }
    // Every instance listed: one proxy per channel plus the singletons, each with its channel's longest texts.
    s.n_modes = RADIO_MUX_RULES_MAX + RADIO_MUX_CHANNELS_MAX;
    for (size_t i = 0; i < s.n_modes; i++) {
        s.modes[i] = (radio_mux_mode_info_t) {
            .mode = RADIO_MUX_MODE_RCP_PROXY, .chan = (int8_t)(i % RADIO_MUX_CHANNELS_MAX), .reboot_on_change = true,
        };
    }
    TEST_ASSERT_GREATER_THAN(0, device_api_channels_json(body, sizeof(body), &s));
    char one[DEVICE_API_CHANNEL_BODY_MAX]; // and one of them as a PUT reply that reboots

    TEST_ASSERT_GREATER_THAN(0, device_api_channel_json(one, sizeof(one), &s.chans[0], true));
}

TEST_CASE("On a buffer too small for the body: returns -1", "[device_api]")
{
    static radio_mux_snapshot_t s;
    char small[64];

    memset(&s, 0, sizeof(s));
    s.n = 1;
    s.chans[0] = c6_chan();
    TEST_ASSERT_EQUAL(-1, device_api_channels_json(small, sizeof(small), &s));
}

/* ---- device_api_channel_json, device_api_channel_moving_json (PUT replies) ---- */

TEST_CASE("On an applied PUT: the reply is the channel object", "[device_api]")
{
    const radio_mux_chan_info_t c = c6_chan();
    char one[DEVICE_API_CHANNEL_BODY_MAX];

    TEST_ASSERT_GREATER_THAN(0, device_api_channel_json(one, sizeof(one), &c, false));
    TEST_ASSERT_EQUAL(0, strncmp(one, "{\"id\":\"builtin-c6\",\"kind\":\"builtin\",", strlen("{\"id\":\"builtin-c6\",\"kind\":\"builtin\",")));
    TEST_ASSERT_NULL(strstr(one, "reboot"));
    TEST_ASSERT_EQUAL('}', one[strlen(one) - 1]);
}

TEST_CASE("On a PUT that reboots: the channel object ends with reboot true", "[device_api]")
{
    const radio_mux_chan_info_t c = c6_chan();
    char one[DEVICE_API_CHANNEL_BODY_MAX];

    TEST_ASSERT_GREATER_THAN(0, device_api_channel_json(one, sizeof(one), &c, true));
    const size_t n = strlen(one);

    TEST_ASSERT_TRUE(n > 15);
    TEST_ASSERT_EQUAL_STRING(",\"reboot\":true}", one + n - 15);
}

TEST_CASE("On a move: the 202 body says moving and where from", "[device_api]")
{
    char out[96];

    TEST_ASSERT_GREATER_THAN(0, device_api_channel_moving_json(out, sizeof(out), "builtin-c6"));
    TEST_ASSERT_EQUAL_STRING("{\"moving\":true,\"moved_from\":\"builtin-c6\"}", out);
    TEST_ASSERT_GREATER_THAN(0, device_api_channel_moving_json(out, sizeof(out), ""));
    TEST_ASSERT_EQUAL_STRING("{\"moving\":true,\"moved_from\":null}", out);
}

/* ---- device_api_channel_put_parse ---- */

static esp_err_t parse(const char *json, radio_mux_set_req_t *req, const char **bad)
{
    memset(req, 0xa5, sizeof(*req)); // the parser must fill every field
    *bad = "untouched";
    return device_api_channel_put_parse(json, req, bad);
}

TEST_CASE("On an empty object: nothing is set", "[device_api]")
{
    radio_mux_set_req_t req;
    const char *bad;

    TEST_ASSERT_EQUAL(ESP_OK, parse("{}", &req, &bad));
    TEST_ASSERT_NULL(bad);
    TEST_ASSERT_FALSE(req.has_mode);
    TEST_ASSERT_FALSE(req.has_baud);
    TEST_ASSERT_FALSE(req.has_flow);
    TEST_ASSERT_FALSE(req.has_proxy);
    TEST_ASSERT_EQUAL(0, req.proxy_fields);
    TEST_ASSERT_FALSE(req.kick);
}

TEST_CASE("On each settable mode: has_mode and the mode", "[device_api]")
{
    static const struct {
        const char *json;
        radio_mux_mode_t mode;
    } cases[] = {
        {"{\"mode\":\"off\"}", RADIO_MUX_MODE_OFF},
        {"{\"mode\":\"otbr\"}", RADIO_MUX_MODE_OTBR},
        {"{\"mode\":\"ziggurat\"}", RADIO_MUX_MODE_ZIGGURAT},
        {"{\"mode\":\"rcp-proxy\"}", RADIO_MUX_MODE_RCP_PROXY},
    };

    for (size_t i = 0; i < sizeof(cases) / sizeof(cases[0]); i++) {
        radio_mux_set_req_t req;
        const char *bad;

        TEST_ASSERT_EQUAL(ESP_OK, parse(cases[i].json, &req, &bad));
        TEST_ASSERT_TRUE(req.has_mode);
        TEST_ASSERT_EQUAL(cases[i].mode, req.mode);
        TEST_ASSERT_FALSE(req.has_baud);
    }
}

TEST_CASE("On a mode that is unavailable, unknown or not a string: 400 mode", "[device_api]")
{
    static const char *const bodies[] = {
        "{\"mode\":\"unavailable\"}", "{\"mode\":\"thread\"}", "{\"mode\":2}", "{\"mode\":null}", "{\"mode\":\"\"}",
    };

    for (size_t i = 0; i < sizeof(bodies) / sizeof(bodies[0]); i++) {
        radio_mux_set_req_t req;
        const char *bad;

        TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, parse(bodies[i], &req, &bad));
        TEST_ASSERT_EQUAL_STRING("mode", bad);
    }
}

TEST_CASE("On an accepted baud: has_baud and the baud", "[device_api]")
{
    radio_mux_set_req_t req;
    const char *bad;

    TEST_ASSERT_EQUAL(ESP_OK, parse("{\"baud\":921600}", &req, &bad));
    TEST_ASSERT_TRUE(req.has_baud);
    TEST_ASSERT_EQUAL_UINT32(921600, req.baud);
    TEST_ASSERT_FALSE(req.has_mode);
}

TEST_CASE("On a baud outside the list, fractional, negative or not a number: 400 baud", "[device_api]")
{
    static const char *const bodies[] = {
        "{\"baud\":12345}", "{\"baud\":115200.5}", "{\"baud\":-115200}", "{\"baud\":\"115200\"}", "{\"baud\":1e20}",
    };

    for (size_t i = 0; i < sizeof(bodies) / sizeof(bodies[0]); i++) {
        radio_mux_set_req_t req;
        const char *bad;

        TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, parse(bodies[i], &req, &bad));
        TEST_ASSERT_EQUAL_STRING("baud", bad);
    }
}

TEST_CASE("On flow_control true or false: has_flow and the value; not a boolean: 400 flow_control", "[device_api]")
{
    radio_mux_set_req_t req;
    const char *bad;

    TEST_ASSERT_EQUAL(ESP_OK, parse("{\"flow_control\":true}", &req, &bad));
    TEST_ASSERT_TRUE(req.has_flow);
    TEST_ASSERT_TRUE(req.flow);
    TEST_ASSERT_EQUAL(ESP_OK, parse("{\"flow_control\":false}", &req, &bad));
    TEST_ASSERT_TRUE(req.has_flow);
    TEST_ASSERT_FALSE(req.flow);
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, parse("{\"flow_control\":1}", &req, &bad));
    TEST_ASSERT_EQUAL_STRING("flow_control", bad);
}

TEST_CASE("On every rcp_proxy setting: has_proxy, the values and their field bits", "[device_api]")
{
    radio_mux_set_req_t req;
    const char *bad;

    TEST_ASSERT_EQUAL(ESP_OK, parse("{\"rcp_proxy\":{\"direction\":\"connect\",\"adapter\":\"udp\",\"port\":9999,"
                                    "\"host\":\"fd00::1\",\"framing\":\"raw\"}}", &req, &bad));
    TEST_ASSERT_TRUE(req.has_proxy);
    TEST_ASSERT_EQUAL(RADIO_MUX_PROXY_F_DIR | RADIO_MUX_PROXY_F_ADAPTER | RADIO_MUX_PROXY_F_PORT | RADIO_MUX_PROXY_F_HOST |
                      RADIO_MUX_PROXY_F_FRAMING, req.proxy_fields);
    TEST_ASSERT_EQUAL(RADIO_MUX_PROXY_CONNECT, req.proxy.dir);
    TEST_ASSERT_EQUAL(RADIO_MUX_PROXY_UDP, req.proxy.adapter);
    TEST_ASSERT_EQUAL_UINT16(9999, req.proxy.port);
    TEST_ASSERT_EQUAL_STRING("fd00::1", req.proxy.host);
    TEST_ASSERT_EQUAL(RADIO_MUX_PROXY_RAW, req.proxy.framing);
    TEST_ASSERT_FALSE(req.kick);
}

TEST_CASE("On some rcp_proxy settings: only their bits; the other values are the defaults", "[device_api]")
{
    radio_mux_set_req_t req;
    const char *bad;

    TEST_ASSERT_EQUAL(ESP_OK, parse("{\"rcp_proxy\":{\"direction\":\"listen\",\"adapter\":\"tcp\",\"framing\":\"hdlc\"}}",
                                    &req, &bad));
    TEST_ASSERT_EQUAL(RADIO_MUX_PROXY_F_DIR | RADIO_MUX_PROXY_F_ADAPTER | RADIO_MUX_PROXY_F_FRAMING, req.proxy_fields);
    TEST_ASSERT_EQUAL(RADIO_MUX_PROXY_LISTEN, req.proxy.dir);
    TEST_ASSERT_EQUAL(RADIO_MUX_PROXY_TCP, req.proxy.adapter);
    TEST_ASSERT_EQUAL(RADIO_MUX_PROXY_HDLC, req.proxy.framing);
    TEST_ASSERT_EQUAL_UINT16(RADIO_MUX_PROXY_DEFAULT_PORT, req.proxy.port);
    TEST_ASSERT_EQUAL_STRING("", req.proxy.host);
    TEST_ASSERT_EQUAL(ESP_OK, parse("{\"rcp_proxy\":{\"host\":\"\"}}", &req, &bad));
    TEST_ASSERT_EQUAL(RADIO_MUX_PROXY_F_HOST, req.proxy_fields);
}

TEST_CASE("On rcp_proxy kick true: kick set, no setting given; kick false: nothing", "[device_api]")
{
    radio_mux_set_req_t req;
    const char *bad;

    TEST_ASSERT_EQUAL(ESP_OK, parse("{\"rcp_proxy\":{\"kick\":true}}", &req, &bad));
    TEST_ASSERT_TRUE(req.kick);
    TEST_ASSERT_FALSE(req.has_proxy);
    TEST_ASSERT_EQUAL(0, req.proxy_fields);
    TEST_ASSERT_EQUAL(ESP_OK, parse("{\"rcp_proxy\":{\"kick\":false}}", &req, &bad));
    TEST_ASSERT_FALSE(req.kick);
    TEST_ASSERT_FALSE(req.has_proxy);
    TEST_ASSERT_EQUAL(ESP_OK, parse("{\"rcp_proxy\":{\"kick\":true,\"port\":7000}}", &req, &bad));
    TEST_ASSERT_TRUE(req.kick);
    TEST_ASSERT_TRUE(req.has_proxy);
    TEST_ASSERT_EQUAL(RADIO_MUX_PROXY_F_PORT, req.proxy_fields);
}

TEST_CASE("On a wrong rcp_proxy value or type: 400 with the nested field", "[device_api]")
{
    static const struct {
        const char *json;
        const char *field;
    } cases[] = {
        {"{\"rcp_proxy\":[]}", "rcp_proxy"},
        {"{\"rcp_proxy\":\"tcp\"}", "rcp_proxy"},
        {"{\"rcp_proxy\":{\"direction\":\"both\"}}", "rcp_proxy.direction"},
        {"{\"rcp_proxy\":{\"direction\":1}}", "rcp_proxy.direction"},
        {"{\"rcp_proxy\":{\"adapter\":\"sctp\"}}", "rcp_proxy.adapter"},
        {"{\"rcp_proxy\":{\"port\":0}}", "rcp_proxy.port"},
        {"{\"rcp_proxy\":{\"port\":65536}}", "rcp_proxy.port"},
        {"{\"rcp_proxy\":{\"port\":6638.5}}", "rcp_proxy.port"},
        {"{\"rcp_proxy\":{\"port\":\"6638\"}}", "rcp_proxy.port"},
        {"{\"rcp_proxy\":{\"host\":5}}", "rcp_proxy.host"},
        {
            "{\"rcp_proxy\":{\"host\":\"0123456789012345678901234567890123456789012345678901234567890123\"}}",
            "rcp_proxy.host"
        },
        {"{\"rcp_proxy\":{\"framing\":\"slip\"}}", "rcp_proxy.framing"},
        {"{\"rcp_proxy\":{\"kick\":\"yes\"}}", "rcp_proxy.kick"},
        {"{\"rcp_proxy\":{\"peer\":\"x\"}}", "rcp_proxy.peer"},
    };

    for (size_t i = 0; i < sizeof(cases) / sizeof(cases[0]); i++) {
        radio_mux_set_req_t req;
        const char *bad;

        TEST_ASSERT_EQUAL_MESSAGE(ESP_ERR_INVALID_ARG, parse(cases[i].json, &req, &bad), cases[i].json);
        TEST_ASSERT_EQUAL_STRING_MESSAGE(cases[i].field, bad, cases[i].json);
    }
}

TEST_CASE("On a body that is not a JSON object: 400 body", "[device_api]")
{
    static const char *const bodies[] = {"", "{", "[]", "\"otbr\"", "null"};

    for (size_t i = 0; i < sizeof(bodies) / sizeof(bodies[0]); i++) {
        radio_mux_set_req_t req;
        const char *bad;

        TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, parse(bodies[i], &req, &bad));
        TEST_ASSERT_EQUAL_STRING("body", bad);
    }
}

TEST_CASE("On an unknown field (a GET channel sent back): 400 with its name", "[device_api]")
{
    radio_mux_set_req_t req;
    const char *bad;

    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, parse("{\"mode\":\"off\",\"state\":\"idle\"}", &req, &bad));
    TEST_ASSERT_EQUAL_STRING("state", bad);
}

TEST_CASE("On all fields together: each is set", "[device_api]")
{
    radio_mux_set_req_t req;
    const char *bad;

    TEST_ASSERT_EQUAL(ESP_OK, parse("{\"mode\":\"rcp-proxy\",\"baud\":460800,\"flow_control\":false,"
                                    "\"rcp_proxy\":{\"port\":7000}}", &req, &bad));
    TEST_ASSERT_TRUE(req.has_mode && req.has_baud && req.has_flow && req.has_proxy);
    TEST_ASSERT_EQUAL(RADIO_MUX_MODE_RCP_PROXY, req.mode);
    TEST_ASSERT_EQUAL_UINT32(460800, req.baud);
    TEST_ASSERT_FALSE(req.flow);
    TEST_ASSERT_EQUAL_UINT16(7000, req.proxy.port);
}

/* ---- device_api_channel_proxy_refusal: radio_mux_proxy_merge (the mux's own check) ---- */

static radio_mux_set_req_t proxy_req(const char *json)
{
    radio_mux_set_req_t req;
    const char *bad;

    TEST_ASSERT_EQUAL(ESP_OK, device_api_channel_put_parse(json, &req, &bad));
    return req;
}

TEST_CASE("On connect without a host, stored or given: 400 rcp_proxy.host", "[device_api]")
{
    radio_mux_proxy_settings_t stored;
    const radio_mux_set_req_t req = proxy_req("{\"rcp_proxy\":{\"direction\":\"connect\"}}");

    radio_mux_proxy_defaults(&stored);
    TEST_ASSERT_EQUAL_STRING("rcp_proxy.host", device_api_channel_proxy_refusal(&stored, &req));
}

TEST_CASE("On connect with the host stored earlier: accepted", "[device_api]")
{
    radio_mux_proxy_settings_t stored;
    const radio_mux_set_req_t req = proxy_req("{\"rcp_proxy\":{\"direction\":\"connect\"}}");

    radio_mux_proxy_defaults(&stored);
    strcpy(stored.host, "192.168.1.20");
    TEST_ASSERT_NULL(device_api_channel_proxy_refusal(&stored, &req));
}

TEST_CASE("On a port of the board's own listeners (80, 179): 400 rcp_proxy.port", "[device_api]")
{
    radio_mux_proxy_settings_t stored;

    radio_mux_proxy_defaults(&stored);
    radio_mux_set_req_t req = proxy_req("{\"rcp_proxy\":{\"port\":80}}");

    TEST_ASSERT_EQUAL_STRING("rcp_proxy.port", device_api_channel_proxy_refusal(&stored, &req));
    req = proxy_req("{\"rcp_proxy\":{\"port\":179}}");
    TEST_ASSERT_EQUAL_STRING("rcp_proxy.port", device_api_channel_proxy_refusal(&stored, &req));
}

TEST_CASE("On a host that is no address or name: 400 rcp_proxy.host", "[device_api]")
{
    radio_mux_proxy_settings_t stored;
    const radio_mux_set_req_t req = proxy_req("{\"rcp_proxy\":{\"host\":\"bad host!\"}}");

    radio_mux_proxy_defaults(&stored);
    TEST_ASSERT_EQUAL_STRING("rcp_proxy.host", device_api_channel_proxy_refusal(&stored, &req));
}

TEST_CASE("On a request without rcp_proxy settings: nothing to check", "[device_api]")
{
    radio_mux_proxy_settings_t stored;
    const radio_mux_set_req_t req = proxy_req("{\"rcp_proxy\":{\"kick\":true}}");

    radio_mux_proxy_defaults(&stored);
    stored.port = 80; // stored before the rule existed: not the request's fault
    TEST_ASSERT_NULL(device_api_channel_proxy_refusal(&stored, &req));
}

/* ---- device_api_channel_refusal ---- */

TEST_CASE("On each verdict: its status and code", "[device_api]")
{
    static const struct {
        radio_mux_verdict_t v;
        int status;
        const char *code;
    } cases[] = {
        {RADIO_MUX_APPLY, 200, NULL},
        {RADIO_MUX_APPLY_REBOOT, 200, NULL},
        {RADIO_MUX_MOVE, 202, NULL},
        {RADIO_MUX_REFUSE_BAD_VALUE, 400, "bad_value"},
        {RADIO_MUX_REFUSE_UNAVAILABLE, 409, "unavailable"},
        {RADIO_MUX_REFUSE_NOT_AVAILABLE, 409, "not_available"},
        {RADIO_MUX_REFUSE_INCOMPATIBLE, 409, "incompatible"},
        {RADIO_MUX_REFUSE_MODE_TAKEN, 409, "mode_taken"},
        {RADIO_MUX_REFUSE_UNKNOWN_CHANNEL, 404, "unknown_channel"},
        {RADIO_MUX_REFUSE_FAILED, 500, "failed"},
        {RADIO_MUX_REFUSE_PROBE_FAILED, 409, "probe_failed"},
        {RADIO_MUX_REFUSE_BUSY, 409, "busy"},
        {RADIO_MUX_REFUSE_PENDING, 503, "mux_busy"},
        {RADIO_MUX_REFUSE_USB_EXTERNAL, 409, "usbip_enabled"},
        {RADIO_MUX_REFUSE_UNDETECTED, 409, "undetected"},
    };

    for (size_t i = 0; i < sizeof(cases) / sizeof(cases[0]); i++) {
        int status = 0;
        const char *code = "untouched";

        device_api_channel_refusal(cases[i].v, &status, &code);
        TEST_ASSERT_EQUAL_MESSAGE(cases[i].status, status, cases[i].code ? cases[i].code : "accepted");
        if (cases[i].code) {
            TEST_ASSERT_EQUAL_STRING(cases[i].code, code);
            TEST_ASSERT_NOT_NULL(device_api_channel_refusal_detail(cases[i].v));
            TEST_ASSERT_TRUE(device_api_channel_refusal_detail(cases[i].v)[0] != '\0');
        } else {
            TEST_ASSERT_NULL(code);
        }
    }
}

TEST_CASE("On a change the mux took but did not answer in time: 503 mux_busy, the change may still be applied",
          "[device_api]")
{
    TEST_ASSERT_EQUAL_STRING("the radio mux is busy; a settings change may still apply, a start, move or stop will not",
                             device_api_channel_refusal_detail(RADIO_MUX_REFUSE_PENDING));
}

TEST_CASE("On a change refused because USB/IP owns the port: 409 usbip_enabled with the fixed detail", "[device_api]")
{
    TEST_ASSERT_EQUAL_STRING("the USB port is exported over USB/IP",
                             device_api_channel_refusal_detail(RADIO_MUX_REFUSE_USB_EXTERNAL));
}

TEST_CASE("On otbr refused on a standby radio whose firmware is unknown: 409 undetected, the detail says how to detect "
          "it", "[device_api]")
{
    TEST_ASSERT_EQUAL_STRING("detect it first: set rcp-proxy, then otbr",
                             device_api_channel_refusal_detail(RADIO_MUX_REFUSE_UNDETECTED));
}

TEST_CASE("On the channels body: usbip is true while the port is external, false otherwise", "[device_api]")
{
    static radio_mux_snapshot_t s;

    memset(&s, 0, sizeof(s));
    s.available_modes = MODES_BUILT_IN;
    TEST_ASSERT_TRUE(device_api_channels_json(body, sizeof(body), &s) > 0);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"usbip\":false"));
    s.usb_external = true;
    TEST_ASSERT_TRUE(device_api_channels_json(body, sizeof(body), &s) > 0);
    TEST_ASSERT_NOT_NULL(strstr(body, "\"usbip\":true"));
    TEST_ASSERT_NULL(strstr(body, "\"usbip\":false"));
}

TEST_CASE("On a verdict out of range: 500 failed", "[device_api]")
{
    int status = 0;
    const char *code = NULL;

    device_api_channel_refusal((radio_mux_verdict_t)99, &status, &code);
    TEST_ASSERT_EQUAL(500, status);
    TEST_ASSERT_EQUAL_STRING("failed", code);
}

TEST_CASE("On a C6 push or recovery while rcp-proxy on the C6 has a peer: 409 c6_busy", "[device_api]")
{
    device_api_error_t e = device_api_map_push_error(RADIO_MUX_ERR_PEER_CONNECTED);

    TEST_ASSERT_EQUAL(409, e.http_status);
    TEST_ASSERT_EQUAL_STRING("c6_busy", e.code);
    TEST_ASSERT_NOT_NULL(strstr(e.detail, "the built-in radio"));
    e = device_api_map_recover_error(RADIO_MUX_ERR_PEER_CONNECTED);
    TEST_ASSERT_EQUAL(409, e.http_status);
    TEST_ASSERT_EQUAL_STRING("c6_busy", e.code);
    TEST_ASSERT_NOT_NULL(strstr(e.detail, "the built-in radio"));

    char out[160];
    int status = 0;

    TEST_ASSERT_GREATER_THAN(0, device_api_recover_reply(RADIO_MUX_ERR_PEER_CONNECTED, "rcp-proxy has a connected peer", BR_MODE_BR_RUNNING, true, "", true, "1.0", out, sizeof(out), &status));
    TEST_ASSERT_EQUAL(409, status);
    TEST_ASSERT_NOT_NULL(strstr(out, "\"error\":\"c6_busy\""));
}

/* ---- device_api_channel_forget_error (DELETE) ---- */

TEST_CASE("On a forget: 204, 404 unknown channel, 409 for the C6 or a present channel, 500 otherwise", "[device_api]")
{
    TEST_ASSERT_EQUAL(204, device_api_channel_forget_error(ESP_OK, true).http_status);
    device_api_error_t e = device_api_channel_forget_error(ESP_ERR_NOT_FOUND, true);

    TEST_ASSERT_EQUAL(404, e.http_status);
    TEST_ASSERT_EQUAL_STRING("unknown_channel", e.code);
    e = device_api_channel_forget_error(ESP_ERR_INVALID_STATE, true);
    TEST_ASSERT_EQUAL(409, e.http_status);
    TEST_ASSERT_EQUAL_STRING("in_use", e.code);
    TEST_ASSERT_NOT_NULL(e.detail);
    e = device_api_channel_forget_error(ESP_FAIL, true);
    TEST_ASSERT_EQUAL(500, e.http_status);
    TEST_ASSERT_EQUAL_STRING("failed", e.code);
    TEST_ASSERT_EQUAL_STRING("204 No Content", device_api_status_line(204));
}

TEST_CASE("On a forget the mux took but did not answer in time: 503 mux_busy, never failed", "[device_api]")
{
    const device_api_error_t e = device_api_channel_forget_error(ESP_ERR_NOT_FINISHED, true);

    TEST_ASSERT_EQUAL(503, e.http_status);
    TEST_ASSERT_EQUAL_STRING("mux_busy", e.code);
    TEST_ASSERT_EQUAL_STRING("the radio mux is busy; a settings change may still apply, a start, move or stop will not",
                             e.detail);
}

TEST_CASE("On a forget while the radio mux is not running: 503 not_started, not in_use", "[device_api]")
{
    const device_api_error_t e = device_api_channel_forget_error(ESP_ERR_INVALID_STATE, false);

    TEST_ASSERT_EQUAL(503, e.http_status);
    TEST_ASSERT_EQUAL_STRING("not_started", e.code);
    TEST_ASSERT_NOT_NULL(strstr(e.detail, "not running"));
}

/* ---- device_api_channel_move_refusal, device_api_channel_move_busy ---- */

TEST_CASE("On a move of Thread that also carries line or proxy settings: 400, nothing to claim", "[device_api]")
{
    static const char *const bodies[] = {
        "{\"mode\":\"otbr\",\"baud\":460800}",
        "{\"mode\":\"otbr\",\"flow_control\":false}",
        "{\"mode\":\"otbr\",\"rcp_proxy\":{\"port\":7000}}",
        "{\"mode\":\"otbr\",\"rcp_proxy\":{\"kick\":true}}",
    };

    for (size_t i = 0; i < sizeof(bodies) / sizeof(bodies[0]); i++) {
        const radio_mux_set_req_t req = proxy_req(bodies[i]);

        TEST_ASSERT_EQUAL_STRING_MESSAGE("send line or proxy settings in a separate request from starting, moving or stopping Thread",
                                         device_api_channel_move_refusal(&req, "usb-1", "builtin-c6", 0, RADIO_MUX_MODE_OFF, NULL), bodies[i]);
    }
}

TEST_CASE("On a move of Thread alone, or settings with otbr that is no move: accepted", "[device_api]")
{
    radio_mux_set_req_t req = proxy_req("{\"mode\":\"otbr\"}");

    TEST_ASSERT_NULL(device_api_channel_move_refusal(&req, "usb-1", "builtin-c6", 0, RADIO_MUX_MODE_OFF, NULL));
    req = proxy_req("{\"mode\":\"otbr\",\"baud\":460800}");
    TEST_ASSERT_NULL(device_api_channel_move_refusal(&req, "builtin-c6", "builtin-c6", 0, RADIO_MUX_MODE_OTBR, NULL));  // already there: no move
    req = proxy_req("{\"mode\":\"rcp-proxy\",\"rcp_proxy\":{\"port\":7000}}");
    TEST_ASSERT_NULL(device_api_channel_move_refusal(&req, "usb-1", "builtin-c6", 0, RADIO_MUX_MODE_OFF, NULL)); // another channel's mode: no move
}

TEST_CASE("On a stop of Thread that also carries line or proxy settings: 400, nothing to claim", "[device_api]")
{
    static const char *const bodies[] = {
        "{\"mode\":\"rcp-proxy\",\"rcp_proxy\":{\"port\":7000}}",
        "{\"mode\":\"rcp-proxy\",\"rcp_proxy\":{\"kick\":true}}",
        "{\"mode\":\"off\",\"baud\":115200}",
        "{\"mode\":\"off\",\"flow_control\":true}",
    };

    for (size_t i = 0; i < sizeof(bodies) / sizeof(bodies[0]); i++) {
        const radio_mux_set_req_t req = proxy_req(bodies[i]);

        TEST_ASSERT_EQUAL_STRING_MESSAGE("send line or proxy settings in a separate request from starting, moving or "
                                         "stopping Thread", device_api_channel_move_refusal(&req, "usb-1", "usb-1", 0, RADIO_MUX_MODE_OTBR, NULL),
                                         bodies[i]);
    }
}

TEST_CASE("On a stop of Thread alone, or settings without a mode on the Thread channel: accepted", "[device_api]")
{
    radio_mux_set_req_t req = proxy_req("{\"mode\":\"off\"}");

    TEST_ASSERT_NULL(device_api_channel_move_refusal(&req, "usb-1", "usb-1", 0, RADIO_MUX_MODE_OTBR, NULL));
    req = proxy_req("{\"rcp_proxy\":{\"port\":7000}}");
    TEST_ASSERT_NULL(device_api_channel_move_refusal(&req, "usb-1", "usb-1", 0, RADIO_MUX_MODE_OTBR, NULL));
    req = proxy_req("{\"baud\":115200}");
    TEST_ASSERT_NULL(device_api_channel_move_refusal(&req, "usb-1", "usb-1", 0, RADIO_MUX_MODE_OTBR, NULL));
}

TEST_CASE("On a start of Thread (no channel has it) that also carries line or proxy settings: 400", "[device_api]")
{
    const radio_mux_set_req_t req = proxy_req("{\"mode\":\"otbr\",\"baud\":460800}");

    TEST_ASSERT_EQUAL_STRING("send line or proxy settings in a separate request from starting, moving or stopping Thread",
                             device_api_channel_move_refusal(&req, "usb-1", NULL, 0, RADIO_MUX_MODE_OFF, NULL));
}

/* ---- device_api_channel_move_refusal on a wired radio: label and pins ---- */

#define LABEL_OR_PINS_DETAIL "send the label or new pins in a separate request from starting, moving or stopping Thread"

// uart-1's stored pins: tx 23, rx 21, reset 20.
static const radio_mux_uart_pins_t wired_pins = {{23, 21, -1, -1, 20}};

// A start, a move and a stop of Thread on uart-1: the mode the PUT sets, the OTBR channel, uart-1's mode now.
static const struct {
    const char *mode;
    const char *otbr_id;
    radio_mux_mode_t current;
} thread_changes[] = {
    {"otbr", NULL, RADIO_MUX_MODE_OFF},         // a start
    {"otbr", "builtin-c6", RADIO_MUX_MODE_OFF}, // a move
    {"off", "uart-1", RADIO_MUX_MODE_OTBR},     // a stop
};

// The PUT {"mode": <mode>, <extra>}.
static radio_mux_set_req_t mode_and(const char *mode, const char *extra)
{
    char json[192];

    snprintf(json, sizeof(json), "{\"mode\":\"%s\",%s}", mode, extra);
    return proxy_req(json);
}

TEST_CASE("On a start, move or stop of Thread on a wired radio that also carries a label: 400 with the label or pins "
          "detail", "[device_api]")
{
    for (size_t i = 0; i < sizeof(thread_changes) / sizeof(thread_changes[0]); i++) {
        const radio_mux_set_req_t req = mode_and(thread_changes[i].mode, "\"label\":\"Bench radio\"");

        TEST_ASSERT_EQUAL_STRING_MESSAGE(LABEL_OR_PINS_DETAIL,
                                         device_api_channel_move_refusal(&req, "uart-1", thread_changes[i].otbr_id, 0,
                                                                         thread_changes[i].current, &wired_pins),
                                         thread_changes[i].mode);
    }
}

TEST_CASE("On a start, move or stop of Thread on a wired radio that also carries new pins: 400 with the label or pins "
          "detail", "[device_api]")
{
    static const char *const pins[] = {
        "\"pins\":{\"tx\":2,\"rx\":3,\"reset\":20}", // other pins
        "\"pins\":{\"tx\":23,\"rx\":21}",            // the reset pin left out: unwired
    };

    for (size_t i = 0; i < sizeof(thread_changes) / sizeof(thread_changes[0]); i++) {
        for (size_t j = 0; j < sizeof(pins) / sizeof(pins[0]); j++) {
            const radio_mux_set_req_t req = mode_and(thread_changes[i].mode, pins[j]);

            TEST_ASSERT_EQUAL_STRING_MESSAGE(LABEL_OR_PINS_DETAIL,
                                             device_api_channel_move_refusal(&req, "uart-1", thread_changes[i].otbr_id,
                                                                             0, thread_changes[i].current, &wired_pins),
                                             pins[j]);
        }
    }
}

TEST_CASE("On a start, move or stop of Thread on a wired radio with its stored pins again: accepted (no pins change)",
          "[device_api]")
{
    static const char *const pins[] = {
        "\"pins\":{\"tx\":23,\"rx\":21,\"reset\":20}",
        "\"pins\":{\"tx\":23,\"rx\":21,\"rts\":null,\"cts\":null,\"reset\":20}",
    };

    for (size_t i = 0; i < sizeof(thread_changes) / sizeof(thread_changes[0]); i++) {
        for (size_t j = 0; j < sizeof(pins) / sizeof(pins[0]); j++) {
            const radio_mux_set_req_t req = mode_and(thread_changes[i].mode, pins[j]);

            TEST_ASSERT_NULL_MESSAGE(device_api_channel_move_refusal(&req, "uart-1", thread_changes[i].otbr_id, 0,
                                                                     thread_changes[i].current, &wired_pins), pins[j]);
        }
    }
}

TEST_CASE("On a label or new pins on a wired radio without a start, move or stop: accepted", "[device_api]")
{
    radio_mux_set_req_t req = proxy_req("{\"label\":\"Bench radio\"}");

    TEST_ASSERT_NULL(device_api_channel_move_refusal(&req, "uart-1", "builtin-c6", 0, RADIO_MUX_MODE_OFF, &wired_pins));
    req = proxy_req("{\"mode\":\"rcp-proxy\",\"label\":\"Bench radio\"}"); // another mode than otbr: no move
    TEST_ASSERT_NULL(device_api_channel_move_refusal(&req, "uart-1", "builtin-c6", 0, RADIO_MUX_MODE_OFF, &wired_pins));
    req = proxy_req("{\"mode\":\"otbr\",\"label\":\"Bench radio\"}"); // already there: no move
    TEST_ASSERT_NULL(device_api_channel_move_refusal(&req, "uart-1", "uart-1", 0, RADIO_MUX_MODE_OTBR, &wired_pins));
    req = proxy_req("{\"pins\":{\"tx\":2,\"rx\":3}}"); // no mode on the OTBR channel: no stop (the mux says in_use)
    TEST_ASSERT_NULL(device_api_channel_move_refusal(&req, "uart-1", "uart-1", 0, RADIO_MUX_MODE_OTBR, &wired_pins));
}

TEST_CASE("On a start of Thread with a label or pins on a channel that is not a wired radio: left to the mux",
          "[device_api]")
{
    radio_mux_set_req_t req = proxy_req("{\"mode\":\"otbr\",\"label\":\"Bench radio\"}");

    TEST_ASSERT_NULL(device_api_channel_move_refusal(&req, "usb-1", "builtin-c6", 0, RADIO_MUX_MODE_OFF, NULL));
    req = proxy_req("{\"mode\":\"otbr\",\"pins\":{\"tx\":2,\"rx\":3}}");
    TEST_ASSERT_NULL(device_api_channel_move_refusal(&req, "usb-1", "builtin-c6", 0, RADIO_MUX_MODE_OFF, NULL));
}

TEST_CASE("On a start of Thread on a wired radio with line settings and a label: 400 with the line or proxy detail",
          "[device_api]")
{
    const radio_mux_set_req_t req = proxy_req("{\"mode\":\"otbr\",\"baud\":115200,\"label\":\"Bench radio\"}");

    TEST_ASSERT_EQUAL_STRING("send line or proxy settings in a separate request from starting, moving or stopping Thread",
                             device_api_channel_move_refusal(&req, "uart-1", NULL, 0, RADIO_MUX_MODE_OFF, &wired_pins));
}

TEST_CASE("On a mode PUT while a move of Thread runs: 409 busy on any channel", "[device_api]")
{
    radio_mux_set_req_t req = proxy_req("{\"mode\":\"off\"}");

    TEST_ASSERT_EQUAL_STRING("OpenThread is being moved to another radio", device_api_channel_move_busy(&req, true));
    TEST_ASSERT_NULL(device_api_channel_move_busy(&req, false));
    req = proxy_req("{\"baud\":115200}"); // not a mode change
    TEST_ASSERT_NULL(device_api_channel_move_busy(&req, true));
}

/* ---- device_api_channel_port_conflict ---- */

/* Two channels: the C6 stored in rcp-proxy listening on tcp/6638, a dongle stored off with the same stored settings. */
static void port_snapshot(radio_mux_snapshot_t *s)
{
    memset(s, 0, sizeof(*s));
    s->n = 2;
    s->chans[0] = c6_chan();
    s->chans[0].mode = s->chans[0].stored_mode = RADIO_MUX_MODE_RCP_PROXY;
    s->chans[1] = usb_chan();
    s->chans[1].mode = s->chans[1].stored_mode = RADIO_MUX_MODE_OFF;
    radio_mux_proxy_defaults(&s->chans[1].proxy);
}

TEST_CASE("On rcp-proxy for a channel that would listen where another channel in rcp-proxy listens: names it",
          "[device_api]")
{
    static radio_mux_snapshot_t s;
    radio_mux_set_req_t req = proxy_req("{\"mode\":\"rcp-proxy\"}");

    port_snapshot(&s);
    TEST_ASSERT_EQUAL_STRING("builtin-c6", device_api_channel_port_conflict(&s, s.chans[1].id, &req));
}

TEST_CASE("On a port change of a channel in rcp-proxy to a port another one listens on: names it", "[device_api]")
{
    static radio_mux_snapshot_t s;
    radio_mux_set_req_t req = proxy_req("{\"rcp_proxy\":{\"port\":6638}}");

    port_snapshot(&s);
    s.chans[1].stored_mode = RADIO_MUX_MODE_RCP_PROXY;
    s.chans[1].proxy.port = 7000;
    TEST_ASSERT_EQUAL_STRING("builtin-c6", device_api_channel_port_conflict(&s, s.chans[1].id, &req));
}

TEST_CASE("On another port, adapter or direction: no conflict", "[device_api]")
{
    static radio_mux_snapshot_t s;
    radio_mux_set_req_t req = proxy_req("{\"mode\":\"rcp-proxy\",\"rcp_proxy\":{\"port\":6639}}");

    port_snapshot(&s);
    TEST_ASSERT_NULL(device_api_channel_port_conflict(&s, s.chans[1].id, &req));
    req = proxy_req("{\"mode\":\"rcp-proxy\",\"rcp_proxy\":{\"adapter\":\"udp\"}}");
    TEST_ASSERT_NULL(device_api_channel_port_conflict(&s, s.chans[1].id, &req));
    req = proxy_req("{\"mode\":\"rcp-proxy\",\"rcp_proxy\":{\"direction\":\"connect\",\"host\":\"h.local\"}}");
    TEST_ASSERT_NULL(device_api_channel_port_conflict(&s, s.chans[1].id, &req));
    req = proxy_req("{\"mode\":\"rcp-proxy\"}");
    s.chans[0].proxy.dir = RADIO_MUX_PROXY_CONNECT; // the other one dials out
    TEST_ASSERT_NULL(device_api_channel_port_conflict(&s, s.chans[1].id, &req));
}

TEST_CASE("On another channel that only stores the port (not in rcp-proxy): no conflict", "[device_api]")
{
    static radio_mux_snapshot_t s;
    radio_mux_set_req_t req = proxy_req("{\"mode\":\"rcp-proxy\"}");

    port_snapshot(&s);
    s.chans[0].stored_mode = RADIO_MUX_MODE_OTBR;
    TEST_ASSERT_NULL(device_api_channel_port_conflict(&s, s.chans[1].id, &req));
}

TEST_CASE("On an unplugged channel stored in rcp-proxy on the port: a conflict (it listens again on return)",
          "[device_api]")
{
    static radio_mux_snapshot_t s;
    radio_mux_set_req_t req = proxy_req("{\"mode\":\"rcp-proxy\"}");

    port_snapshot(&s);
    s.chans[1].stored_mode = RADIO_MUX_MODE_RCP_PROXY;
    s.chans[1].mode = RADIO_MUX_MODE_UNAVAILABLE;
    s.chans[1].present = false;
    TEST_ASSERT_EQUAL_STRING(s.chans[1].id, device_api_channel_port_conflict(&s, "builtin-c6", &req));
}

TEST_CASE("On a PUT that leaves rcp-proxy, no change of mode or port, or the channel alone: no conflict",
          "[device_api]")
{
    static radio_mux_snapshot_t s;
    radio_mux_set_req_t req = proxy_req("{\"mode\":\"off\"}");

    port_snapshot(&s);
    s.chans[1].stored_mode = RADIO_MUX_MODE_RCP_PROXY;
    TEST_ASSERT_NULL(device_api_channel_port_conflict(&s, s.chans[1].id, &req));
    req = proxy_req("{\"baud\":115200}");
    s.chans[1].stored_mode = RADIO_MUX_MODE_OFF;
    TEST_ASSERT_NULL(device_api_channel_port_conflict(&s, s.chans[1].id, &req)); // stays off
    req = proxy_req("{\"mode\":\"rcp-proxy\"}");
    s.n = 1;
    TEST_ASSERT_NULL(device_api_channel_port_conflict(&s, "builtin-c6", &req)); // itself only
    TEST_ASSERT_NULL(device_api_channel_port_conflict(&s, "usb-unknown", &req)); // not in the list
}

/* ---- device_api_channel_is_move, device_api_channel_retry_otbr ---- */

TEST_CASE("On a PUT of otbr while another channel has it: it is a move (the long-operation slot)", "[device_api]")
{
    radio_mux_set_req_t req = proxy_req("{\"mode\":\"otbr\"}");

    TEST_ASSERT_TRUE(device_api_channel_is_move(&req, "usb-10c4-ea60", "builtin-c6", 0, RADIO_MUX_MODE_OFF));
    TEST_ASSERT_FALSE(device_api_channel_is_move(&req, "builtin-c6", "builtin-c6", 0, RADIO_MUX_MODE_OTBR));    // already there
    req = proxy_req("{\"mode\":\"off\"}");
    TEST_ASSERT_FALSE(device_api_channel_is_move(&req, "usb-10c4-ea60", "builtin-c6", 0, RADIO_MUX_MODE_OFF));
    req = proxy_req("{\"baud\":115200}");
    TEST_ASSERT_FALSE(device_api_channel_is_move(&req, "usb-10c4-ea60", "builtin-c6", 0, RADIO_MUX_MODE_OFF));
    TEST_ASSERT_FALSE(device_api_channel_is_move(&req, "builtin-c6", "builtin-c6", 0, RADIO_MUX_MODE_OTBR));
}

TEST_CASE("On a PUT of otbr while no channel has it: a start, run like a move (the long-operation slot)",
          "[device_api]")
{
    const radio_mux_set_req_t req = proxy_req("{\"mode\":\"otbr\"}");

    TEST_ASSERT_TRUE(device_api_channel_is_move(&req, "builtin-c6", NULL, 0, RADIO_MUX_MODE_OFF));
}

TEST_CASE("On a PUT of off or rcp-proxy on the OTBR channel: a stop, run like a move (the long-operation slot)",
          "[device_api]")
{
    radio_mux_set_req_t req = proxy_req("{\"mode\":\"off\"}");

    TEST_ASSERT_TRUE(device_api_channel_is_move(&req, "builtin-c6", "builtin-c6", 0, RADIO_MUX_MODE_OTBR));
    req = proxy_req("{\"mode\":\"rcp-proxy\"}");
    TEST_ASSERT_TRUE(device_api_channel_is_move(&req, "builtin-c6", "builtin-c6", 0, RADIO_MUX_MODE_OTBR));
}

TEST_CASE("On a PUT of a rebooting mode (ziggurat) on the OTBR channel: not a stop, as the mux's APPLY_REBOOT comes first",
          "[device_api]")
{
    const uint32_t reboots = RADIO_MUX_MODE_BIT(RADIO_MUX_MODE_ZIGGURAT);
    radio_mux_set_req_t req = proxy_req("{\"mode\":\"ziggurat\"}");

    TEST_ASSERT_FALSE(device_api_channel_is_move(&req, "builtin-c6", "builtin-c6", reboots, RADIO_MUX_MODE_OTBR));
    TEST_ASSERT_TRUE(device_api_channel_is_move(&req, "builtin-c6", "builtin-c6", 0, RADIO_MUX_MODE_OTBR)); // no consumer reboots: a stop
    req = proxy_req("{\"mode\":\"off\"}");
    TEST_ASSERT_TRUE(device_api_channel_is_move(&req, "builtin-c6", "builtin-c6", reboots, RADIO_MUX_MODE_OTBR)); // off does not reboot: still a stop
    req = proxy_req("{\"mode\":\"otbr\"}");
    TEST_ASSERT_TRUE(device_api_channel_is_move(&req, "usb-1", "builtin-c6", reboots, RADIO_MUX_MODE_OFF)); // a move is decided before reboots
}

TEST_CASE("On a PUT of otbr on a channel leaving a rebooting mode (ziggurat): not a start, as the mux's APPLY_REBOOT "
          "comes first", "[device_api]")
{
    const uint32_t reboots = RADIO_MUX_MODE_BIT(RADIO_MUX_MODE_ZIGGURAT);
    radio_mux_set_req_t req = proxy_req("{\"mode\":\"otbr\"}");

    TEST_ASSERT_FALSE(device_api_channel_is_move(&req, "builtin-c6", NULL, reboots, RADIO_MUX_MODE_ZIGGURAT));
    TEST_ASSERT_TRUE(device_api_channel_is_move(&req, "builtin-c6", NULL, 0, RADIO_MUX_MODE_ZIGGURAT)); // no reboot: a start
    TEST_ASSERT_TRUE(device_api_channel_is_move(&req, "builtin-c6", NULL, reboots, RADIO_MUX_MODE_OFF)); // from off: a start
    req = proxy_req("{\"mode\":\"otbr\",\"baud\":460800}");
    TEST_ASSERT_NULL(device_api_channel_move_refusal(&req, "builtin-c6", NULL, reboots, RADIO_MUX_MODE_ZIGGURAT, NULL));
}

TEST_CASE("On a PUT of ziggurat with settings on the OTBR channel while ziggurat reboots: the settings are not refused",
          "[device_api]")
{
    const radio_mux_set_req_t req = proxy_req("{\"mode\":\"ziggurat\",\"baud\":115200}");

    TEST_ASSERT_NULL(device_api_channel_move_refusal(&req, "builtin-c6", "builtin-c6", RADIO_MUX_MODE_BIT(RADIO_MUX_MODE_ZIGGURAT), RADIO_MUX_MODE_OTBR, NULL));
    TEST_ASSERT_NOT_NULL(device_api_channel_move_refusal(&req, "builtin-c6", "builtin-c6", 0, RADIO_MUX_MODE_OTBR, NULL));
}

TEST_CASE("On a PUT of otbr on the OTBR channel in RADIO_FAULT: OpenThread's start is retried", "[device_api]")
{
    radio_mux_set_req_t req = proxy_req("{\"mode\":\"otbr\"}");

    TEST_ASSERT_TRUE(device_api_channel_retry_otbr(&req, RADIO_MUX_APPLY, "usb-1", "usb-1", BR_MODE_RADIO_FAULT));
    TEST_ASSERT_FALSE(device_api_channel_retry_otbr(&req, RADIO_MUX_APPLY, "usb-1", "usb-1", BR_MODE_BR_RUNNING));
    TEST_ASSERT_FALSE(device_api_channel_retry_otbr(&req, RADIO_MUX_REFUSE_BUSY, "usb-1", "usb-1", BR_MODE_RADIO_FAULT));
    TEST_ASSERT_FALSE(device_api_channel_retry_otbr(&req, RADIO_MUX_APPLY, "usb-2", "usb-1", BR_MODE_RADIO_FAULT));
    TEST_ASSERT_FALSE(device_api_channel_retry_otbr(&req, RADIO_MUX_APPLY, "usb-1", NULL, BR_MODE_RADIO_FAULT));
    req = proxy_req("{\"baud\":115200}");
    TEST_ASSERT_FALSE(device_api_channel_retry_otbr(&req, RADIO_MUX_APPLY, "usb-1", "usb-1", BR_MODE_RADIO_FAULT));
}

/* ---- device_api_channels_overlay_board ---- */

// The board as fill_channels sees it, without a move or a refused stop.
static void board_view(radio_mux_snapshot_t *s, const char *otbr_id, int mode, const char *fault_reason)
{
    const device_api_board_view_t b = {.otbr_id = otbr_id, .mode = mode, .fault_reason = fault_reason};

    device_api_channels_overlay_board(s, &b);
}

TEST_CASE("On RADIO_FAULT: the running OTBR channel shows fault with the board's reason", "[device_api]")
{
    static radio_mux_snapshot_t s;

    memset(&s, 0, sizeof(s));
    s.n = 2;
    s.chans[0] = c6_chan();
    s.chans[1] = usb_chan();
    board_view(&s, "builtin-c6", BR_MODE_RADIO_FAULT, "rcp incompatible");
    TEST_ASSERT_EQUAL(RADIO_MUX_STATE_FAULT, s.chans[0].state);
    TEST_ASSERT_EQUAL_STRING("rcp incompatible", s.chans[0].reason);
    TEST_ASSERT_EQUAL(RADIO_MUX_STATE_RUNNING, s.chans[1].state); // not the OTBR channel
}

TEST_CASE("On any other mode or no OTBR channel: the channels are left as the mux says", "[device_api]")
{
    static radio_mux_snapshot_t s;

    memset(&s, 0, sizeof(s));
    s.n = 1;
    s.chans[0] = c6_chan();
    board_view(&s, "builtin-c6", BR_MODE_BR_RUNNING, "");
    board_view(&s, NULL, BR_MODE_RADIO_FAULT, "x");
    board_view(&s, NULL, BR_MODE_STARTING, "");
    TEST_ASSERT_EQUAL(RADIO_MUX_STATE_RUNNING, s.chans[0].state);
    TEST_ASSERT_EQUAL_STRING("", s.chans[0].reason);
    s.chans[0].state = RADIO_MUX_STATE_BUSY; // a C6 job: its own state wins
    board_view(&s, "builtin-c6", BR_MODE_RADIO_FAULT, "x");
    board_view(&s, "builtin-c6", BR_MODE_STARTING, "");
    TEST_ASSERT_EQUAL(RADIO_MUX_STATE_BUSY, s.chans[0].state);
}

TEST_CASE("On STARTING: the running OTBR channel shows starting until OpenThread runs", "[device_api]")
{
    static radio_mux_snapshot_t s;

    memset(&s, 0, sizeof(s));
    s.n = 2;
    s.chans[0] = c6_chan();
    s.chans[1] = usb_chan();
    board_view(&s, "builtin-c6", BR_MODE_STARTING, "");
    TEST_ASSERT_EQUAL(RADIO_MUX_STATE_STARTING, s.chans[0].state);
    TEST_ASSERT_EQUAL(RADIO_MUX_STATE_RUNNING, s.chans[1].state); // not the OTBR channel
}

TEST_CASE("On STARTING during a move, start or stop: the channels are left as the mux says", "[device_api]")
{
    static radio_mux_snapshot_t s;
    const device_api_board_view_t b = {
        .otbr_id = "builtin-c6", .mode = BR_MODE_STARTING, .fault_reason = "", .moving = true,
    };

    memset(&s, 0, sizeof(s));
    s.n = 1;
    s.chans[0] = c6_chan();
    device_api_channels_overlay_board(&s, &b);
    TEST_ASSERT_EQUAL(RADIO_MUX_STATE_RUNNING, s.chans[0].state); // the move's own target shows starting (lease)
}

TEST_CASE("On a refused stop of OpenThread: its running channel shows the reason as its error", "[device_api]")
{
    static radio_mux_snapshot_t s;
    const device_api_board_view_t b = {
        .otbr_id = "builtin-c6", .mode = BR_MODE_BR_RUNNING, .fault_reason = "",
        .refused_id = "builtin-c6", .refused_reason = "drain_timeout",
    };

    memset(&s, 0, sizeof(s));
    s.n = 2;
    s.chans[0] = c6_chan();
    s.chans[1] = usb_chan();
    device_api_channels_overlay_board(&s, &b);
    TEST_ASSERT_EQUAL(RADIO_MUX_STATE_RUNNING, s.chans[0].state);
    TEST_ASSERT_EQUAL_STRING("drain_timeout", s.chans[0].reason);
    TEST_ASSERT_EQUAL_STRING("", s.chans[1].reason);
}

TEST_CASE("On a refused stop of a channel that no longer runs otbr, or has a reason of its own: nothing changes",
          "[device_api]")
{
    static radio_mux_snapshot_t s;
    device_api_board_view_t b = {
        .otbr_id = "builtin-c6", .mode = BR_MODE_BR_RUNNING, .fault_reason = "",
        .refused_id = "usb-10c4-ea60-abc123", .refused_reason = "drain_timeout",
    };

    memset(&s, 0, sizeof(s));
    s.n = 2;
    s.chans[0] = c6_chan();
    s.chans[1] = usb_chan(); // rcp-proxy now
    device_api_channels_overlay_board(&s, &b);
    TEST_ASSERT_EQUAL_STRING("", s.chans[1].reason);
    b.refused_id = "builtin-c6";
    strcpy(s.chans[0].reason, "flow control not supported");
    device_api_channels_overlay_board(&s, &b);
    TEST_ASSERT_EQUAL_STRING("flow control not supported", s.chans[0].reason);
}

/* ---- device_api_channel_proxy_off_first: otbr on a channel that runs rcp-proxy (spec 3.11) ---- */

TEST_CASE("On otbr moved to a channel that runs rcp-proxy: rcp-proxy goes off first", "[device_api]")
{
    const radio_mux_set_req_t req = proxy_req("{\"mode\":\"otbr\"}");

    TEST_ASSERT_TRUE(device_api_channel_proxy_off_first(&req, "usb-1", "builtin-c6", 0, RADIO_MUX_MODE_RCP_PROXY));
}

TEST_CASE("On otbr started on a channel that runs rcp-proxy (no channel has otbr): rcp-proxy goes off first",
          "[device_api]")
{
    const radio_mux_set_req_t req = proxy_req("{\"mode\":\"otbr\"}");

    TEST_ASSERT_TRUE(device_api_channel_proxy_off_first(&req, "usb-1", NULL, 0, RADIO_MUX_MODE_RCP_PROXY));
}

TEST_CASE("On otbr for a channel that is off: nothing goes off first", "[device_api]")
{
    const radio_mux_set_req_t req = proxy_req("{\"mode\":\"otbr\"}");

    TEST_ASSERT_FALSE(device_api_channel_proxy_off_first(&req, "usb-1", "builtin-c6", 0, RADIO_MUX_MODE_OFF));
}

TEST_CASE("On another mode for a channel that runs rcp-proxy: nothing goes off first", "[device_api]")
{
    const radio_mux_set_req_t req = proxy_req("{\"mode\":\"off\"}");

    TEST_ASSERT_FALSE(device_api_channel_proxy_off_first(&req, "usb-1", "builtin-c6", 0, RADIO_MUX_MODE_RCP_PROXY));
}

TEST_CASE("On otbr for the channel that already runs it: nothing goes off first", "[device_api]")
{
    const radio_mux_set_req_t req = proxy_req("{\"mode\":\"otbr\"}");

    TEST_ASSERT_FALSE(device_api_channel_proxy_off_first(&req, "usb-1", "usb-1", 0, RADIO_MUX_MODE_OTBR));
}

/* ---- wired radios (kind uart): device_api_channels_json ---- */

/* A wired radio: uart-1 on UART 2, tx 23, rx 24, reset 32, no flow pins, stored off. */
static radio_mux_chan_info_t uart_chan(void)
{
    radio_mux_chan_info_t c = {
        .kind = RADIO_MUX_KIND_UART,
        .present = true,
        .supported = true,
        .mode = RADIO_MUX_MODE_OFF,
        .stored_mode = RADIO_MUX_MODE_OFF,
        .state = RADIO_MUX_STATE_STARTING,
        .line = {.baud = 460800, .flow_control = false},
        .caps = {.firmware_update = false, .hw_reset = true, .flow_control = false},
        .chan_state = RADIO_MUX_CS_READY,
        .open = true,
        .uart = {.index = 0, .pins = {.pin = {23, 24, -1, -1, 32}}},
    };

    strcpy(c.id, "uart-1");
    strcpy(c.label, "Zigbee dongle");
    radio_mux_proxy_defaults(&c.proxy);
    return c;
}

/* The channel at `i` of the rendered body, as parsed JSON (the caller deletes the root). */
static cJSON *rendered_channel(cJSON **root, int i)
{
    *root = cJSON_Parse(body);
    TEST_ASSERT_NOT_NULL(*root);
    return cJSON_GetArrayItem(cJSON_GetObjectItem(*root, "channels"), i);
}

TEST_CASE("A wired radio: \"kind\" is \"uart\" and \"usb\" is null", "[device_api]")
{
    radio_mux_chan_info_t c = uart_chan();
    cJSON *root;

    TEST_ASSERT_GREATER_THAN(0, render_one(&c));
    const cJSON *ch = rendered_channel(&root, 0);

    TEST_ASSERT_EQUAL_STRING("uart", cJSON_GetObjectItem(ch, "kind")->valuestring);
    TEST_ASSERT_TRUE(cJSON_IsNull(cJSON_GetObjectItem(ch, "usb")));
    TEST_ASSERT_TRUE(cJSON_IsNull(cJSON_GetObjectItem(ch, "usb_owner")));
    TEST_ASSERT_EQUAL_STRING("Zigbee dongle", cJSON_GetObjectItem(ch, "label")->valuestring);
    cJSON_Delete(root);
}

TEST_CASE("A wired radio: \"uart\" has the port (2 + index) and the pins, unwired roles null", "[device_api]")
{
    radio_mux_chan_info_t c = uart_chan();
    cJSON *root;

    TEST_ASSERT_GREATER_THAN(0, render_one(&c));
    const cJSON *u = cJSON_GetObjectItem(rendered_channel(&root, 0), "uart");
    const cJSON *pins = cJSON_GetObjectItem(u, "pins");

    TEST_ASSERT_EQUAL(2, cJSON_GetObjectItem(u, "port")->valueint);
    TEST_ASSERT_EQUAL(23, cJSON_GetObjectItem(pins, "tx")->valueint);
    TEST_ASSERT_EQUAL(24, cJSON_GetObjectItem(pins, "rx")->valueint);
    TEST_ASSERT_TRUE(cJSON_IsNull(cJSON_GetObjectItem(pins, "rts")));
    TEST_ASSERT_TRUE(cJSON_IsNull(cJSON_GetObjectItem(pins, "cts")));
    TEST_ASSERT_EQUAL(32, cJSON_GetObjectItem(pins, "reset")->valueint);
    TEST_ASSERT_EQUAL(5, cJSON_GetArraySize(pins));
    cJSON_Delete(root);
}

TEST_CASE("A wired radio: \"uart\" carries \"locked\", false unless the jumper locked it", "[device_api]")
{
    radio_mux_chan_info_t c = uart_chan();
    cJSON *root;

    TEST_ASSERT_GREATER_THAN(0, render_one(&c));
    TEST_ASSERT_TRUE(cJSON_IsFalse(cJSON_GetObjectItem(cJSON_GetObjectItem(rendered_channel(&root, 0), "uart"), "locked")));
    cJSON_Delete(root);
    c.uart.locked = true;
    TEST_ASSERT_GREATER_THAN(0, render_one(&c));
    TEST_ASSERT_TRUE(cJSON_IsTrue(cJSON_GetObjectItem(cJSON_GetObjectItem(rendered_channel(&root, 0), "uart"), "locked")));
    cJSON_Delete(root);
}

TEST_CASE("The second wired radio: \"port\" is 3 and flow pins show", "[device_api]")
{
    radio_mux_chan_info_t c = uart_chan();
    cJSON *root;

    strcpy(c.id, "uart-2");
    c.uart.index = 1;
    c.uart.pins = (radio_mux_uart_pins_t) {
        .pin = {10, 11, 12, 13, -1}
    };
    TEST_ASSERT_GREATER_THAN(0, render_one(&c));
    const cJSON *u = cJSON_GetObjectItem(rendered_channel(&root, 0), "uart");
    const cJSON *pins = cJSON_GetObjectItem(u, "pins");

    TEST_ASSERT_EQUAL(3, cJSON_GetObjectItem(u, "port")->valueint);
    TEST_ASSERT_EQUAL(12, cJSON_GetObjectItem(pins, "rts")->valueint);
    TEST_ASSERT_EQUAL(13, cJSON_GetObjectItem(pins, "cts")->valueint);
    TEST_ASSERT_TRUE(cJSON_IsNull(cJSON_GetObjectItem(pins, "reset")));
    cJSON_Delete(root);
}

TEST_CASE("A built-in or USB channel: \"uart\" is null", "[device_api]")
{
    const radio_mux_chan_info_t c6 = c6_chan();
    const radio_mux_chan_info_t usb = usb_chan();
    cJSON *root;

    TEST_ASSERT_GREATER_THAN(0, render_one(&c6));
    TEST_ASSERT_TRUE(cJSON_IsNull(cJSON_GetObjectItem(rendered_channel(&root, 0), "uart")));
    cJSON_Delete(root);
    TEST_ASSERT_GREATER_THAN(0, render_one(&usb));
    TEST_ASSERT_TRUE(cJSON_IsNull(cJSON_GetObjectItem(rendered_channel(&root, 0), "uart")));
    TEST_ASSERT_EQUAL_STRING("usb", cJSON_GetObjectItem(rendered_channel(&root, 0), "kind")->valuestring);
    cJSON_Delete(root);
}

TEST_CASE("Any snapshot: the top level has \"uart_max\": 2", "[device_api]")
{
    static radio_mux_snapshot_t s;

    memset(&s, 0, sizeof(s));
    s.available_modes = MODES_BUILT_IN;
    TEST_ASSERT_GREATER_THAN(0, device_api_channels_json(body, sizeof(body), &s));
    cJSON *root = cJSON_Parse(body);

    TEST_ASSERT_NOT_NULL(root);
    TEST_ASSERT_EQUAL(2, cJSON_GetObjectItem(root, "uart_max")->valueint);
    cJSON_Delete(root);
}

TEST_CASE("A single wired channel (the POST and PUT reply): has \"uart\" too", "[device_api]")
{
    const radio_mux_chan_info_t c = uart_chan();
    char one[DEVICE_API_CHANNEL_BODY_MAX];

    TEST_ASSERT_GREATER_THAN(0, device_api_channel_json(one, sizeof(one), &c, false));
    cJSON *root = cJSON_Parse(one);

    TEST_ASSERT_NOT_NULL(root);
    TEST_ASSERT_EQUAL_STRING("uart", cJSON_GetObjectItem(root, "kind")->valuestring);
    TEST_ASSERT_EQUAL(2, cJSON_GetObjectItem(cJSON_GetObjectItem(root, "uart"), "port")->valueint);
    cJSON_Delete(root);
}

TEST_CASE("The largest snapshot with two wired radios: still fits DEVICE_API_CHANNELS_BODY_MAX", "[device_api]")
{
    static radio_mux_snapshot_t s;

    memset(&s, 0, sizeof(s));
    s.available_modes = MODES_BUILT_IN;
    s.n = RADIO_MUX_CHANNELS_MAX;
    for (size_t i = 0; i < s.n; i++) {
        s.chans[i] = usb_chan();
        memset(s.chans[i].label, 'a', RADIO_MUX_LABEL_MAX - 1);
        s.chans[i].label[RADIO_MUX_LABEL_MAX - 1] = '\0';
    }
    for (size_t i = 0; i < RADIO_MUX_UART_MAX; i++) {
        s.chans[1 + i] = uart_chan();
        s.chans[1 + i].uart.index = (int8_t)i;
        s.chans[1 + i].uart.pins = (radio_mux_uart_pins_t) {
            .pin = {54, 53, 52, 51, 50}
        };
        s.chans[1 + i].id[5] = (char)('1' + i);
        memset(s.chans[1 + i].label, 'a', RADIO_MUX_LABEL_MAX - 1);
        s.chans[1 + i].label[RADIO_MUX_LABEL_MAX - 1] = '\0';
    }
    TEST_ASSERT_GREATER_THAN(0, device_api_channels_json(body, sizeof(body), &s));
}

/* ---- device_api_channel_post_parse ---- */

static esp_err_t post(const char *json, char label[RADIO_MUX_LABEL_MAX], radio_mux_uart_pins_t *pins,
                      radio_mux_set_req_t *line, const char **bad)
{
    memset(label, 0xa5, RADIO_MUX_LABEL_MAX);
    memset(pins, 0xa5, sizeof(*pins));
    memset(line, 0xa5, sizeof(*line));
    *bad = "untouched";
    return device_api_channel_post_parse(json, label, pins, line, bad);
}

#define POST_BODY(pins) "{\"kind\":\"uart\",\"label\":\"Radio\",\"pins\":" pins "}"

TEST_CASE("POST, valid body: fills the label and the pins, no line settings", "[device_api]")
{
    char label[RADIO_MUX_LABEL_MAX];
    radio_mux_uart_pins_t pins;
    radio_mux_set_req_t line;
    const char *bad;

    TEST_ASSERT_EQUAL(ESP_OK, post(POST_BODY("{\"tx\":23,\"rx\":24,\"reset\":32}"), label, &pins, &line, &bad));
    TEST_ASSERT_NULL(bad);
    TEST_ASSERT_EQUAL_STRING("Radio", label);
    TEST_ASSERT_EQUAL(23, pins.pin[RADIO_MUX_UART_ROLE_TX]);
    TEST_ASSERT_EQUAL(24, pins.pin[RADIO_MUX_UART_ROLE_RX]);
    TEST_ASSERT_EQUAL(-1, pins.pin[RADIO_MUX_UART_ROLE_RTS]);
    TEST_ASSERT_EQUAL(-1, pins.pin[RADIO_MUX_UART_ROLE_CTS]);
    TEST_ASSERT_EQUAL(32, pins.pin[RADIO_MUX_UART_ROLE_RESET]);
    TEST_ASSERT_FALSE(line.has_baud);
    TEST_ASSERT_FALSE(line.has_flow);
    TEST_ASSERT_FALSE(line.has_mode);
}

TEST_CASE("POST, baud and flow_control given: line has them", "[device_api]")
{
    char label[RADIO_MUX_LABEL_MAX];
    radio_mux_uart_pins_t pins;
    radio_mux_set_req_t line;
    const char *bad;

    TEST_ASSERT_EQUAL(ESP_OK, post("{\"kind\":\"uart\",\"label\":\"R\",\"pins\":{\"tx\":1,\"rx\":2,\"rts\":3,\"cts\":4},"
                                   "\"baud\":115200,\"flow_control\":true}", label, &pins, &line, &bad));
    TEST_ASSERT_TRUE(line.has_baud);
    TEST_ASSERT_EQUAL(115200, line.baud);
    TEST_ASSERT_TRUE(line.has_flow);
    TEST_ASSERT_TRUE(line.flow);
    TEST_ASSERT_EQUAL(3, pins.pin[RADIO_MUX_UART_ROLE_RTS]);
    TEST_ASSERT_EQUAL(4, pins.pin[RADIO_MUX_UART_ROLE_CTS]);
}

TEST_CASE("POST, pins 0 and 54 and null for an optional role: accepted", "[device_api]")
{
    char label[RADIO_MUX_LABEL_MAX];
    radio_mux_uart_pins_t pins;
    radio_mux_set_req_t line;
    const char *bad;

    TEST_ASSERT_EQUAL(ESP_OK, post(POST_BODY("{\"tx\":0,\"rx\":54,\"rts\":null,\"cts\":null,\"reset\":null}"), label,
                                   &pins, &line, &bad));
    TEST_ASSERT_EQUAL(0, pins.pin[RADIO_MUX_UART_ROLE_TX]);
    TEST_ASSERT_EQUAL(54, pins.pin[RADIO_MUX_UART_ROLE_RX]);
    TEST_ASSERT_EQUAL(-1, pins.pin[RADIO_MUX_UART_ROLE_RESET]);
}

TEST_CASE("POST, kind missing or not \"uart\": bad field kind", "[device_api]")
{
    static const char *const bodies[] = {
        "{\"label\":\"R\",\"pins\":{\"tx\":1,\"rx\":2}}",
        "{\"kind\":\"usb\",\"label\":\"R\",\"pins\":{\"tx\":1,\"rx\":2}}",
        "{\"kind\":1,\"label\":\"R\",\"pins\":{\"tx\":1,\"rx\":2}}",
        "{\"kind\":null,\"label\":\"R\",\"pins\":{\"tx\":1,\"rx\":2}}",
    };

    for (size_t i = 0; i < sizeof(bodies) / sizeof(bodies[0]); i++) {
        char label[RADIO_MUX_LABEL_MAX];
        radio_mux_uart_pins_t pins;
        radio_mux_set_req_t line;
        const char *bad;

        TEST_ASSERT_EQUAL_MESSAGE(ESP_ERR_INVALID_ARG, post(bodies[i], label, &pins, &line, &bad), bodies[i]);
        TEST_ASSERT_EQUAL_STRING_MESSAGE("kind", bad, bodies[i]);
    }
}

TEST_CASE("POST, label missing, empty, not a string or 48 bytes or longer: bad field label", "[device_api]")
{
    char long48[RADIO_MUX_LABEL_MAX + 40];
    char with_long[RADIO_MUX_LABEL_MAX + 100];

    memset(long48, 'x', RADIO_MUX_LABEL_MAX);
    long48[RADIO_MUX_LABEL_MAX] = '\0';
    snprintf(with_long, sizeof(with_long), "{\"kind\":\"uart\",\"label\":\"%s\",\"pins\":{\"tx\":1,\"rx\":2}}", long48);
    const char *const bodies[] = {
        "{\"kind\":\"uart\",\"pins\":{\"tx\":1,\"rx\":2}}",
        "{\"kind\":\"uart\",\"label\":\"\",\"pins\":{\"tx\":1,\"rx\":2}}",
        "{\"kind\":\"uart\",\"label\":5,\"pins\":{\"tx\":1,\"rx\":2}}",
        with_long,
    };

    for (size_t i = 0; i < sizeof(bodies) / sizeof(bodies[0]); i++) {
        char label[RADIO_MUX_LABEL_MAX];
        radio_mux_uart_pins_t pins;
        radio_mux_set_req_t line;
        const char *bad;

        TEST_ASSERT_EQUAL_MESSAGE(ESP_ERR_INVALID_ARG, post(bodies[i], label, &pins, &line, &bad), bodies[i]);
        TEST_ASSERT_EQUAL_STRING_MESSAGE("label", bad, bodies[i]);
    }
}

TEST_CASE("POST, label of 47 bytes: accepted whole", "[device_api]")
{
    char label[RADIO_MUX_LABEL_MAX];
    radio_mux_uart_pins_t pins;
    radio_mux_set_req_t line;
    const char *bad;
    char text[RADIO_MUX_LABEL_MAX + 100];
    char want[RADIO_MUX_LABEL_MAX];

    memset(want, 'y', RADIO_MUX_LABEL_MAX - 1);
    want[RADIO_MUX_LABEL_MAX - 1] = '\0';
    snprintf(text, sizeof(text), "{\"kind\":\"uart\",\"label\":\"%s\",\"pins\":{\"tx\":1,\"rx\":2}}", want);
    TEST_ASSERT_EQUAL(ESP_OK, post(text, label, &pins, &line, &bad));
    TEST_ASSERT_EQUAL_STRING(want, label);
}

TEST_CASE("POST, pins missing or not an object: bad field pins", "[device_api]")
{
    static const char *const bodies[] = {
        "{\"kind\":\"uart\",\"label\":\"R\"}",
        "{\"kind\":\"uart\",\"label\":\"R\",\"pins\":[1,2]}",
        "{\"kind\":\"uart\",\"label\":\"R\",\"pins\":5}",
        "{\"kind\":\"uart\",\"label\":\"R\",\"pins\":null}",
    };

    for (size_t i = 0; i < sizeof(bodies) / sizeof(bodies[0]); i++) {
        char label[RADIO_MUX_LABEL_MAX];
        radio_mux_uart_pins_t pins;
        radio_mux_set_req_t line;
        const char *bad;

        TEST_ASSERT_EQUAL_MESSAGE(ESP_ERR_INVALID_ARG, post(bodies[i], label, &pins, &line, &bad), bodies[i]);
        TEST_ASSERT_EQUAL_STRING_MESSAGE("pins", bad, bodies[i]);
    }
}

TEST_CASE("POST, a pin not an integer 0..54 or null: bad field pins.<role>", "[device_api]")
{
    static const struct {
        const char *pins;
        const char *field;
    } cases[] = {
        {"{\"tx\":4.5,\"rx\":2}", "pins.tx"},
        {"{\"tx\":1,\"rx\":\"2\"}", "pins.rx"},
        {"{\"tx\":1,\"rx\":true}", "pins.rx"},
        {"{\"tx\":55,\"rx\":2}", "pins.tx"},
        {"{\"tx\":-1,\"rx\":2}", "pins.tx"},
        {"{\"tx\":1,\"rx\":2,\"rts\":300,\"cts\":4}", "pins.rts"},
        {"{\"tx\":1,\"rx\":2,\"rts\":3,\"cts\":4294967297}", "pins.cts"},
        {"{\"tx\":1,\"rx\":2,\"reset\":[5]}", "pins.reset"},
        {"{\"tx\":1,\"rx\":2,\"reset\":1e2}", "pins.reset"},
        {"{\"tx\":1,\"rx\":2,\"reset\":false}", "pins.reset"},
        {"{\"tx\":1,\"rx\":2,\"reset\":{}}", "pins.reset"},
    };

    for (size_t i = 0; i < sizeof(cases) / sizeof(cases[0]); i++) {
        char label[RADIO_MUX_LABEL_MAX];
        radio_mux_uart_pins_t pins;
        radio_mux_set_req_t line;
        const char *bad;
        char text[160];

        snprintf(text, sizeof(text), POST_BODY("%s"), cases[i].pins);
        TEST_ASSERT_EQUAL_MESSAGE(ESP_ERR_INVALID_ARG, post(text, label, &pins, &line, &bad), text);
        TEST_ASSERT_EQUAL_STRING_MESSAGE(cases[i].field, bad, text);
    }
}

TEST_CASE("POST, an unknown key inside pins: bad field pins.<key>", "[device_api]")
{
    char label[RADIO_MUX_LABEL_MAX];
    radio_mux_uart_pins_t pins;
    radio_mux_set_req_t line;
    const char *bad;

    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, post(POST_BODY("{\"tx\":1,\"rx\":2,\"rtss\":3}"), label, &pins, &line, &bad));
    TEST_ASSERT_EQUAL_STRING("pins.rtss", bad);
}

TEST_CASE("POST, bad baud or flow_control: bad field baud or flow_control", "[device_api]")
{
    static const struct {
        const char *extra;
        const char *field;
    } cases[] = {
        {",\"baud\":12345", "baud"},
        {",\"baud\":\"115200\"", "baud"},
        {",\"baud\":0", "baud"},
        {",\"flow_control\":1", "flow_control"},
        {",\"flow_control\":\"yes\"", "flow_control"},
    };

    for (size_t i = 0; i < sizeof(cases) / sizeof(cases[0]); i++) {
        char label[RADIO_MUX_LABEL_MAX];
        radio_mux_uart_pins_t pins;
        radio_mux_set_req_t line;
        const char *bad;
        char text[160];

        snprintf(text, sizeof(text), "{\"kind\":\"uart\",\"label\":\"R\",\"pins\":{\"tx\":1,\"rx\":2}%s}", cases[i].extra);
        TEST_ASSERT_EQUAL_MESSAGE(ESP_ERR_INVALID_ARG, post(text, label, &pins, &line, &bad), text);
        TEST_ASSERT_EQUAL_STRING_MESSAGE(cases[i].field, bad, text);
    }
}

TEST_CASE("POST, unknown top-level keys: ignored", "[device_api]")
{
    char label[RADIO_MUX_LABEL_MAX];
    radio_mux_uart_pins_t pins;
    radio_mux_set_req_t line;
    const char *bad;

    TEST_ASSERT_EQUAL(ESP_OK, post("{\"kind\":\"uart\",\"label\":\"R\",\"pins\":{\"tx\":1,\"rx\":2},\"color\":\"red\","
                                   "\"mode\":\"otbr\"}", label, &pins, &line, &bad));
    TEST_ASSERT_NULL(bad);
    TEST_ASSERT_FALSE(line.has_mode);
}

TEST_CASE("POST, a body that is not a JSON object: bad field body", "[device_api]")
{
    static const char *const bodies[] = {"", "not json", "[1]", "5", "null"};

    for (size_t i = 0; i < sizeof(bodies) / sizeof(bodies[0]); i++) {
        char label[RADIO_MUX_LABEL_MAX];
        radio_mux_uart_pins_t pins;
        radio_mux_set_req_t line;
        const char *bad;

        TEST_ASSERT_EQUAL_MESSAGE(ESP_ERR_INVALID_ARG, post(bodies[i], label, &pins, &line, &bad), bodies[i]);
        TEST_ASSERT_EQUAL_STRING_MESSAGE("body", bad, bodies[i]);
    }
}

/* ---- device_api_channel_put_parse: label and pins ---- */

TEST_CASE("PUT, label given: has_label and the label", "[device_api]")
{
    radio_mux_set_req_t req;
    const char *bad;

    TEST_ASSERT_EQUAL(ESP_OK, parse("{\"label\":\"Bench radio\"}", &req, &bad));
    TEST_ASSERT_NULL(bad);
    TEST_ASSERT_TRUE(req.has_label);
    TEST_ASSERT_EQUAL_STRING("Bench radio", req.label);
    TEST_ASSERT_FALSE(req.has_pins);
}

TEST_CASE("PUT, pins given: has_pins and the pins, unwired roles -1", "[device_api]")
{
    radio_mux_set_req_t req;
    const char *bad;

    TEST_ASSERT_EQUAL(ESP_OK, parse("{\"pins\":{\"tx\":23,\"rx\":24,\"rts\":25,\"cts\":26,\"reset\":null}}", &req, &bad));
    TEST_ASSERT_NULL(bad);
    TEST_ASSERT_TRUE(req.has_pins);
    TEST_ASSERT_FALSE(req.has_label);
    TEST_ASSERT_EQUAL(23, req.pins.pin[RADIO_MUX_UART_ROLE_TX]);
    TEST_ASSERT_EQUAL(24, req.pins.pin[RADIO_MUX_UART_ROLE_RX]);
    TEST_ASSERT_EQUAL(25, req.pins.pin[RADIO_MUX_UART_ROLE_RTS]);
    TEST_ASSERT_EQUAL(26, req.pins.pin[RADIO_MUX_UART_ROLE_CTS]);
    TEST_ASSERT_EQUAL(-1, req.pins.pin[RADIO_MUX_UART_ROLE_RESET]);
}

TEST_CASE("PUT, label and mode and pins together: all three set", "[device_api]")
{
    radio_mux_set_req_t req;
    const char *bad;

    TEST_ASSERT_EQUAL(ESP_OK, parse("{\"mode\":\"off\",\"label\":\"L\",\"pins\":{\"tx\":1,\"rx\":2}}", &req, &bad));
    TEST_ASSERT_TRUE(req.has_mode);
    TEST_ASSERT_TRUE(req.has_label);
    TEST_ASSERT_TRUE(req.has_pins);
}

TEST_CASE("PUT, a bad label: bad field label", "[device_api]")
{
    static const char *const bodies[] = {"{\"label\":\"\"}", "{\"label\":3}", "{\"label\":null}",
                                         "{\"label\":\"123456789012345678901234567890123456789012345678\"}"
                                        };

    for (size_t i = 0; i < sizeof(bodies) / sizeof(bodies[0]); i++) {
        radio_mux_set_req_t req;
        const char *bad;

        TEST_ASSERT_EQUAL_MESSAGE(ESP_ERR_INVALID_ARG, parse(bodies[i], &req, &bad), bodies[i]);
        TEST_ASSERT_EQUAL_STRING_MESSAGE("label", bad, bodies[i]);
    }
}

TEST_CASE("PUT, pins not an object or a pin not an integer 0..54 or null: bad field pins or pins.<role>", "[device_api]")
{
    static const struct {
        const char *json;
        const char *field;
    } cases[] = {
        {"{\"pins\":5}", "pins"},
        {"{\"pins\":[]}", "pins"},
        {"{\"pins\":{\"tx\":4.5,\"rx\":2}}", "pins.tx"},
        {"{\"pins\":{\"tx\":1,\"rx\":55}}", "pins.rx"},
        {"{\"pins\":{\"tx\":1,\"rx\":2,\"cts\":\"3\"}}", "pins.cts"},
        {"{\"pins\":{\"tx\":1,\"rx\":2,\"reset\":-2}}", "pins.reset"},
    };

    for (size_t i = 0; i < sizeof(cases) / sizeof(cases[0]); i++) {
        radio_mux_set_req_t req;
        const char *bad;

        TEST_ASSERT_EQUAL_MESSAGE(ESP_ERR_INVALID_ARG, parse(cases[i].json, &req, &bad), cases[i].json);
        TEST_ASSERT_EQUAL_STRING_MESSAGE(cases[i].field, bad, cases[i].json);
    }
}

TEST_CASE("PUT, a body without label and pins: has_label and has_pins stay false", "[device_api]")
{
    radio_mux_set_req_t req;
    const char *bad;

    TEST_ASSERT_EQUAL(ESP_OK, parse("{\"mode\":\"off\"}", &req, &bad));
    TEST_ASSERT_FALSE(req.has_label);
    TEST_ASSERT_FALSE(req.has_pins);
}

/* ---- device_api_channel_refusal: wired radios ---- */

TEST_CASE("PIN_UNAVAILABLE, PIN_TAKEN, IN_USE, NO_FREE_PORT, NO_FREE_CHANNEL: 409 with their own codes", "[device_api]")
{
    static const struct {
        radio_mux_verdict_t v;
        const char *code;
    } cases[] = {
        {RADIO_MUX_REFUSE_PIN_UNAVAILABLE, "pin_unavailable"},
        {RADIO_MUX_REFUSE_PIN_TAKEN, "pin_taken"},
        {RADIO_MUX_REFUSE_IN_USE, "in_use"},
        {RADIO_MUX_REFUSE_NO_FREE_PORT, "no_free_port"},
        {RADIO_MUX_REFUSE_NO_FREE_CHANNEL, "no_free_channel"},
    };

    for (size_t i = 0; i < sizeof(cases) / sizeof(cases[0]); i++) {
        int status = 0;
        const char *code = NULL;

        device_api_channel_refusal(cases[i].v, &status, &code);
        TEST_ASSERT_EQUAL_MESSAGE(409, status, cases[i].code);
        TEST_ASSERT_EQUAL_STRING(cases[i].code, code);
        TEST_ASSERT_TRUE(device_api_channel_refusal_detail(cases[i].v)[0] != '\0');
    }
}

TEST_CASE("An add refused: the detail is the mux's reason, else the verdict's default", "[device_api]")
{
    TEST_ASSERT_EQUAL_STRING("GPIO 36 is a boot strap",
                             device_api_channel_add_detail(RADIO_MUX_REFUSE_PIN_UNAVAILABLE, "GPIO 36 is a boot strap"));
    TEST_ASSERT_EQUAL_STRING(device_api_channel_refusal_detail(RADIO_MUX_REFUSE_NO_FREE_PORT),
                             device_api_channel_add_detail(RADIO_MUX_REFUSE_NO_FREE_PORT, ""));
    TEST_ASSERT_EQUAL_STRING(device_api_channel_refusal_detail(RADIO_MUX_REFUSE_BAD_VALUE),
                             device_api_channel_add_detail(RADIO_MUX_REFUSE_BAD_VALUE, NULL));
}

TEST_CASE("An add the mux took but did not answer in time: 503 mux_busy, the detail says it may still be added",
          "[device_api]")
{
    int status = 0;
    const char *code = NULL;

    device_api_channel_refusal(RADIO_MUX_REFUSE_PENDING, &status, &code);
    TEST_ASSERT_EQUAL(503, status);
    TEST_ASSERT_EQUAL_STRING("mux_busy", code);
    TEST_ASSERT_NOT_NULL(strstr(device_api_channel_add_detail(RADIO_MUX_REFUSE_PENDING, ""), "may still be added"));
}

TEST_CASE("On a forget of a wired radio that is not off or is leased (ESP_ERR_INVALID_STATE): 409 in_use", "[device_api]")
{
    const device_api_error_t e = device_api_channel_forget_error(ESP_ERR_INVALID_STATE, true);

    TEST_ASSERT_EQUAL(409, e.http_status);
    TEST_ASSERT_EQUAL_STRING("in_use", e.code);
    TEST_ASSERT_NOT_NULL(strstr(e.detail, "wired"));
}

TEST_CASE("The status line of 201 is Created", "[device_api]")
{
    TEST_ASSERT_EQUAL_STRING("201 Created", device_api_status_line(201));
}
