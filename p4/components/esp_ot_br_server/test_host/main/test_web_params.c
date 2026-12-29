/* Patch 55: the Web GUI's request parameters (prefix normalisation, form and join request parsers). */
#include <string.h>
#include "cJSON.h"
#include "unity.h"
#include "esp_br_web_params.h"

#define GUARD_SIZE 8
#define GUARD_BYTE 0xA5

/* The handlers' buffer is OT_IP6_PREFIX_STRING_SIZE bytes; the guard bytes behind it show a write past its end. */
typedef struct {
    char bytes[OT_IP6_PREFIX_STRING_SIZE + GUARD_SIZE];
} prefix_frame_t;

static char s_text[300];

/* `length` characters without a '/'. */
static const char *plain_text(size_t length)
{
    TEST_ASSERT_LESS_THAN(sizeof(s_text), length);
    memset(s_text, 'a', length);
    s_text[length] = '\0';
    return s_text;
}

static esp_err_t normalize(const char *prefix, prefix_frame_t *frame)
{
    memset(frame->bytes, GUARD_BYTE, sizeof(frame->bytes));
    return esp_br_web_prefix_normalize(prefix, frame->bytes, OT_IP6_PREFIX_STRING_SIZE);
}

static void assert_guard_intact(const prefix_frame_t *frame)
{
    TEST_ASSERT_EACH_EQUAL_HEX8(GUARD_BYTE, frame->bytes + OT_IP6_PREFIX_STRING_SIZE, GUARD_SIZE);
}

TEST_CASE("Prefix without a length: gets /64 appended", "[web_params]")
{
    prefix_frame_t frame;
    TEST_ASSERT_EQUAL(ESP_OK, normalize("fd12:3456:789a::", &frame));
    TEST_ASSERT_EQUAL_STRING("fd12:3456:789a::/64", frame.bytes);
    assert_guard_intact(&frame);
}

TEST_CASE("Prefix with a length: is copied unchanged", "[web_params]")
{
    prefix_frame_t frame;
    TEST_ASSERT_EQUAL(ESP_OK, normalize("fd12:3456:789a::/64", &frame));
    TEST_ASSERT_EQUAL_STRING("fd12:3456:789a::/64", frame.bytes);
    assert_guard_intact(&frame);
}

TEST_CASE("Prefix of 41 characters without a length: fills the buffer with /64 and its terminator", "[web_params]")
{
    prefix_frame_t frame;
    TEST_ASSERT_EQUAL(ESP_OK, normalize(plain_text(41), &frame));
    TEST_ASSERT_EQUAL(OT_IP6_PREFIX_STRING_SIZE - 1, strlen(frame.bytes));
    TEST_ASSERT_EQUAL_STRING("/64", frame.bytes + 41);
    assert_guard_intact(&frame);
}

TEST_CASE("Prefix of 42 characters without a length: is refused, nothing is written past the buffer", "[web_params]")
{
    prefix_frame_t frame;
    esp_err_t err = normalize(plain_text(42), &frame);
    assert_guard_intact(&frame);
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_SIZE, err);
}

TEST_CASE("Prefix of 43 characters without a length: is refused, nothing is written past the buffer", "[web_params]")
{
    prefix_frame_t frame;
    esp_err_t err = normalize(plain_text(43), &frame);
    assert_guard_intact(&frame);
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_SIZE, err);
}

TEST_CASE("Prefix longer than the buffer: is refused, nothing is written past the buffer", "[web_params]")
{
    prefix_frame_t frame;
    esp_err_t err = normalize(plain_text(100), &frame);
    assert_guard_intact(&frame);
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_SIZE, err);
}

TEST_CASE("No prefix: is refused", "[web_params]")
{
    prefix_frame_t frame;
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, normalize(NULL, &frame));
    assert_guard_intact(&frame);
}

/* ---- form request ---- */

static cJSON *form_request(void)
{
    cJSON *root = cJSON_CreateObject();
    cJSON_AddStringToObject(root, "networkName", "host-test");
    cJSON_AddNumberToObject(root, "channel", 26);
    cJSON_AddStringToObject(root, "panId", "0x1234");
    cJSON_AddStringToObject(root, "extPanId", "1122334455667788");
    cJSON_AddStringToObject(root, "networkKey", "00112233445566778899aabbccddeeff");
    cJSON_AddStringToObject(root, "prefix", "fd12:3456:789a::");
    cJSON_AddStringToObject(root, "passphrase", "secret");
    cJSON_AddTrueToObject(root, "defaultRoute");
    return root;
}

/* Replaces `field` by `value` and parses the request. */
static esp_err_t parse_form_with(const char *field, cJSON *value, thread_network_formation_param_t *param,
                                 char *message, size_t message_size)
{
    cJSON *root = form_request();
    cJSON *log = cJSON_CreateString("");
    cJSON_ReplaceItemInObject(root, field, value);
    network_formation_param_reset(param);
    esp_err_t err = network_formation_param_json_convert2_struct(root, log, param);
    strlcpy(message, cJSON_GetStringValue(log), message_size);
    cJSON_Delete(log);
    cJSON_Delete(root);
    return err;
}

static esp_err_t parse_form_with_number(const char *field, thread_network_formation_param_t *param, char *message,
                                        size_t message_size)
{
    return parse_form_with(field, cJSON_CreateNumber(5), param, message, message_size);
}

/* `length` characters as the passphrase. */
static esp_err_t parse_form_with_passphrase(size_t length, thread_network_formation_param_t *param, char *message,
                                            size_t message_size)
{
    return parse_form_with("passphrase", cJSON_CreateString(plain_text(length)), param, message, message_size);
}

TEST_CASE("Form request with every field valid: fills the parameters", "[web_params]")
{
    static const uint8_t ext_pan_id[] = {0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88};
    cJSON *root = form_request();
    cJSON *log = cJSON_CreateString("");
    thread_network_formation_param_t param;
    network_formation_param_reset(&param);
    TEST_ASSERT_EQUAL(ESP_OK, network_formation_param_json_convert2_struct(root, log, &param));
    TEST_ASSERT_EQUAL_STRING("host-test", param.network_name.m8);
    TEST_ASSERT_EQUAL(26, param.channel);
    TEST_ASSERT_EQUAL_HEX16(0x1234, param.panid);
    TEST_ASSERT_EQUAL_HEX8_ARRAY(ext_pan_id, param.extended_panid.m8, sizeof(ext_pan_id));
    TEST_ASSERT_EQUAL_HEX8(0xff, param.network_key.m8[OT_NETWORK_KEY_SIZE - 1]);
    TEST_ASSERT_EQUAL_STRING("secret", param.passphrase);
    cJSON_Delete(log);
    cJSON_Delete(root);
}

/* The form request has no prefix since esp-thread-br 6a8c55f6; an older client still sends one. */
TEST_CASE("Form request with a prefix that is not a string: ignores it", "[web_params]")
{
    thread_network_formation_param_t param;
    char message[64];
    TEST_ASSERT_EQUAL(ESP_OK, parse_form_with_number("prefix", &param, message, sizeof(message)));
    TEST_ASSERT_EQUAL_STRING("host-test", param.network_name.m8);
}

TEST_CASE("Form request with a passphrase that is not a string: leaves the passphrase empty", "[web_params]")
{
    thread_network_formation_param_t param;
    char message[64];
    TEST_ASSERT_EQUAL(ESP_OK, parse_form_with_number("passphrase", &param, message, sizeof(message)));
    TEST_ASSERT_EQUAL_STRING("", param.passphrase);
}

TEST_CASE("Form request with an empty passphrase: leaves the passphrase empty", "[web_params]")
{
    thread_network_formation_param_t param;
    char message[64];
    TEST_ASSERT_EQUAL(ESP_OK, parse_form_with_passphrase(0, &param, message, sizeof(message)));
    TEST_ASSERT_EQUAL_STRING("", param.passphrase);
}

TEST_CASE("Form request with a passphrase of 5 characters: is refused", "[web_params]")
{
    thread_network_formation_param_t param;
    char message[64];
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, parse_form_with_passphrase(5, &param, message, sizeof(message)));
    TEST_ASSERT_EQUAL_STRING("Error: Passphrase length must be 6-255", message);
}

TEST_CASE("Form request with a passphrase of 255 characters: stores all of it", "[web_params]")
{
    thread_network_formation_param_t param;
    char message[64];
    TEST_ASSERT_EQUAL(ESP_OK, parse_form_with_passphrase(255, &param, message, sizeof(message)));
    TEST_ASSERT_EQUAL(255, strlen(param.passphrase));
}

TEST_CASE("Form request with a passphrase of 256 characters: is refused", "[web_params]")
{
    thread_network_formation_param_t param;
    char message[64];
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, parse_form_with_passphrase(256, &param, message, sizeof(message)));
    TEST_ASSERT_EQUAL_STRING("Error: Passphrase length must be 6-255", message);
}

TEST_CASE("Form request with an extended PAN ID that is not a string: is refused", "[web_params]")
{
    thread_network_formation_param_t param;
    char message[64];
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, parse_form_with_number("extPanId", &param, message, sizeof(message)));
    TEST_ASSERT_EQUAL_STRING("Error: Extended PanId requires 16 bytes", message);
}

TEST_CASE("Form request with a network key that is not a string: is refused", "[web_params]")
{
    thread_network_formation_param_t param;
    char message[64];
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, parse_form_with_number("networkKey", &param, message, sizeof(message)));
    TEST_ASSERT_EQUAL_STRING("Error: Network Key requires 32 bytes", message);
}

/* ---- join request ---- */

#define JOIN_PSKD "J01NME"

static esp_err_t parse_join(cJSON *prefix, thread_network_join_param_t *param)
{
    cJSON *root = cJSON_CreateObject();
    cJSON *log = cJSON_CreateString("");
    cJSON_AddNumberToObject(root, "index", 0);
    cJSON_AddStringToObject(root, "credentialType", "pskdType");
    cJSON_AddStringToObject(root, "networkKey", "00112233445566778899aabbccddeeff");
    cJSON_AddStringToObject(root, "pskd", JOIN_PSKD);
    cJSON_AddItemToObject(root, "prefix", prefix);
    network_join_param_reset(param);
    esp_err_t err = network_join_param_json_convert2_struct(root, log, param);
    cJSON_Delete(log);
    cJSON_Delete(root);
    return err;
}

TEST_CASE("Join request with a prefix without a length: stores it with /64", "[web_params]")
{
    thread_network_join_param_t param;
    TEST_ASSERT_EQUAL(ESP_OK, parse_join(cJSON_CreateString("fd12:3456:789a::"), &param));
    TEST_ASSERT_EQUAL_STRING("fd12:3456:789a::/64", param.prefix);
}

TEST_CASE("Join request with a prefix with a length: stores it unchanged", "[web_params]")
{
    thread_network_join_param_t param;
    TEST_ASSERT_EQUAL(ESP_OK, parse_join(cJSON_CreateString("fd12:3456:789a::/64"), &param));
    TEST_ASSERT_EQUAL_STRING("fd12:3456:789a::/64", param.prefix);
}

TEST_CASE("Join request with a prefix of 42 characters without a length: fits, the next field is untouched",
          "[web_params]")
{
    thread_network_join_param_t param;
    TEST_ASSERT_EQUAL(ESP_OK, parse_join(cJSON_CreateString(plain_text(42)), &param));
    TEST_ASSERT_EQUAL(42 + 3, strlen(param.prefix));
    TEST_ASSERT_EQUAL_STRING("/64", param.prefix + 42);
    TEST_ASSERT_EQUAL_STRING(JOIN_PSKD, param.pskd);
}

TEST_CASE("Join request with a prefix of 43 characters without a length: fits, the next field is untouched",
          "[web_params]")
{
    thread_network_join_param_t param;
    TEST_ASSERT_EQUAL(ESP_OK, parse_join(cJSON_CreateString(plain_text(43)), &param));
    TEST_ASSERT_EQUAL(43 + 3, strlen(param.prefix));
    TEST_ASSERT_LESS_THAN(sizeof(param.prefix), strlen(param.prefix));
    TEST_ASSERT_EQUAL_STRING("/64", param.prefix + 43);
    TEST_ASSERT_EQUAL_STRING(JOIN_PSKD, param.pskd);
}

TEST_CASE("Join request with a prefix of 44 characters: leaves the prefix empty", "[web_params]")
{
    thread_network_join_param_t param;
    TEST_ASSERT_EQUAL(ESP_OK, parse_join(cJSON_CreateString(plain_text(44)), &param));
    TEST_ASSERT_EQUAL_STRING("", param.prefix);
}

TEST_CASE("Join request with a prefix that is not a string: leaves the prefix empty", "[web_params]")
{
    thread_network_join_param_t param;
    TEST_ASSERT_EQUAL(ESP_OK, parse_join(cJSON_CreateNumber(5), &param));
    TEST_ASSERT_EQUAL_STRING("", param.prefix);
}

/* ---- join request: the credential of the request's type ---- */

#define JOIN_KEY "00112233445566778899aabbccddeeff"

/* A request of `type` with the credentials that are not NULL (it takes them over); `message` gets the parser's text. */
static esp_err_t parse_credentials(cJSON *type, cJSON *network_key, cJSON *pskd, thread_network_join_param_t *param,
                                   char *message, size_t message_size)
{
    cJSON *root = cJSON_CreateObject();
    cJSON *log = cJSON_CreateString("");
    cJSON_AddNumberToObject(root, "index", 0);
    cJSON_AddItemToObject(root, "credentialType", type);
    if (network_key) {
        cJSON_AddItemToObject(root, "networkKey", network_key);
    }
    if (pskd) {
        cJSON_AddItemToObject(root, "pskd", pskd);
    }
    network_join_param_reset(param);
    esp_err_t err = network_join_param_json_convert2_struct(root, log, param);
    strlcpy(message, cJSON_GetStringValue(log), message_size);
    cJSON_Delete(log);
    cJSON_Delete(root);
    return err;
}

TEST_CASE("Join request by network key without a PSKd: is accepted and stores the key", "[web_params]")
{
    static const uint8_t key[OT_NETWORK_KEY_SIZE] = {0x00, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77,
                                                     0x88, 0x99, 0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff
                                                    };
    thread_network_join_param_t param;
    char message[64];
    TEST_ASSERT_EQUAL(ESP_OK, parse_credentials(cJSON_CreateString("networkKeyType"), cJSON_CreateString(JOIN_KEY),
                                                NULL, &param, message, sizeof(message)));
    TEST_ASSERT_EQUAL_HEX8_ARRAY(key, param.networkKey.m8, sizeof(key));
    TEST_ASSERT_EQUAL_STRING("", param.pskd);
}

TEST_CASE("Join request by PSKd without a network key: is accepted and stores the PSKd", "[web_params]")
{
    thread_network_join_param_t param;
    char message[64];
    TEST_ASSERT_EQUAL(ESP_OK, parse_credentials(cJSON_CreateString("pskdType"), NULL, cJSON_CreateString(JOIN_PSKD),
                                                &param, message, sizeof(message)));
    TEST_ASSERT_EQUAL_STRING(JOIN_PSKD, param.pskd);
}

TEST_CASE("Join request by network key with a key that is not a string: is refused", "[web_params]")
{
    thread_network_join_param_t param;
    char message[64];
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG,
                      parse_credentials(cJSON_CreateString("networkKeyType"), cJSON_CreateNumber(5),
                                        cJSON_CreateString(JOIN_PSKD), &param, message, sizeof(message)));
    TEST_ASSERT_EQUAL_STRING("Error: Invalid Network Key", message);
}

TEST_CASE("Join request by network key without a key: is refused", "[web_params]")
{
    thread_network_join_param_t param;
    char message[64];
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG,
                      parse_credentials(cJSON_CreateString("networkKeyType"), NULL, cJSON_CreateString(JOIN_PSKD),
                                        &param, message, sizeof(message)));
    TEST_ASSERT_EQUAL_STRING("Error: Invalid Network Key", message);
}

TEST_CASE("Join request by PSKd with a PSKd that is not a string: is refused", "[web_params]")
{
    thread_network_join_param_t param;
    char message[64];
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG,
                      parse_credentials(cJSON_CreateString("pskdType"), cJSON_CreateString(JOIN_KEY),
                                        cJSON_CreateObject(), &param, message, sizeof(message)));
    TEST_ASSERT_EQUAL_STRING("Error: Invalid PSKd", message);
}

TEST_CASE("Join request by PSKd with an empty PSKd: is refused", "[web_params]")
{
    thread_network_join_param_t param;
    char message[64];
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG,
                      parse_credentials(cJSON_CreateString("pskdType"), cJSON_CreateString(JOIN_KEY),
                                        cJSON_CreateString(""), &param, message, sizeof(message)));
    TEST_ASSERT_EQUAL_STRING("Error: Invalid PSKd", message);
}

TEST_CASE("Join request with an unknown credential type: is refused", "[web_params]")
{
    thread_network_join_param_t param;
    char message[64];
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG,
                      parse_credentials(cJSON_CreateString("otherType"), cJSON_CreateString(JOIN_KEY),
                                        cJSON_CreateString(JOIN_PSKD), &param, message, sizeof(message)));
    TEST_ASSERT_EQUAL_STRING("Error: Invalid Credential Type", message);
}

TEST_CASE("Join request with a credential type that is not a string: is refused", "[web_params]")
{
    thread_network_join_param_t param;
    char message[64];
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG,
                      parse_credentials(cJSON_CreateTrue(), cJSON_CreateString(JOIN_KEY),
                                        cJSON_CreateString(JOIN_PSKD), &param, message, sizeof(message)));
    TEST_ASSERT_EQUAL_STRING("Error: Invalid Credential Type", message);
}
