// Several USB radios (spec 3.11): which USB channels are open (radio_mux_usb_open_set), what a mode change on one
// does (radio_mux_usb_admit), what a device announced for a channel is (radio_mux_usb_plug_kind) and which stored USB
// channels the load lists (radio_mux_chans_listed).
#include <string.h>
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

/* ---- radio_mux_chans_listed ---- */

#define REC_USB RADIO_MUX_CHANS_REC_USB
#define REC_C6 RADIO_MUX_CHANS_REC_BUILTIN
#define REC_BAD RADIO_MUX_CHANS_REC_UNREADABLE

TEST_CASE("chans_listed: room for every USB record: lists them all", "[radio_mux]")
{
    const radio_mux_chans_rec_t recs[3] = {REC_USB, REC_USB, REC_USB};
    bool listed[3] = {false, false, false};

    TEST_ASSERT_EQUAL_UINT32(3, radio_mux_chans_listed(recs, 3, 7, listed));
    TEST_ASSERT_TRUE(listed[0]);
    TEST_ASSERT_TRUE(listed[1]);
    TEST_ASSERT_TRUE(listed[2]);
}

TEST_CASE("chans_listed: two wired radios (room 5), seven USB records (an older build's): lists the first five in "
          "index order, not the last two", "[radio_mux]")
{
    const radio_mux_chans_rec_t recs[7] = {REC_USB, REC_USB, REC_USB, REC_USB, REC_USB, REC_USB, REC_USB};
    bool listed[7];

    memset(listed, 1, sizeof(listed));
    TEST_ASSERT_EQUAL_UINT32(5, radio_mux_chans_listed(recs, 7, 5, listed));
    for (size_t i = 0; i < 5; i++) {
        TEST_ASSERT_TRUE(listed[i]);
    }
    TEST_ASSERT_FALSE(listed[5]);
    TEST_ASSERT_FALSE(listed[6]);
}

TEST_CASE("chans_listed: the built-in's record: is not listed and takes no room", "[radio_mux]")
{
    const radio_mux_chans_rec_t recs[3] = {REC_USB, REC_C6, REC_USB};
    bool listed[3];

    memset(listed, 1, sizeof(listed));
    TEST_ASSERT_EQUAL_UINT32(2, radio_mux_chans_listed(recs, 3, 2, listed));
    TEST_ASSERT_TRUE(listed[0]);
    TEST_ASSERT_FALSE(listed[1]);
    TEST_ASSERT_TRUE(listed[2]);
}

TEST_CASE("chans_listed: an unreadable record: is not listed and takes no room (the next record gets the slot)",
          "[radio_mux]")
{
    const radio_mux_chans_rec_t recs[3] = {REC_BAD, REC_USB, REC_USB};
    bool listed[3];

    memset(listed, 1, sizeof(listed));
    TEST_ASSERT_EQUAL_UINT32(1, radio_mux_chans_listed(recs, 3, 1, listed));
    TEST_ASSERT_FALSE(listed[0]);
    TEST_ASSERT_TRUE(listed[1]);
    TEST_ASSERT_FALSE(listed[2]);
}

TEST_CASE("chans_listed: no room: lists none", "[radio_mux]")
{
    const radio_mux_chans_rec_t recs[2] = {REC_USB, REC_C6};
    bool listed[2];

    memset(listed, 1, sizeof(listed));
    TEST_ASSERT_EQUAL_UINT32(0, radio_mux_chans_listed(recs, 2, 0, listed));
    TEST_ASSERT_FALSE(listed[0]);
    TEST_ASSERT_FALSE(listed[1]);
}
