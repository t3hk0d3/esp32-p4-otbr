#include <string.h>
#include "unity.h"
#include "unity_test_runner.h"
#include "device_api_priv.h"
#include "rcp_sync.h"
#include "radio_board.h"
#include "br_core_mode.h"
#include "ota_bundle.h"

#define OTA_VALIDATE_FAILED 0x1503
#define IMAGE_INVALID 0x2002

TEST_CASE("On an error: the body is JSON with error and detail", "[device_api]")
{
    char buf[128];

    TEST_ASSERT_EQUAL(strlen("{\"error\":\"busy\",\"detail\":\"an update runs\"}"), device_api_error_json(buf, sizeof(buf), "busy", "an update runs"));
    TEST_ASSERT_EQUAL_STRING("{\"error\":\"busy\",\"detail\":\"an update runs\"}", buf);
}

TEST_CASE("On a detail with quotes: it is escaped", "[device_api]")
{
    char buf[128];

    device_api_error_json(buf, sizeof(buf), "x", "say \"hi\"");
    TEST_ASSERT_EQUAL_STRING("{\"error\":\"x\",\"detail\":\"say \\\"hi\\\"\"}", buf);
}

TEST_CASE("On a NULL detail: detail is an empty string", "[device_api]")
{
    char buf[64];

    device_api_error_json(buf, sizeof(buf), "x", NULL);
    TEST_ASSERT_EQUAL_STRING("{\"error\":\"x\",\"detail\":\"\"}", buf);
}

TEST_CASE("On a buffer too small for the body: returns -1", "[device_api]")
{
    char buf[10];

    TEST_ASSERT_EQUAL(-1, device_api_error_json(buf, sizeof(buf), "busy", "an update runs"));
}

TEST_CASE("On the status codes device_api sends: the status line has the code and a reason", "[device_api]")
{
    TEST_ASSERT_EQUAL_STRING("400 Bad Request", device_api_status_line(400));
    TEST_ASSERT_EQUAL_STRING("404 Not Found", device_api_status_line(404));
    TEST_ASSERT_EQUAL_STRING("409 Conflict", device_api_status_line(409));
    TEST_ASSERT_EQUAL_STRING("413 Payload Too Large", device_api_status_line(413));
    TEST_ASSERT_EQUAL_STRING("500 Internal Server Error", device_api_status_line(500));
    TEST_ASSERT_EQUAL_STRING("502 Bad Gateway", device_api_status_line(502));
    TEST_ASSERT_EQUAL_STRING("503 Service Unavailable", device_api_status_line(503));
    TEST_ASSERT_EQUAL_STRING("504 Gateway Timeout", device_api_status_line(504));
}

TEST_CASE("On an OTA that is refused as running or committed: 409", "[device_api]")
{
    TEST_ASSERT_EQUAL(409, device_api_map_ota_error(ESP_ERR_INVALID_STATE).http_status);
    TEST_ASSERT_EQUAL_STRING("busy", device_api_map_ota_error(ESP_ERR_INVALID_STATE).code);
}

TEST_CASE("On an OTA refused because the running image is not confirmed yet: 409 busy", "[device_api]")
{
    TEST_ASSERT_EQUAL(409, device_api_map_ota_error(ESP_BR_OTA_ERR_NOT_CONFIRMED).http_status);
    TEST_ASSERT_EQUAL_STRING("busy", device_api_map_ota_error(ESP_BR_OTA_ERR_NOT_CONFIRMED).code);
}

TEST_CASE("On an OTA refused because the running image is not confirmed yet: the detail tells to retry in up to 60 s", "[device_api]")
{
    TEST_ASSERT_EQUAL_STRING("the running update is not confirmed yet; retry in up to 60 s",
                             device_api_map_ota_error(ESP_BR_OTA_ERR_NOT_CONFIRMED).detail);
}

TEST_CASE("On an OTA with an invalid bundle: 400 invalid_bundle", "[device_api]")
{
    const esp_err_t errs[] = {ESP_ERR_INVALID_CRC, ESP_ERR_INVALID_VERSION, ESP_ERR_INVALID_SIZE, OTA_VALIDATE_FAILED, IMAGE_INVALID};

    for (size_t i = 0; i < sizeof(errs) / sizeof(errs[0]); i++) {
        TEST_ASSERT_EQUAL(400, device_api_map_ota_error(errs[i]).http_status);
        TEST_ASSERT_EQUAL_STRING("invalid_bundle", device_api_map_ota_error(errs[i]).code);
    }
}

TEST_CASE("On an OTA of a bundle for another board: 409 wrong_board", "[device_api]")
{
    TEST_ASSERT_EQUAL(409, device_api_map_ota_error(ESP_BR_OTA_ERR_WRONG_BOARD).http_status);
    TEST_ASSERT_EQUAL_STRING("wrong_board", device_api_map_ota_error(ESP_BR_OTA_ERR_WRONG_BOARD).code);
    TEST_ASSERT_EQUAL_STRING("the bundle is for another board", device_api_map_ota_error(ESP_BR_OTA_ERR_WRONG_BOARD).detail);
}

TEST_CASE("On an app image the app check refuses as invalid or short: 400 invalid_bundle", "[device_api]")
{
    TEST_ASSERT_EQUAL(400, device_api_map_ota_error(ESP_ERR_INVALID_VERSION).http_status);
    TEST_ASSERT_EQUAL_STRING("invalid_bundle", device_api_map_ota_error(ESP_ERR_INVALID_VERSION).code);
    TEST_ASSERT_EQUAL(400, device_api_map_ota_error(ESP_ERR_INVALID_SIZE).http_status);
    TEST_ASSERT_EQUAL_STRING("invalid_bundle", device_api_map_ota_error(ESP_ERR_INVALID_SIZE).code);
}

TEST_CASE("On a web image that does not fit the web slot: 400 invalid_bundle, the detail asks whether the bundle is for another board", "[device_api]")
{
    TEST_ASSERT_EQUAL(400, device_api_map_ota_error(ESP_BR_OTA_ERR_WEB_TOO_LARGE).http_status);
    TEST_ASSERT_EQUAL_STRING("invalid_bundle", device_api_map_ota_error(ESP_BR_OTA_ERR_WEB_TOO_LARGE).code);
    TEST_ASSERT_EQUAL_STRING("the web image does not fit; is the bundle for another board?",
                             device_api_map_ota_error(ESP_BR_OTA_ERR_WEB_TOO_LARGE).detail);
}

TEST_CASE("On the GitHub update's bundle step for another board: 409 wrong_board", "[device_api]")
{
    TEST_ASSERT_EQUAL(409, device_api_map_update_bundle_error(ESP_BR_OTA_ERR_WRONG_BOARD).http_status);
    TEST_ASSERT_EQUAL_STRING("wrong_board", device_api_map_update_bundle_error(ESP_BR_OTA_ERR_WRONG_BOARD).code);
    TEST_ASSERT_EQUAL_STRING("the bundle is for another board", device_api_map_update_bundle_error(ESP_BR_OTA_ERR_WRONG_BOARD).detail);
}

TEST_CASE("On the GitHub update's bundle step with a web image too large: 400 invalid_bundle with the web detail", "[device_api]")
{
    TEST_ASSERT_EQUAL(400, device_api_map_update_bundle_error(ESP_BR_OTA_ERR_WEB_TOO_LARGE).http_status);
    TEST_ASSERT_EQUAL_STRING("invalid_bundle", device_api_map_update_bundle_error(ESP_BR_OTA_ERR_WEB_TOO_LARGE).code);
    TEST_ASSERT_EQUAL_STRING("the web image does not fit; is the bundle for another board?",
                             device_api_map_update_bundle_error(ESP_BR_OTA_ERR_WEB_TOO_LARGE).detail);
}

TEST_CASE("On the GitHub update's bundle step with ESP_ERR_INVALID_ARG (a redirect without Location): 502 transfer_failed", "[device_api]")
{
    TEST_ASSERT_EQUAL(502, device_api_map_update_bundle_error(ESP_ERR_INVALID_ARG).http_status);
    TEST_ASSERT_EQUAL_STRING("transfer_failed", device_api_map_update_bundle_error(ESP_ERR_INVALID_ARG).code);
}

TEST_CASE("On an OTA that failed in transfer or memory: 502 transfer_failed and 500 no_memory", "[device_api]")
{
    TEST_ASSERT_EQUAL(502, device_api_map_ota_error(ESP_FAIL).http_status);
    TEST_ASSERT_EQUAL_STRING("transfer_failed", device_api_map_ota_error(ESP_FAIL).code);
    TEST_ASSERT_EQUAL(500, device_api_map_ota_error(ESP_ERR_NO_MEM).http_status);
    TEST_ASSERT_EQUAL_STRING("no_memory", device_api_map_ota_error(ESP_ERR_NO_MEM).code);
}

TEST_CASE("On a push refused in SNIFFER or during another operation: 409", "[device_api]")
{
    TEST_ASSERT_EQUAL(409, device_api_map_push_error(ESP_ERR_INVALID_STATE).http_status);
    TEST_ASSERT_EQUAL_STRING("busy", device_api_map_push_error(ESP_ERR_INVALID_STATE).code);
}

TEST_CASE("On a push with an image that does not fit the C6 slot: 400 image_too_large", "[device_api]")
{
    TEST_ASSERT_EQUAL(400, device_api_map_push_error(ESP_ERR_INVALID_SIZE).http_status);
    TEST_ASSERT_EQUAL_STRING("image_too_large", device_api_map_push_error(ESP_ERR_INVALID_SIZE).code);
}

TEST_CASE("On a push whose image the C6 rejected at END: 400 invalid_image", "[device_api]")
{
    device_api_error_t e = device_api_map_push_error(RCP_SYNC_ERR_IMAGE_REJECTED);

    TEST_ASSERT_EQUAL(400, e.http_status);
    TEST_ASSERT_EQUAL_STRING("invalid_image", e.code);
}

TEST_CASE("On a push with an image for another radio chip: 400 wrong_radio_chip", "[device_api]")
{
    device_api_error_t e = device_api_map_push_error(RCP_SYNC_ERR_WRONG_CHIP);

    TEST_ASSERT_EQUAL(400, e.http_status);
    TEST_ASSERT_EQUAL_STRING("wrong_radio_chip", e.code);
    TEST_ASSERT_EQUAL_STRING("the image is for another radio chip", e.detail);
}

TEST_CASE("On a recovery with Thread on the C6 still STARTING: the reply waits for Thread's own state",
          "[device_api]")
{
    TEST_ASSERT_TRUE(device_api_recover_waits(BR_MODE_STARTING, true));
}

TEST_CASE("On a recovery with Thread settled, or on another radio: the reply does not wait", "[device_api]")
{
    TEST_ASSERT_FALSE(device_api_recover_waits(BR_MODE_RADIO_FAULT, true));
    TEST_ASSERT_FALSE(device_api_recover_waits(BR_MODE_BR_RUNNING, true));
    TEST_ASSERT_FALSE(device_api_recover_waits(BR_MODE_NO_RADIO, true));
    TEST_ASSERT_FALSE(device_api_recover_waits(BR_MODE_STARTING, false));
}

TEST_CASE("On a move running: the radio job is busy with today's move text", "[device_api]")
{
    TEST_ASSERT_EQUAL_STRING("OpenThread is being moved to another radio",
                             device_api_radio_job_busy(BR_MODE_BR_RUNNING, false, true));
    TEST_ASSERT_EQUAL_STRING("OpenThread is being moved to another radio",
                             device_api_radio_job_busy(BR_MODE_BR_RUNNING, true, true));
    TEST_ASSERT_EQUAL_STRING("OpenThread is being moved to another radio",
                             device_api_radio_job_busy(BR_MODE_STARTING, true, true));
}

TEST_CASE("On c6_installer.bin failing to go through ESP-Hosted: 502 install_failed", "[device_api]")
{
    TEST_ASSERT_EQUAL(502, device_api_map_push_error(RCP_SYNC_ERR_HOSTED_OTA).http_status);
    TEST_ASSERT_EQUAL_STRING("install_failed", device_api_map_push_error(RCP_SYNC_ERR_HOSTED_OTA).code);
}

TEST_CASE("On a push that installed but whose mode did not start again: 502 restart_failed, a detail for any mode",
          "[device_api]")
{
    device_api_error_t e = device_api_map_push_error(RCP_SYNC_ERR_RESTART);

    TEST_ASSERT_EQUAL(502, e.http_status);
    TEST_ASSERT_EQUAL_STRING("restart_failed", e.code);
    TEST_ASSERT_EQUAL_STRING("the image is installed, but the radio's mode did not start on it", e.detail);
}

TEST_CASE("On a push that failed in the transfer: 502 push_failed", "[device_api]")
{
    TEST_ASSERT_EQUAL(502, device_api_map_push_error(ESP_ERR_TIMEOUT).http_status);
    TEST_ASSERT_EQUAL(502, device_api_map_push_error(ESP_FAIL).http_status);
    TEST_ASSERT_EQUAL_STRING("push_failed", device_api_map_push_error(ESP_FAIL).code);
}

TEST_CASE("On a recovery without the jumper: 412 no_jumper", "[device_api]")
{
    device_api_error_t e = device_api_map_recover_error(ESP_ERR_NOT_SUPPORTED);

    TEST_ASSERT_EQUAL(412, e.http_status);
    TEST_ASSERT_EQUAL_STRING("no_jumper", e.code);
    TEST_ASSERT_EQUAL_STRING("412 Precondition Failed", device_api_status_line(412));
}

TEST_CASE("No jumper detected, the setting on: 412 no_jumper, \"not detected\"", "[device_api]")
{
    const device_api_error_t e = device_api_no_jumper_error(true);

    TEST_ASSERT_EQUAL(412, e.http_status);
    TEST_ASSERT_EQUAL_STRING("no_jumper", e.code);
    TEST_ASSERT_EQUAL_STRING("the maintenance jumper is not detected", e.detail);
}

TEST_CASE("The jumper off in settings (running state): 412 no_jumper, \"off in settings\"", "[device_api]")
{
    const device_api_error_t e = device_api_no_jumper_error(false);

    TEST_ASSERT_EQUAL(412, e.http_status);
    TEST_ASSERT_EQUAL_STRING("no_jumper", e.code);
    TEST_ASSERT_EQUAL_STRING("the maintenance jumper is off in settings", e.detail);
}

TEST_CASE("On a recovery refused in SNIFFER or during another operation: 409 busy", "[device_api]")
{
    TEST_ASSERT_EQUAL(409, device_api_map_recover_error(ESP_ERR_INVALID_STATE).http_status);
}

TEST_CASE("On a recovery that failed: 502 recovery_failed", "[device_api]")
{
    device_api_error_t e = device_api_map_recover_error(ESP_FAIL);

    TEST_ASSERT_EQUAL(502, e.http_status);
    TEST_ASSERT_EQUAL_STRING("recovery_failed", e.code);
    TEST_ASSERT_EQUAL(500, device_api_map_recover_error(ESP_ERR_NO_MEM).http_status);
}

TEST_CASE("On an invalid network config: 400 invalid_config with the field as detail", "[device_api]")
{
    char buf[128];
    const device_api_error_t e = device_api_map_network_set_error(ESP_ERR_INVALID_ARG);

    TEST_ASSERT_EQUAL(400, e.http_status);
    TEST_ASSERT_EQUAL_STRING("invalid_config", e.code);
    TEST_ASSERT_GREATER_THAN(0, device_api_error_json(buf, sizeof(buf), e.code, "vlan"));
    TEST_ASSERT_EQUAL_STRING("{\"error\":\"invalid_config\",\"detail\":\"vlan\"}", buf);
}

TEST_CASE("On a network config that cannot be stored or applied: 500 store_failed, 503 before netcfg runs", "[device_api]")
{
    TEST_ASSERT_EQUAL(500, device_api_map_network_set_error(ESP_FAIL).http_status);
    TEST_ASSERT_EQUAL_STRING("store_failed", device_api_map_network_set_error(ESP_FAIL).code);
    TEST_ASSERT_EQUAL(503, device_api_map_network_set_error(ESP_ERR_INVALID_STATE).http_status);
    TEST_ASSERT_EQUAL(500, device_api_map_network_set_error(ESP_ERR_NO_MEM).http_status);
}

TEST_CASE("On a confirm without a trial: 409 no_trial", "[device_api]")
{
    const device_api_error_t e = device_api_map_network_confirm_error(ESP_ERR_INVALID_STATE);

    TEST_ASSERT_EQUAL(409, e.http_status);
    TEST_ASSERT_EQUAL_STRING("no_trial", e.code);
}

TEST_CASE("On a confirm on the wrong interface: 403 wrong_interface", "[device_api]")
{
    const device_api_error_t e = device_api_map_network_confirm_error(ESP_ERR_NOT_ALLOWED);

    TEST_ASSERT_EQUAL(403, e.http_status);
    TEST_ASSERT_EQUAL_STRING("wrong_interface", e.code);
    TEST_ASSERT_EQUAL_STRING("403 Forbidden", device_api_status_line(403));
}

TEST_CASE("On a confirm that cannot be stored: 500 store_failed", "[device_api]")
{
    TEST_ASSERT_EQUAL(500, device_api_map_network_confirm_error(ESP_FAIL).http_status);
    TEST_ASSERT_EQUAL(500, device_api_map_network_confirm_error(ESP_ERR_NO_MEM).http_status);
}

/* ---- POST /device/radio/recover reply ---- */

TEST_CASE("On a recovery that worked and the restart found no RCP firmware: 200 recovered, rcp \"no rcp firmware\"", "[device_api]")
{
    char buf[384];
    int status = 0;

    TEST_ASSERT_GREATER_THAN(0, device_api_recover_reply(ESP_OK, "", BR_MODE_RADIO_FAULT, true, "no rcp firmware", true, "", buf, sizeof(buf), &status));
    TEST_ASSERT_EQUAL(200, status);
    TEST_ASSERT_NOT_NULL(strstr(buf, "\"recovered\":true"));
    TEST_ASSERT_NOT_NULL(strstr(buf, "\"rcp\":\"no rcp firmware\""));
    TEST_ASSERT_NOT_NULL(strstr(buf, "\"mode\":\"RADIO_FAULT\""));
}

TEST_CASE("On a recovery that worked and the RCP in its slot runs: 200 recovered with the installed version", "[device_api]")
{
    char buf[384];
    int status = 0;

    TEST_ASSERT_GREATER_THAN(0, device_api_recover_reply(ESP_OK, "", BR_MODE_BR_RUNNING, true, "", true, "20261101T1-abc1234", buf, sizeof(buf), &status));
    TEST_ASSERT_EQUAL(200, status);
    TEST_ASSERT_NOT_NULL(strstr(buf, "\"rcp\":\"20261101T1-abc1234\""));
    TEST_ASSERT_NOT_NULL(strstr(buf, "\"mode\":\"BR_RUNNING\""));
}

TEST_CASE("On a recovery that worked and the RCP version is unreadable: 200 recovered, rcp \"unknown\"", "[device_api]")
{
    char buf[384];
    int status = 0;

    TEST_ASSERT_GREATER_THAN(0, device_api_recover_reply(ESP_OK, "", BR_MODE_RADIO_FAULT, true, "", false, "", buf, sizeof(buf), &status));
    TEST_ASSERT_EQUAL(200, status);
    TEST_ASSERT_NOT_NULL(strstr(buf, "\"rcp\":\"unknown\""));
}

TEST_CASE("On a recovery that failed: 502 with the recovery_failed body and the reason", "[device_api]")
{
    char buf[384];
    int status = 0;

    device_api_recover_reply(ESP_FAIL, "ROM recovery of the C6 base image failed", BR_MODE_RADIO_FAULT, true, "", true, "", buf, sizeof(buf), &status);
    TEST_ASSERT_EQUAL(502, status);
    TEST_ASSERT_EQUAL_STRING("{\"error\":\"recovery_failed\",\"detail\":\"ROM recovery of the C6 base image failed\"}", buf);
}

TEST_CASE("On a recovery refused (no jumper, busy): the mapped status and code", "[device_api]")
{
    char buf[384];
    int status = 0;

    device_api_recover_reply(ESP_ERR_NOT_SUPPORTED, "", BR_MODE_BR_RUNNING, true, "", true, "", buf, sizeof(buf), &status);
    TEST_ASSERT_EQUAL(412, status);
    TEST_ASSERT_NOT_NULL(strstr(buf, "\"error\":\"no_jumper\""));
    device_api_recover_reply(ESP_ERR_INVALID_STATE, "", BR_MODE_BR_RUNNING, true, "", true, "", buf, sizeof(buf), &status);
    TEST_ASSERT_EQUAL(409, status);
}

TEST_CASE("On a reply buffer too small: returns -1", "[device_api]")
{
    char buf[20];
    int status = 0;

    TEST_ASSERT_EQUAL(-1, device_api_recover_reply(ESP_OK, "", BR_MODE_RADIO_FAULT, true, "", true, "", buf, sizeof(buf), &status));
}

TEST_CASE("On a recovery that worked with an RCP version known but RADIO_FAULT: detail names the fault, not a running RCP", "[device_api]")
{
    char buf[384];
    int status = 0;

    device_api_recover_reply(ESP_OK, "", BR_MODE_RADIO_FAULT, true, "rcp incompatible", true, "v1", buf, sizeof(buf), &status);
    TEST_ASSERT_EQUAL(200, status);
    TEST_ASSERT_NOT_NULL(strstr(buf, "\"rcp\":\"v1\""));
    TEST_ASSERT_NOT_NULL(strstr(buf, "rcp incompatible"));
    TEST_ASSERT_NULL(strstr(buf, "is running"));
}

TEST_CASE("On a recovery that worked while Thread runs on a dongle: detail describes the C6, not the dongle's mode", "[device_api]")
{
    char buf[384];
    int status = 0;

    TEST_ASSERT_GREATER_THAN(0, device_api_recover_reply(ESP_OK, "", BR_MODE_BR_RUNNING, false, "", true, "v1", buf,
                                                         sizeof(buf), &status));
    TEST_ASSERT_EQUAL(200, status);
    TEST_ASSERT_NOT_NULL(strstr(buf, "\"rcp\":\"v1\""));
    TEST_ASSERT_NOT_NULL(strstr(buf, "\"mode\":\"BR_RUNNING\""));
    TEST_ASSERT_NULL(strstr(buf, "is running"));
    TEST_ASSERT_NOT_NULL(strstr(buf, "another radio"));
}

TEST_CASE("On a recovery that worked while a dongle's OpenThread is in fault: detail leaves the dongle's fault out", "[device_api]")
{
    char buf[384];
    int status = 0;

    device_api_recover_reply(ESP_OK, "", BR_MODE_RADIO_FAULT, false, "rcp incompatible", true, "v1", buf, sizeof(buf),
                             &status);
    TEST_ASSERT_EQUAL(200, status);
    TEST_ASSERT_NULL(strstr(buf, "rcp incompatible"));
    TEST_ASSERT_NOT_NULL(strstr(buf, "another radio"));
}

TEST_CASE("On a recovery that worked without RCP firmware while Thread runs on a dongle: detail tells to upload it", "[device_api]")
{
    char buf[384];
    int status = 0;

    device_api_recover_reply(ESP_OK, "", BR_MODE_BR_RUNNING, false, "", true, "", buf, sizeof(buf), &status);
    TEST_ASSERT_NOT_NULL(strstr(buf, "upload " RADIO_SHORT "_rcp.bin"));
    TEST_ASSERT_NOT_NULL(strstr(buf, "\"rcp\":\"no rcp firmware\""));
}

TEST_CASE("On a C6 job with Thread on the C6: refused in SNIFFER and STARTING, allowed otherwise", "[device_api]")
{
    TEST_ASSERT_EQUAL_STRING("a capture is running", device_api_radio_job_busy(BR_MODE_SNIFFER, true, false));
    TEST_ASSERT_EQUAL_STRING("the border router is starting", device_api_radio_job_busy(BR_MODE_STARTING, true, false));
    TEST_ASSERT_NULL(device_api_radio_job_busy(BR_MODE_BR_RUNNING, true, false));
    TEST_ASSERT_NULL(device_api_radio_job_busy(BR_MODE_RADIO_FAULT, true, false));
    TEST_ASSERT_NULL(device_api_radio_job_busy(BR_MODE_NO_RADIO, true, false));
}

TEST_CASE("On a C6 job with Thread on a dongle or nowhere: the board mode never refuses it", "[device_api]")
{
    TEST_ASSERT_NULL(device_api_radio_job_busy(BR_MODE_SNIFFER, false, false));
    TEST_ASSERT_NULL(device_api_radio_job_busy(BR_MODE_STARTING, false, false));
    TEST_ASSERT_NULL(device_api_radio_job_busy(BR_MODE_NO_RADIO, false, false));
}

TEST_CASE("On a recovery that worked without RCP firmware: detail tells to upload it", "[device_api]")
{
    char buf[384];
    int status = 0;

    device_api_recover_reply(ESP_OK, "", BR_MODE_RADIO_FAULT, true, "no rcp firmware", true, "", buf, sizeof(buf), &status);
    TEST_ASSERT_NOT_NULL(strstr(buf, "upload " RADIO_SHORT "_rcp.bin"));
}

TEST_CASE("On a capture without channel and an unreadable OpenThread state: 503 busy (retry)", "[device_api]")
{
    device_api_error_t e = device_api_pcap_default_channel_error(false, false);

    TEST_ASSERT_EQUAL(503, e.http_status);
    TEST_ASSERT_EQUAL_STRING("busy", e.code);
}

TEST_CASE("On a capture without channel and an unreadable OpenThread state: a stored dataset does not matter", "[device_api]")
{
    TEST_ASSERT_EQUAL(503, device_api_pcap_default_channel_error(false, true).http_status);
}

TEST_CASE("On a capture without channel and no active dataset: 400 no_channel", "[device_api]")
{
    device_api_error_t e = device_api_pcap_default_channel_error(true, false);

    TEST_ASSERT_EQUAL(400, e.http_status);
    TEST_ASSERT_EQUAL_STRING("no_channel", e.code);
}

TEST_CASE("On a capture without channel and an active dataset: no error", "[device_api]")
{
    TEST_ASSERT_EQUAL(0, device_api_pcap_default_channel_error(true, true).http_status);
}
