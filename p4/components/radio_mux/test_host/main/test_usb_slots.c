// Several USB radios (spec 3.11): which USB channels are open (radio_mux_usb_open_set), what a mode change on one
// does (radio_mux_usb_admit) and what a device announced for a channel is (radio_mux_usb_plug_kind).
#include "radio_mux_core.h"
#include "unity.h"

#define N_USB 3
#define OFF RADIO_MUX_MODE_OFF
#define OTBR RADIO_MUX_MODE_OTBR
#define PROXY RADIO_MUX_MODE_RCP_PROXY

// A plugged-in, supported, mux-owned USB channel in `mode`, open or not.
static radio_mux_usb_cand_t cand(radio_mux_mode_t mode, bool is_open)
{
    return (radio_mux_usb_cand_t) {
        .present = true, .supported = true, .is_open = is_open, .by_mux = true, .mode = mode,
    };
}

/* ---- radio_mux_usb_open_set ---- */

TEST_CASE("open_set: open_max 1, the open channel stored non-off, a newcomer stored non-off: keeps the open one; the "
          "newcomer is not marked", "[radio_mux]")
{
    const radio_mux_usb_cand_t c[2] = {cand(PROXY, false), cand(OTBR, true)};
    bool open[2] = {true, true};

    TEST_ASSERT_EQUAL_UINT32(1, radio_mux_usb_open_set(c, 2, 1, open));
    TEST_ASSERT_FALSE(open[0]);
    TEST_ASSERT_TRUE(open[1]);
}

TEST_CASE("open_set: open_max 1, the open channel stored off, a newcomer stored rcp-proxy: marks the newcomer only",
          "[radio_mux]")
{
    const radio_mux_usb_cand_t c[2] = {cand(OFF, true), cand(PROXY, false)};
    bool open[2];

    TEST_ASSERT_EQUAL_UINT32(1, radio_mux_usb_open_set(c, 2, 1, open));
    TEST_ASSERT_FALSE(open[0]);
    TEST_ASSERT_TRUE(open[1]);
}

TEST_CASE("open_set: open_max 1, none open, all present in off: marks the lowest present slot", "[radio_mux]")
{
    radio_mux_usb_cand_t c[N_USB] = {cand(OFF, false), cand(OFF, false), cand(OFF, false)};
    bool open[N_USB];

    c[0].present = false;
    TEST_ASSERT_EQUAL_UINT32(1, radio_mux_usb_open_set(c, N_USB, 1, open));
    TEST_ASSERT_FALSE(open[0]);
    TEST_ASSERT_TRUE(open[1]);
    TEST_ASSERT_FALSE(open[2]);
}

TEST_CASE("open_set: open_max 1, an open channel in off and a lower one in off: keeps the open one", "[radio_mux]")
{
    const radio_mux_usb_cand_t c[2] = {cand(OFF, false), cand(OFF, true)};
    bool open[2];

    TEST_ASSERT_EQUAL_UINT32(1, radio_mux_usb_open_set(c, 2, 1, open));
    TEST_ASSERT_FALSE(open[0]);
    TEST_ASSERT_TRUE(open[1]);
}

TEST_CASE("open_set: open_max 1, two stored non-off (old NVS): marks the lower slot", "[radio_mux]")
{
    const radio_mux_usb_cand_t c[N_USB] = {cand(OFF, false), cand(PROXY, false), cand(OTBR, false)};
    bool open[N_USB];

    TEST_ASSERT_EQUAL_UINT32(1, radio_mux_usb_open_set(c, N_USB, 1, open));
    TEST_ASSERT_FALSE(open[0]);
    TEST_ASSERT_TRUE(open[1]);
    TEST_ASSERT_FALSE(open[2]);
}

TEST_CASE("open_set: open_max 2, one otbr and one rcp-proxy present: marks both", "[radio_mux]")
{
    const radio_mux_usb_cand_t c[N_USB] = {cand(OFF, false), cand(OTBR, false), cand(PROXY, true)};
    bool open[N_USB];

    TEST_ASSERT_EQUAL_UINT32(2, radio_mux_usb_open_set(c, N_USB, 2, open));
    TEST_ASSERT_FALSE(open[0]);
    TEST_ASSERT_TRUE(open[1]);
    TEST_ASSERT_TRUE(open[2]);
}

TEST_CASE("open_set: a USB/IP-owned or unsupported channel: is never marked", "[radio_mux]")
{
    radio_mux_usb_cand_t c[2] = {cand(PROXY, true), cand(OFF, false)};
    bool open[2];

    c[0].by_mux = false;
    c[1].supported = false;
    TEST_ASSERT_EQUAL_UINT32(0, radio_mux_usb_open_set(c, 2, 2, open));
    TEST_ASSERT_FALSE(open[0]);
    TEST_ASSERT_FALSE(open[1]);
}

TEST_CASE("open_set: nothing present: returns 0", "[radio_mux]")
{
    radio_mux_usb_cand_t c[2] = {cand(PROXY, false), cand(OFF, false)};
    bool open[2] = {true, true};

    c[0].present = false;
    c[1].present = false;
    TEST_ASSERT_EQUAL_UINT32(0, radio_mux_usb_open_set(c, 2, 1, open));
    TEST_ASSERT_FALSE(open[0]);
    TEST_ASSERT_FALSE(open[1]);
    TEST_ASSERT_EQUAL_UINT32(0, radio_mux_usb_open_set(c, 0, 1, open));
}

/* ---- radio_mux_usb_admit ---- */

TEST_CASE("admit: want off on a standby channel: STORE_ONLY", "[radio_mux]")
{
    const radio_mux_usb_cand_t c[2] = {cand(PROXY, true), cand(OFF, false)};
    size_t evict = 99;

    TEST_ASSERT_EQUAL(RADIO_MUX_USB_STORE_ONLY, radio_mux_usb_admit(c, 2, 1, 1, OFF, &evict));
    TEST_ASSERT_EQUAL_UINT32(2, evict);
}

TEST_CASE("admit: want rcp-proxy, open_max 1, another channel open: EVICT, evict = the open channel", "[radio_mux]")
{
    const radio_mux_usb_cand_t c[N_USB] = {cand(OFF, false), cand(OTBR, true), cand(OFF, false)};
    size_t evict = 99;

    TEST_ASSERT_EQUAL(RADIO_MUX_USB_EVICT, radio_mux_usb_admit(c, N_USB, 1, 2, PROXY, &evict));
    TEST_ASSERT_EQUAL_UINT32(1, evict);
}

TEST_CASE("admit: open_max 2, one free slot: OPEN_FREE", "[radio_mux]")
{
    const radio_mux_usb_cand_t c[2] = {cand(OTBR, true), cand(OFF, false)};
    size_t evict = 99;

    TEST_ASSERT_EQUAL(RADIO_MUX_USB_OPEN_FREE, radio_mux_usb_admit(c, 2, 2, 1, PROXY, &evict));
    TEST_ASSERT_EQUAL_UINT32(2, evict);
}

TEST_CASE("admit: the target already open: ALREADY_OPEN", "[radio_mux]")
{
    const radio_mux_usb_cand_t c[2] = {cand(OFF, false), cand(OFF, true)};
    size_t evict = 99;

    TEST_ASSERT_EQUAL(RADIO_MUX_USB_ALREADY_OPEN, radio_mux_usb_admit(c, 2, 1, 1, PROXY, &evict));
    TEST_ASSERT_EQUAL_UINT32(2, evict);
}

TEST_CASE("admit: open_max 2, both open, one stored off: EVICT picks the one stored off", "[radio_mux]")
{
    const radio_mux_usb_cand_t c[N_USB] = {cand(OTBR, true), cand(OFF, true), cand(OFF, false)};
    size_t evict = 99;

    TEST_ASSERT_EQUAL(RADIO_MUX_USB_EVICT, radio_mux_usb_admit(c, N_USB, 2, 2, PROXY, &evict));
    TEST_ASSERT_EQUAL_UINT32(1, evict);
}

TEST_CASE("admit: a USB/IP-owned, unsupported or unplugged target: STORE_ONLY", "[radio_mux]")
{
    radio_mux_usb_cand_t c[2] = {cand(OFF, true), cand(OFF, false)};
    size_t evict = 99;

    c[1].by_mux = false;
    TEST_ASSERT_EQUAL(RADIO_MUX_USB_STORE_ONLY, radio_mux_usb_admit(c, 2, 1, 1, PROXY, &evict));
    c[1] = cand(OFF, false);
    c[1].supported = false;
    TEST_ASSERT_EQUAL(RADIO_MUX_USB_STORE_ONLY, radio_mux_usb_admit(c, 2, 1, 1, PROXY, &evict));
    c[1] = cand(OFF, false);
    c[1].present = false;
    TEST_ASSERT_EQUAL(RADIO_MUX_USB_STORE_ONLY, radio_mux_usb_admit(c, 2, 1, 1, PROXY, &evict));
    TEST_ASSERT_EQUAL(RADIO_MUX_USB_STORE_ONLY, radio_mux_usb_admit(c, 2, 1, 5, PROXY, &evict));
    TEST_ASSERT_EQUAL_UINT32(2, evict);
}

/* ---- radio_mux_usb_plug_kind ---- */

TEST_CASE("plug_kind: a channel in no slot: LIST", "[radio_mux]")
{
    TEST_ASSERT_EQUAL(RADIO_MUX_USB_PLUG_LIST, radio_mux_usb_plug_kind(false, false, 3, 4));
    TEST_ASSERT_EQUAL(RADIO_MUX_USB_PLUG_LIST, radio_mux_usb_plug_kind(false, false, 3, 3));
}

TEST_CASE("plug_kind: its slot open or busy, at the same address or another: SAME (the plug-in announced twice)",
          "[radio_mux]")
{
    TEST_ASSERT_EQUAL(RADIO_MUX_USB_PLUG_SAME, radio_mux_usb_plug_kind(true, true, 3, 3));
    TEST_ASSERT_EQUAL(RADIO_MUX_USB_PLUG_SAME, radio_mux_usb_plug_kind(true, true, 3, 4));
}

TEST_CASE("plug_kind: its slot closed (the open failed), the same address: SAME", "[radio_mux]")
{
    TEST_ASSERT_EQUAL(RADIO_MUX_USB_PLUG_SAME, radio_mux_usb_plug_kind(true, false, 3, 3));
}

TEST_CASE("plug_kind: its slot closed (the open failed), a replug at another address: REPLACE", "[radio_mux]")
{
    TEST_ASSERT_EQUAL(RADIO_MUX_USB_PLUG_REPLACE, radio_mux_usb_plug_kind(true, false, 3, 4));
}
