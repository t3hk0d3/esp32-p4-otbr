// ROM recovery plan and runner (spec 5.10) against a scripted flasher.
#include <stdarg.h>
#include <stdbool.h>
#include <stdio.h>
#include <string.h>
#include "esp_log.h"
#include "unity.h"
#include "radio_board.h"
#include "rcp_sync.h"
#include "rom_plan.h"

#define OK 0

/* The room of the radio's bootloader: it starts at the chip's offset and ends where the partition table starts. */
#define BOOTLOADER_ROOM (RADIO_FLASH_PTABLE_OFFSET - RADIO_FLASH_BOOTLOADER_OFFSET)

static const uint8_t blob[RADIO_FLASH_TEST_SIZE + 1];

/* ---- md5 text ---- */

TEST_CASE("On a raw digest: renders 32 lowercase hex characters and a terminator", "[rcp_sync][rom_plan]")
{
    const uint8_t digest[16] = {0x84, 0xd0, 0x4c, 0x9d, 0x6c, 0xc8, 0xef, 0x35, 0xbf, 0x82, 0x5d, 0x51, 0xa5, 0x27, 0x76, 0x99};
    char hex[33];

    memset(hex, 'x', sizeof(hex));
    rom_plan_md5_hex(digest, hex);
    TEST_ASSERT_EQUAL_STRING("84d04c9d6cc8ef35bf825d51a5277699", hex);
}

TEST_CASE("On a raw digest with zero nibbles: keeps the leading zeros and the all-zero bytes", "[rcp_sync][rom_plan]")
{
    const uint8_t digest[16] = {0x00, 0x0f, 0x01, 0x10, 0x0a, 0xa0, 0x00, 0x00, 0x09, 0x90, 0x00, 0xf0, 0x07, 0x00, 0x0e, 0x00};
    char hex[33];

    memset(hex, 'x', sizeof(hex));
    rom_plan_md5_hex(digest, hex);
    TEST_ASSERT_EQUAL_STRING("000f01100aa00000099000f007000e00", hex);
}

/* ---- plan ---- */

static rom_plan_t plan;

TEST_CASE("On base image of valid sizes: plans bootloader, partition table, otadata erase and updater, in that order", "[rcp_sync][rom_plan]")
{
    TEST_ASSERT_EQUAL(ESP_OK, rom_plan_build_base(&plan, blob, 0x5000, blob, 0xc00, blob, 0x30000));
    TEST_ASSERT_EQUAL(4, plan.count);
    TEST_ASSERT_EQUAL_STRING("bootloader", plan.regions[0].name);
    TEST_ASSERT_EQUAL(ROM_REGION_WRITE, plan.regions[0].kind);
    TEST_ASSERT_EQUAL_UINT32(RADIO_FLASH_BOOTLOADER_OFFSET, plan.regions[0].offset);
    TEST_ASSERT_EQUAL_UINT32(0x5000, plan.regions[0].size);
    TEST_ASSERT_EQUAL_STRING("partition table", plan.regions[1].name);
    TEST_ASSERT_EQUAL_UINT32(RADIO_FLASH_PTABLE_OFFSET, plan.regions[1].offset);
    TEST_ASSERT_EQUAL_STRING("otadata", plan.regions[2].name);
    TEST_ASSERT_EQUAL(ROM_REGION_ERASE, plan.regions[2].kind);
    TEST_ASSERT_EQUAL_UINT32(RADIO_FLASH_OTADATA_OFFSET, plan.regions[2].offset);
    TEST_ASSERT_EQUAL_UINT32(RADIO_FLASH_OTADATA_SIZE, plan.regions[2].size);
    TEST_ASSERT_EQUAL_STRING("updater", plan.regions[3].name);
    TEST_ASSERT_EQUAL(ROM_REGION_WRITE, plan.regions[3].kind);
    TEST_ASSERT_EQUAL_UINT32(RADIO_FLASH_TEST_OFFSET, plan.regions[3].offset);
    TEST_ASSERT_EQUAL_UINT32(0x30000, plan.regions[3].size);
}

#if OTBR_RADIO_CHIP_ESP32C5

TEST_CASE("On an esp32c5 board: writes the bootloader at 0x2000 and the partition table at 0x8000", "[rcp_sync][rom_plan]")
{
    TEST_ASSERT_EQUAL(ESP_OK, rom_plan_build_base(&plan, blob, 0x5000, blob, 0xc00, blob, 0x30000));
    TEST_ASSERT_EQUAL_STRING("bootloader", plan.regions[0].name);
    TEST_ASSERT_EQUAL_UINT32(0x2000, plan.regions[0].offset);
    TEST_ASSERT_EQUAL_STRING("partition table", plan.regions[1].name);
    TEST_ASSERT_EQUAL_UINT32(0x8000, plan.regions[1].offset);
}

TEST_CASE("On an esp32c5 board: leaves ota_0 and everything after it untouched", "[rcp_sync][rom_plan]")
{
    TEST_ASSERT_EQUAL(ESP_OK, rom_plan_build_base(&plan, blob, 0x6000, blob, 0x1000, blob, RADIO_FLASH_TEST_SIZE));
    for (size_t i = 0; i < plan.count; i++) {
        TEST_ASSERT_TRUE(plan.regions[i].offset + plan.regions[i].size <= 0xa0000);
    }
}

TEST_CASE("On an esp32c5 board: a bootloader filling the 24 KB before the partition table fits, one byte more does not", "[rcp_sync][rom_plan]")
{
    TEST_ASSERT_EQUAL(ESP_OK, rom_plan_build_base(&plan, blob, 0x6000, blob, 0xc00, blob, 0x30000));
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_SIZE, rom_plan_build_base(&plan, blob, 0x6001, blob, 0xc00, blob, 0x30000));
}

#else

TEST_CASE("On an esp32c6 board: writes what it writes today", "[rcp_sync][rom_plan]")
{
    TEST_ASSERT_EQUAL(ESP_OK, rom_plan_build_base(&plan, blob, 0x5000, blob, 0xc00, blob, 0x30000));
    TEST_ASSERT_EQUAL(4, plan.count);
    TEST_ASSERT_EQUAL_UINT32(0x0, plan.regions[0].offset);
    TEST_ASSERT_EQUAL_UINT32(0x8000, plan.regions[1].offset);
    TEST_ASSERT_EQUAL_UINT32(0xf000, plan.regions[2].offset);
    TEST_ASSERT_EQUAL_UINT32(0x2000, plan.regions[2].size);
    TEST_ASSERT_EQUAL_UINT32(0x20000, plan.regions[3].offset);
    TEST_ASSERT_EQUAL(ESP_OK, rom_plan_build_base(&plan, blob, 0x8000, blob, 0xc00, blob, 0x30000));
}

#endif

/* ---- loader target check ---- */

/* esp-serial-flasher's target_chip_t values (esp_loader.h), which the host build does not have. */
#define LOADER_ESP32C5 6
#define LOADER_ESP32C6 8

static char s_log[512];

static int capture_log(const char *fmt, va_list ap)
{
    const size_t used = strlen(s_log);

    return vsnprintf(s_log + used, sizeof(s_log) - used, fmt, ap);
}

static esp_err_t target_check_logged(int found, int expected)
{
    s_log[0] = '\0';
    vprintf_like_t prev = esp_log_set_vprintf(capture_log);
    const esp_err_t err = rcp_sync_rom_target_check(found, expected);

    esp_log_set_vprintf(prev);
    return err;
}

TEST_CASE("With the expected loader target: returns ESP_OK", "[rcp_sync][rom_plan]")
{
    TEST_ASSERT_EQUAL(ESP_OK, target_check_logged(LOADER_ESP32C5, LOADER_ESP32C5));
    TEST_ASSERT_EQUAL(ESP_OK, target_check_logged(LOADER_ESP32C6, LOADER_ESP32C6));
}

TEST_CASE("With another loader target: returns ESP_ERR_NOT_SUPPORTED", "[rcp_sync][rom_plan]")
{
    TEST_ASSERT_EQUAL(ESP_ERR_NOT_SUPPORTED, target_check_logged(LOADER_ESP32C6, LOADER_ESP32C5));
    TEST_ASSERT_EQUAL(ESP_ERR_NOT_SUPPORTED, target_check_logged(LOADER_ESP32C5, LOADER_ESP32C6));
    TEST_ASSERT_EQUAL(ESP_ERR_NOT_SUPPORTED, target_check_logged(42, LOADER_ESP32C6));
}

TEST_CASE("With another loader target: logs the found and the expected chip", "[rcp_sync][rom_plan]")
{
    target_check_logged(LOADER_ESP32C6, LOADER_ESP32C5);
    const char *found = strstr(s_log, "ESP32-C6");
    const char *expected = strstr(s_log, "ESP32-C5");

    TEST_ASSERT_NOT_NULL(found);
    TEST_ASSERT_NOT_NULL(expected);
    TEST_ASSERT_TRUE(found < expected); /* the found chip first */
    target_check_logged(42, LOADER_ESP32C6);
    TEST_ASSERT_NOT_NULL(strstr(s_log, "42"));
    TEST_ASSERT_NOT_NULL(strstr(s_log, "ESP32-C6"));
}

TEST_CASE("On base image of valid sizes: writes no RCP firmware and touches neither RCP slot", "[rcp_sync][rom_plan]")
{
    TEST_ASSERT_EQUAL(ESP_OK, rom_plan_build_base(&plan, blob, BOOTLOADER_ROOM, blob, RADIO_FLASH_NVS_OFFSET - RADIO_FLASH_PTABLE_OFFSET, blob,
                                                  RADIO_FLASH_TEST_SIZE));
    for (size_t i = 0; i < plan.count; i++) {
        TEST_ASSERT_TRUE(plan.regions[i].offset + plan.regions[i].size <= RADIO_FLASH_OTA0_OFFSET);
    }
}

TEST_CASE("On base image with a blob at its exact limit: is accepted", "[rcp_sync][rom_plan]")
{
    TEST_ASSERT_EQUAL(ESP_OK, rom_plan_build_base(&plan, blob, BOOTLOADER_ROOM, blob, RADIO_FLASH_NVS_OFFSET - RADIO_FLASH_PTABLE_OFFSET, blob,
                                                  RADIO_FLASH_TEST_SIZE));
}

TEST_CASE("On an empty blob: returns ESP_ERR_INVALID_SIZE and plans nothing", "[rcp_sync][rom_plan]")
{
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_SIZE, rom_plan_build_base(&plan, blob, 0, blob, 0xc00, blob, 0x30000));
    TEST_ASSERT_EQUAL(0, plan.count);
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_SIZE, rom_plan_build_base(&plan, blob, 0x5000, blob, 0, blob, 0x30000));
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_SIZE, rom_plan_build_base(&plan, blob, 0x5000, blob, 0xc00, blob, 0));
    TEST_ASSERT_EQUAL(0, plan.count);
}

TEST_CASE("On a bootloader larger than the room before the partition table: returns ESP_ERR_INVALID_SIZE and plans nothing", "[rcp_sync][rom_plan]")
{
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_SIZE, rom_plan_build_base(&plan, blob, BOOTLOADER_ROOM + 1, blob, 0xc00, blob, 0x30000));
    TEST_ASSERT_EQUAL(0, plan.count);
}

TEST_CASE("On a partition table larger than the room before nvs: returns ESP_ERR_INVALID_SIZE and plans nothing", "[rcp_sync][rom_plan]")
{
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_SIZE, rom_plan_build_base(&plan, blob, 0x5000, blob, RADIO_FLASH_NVS_OFFSET - RADIO_FLASH_PTABLE_OFFSET + 1, blob,
                                                                0x30000));
    TEST_ASSERT_EQUAL(0, plan.count);
}

TEST_CASE("On an updater larger than the test partition: returns ESP_ERR_INVALID_SIZE and plans nothing", "[rcp_sync][rom_plan]")
{
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_SIZE, rom_plan_build_base(&plan, blob, 0x5000, blob, 0xc00, blob, RADIO_FLASH_TEST_SIZE + 1));
    TEST_ASSERT_EQUAL(0, plan.count);
}

TEST_CASE("On a NULL blob or plan: returns ESP_ERR_INVALID_ARG", "[rcp_sync][rom_plan]")
{
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, rom_plan_build_base(&plan, NULL, 0x5000, blob, 0xc00, blob, 0x30000));
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, rom_plan_build_base(NULL, blob, 0x5000, blob, 0xc00, blob, 0x30000));
}

TEST_CASE("On an erase plan with aligned offset and size: plans one erase region", "[rcp_sync][rom_plan]")
{
    TEST_ASSERT_EQUAL(ESP_OK, rom_plan_build_erase(&plan, "test", RADIO_FLASH_TEST_OFFSET, RADIO_FLASH_TEST_SIZE));
    TEST_ASSERT_EQUAL(1, plan.count);
    TEST_ASSERT_EQUAL(ROM_REGION_ERASE, plan.regions[0].kind);
    TEST_ASSERT_EQUAL_UINT32(RADIO_FLASH_TEST_OFFSET, plan.regions[0].offset);
    TEST_ASSERT_EQUAL_UINT32(RADIO_FLASH_TEST_SIZE, plan.regions[0].size);
}

TEST_CASE("On an erase plan with an unaligned or empty range: returns ESP_ERR_INVALID_ARG", "[rcp_sync][rom_plan]")
{
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, rom_plan_build_erase(&plan, "x", 0x20001, 0x1000));
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, rom_plan_build_erase(&plan, "x", 0x20000, 0x1001));
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, rom_plan_build_erase(&plan, "x", 0x20000, 0));
    TEST_ASSERT_EQUAL(0, plan.count);
}

/* ---- runner ---- */

#define MAX_EVENTS 32

typedef struct {
    esp_err_t connect_result;
    int fail_connect_call;    /* the n-th connect call (0-based) fails; -1: none */
    uint32_t bauds[8];        /* baud argument of each connect call */
    int connect_count;
    int fail_write_count;     /* the next n write_region calls fail */
    int fail_verify_count;    /* the next n verify_region calls fail */
    int fail_verify_region;   /* -1: any region; else only the region with this index */
    char events[MAX_EVENTS][24];
    int event_count;
    int release_count;
} flasher_t;

static flasher_t fl;
static rom_plan_t run_plan;

static void event(const char *what, const char *name)
{
    if (fl.event_count < MAX_EVENTS) {
        snprintf(fl.events[fl.event_count++], sizeof(fl.events[0]), "%s %s", what, name);
    }
}

static int count_events(const char *text)
{
    int n = 0;

    for (int i = 0; i < fl.event_count; i++) {
        n += strcmp(fl.events[i], text) == 0;
    }
    return n;
}

static int region_index(const rom_region_t *r)
{
    return (int)(r - run_plan.regions);
}

static esp_err_t f_connect(uint32_t baud)
{
    event("connect", "");
    if (fl.connect_count < 8) {
        fl.bauds[fl.connect_count] = baud;
    }
    if (fl.connect_count++ == fl.fail_connect_call) {
        return ESP_ERR_TIMEOUT;
    }
    return fl.connect_result;
}

static esp_err_t f_write(const rom_region_t *r)
{
    event("write", r->name);
    if (fl.fail_write_count > 0) {
        fl.fail_write_count--;
        return ESP_FAIL;
    }
    return ESP_OK;
}

static esp_err_t f_verify(const rom_region_t *r)
{
    event("verify", r->name);
    if (fl.fail_verify_count > 0 && (fl.fail_verify_region < 0 || fl.fail_verify_region == region_index(r))) {
        fl.fail_verify_count--;
        return ESP_ERR_INVALID_CRC;
    }
    return ESP_OK;
}

static void f_release(void)
{
    fl.release_count++;
    event("release", "");
}

static const rom_ops_t ops = {.connect = f_connect, .write_region = f_write, .verify_region = f_verify, .release = f_release};

static void run_setup(void)
{
    memset(&fl, 0, sizeof(fl));
    fl.fail_verify_region = -1;
    fl.fail_connect_call = -1;
    TEST_ASSERT_EQUAL(ESP_OK, rom_plan_build_base(&run_plan, blob, 0x5000, blob, 0xc00, blob, 0x30000));
}

TEST_CASE("On a healthy run: writes and verifies every region in plan order and returns ESP_OK", "[rcp_sync][rom_plan]")
{
    run_setup();
    TEST_ASSERT_EQUAL(ESP_OK, rom_plan_run(&run_plan, &ops));
    TEST_ASSERT_EQUAL(1, count_events("connect "));
    TEST_ASSERT_EQUAL_STRING("write bootloader", fl.events[1]);
    TEST_ASSERT_EQUAL_STRING("verify bootloader", fl.events[2]);
    TEST_ASSERT_EQUAL_STRING("write partition table", fl.events[3]);
    TEST_ASSERT_EQUAL_STRING("verify partition table", fl.events[4]);
    TEST_ASSERT_EQUAL_STRING("write otadata", fl.events[5]);
    TEST_ASSERT_EQUAL_STRING("verify otadata", fl.events[6]);
    TEST_ASSERT_EQUAL_STRING("write updater", fl.events[7]);
    TEST_ASSERT_EQUAL_STRING("verify updater", fl.events[8]);
}

TEST_CASE("On a healthy run: releases the flasher once, last", "[rcp_sync][rom_plan]")
{
    run_setup();
    rom_plan_run(&run_plan, &ops);
    TEST_ASSERT_EQUAL(1, fl.release_count);
    TEST_ASSERT_EQUAL_STRING("release ", fl.events[fl.event_count - 1]);
}

TEST_CASE("On connect failing (no sync or target not an ESP32-C6): returns the error, writes nothing, releases once", "[rcp_sync][rom_plan]")
{
    run_setup();
    fl.connect_result = ESP_ERR_NOT_SUPPORTED;
    TEST_ASSERT_EQUAL(ESP_ERR_NOT_SUPPORTED, rom_plan_run(&run_plan, &ops));
    TEST_ASSERT_EQUAL(0, count_events("write bootloader"));
    TEST_ASSERT_EQUAL(1, fl.release_count);
}

TEST_CASE("On a verification failure that the retry fixes: writes that region twice and succeeds", "[rcp_sync][rom_plan]")
{
    run_setup();
    fl.fail_verify_count = 1;
    TEST_ASSERT_EQUAL(ESP_OK, rom_plan_run(&run_plan, &ops));
    TEST_ASSERT_EQUAL(2, count_events("write bootloader"));
    TEST_ASSERT_EQUAL(2, count_events("verify bootloader"));
    TEST_ASSERT_EQUAL(1, count_events("write updater"));
    TEST_ASSERT_EQUAL(1, fl.release_count);
}

TEST_CASE("On a write failure that the retry fixes: succeeds", "[rcp_sync][rom_plan]")
{
    run_setup();
    fl.fail_write_count = 1;
    TEST_ASSERT_EQUAL(ESP_OK, rom_plan_run(&run_plan, &ops));
    TEST_ASSERT_EQUAL(2, count_events("write bootloader"));
    TEST_ASSERT_EQUAL(1, count_events("verify bootloader"));
}

TEST_CASE("On a verification failing twice: returns the error, stops before the next region, releases once", "[rcp_sync][rom_plan]")
{
    run_setup();
    fl.fail_verify_count = ROM_REGION_ATTEMPTS;
    fl.fail_verify_region = 1; /* partition table */
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_CRC, rom_plan_run(&run_plan, &ops));
    TEST_ASSERT_EQUAL(ROM_REGION_ATTEMPTS, count_events("write partition table"));
    TEST_ASSERT_EQUAL(0, count_events("write otadata"));
    TEST_ASSERT_EQUAL(0, count_events("write updater"));
    TEST_ASSERT_EQUAL(1, fl.release_count);
}

TEST_CASE("On a write failing twice: returns the error without verifying and releases once", "[rcp_sync][rom_plan]")
{
    run_setup();
    fl.fail_write_count = ROM_REGION_ATTEMPTS;
    TEST_ASSERT_EQUAL(ESP_FAIL, rom_plan_run(&run_plan, &ops));
    TEST_ASSERT_EQUAL(0, count_events("verify bootloader"));
    TEST_ASSERT_EQUAL(1, fl.release_count);
}

TEST_CASE("On an invalid plan or ops: returns ESP_ERR_INVALID_ARG and connects to nothing", "[rcp_sync][rom_plan]")
{
    run_setup();
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, rom_plan_run(NULL, &ops));
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, rom_plan_run(&run_plan, NULL));
    run_plan.count = 0;
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, rom_plan_run(&run_plan, &ops));
    TEST_ASSERT_EQUAL(0, fl.event_count);
}

/* ---- baud ladder ---- */

TEST_CASE("On rungs of the baud ladder: 1.5 Mbaud, then 460800, then 115200 for every rung after", "[rcp_sync][rom_plan]")
{
    TEST_ASSERT_EQUAL_UINT32(1500000, rom_plan_baud_for_rung(0));
    TEST_ASSERT_EQUAL_UINT32(460800, rom_plan_baud_for_rung(1));
    TEST_ASSERT_EQUAL_UINT32(115200, rom_plan_baud_for_rung(2));
    TEST_ASSERT_EQUAL_UINT32(115200, rom_plan_baud_for_rung(3));
    TEST_ASSERT_EQUAL_UINT32(115200, rom_plan_baud_for_rung(100));
}

TEST_CASE("On a healthy run: connects once at the top of the ladder", "[rcp_sync][rom_plan]")
{
    run_setup();
    TEST_ASSERT_EQUAL(ESP_OK, rom_plan_run(&run_plan, &ops));
    TEST_ASSERT_EQUAL(1, fl.connect_count);
    TEST_ASSERT_EQUAL_UINT32(1500000, fl.bauds[0]);
}

TEST_CASE("On a failure that the first retry fixes: reconnects at 460800 before writing the region again", "[rcp_sync][rom_plan]")
{
    run_setup();
    fl.fail_verify_count = 1;
    TEST_ASSERT_EQUAL(ESP_OK, rom_plan_run(&run_plan, &ops));
    TEST_ASSERT_EQUAL(2, fl.connect_count);
    TEST_ASSERT_EQUAL_UINT32(460800, fl.bauds[1]);
    /* write, verify (fails), connect, write, verify */
    TEST_ASSERT_EQUAL_STRING("connect ", fl.events[3]);
    TEST_ASSERT_EQUAL_STRING("write bootloader", fl.events[4]);
}

TEST_CASE("On a failure that only the second retry fixes: reconnects at 460800 and then 115200", "[rcp_sync][rom_plan]")
{
    run_setup();
    fl.fail_verify_count = 2;
    TEST_ASSERT_EQUAL(ESP_OK, rom_plan_run(&run_plan, &ops));
    TEST_ASSERT_EQUAL(3, fl.connect_count);
    TEST_ASSERT_EQUAL_UINT32(460800, fl.bauds[1]);
    TEST_ASSERT_EQUAL_UINT32(115200, fl.bauds[2]);
    TEST_ASSERT_EQUAL(3, count_events("write bootloader"));
}

TEST_CASE("On regions after a retry: the lowered baud rate stays, no reconnect without an error", "[rcp_sync][rom_plan]")
{
    run_setup();
    fl.fail_verify_count = 1;
    TEST_ASSERT_EQUAL(ESP_OK, rom_plan_run(&run_plan, &ops));
    TEST_ASSERT_EQUAL(2, fl.connect_count);
    TEST_ASSERT_EQUAL(1, count_events("write updater"));
}

TEST_CASE("On a region failing on every try: runs ROM_REGION_ATTEMPTS tries, reconnects between them only, and stops", "[rcp_sync][rom_plan]")
{
    run_setup();
    fl.fail_verify_count = ROM_REGION_ATTEMPTS;
    fl.fail_verify_region = 0;
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_CRC, rom_plan_run(&run_plan, &ops));
    TEST_ASSERT_EQUAL(ROM_REGION_ATTEMPTS, count_events("write bootloader"));
    TEST_ASSERT_EQUAL(ROM_REGION_ATTEMPTS, fl.connect_count); /* first connect + one per retry */
    TEST_ASSERT_EQUAL(0, count_events("write partition table"));
    TEST_ASSERT_EQUAL(1, fl.release_count);
}

TEST_CASE("On a reconnect that fails: returns its error, does not write again and releases once", "[rcp_sync][rom_plan]")
{
    run_setup();
    fl.fail_write_count = 1;
    fl.fail_connect_call = 1;
    TEST_ASSERT_EQUAL(ESP_ERR_TIMEOUT, rom_plan_run(&run_plan, &ops));
    TEST_ASSERT_EQUAL(1, count_events("write bootloader"));
    TEST_ASSERT_EQUAL(1, fl.release_count);
}

/* ---- data blocks ---- */

#define BLOCK 4096u

static struct {
    esp_err_t results[8]; /* of the first calls; ESP_OK after them */
    const uint8_t *data[8];
    uint32_t sizes[8];
    int count;
} blk;

static esp_err_t f_send_block(const uint8_t *data, uint32_t size)
{
    const int n = blk.count++;

    if (n >= 8) {
        return ESP_OK;
    }
    blk.data[n] = data;
    blk.sizes[n] = size;
    return blk.results[n];
}

/* Sends a region of `size` bytes; s_log has what was logged. */
static esp_err_t send_blocks_logged(uint32_t size)
{
    const rom_region_t region = {"updater", ROM_REGION_WRITE, RADIO_FLASH_TEST_OFFSET, size, blob};

    s_log[0] = '\0';
    vprintf_like_t previous = esp_log_set_vprintf(capture_log);
    const esp_err_t err = rom_plan_send_blocks(&region, BLOCK, f_send_block);

    esp_log_set_vprintf(previous);
    return err;
}

static int count_log(const char *text)
{
    int n = 0;

    for (const char *at = strstr(s_log, text); at; at = strstr(at + 1, text)) {
        n++;
    }
    return n;
}

TEST_CASE("On blocks that are all accepted: sends each once, in order, the last one with the rest only", "[rcp_sync][rom_plan]")
{
    memset(&blk, 0, sizeof(blk));
    TEST_ASSERT_EQUAL(ESP_OK, send_blocks_logged(2 * BLOCK + 100));
    TEST_ASSERT_EQUAL(3, blk.count);
    TEST_ASSERT_EQUAL_PTR(blob, blk.data[0]);
    TEST_ASSERT_EQUAL_PTR(blob + BLOCK, blk.data[1]);
    TEST_ASSERT_EQUAL_PTR(blob + 2 * BLOCK, blk.data[2]);
    TEST_ASSERT_EQUAL_UINT32(BLOCK, blk.sizes[0]);
    TEST_ASSERT_EQUAL_UINT32(BLOCK, blk.sizes[1]);
    TEST_ASSERT_EQUAL_UINT32(100, blk.sizes[2]);
    TEST_ASSERT_EQUAL_STRING("", s_log);
}

TEST_CASE("On a block the radio refuses twice: sends the same block again, then goes on, and logs it once", "[rcp_sync][rom_plan]")
{
    memset(&blk, 0, sizeof(blk));
    blk.results[1] = blk.results[2] = ESP_ERR_INVALID_RESPONSE;
    TEST_ASSERT_EQUAL(ESP_OK, send_blocks_logged(3 * BLOCK));
    TEST_ASSERT_EQUAL(5, blk.count);
    TEST_ASSERT_EQUAL_PTR(blob + BLOCK, blk.data[1]);
    TEST_ASSERT_EQUAL_PTR(blob + BLOCK, blk.data[2]);
    TEST_ASSERT_EQUAL_PTR(blob + BLOCK, blk.data[3]);
    TEST_ASSERT_EQUAL_PTR(blob + 2 * BLOCK, blk.data[4]);
    TEST_ASSERT_EQUAL_UINT32(BLOCK, blk.sizes[2]);
    TEST_ASSERT_EQUAL_UINT32(BLOCK, blk.sizes[3]);
    TEST_ASSERT_EQUAL(1, count_log("sending the block"));
    TEST_ASSERT_NOT_NULL(strstr(s_log, "0x21000"));
}

TEST_CASE("On a refused last block that is shorter: sends it again with its own size", "[rcp_sync][rom_plan]")
{
    memset(&blk, 0, sizeof(blk));
    blk.results[1] = ESP_ERR_INVALID_RESPONSE;
    TEST_ASSERT_EQUAL(ESP_OK, send_blocks_logged(BLOCK + 100));
    TEST_ASSERT_EQUAL(3, blk.count);
    TEST_ASSERT_EQUAL_PTR(blob + BLOCK, blk.data[2]);
    TEST_ASSERT_EQUAL_UINT32(100, blk.sizes[2]);
}

TEST_CASE("On several refused blocks: each has its own tries", "[rcp_sync][rom_plan]")
{
    memset(&blk, 0, sizeof(blk));
    blk.results[0] = blk.results[1] = blk.results[3] = blk.results[4] = ESP_ERR_INVALID_RESPONSE;
    TEST_ASSERT_EQUAL(ESP_OK, send_blocks_logged(2 * BLOCK));
    TEST_ASSERT_EQUAL(6, blk.count);
    TEST_ASSERT_EQUAL(2, count_log("sending the block"));
}

TEST_CASE("On a block refused ROM_BLOCK_TRIES times: returns the error and sends nothing after it", "[rcp_sync][rom_plan]")
{
    memset(&blk, 0, sizeof(blk));
    blk.results[0] = blk.results[1] = blk.results[2] = ESP_ERR_INVALID_RESPONSE;
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_RESPONSE, send_blocks_logged(2 * BLOCK));
    TEST_ASSERT_EQUAL(ROM_BLOCK_TRIES, blk.count);
}

TEST_CASE("On a block without an answer: does not send it again, as it may be written already", "[rcp_sync][rom_plan]")
{
    memset(&blk, 0, sizeof(blk));
    blk.results[1] = ESP_ERR_TIMEOUT;
    TEST_ASSERT_EQUAL(ESP_ERR_TIMEOUT, send_blocks_logged(3 * BLOCK));
    TEST_ASSERT_EQUAL(2, blk.count);
    TEST_ASSERT_EQUAL_STRING("", s_log);
}

TEST_CASE("On a target check: the loader target it saw is reported, whether it matched or not", "[rcp_sync][rom_plan]")
{
    target_check_logged(LOADER_ESP32C6, LOADER_ESP32C5);
    TEST_ASSERT_EQUAL_INT(LOADER_ESP32C6, rcp_sync_last_loader_target());
    target_check_logged(LOADER_ESP32C5, LOADER_ESP32C5);
    TEST_ASSERT_EQUAL_INT(LOADER_ESP32C5, rcp_sync_last_loader_target());
}
