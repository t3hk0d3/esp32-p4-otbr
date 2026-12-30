// ROM recovery over the maintenance jumper (spec 5.10): esp-serial-flasher on JUMPER_TX/JUMPER_RX, JUMPER_BOOT as BOOT,
// GPIO54 as reset. The decisions (what is written, verified, retried) are in rom_plan.c; this file is the flasher glue.
#include <stdatomic.h>
#include <string.h>
#include "driver/gpio.h"
#include "esp32_port.h"
#include "esp_check.h"
#include "esp_loader.h"
#include "esp_log.h"
#include "esp_rom_md5.h"
#include "board.h"
#include "base_image.h"
#include "jumper.h"
#include "radio_board.h"
#include "rcp_sync.h"
#include "rom_plan.h"

static const char *TAG = "rcp_sync";

#define CONNECT_BAUD      115200u
#define BLOCK_SIZE        4096u
#define MD5_LEN           16
#define ERASED_BYTE       0xff

// rom_plan.c names the loader targets by these values.
_Static_assert(ESP32C5_CHIP == 6 && ESP32C6_CHIP == 8, "esp-serial-flasher target_chip_t values changed");

static struct {
    bool port_up;                 // the port is initialised: its UART is to be deleted, the C6 can be reset
    esp_loader_port_ops_t ops;    // esp32_uart_ops without init (op_connect)
    esp32_port_t port;
    esp_loader_t loader;          // valid while port_up
    esp_loader_flash_cfg_t flash; // the region being written (write_data)
} s_fl;
static atomic_bool s_busy;

static void release_pin(int pin)
{
    gpio_reset_pin(pin); // input and output off, pull-up on
    gpio_set_pull_mode(pin, GPIO_FLOATING);
}

// Fresh ROM download session at `baud` (rom_plan.h). The first call sets up the UART and the pins; later ones (a retry after
// an error) switch the UART back to the ROM's default rate and connect again, which resets the C6 into its loader.
/* builtin_rcp_core.c (host-testable, so without esp_loader.h) compares loader targets by these numbers. */
_Static_assert(ESP32C5_CHIP == 6 && ESP32C6_CHIP == 8, "esp_loader's target_chip_t values moved: update builtin_rcp_core.c");

static esp_err_t op_connect(uint32_t baud)
{
    esp_loader_connect_args_t args = ESP_LOADER_CONNECT_DEFAULT();

    if (!s_fl.port_up) {
        // esp_loader_init_serial runs for every connect: without init in the ops it leaves the UART and the pins alone.
        s_fl.ops = esp32_uart_ops;
        s_fl.ops.init = NULL;
        s_fl.port = (esp32_port_t) {
            .port.ops = &s_fl.ops,
            .baud_rate = CONNECT_BAUD,
            .uart_port = JUMPER_UART_PORT,
            .uart_rx_pin = P4_PIN_JUMPER_RX,
            .uart_tx_pin = P4_PIN_JUMPER_TX,
            .reset_pin = P4_PIN_C6_RESET,
            .boot_pin = P4_PIN_JUMPER_BOOT,
        };
        ESP_RETURN_ON_FALSE(esp32_uart_ops.init(&s_fl.port.port) == ESP_LOADER_SUCCESS, ESP_FAIL, TAG, "flasher port init failed");
        s_fl.port_up = true;
    } else {
        ESP_LOGW(TAG, "reconnecting to the ROM loader");
        ESP_RETURN_ON_FALSE(s_fl.ops.change_transmission_rate(&s_fl.port.port, CONNECT_BAUD) == ESP_LOADER_SUCCESS, ESP_FAIL,
                            TAG, "switching the UART back to %u baud failed", (unsigned)CONNECT_BAUD);
    }
    // Clears the loader's state. esp_loader_connect does not: after a reconnect it would still take the flash as attached,
    // which the reset has undone, and every retry would fail.
    ESP_RETURN_ON_FALSE(esp_loader_init_serial(&s_fl.loader, &s_fl.port.port) == ESP_LOADER_SUCCESS, ESP_FAIL, TAG,
                        "flasher init failed");
    esp_loader_error_t err = esp_loader_connect(&s_fl.loader, &args);

    ESP_RETURN_ON_FALSE(err == ESP_LOADER_SUCCESS, ESP_FAIL, TAG, "no ROM download mode on the " RADIO_CHIP_NAME " (%d)", err);
    ESP_RETURN_ON_ERROR(rcp_sync_rom_target_check((int)esp_loader_get_target(&s_fl.loader), (int)RADIO_LOADER_TARGET), TAG,
                        "wrong radio chip");
    if (baud == CONNECT_BAUD || !RADIO_ROM_BAUD_CHANGE) {
        // Without RADIO_ROM_BAUD_CHANGE (the C5) every rung of the ladder stays at the ROM's own rate (spec 3.8).
        return ESP_OK;
    }
    err = esp_loader_change_transmission_rate(&s_fl.loader, baud); // both ends: the C6, then the UART
    // ERROR_FAIL is a UART driver error, before or after the C6 has switched: the two ends may be at different rates.
    ESP_RETURN_ON_FALSE(err != ESP_LOADER_ERROR_FAIL, ESP_FAIL, TAG, "UART error on the change to %u baud", (unsigned)baud);
    if (err == ESP_LOADER_SUCCESS) {
        ESP_LOGI(TAG, "ROM loader link at %u baud", (unsigned)baud);
    } else {
        ESP_LOGW(TAG, "the " RADIO_CHIP_NAME " stays at %u baud (slow)", (unsigned)CONNECT_BAUD);
    }
    return ESP_OK;
}

// The flasher's own resend repeats the block's sequence number. The ROM also counts a block whose checksum is wrong, so it
// refuses that resend (INVALID_COMMAND) and the whole region has to start again. With one try per call, every call takes the
// next number, also after a failure, and rom_plan_send_blocks can send the block again.
_Static_assert(CONFIG_SERIAL_FLASHER_WRITE_BLOCK_RETRIES == 1,
               "set CONFIG_SERIAL_FLASHER_WRITE_BLOCK_RETRIES=1 (sdkconfig.defaults has it: delete an old sdkconfig)");

static esp_err_t send_block(const uint8_t *data, uint32_t size)
{
    switch (esp_loader_flash_write(&s_fl.loader, &s_fl.flash, data, size)) {
    case ESP_LOADER_SUCCESS:
        return ESP_OK;
    case ESP_LOADER_ERROR_INVALID_RESPONSE:
        // The ROM answered with an error. A damaged OK answer looks the same: the block is then written twice, the second
        // time behind the first. The MD5 check of the region finds that, except for the region's last block: its copy lands
        // behind the region. With today's images that does no harm: the space there is unused, and nvs only gets 0xFF.
        return ESP_ERR_INVALID_RESPONSE;
    case ESP_LOADER_ERROR_TIMEOUT:
        return ESP_ERR_TIMEOUT;
    default:
        return ESP_FAIL;
    }
}

static esp_err_t write_data(const rom_region_t *region)
{
    s_fl.flash = (esp_loader_flash_cfg_t) {
        .offset = region->offset,
        .image_size = region->size,
        .block_size = BLOCK_SIZE,
        .skip_verify = true, // op_verify_region checks the MD5: the flasher's own would count a resent block twice
    };
    if (esp_loader_flash_start(&s_fl.loader, &s_fl.flash) != ESP_LOADER_SUCCESS) {
        return ESP_FAIL;
    }
    const esp_err_t err = rom_plan_send_blocks(region, BLOCK_SIZE, send_block);

    if (err != ESP_OK) {
        return err;
    }
    // Required by the flasher's API; without its stub it sends nothing, so the C6 stays in its loader.
    return esp_loader_flash_finish(&s_fl.loader, &s_fl.flash) == ESP_LOADER_SUCCESS ? ESP_OK : ESP_FAIL;
}

static esp_err_t op_write_region(const rom_region_t *region)
{
    ESP_LOGI(TAG, "%s %s at 0x%x (%u bytes)", region->kind == ROM_REGION_WRITE ? "writing" : "erasing", region->name,
             (unsigned)region->offset, (unsigned)region->size);
    if (region->kind == ROM_REGION_ERASE) {
        return esp_loader_flash_erase_region(&s_fl.loader, region->offset, region->size) == ESP_LOADER_SUCCESS ? ESP_OK : ESP_FAIL;
    }
    return write_data(region);
}

// MD5 of what the region must hold: its data, or erased bytes.
static void region_md5(const rom_region_t *region, uint8_t digest[MD5_LEN])
{
    md5_context_t md5;

    esp_rom_md5_init(&md5);
    if (region->kind == ROM_REGION_ERASE) {
        uint8_t erased[64];

        memset(erased, ERASED_BYTE, sizeof(erased));
        for (uint32_t done = 0; done < region->size; done += sizeof(erased)) {
            esp_rom_md5_update(&md5, erased, region->size - done < sizeof(erased) ? region->size - done : sizeof(erased));
        }
    } else {
        esp_rom_md5_update(&md5, region->data, region->size);
    }
    esp_rom_md5_final(digest, &md5);
}

static esp_err_t op_verify_region(const rom_region_t *region)
{
    uint8_t digest[MD5_LEN];
    char hex[2 * MD5_LEN + 1];

    region_md5(region, digest);
    rom_plan_md5_hex(digest, hex); // the loader compares the hex text, not the raw digest
    const esp_loader_error_t err =
        esp_loader_flash_verify_known_md5(&s_fl.loader, region->offset, region->size, (const uint8_t *)hex);

    if (err != ESP_LOADER_SUCCESS) {
        ESP_LOGW(TAG, "verifying %s failed (%d)", region->name, err);
    }
    return err == ESP_LOADER_SUCCESS ? ESP_OK : ESP_ERR_INVALID_CRC;
}

// Runs on every path of a recovery. JUMPER_BOOT goes high-impedance before the C6 is reset, so it boots normally.
static void op_release(void)
{
    release_pin(P4_PIN_JUMPER_BOOT);
    if (s_fl.port_up) {
        esp_loader_reset_target(&s_fl.loader);
        esp_loader_deinit(&s_fl.loader); // deletes the UART driver
        s_fl.port_up = false;
    }
    release_pin(P4_PIN_JUMPER_TX);
}

static const rom_ops_t s_ops = {
    .connect = op_connect,
    .write_region = op_write_region,
    .verify_region = op_verify_region,
    .release = op_release,
};

// Pins and the UART belong to the flasher for the duration; the log receiver gets them back afterwards.
static esp_err_t run_plan(const rom_plan_t *plan)
{
    bool expected = false;

    ESP_RETURN_ON_FALSE(atomic_compare_exchange_strong(&s_busy, &expected, true), ESP_ERR_INVALID_STATE, TAG,
                        "a ROM recovery already runs");
    esp_err_t err = jumper_log_pause();

    if (err == ESP_OK) {
        err = rom_plan_run(plan, &s_ops);
    } else {
        ESP_LOGE(TAG, "the " RADIO_CHIP_NAME " log receiver did not release the UART");
    }
    jumper_log_resume();
    atomic_store(&s_busy, false);
    return err;
}

// No pin is touched, nothing is paused, unless the jumper was seen.
static esp_err_t require_jumper(void)
{
    ESP_RETURN_ON_FALSE(rcp_sync_jumper_present(), ESP_ERR_NOT_SUPPORTED, TAG, "no maintenance jumper");
    return ESP_OK;
}

esp_err_t rcp_sync_rom_recover(void)
{
    rom_plan_t plan;

    ESP_RETURN_ON_ERROR(require_jumper(), TAG, "ROM recovery refused");
    const rcp_sync_base_image_t *image = rcp_sync_base_image();

    ESP_RETURN_ON_FALSE(image, ESP_ERR_INVALID_STATE, TAG, "no base image embedded");
    // Every size is checked before the first byte is written.
    ESP_RETURN_ON_ERROR(rom_plan_build_base(&plan, image->bootloader_start, (size_t)(image->bootloader_end - image->bootloader_start),
                                            image->ptable_start, (size_t)(image->ptable_end - image->ptable_start),
                                            image->updater_start, (size_t)(image->updater_end - image->updater_start)),
                        TAG, "the embedded base image does not fit the " RADIO_CHIP_NAME " layout");
    ESP_LOGW(TAG, "ROM recovery: rewriting the " RADIO_CHIP_NAME " base image");
    const esp_err_t err = run_plan(&plan);

    if (err == ESP_OK) {
        ESP_LOGI(TAG, "ROM recovery done");
    } else {
        ESP_LOGE(TAG, "ROM recovery failed: %s", esp_err_to_name(err));
    }
    return err;
}

#ifdef OTBR_TEST_BUILD
esp_err_t rcp_sync_test_c6_write(const rcp_sync_test_image_t *images, size_t count)
{
    rom_plan_t plan = {0};

    ESP_RETURN_ON_ERROR(require_jumper(), TAG, "write refused");
    ESP_RETURN_ON_FALSE(images && count > 0 && count <= ROM_PLAN_MAX_REGIONS, ESP_ERR_INVALID_ARG, TAG,
                        "1..%d images", ROM_PLAN_MAX_REGIONS);
    for (size_t i = 0; i < count; i++) {
        ESP_RETURN_ON_FALSE(images[i].data && images[i].len > 0 && images[i].offset % 0x1000 == 0, ESP_ERR_INVALID_ARG, TAG,
                            "image %u: empty or offset not 4 KiB aligned", (unsigned)i);
        plan.regions[i] = (rom_region_t) {
            .name = images[i].name, .kind = ROM_REGION_WRITE, .offset = images[i].offset, .size = (uint32_t)images[i].len,
            .data = images[i].data,
        };
    }
    plan.count = count;
    return run_plan(&plan);
}

esp_err_t rcp_sync_test_c6_erase(uint32_t offset, uint32_t size)
{
    rom_plan_t plan;

    ESP_RETURN_ON_ERROR(require_jumper(), TAG, "erase refused");
    ESP_RETURN_ON_ERROR(rom_plan_build_erase(&plan, "range", offset, size), TAG, "bad erase range");
    return run_plan(&plan);
}
#endif
