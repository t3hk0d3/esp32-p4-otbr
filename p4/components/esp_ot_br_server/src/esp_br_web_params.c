/*
 * SPDX-FileCopyrightText: 2022 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

/* Patch 55: the Web GUI's request parameter parsing. string_to_hex and the form and join request parsers are moved
 * out of esp_br_web_base.c so that the linux host build compiles them (test_host/); what changed in them is marked
 * "patch 55". esp_br_web_prefix_normalize is new. Nothing here calls OpenThread. */

#include "esp_br_web_params.h"
#include "esp_check.h"
#include "esp_log.h"
#include "string.h"
#include "openthread/error.h"

#define BASE_TAG "web_base"

/*---------------------------------------------------------------------------------
                                on-mesh prefix
---------------------------------------------------------------------------------*/
esp_err_t esp_br_web_prefix_normalize(const char *prefix, char *out, size_t out_size)
{
    static const char default_length[] = "/64";
    if (!prefix || !out) {
        return ESP_ERR_INVALID_ARG;
    }
    size_t length = strlen(prefix);
    size_t suffix = strchr(prefix, '/') ? 0 : sizeof(default_length) - 1;
    if (length + suffix + 1 > out_size) {
        return ESP_ERR_INVALID_SIZE;
    }
    memcpy(out, prefix, length);
    memcpy(out + length, default_length, suffix);
    out[length + suffix] = '\0';
    return ESP_OK;
}

esp_err_t string_to_hex(char str[], uint8_t hex[], size_t size)
{
    if (!str || strlen(str) != size * 2)
        return ESP_FAIL;
    for (int i = 0, j = 0; j < size; i += 2, j++) {
        hex[j] = 0;
        if (str[i] >= '0' && str[i] <= '9')
            hex[j] = (str[i] - '0') << 4;
        else if (str[i] >= 'a' && str[i] <= 'f')
            hex[j] = (str[i] - 'a' + 10) << 4;
        else if (str[i] >= 'A' && str[i] <= 'F')
            hex[j] = (str[i] - 'A' + 10) << 4;
        else
            return ESP_FAIL;

        if (str[i + 1] >= '0' && str[i + 1] <= '9')
            hex[j] = (hex[j] & 0xf0) | ((str[i + 1] - '0') & 0x0f);
        else if (str[i + 1] >= 'a' && str[i + 1] <= 'f')
            hex[j] = (hex[j] & 0xf0) | ((str[i + 1] + 10 - 'a') & 0x0f);
        else if (str[i + 1] >= 'A' && str[i + 1] <= 'F')
            hex[j] = (hex[j] & 0xf0) | ((str[i + 1] + 10 - 'A') & 0x0f);
        else
            return ESP_FAIL;
    }
    return ESP_OK;
}

/*----------------------------------------------------------------------
                       Form Thread netWork
-----------------------------------------------------------------------*/
esp_err_t network_formation_param_json_convert2_struct(const cJSON *root, cJSON *log,
                                                       thread_network_formation_param_t *param)
{
    esp_err_t ret = ESP_OK;
    ESP_RETURN_ON_FALSE(log, OT_ERROR_INVALID_ARGS, BASE_TAG, "Invalid argument");
    if (!(root)) {
        ESP_LOGW(BASE_TAG, "Error: Package Type Error");
        cJSON_SetValuestring(log, "Error: Package Type Error");
        return ESP_ERR_INVALID_ARG;
    }

    cJSON *temp = cJSON_GetObjectItem(root, "networkName");
    if (!cJSON_IsString(temp) || strlen(temp->valuestring) > sizeof(otNetworkName)) {
        ESP_LOGW(BASE_TAG, "Error: Invalid Network Name");
        cJSON_SetValuestring(log, "Error: Invalid Network Name");
        return ESP_ERR_INVALID_ARG;
    } else {
        memcpy(param->network_name.m8, temp->valuestring,
               sizeof(otNetworkName) < strlen(temp->valuestring) + 1 ? sizeof(otNetworkName)
                                                                     : strlen(temp->valuestring) + 1);
    }
    if (!(temp = cJSON_GetObjectItem(root, "channel"))) {
        ESP_LOGW(BASE_TAG, "Error: Invalid Channel");
        cJSON_SetValuestring(log, "Error: Invalid Channel");
        return ESP_ERR_INVALID_ARG;
    }

    param->channel = cJSON_GetNumberValue(temp);
    if (param->channel < 11 || param->channel > 26) {
        ESP_LOGW(BASE_TAG, "Error: Channel Out of Range");
        cJSON_SetValuestring(log, "Error: Channel Out of Range");
        return ESP_ERR_INVALID_ARG;
    }

    if (!cJSON_IsString(temp = cJSON_GetObjectItem(root, "panId")) ||
        sscanf(temp->valuestring, "0x%hx", &param->panid) != 1) {
        ESP_LOGW(BASE_TAG, "Error: PanId requires \"0x\"");
        cJSON_SetValuestring(log, "Error: PanId requires  \"0x\"");
        return ESP_ERR_INVALID_ARG;
    }

    if (!cJSON_IsString(temp = cJSON_GetObjectItem(root, "extPanId")) || /* patch 55: a string, not just present */
        strlen(temp->valuestring) != OT_EXT_PAN_ID_SIZE * 2 ||
        string_to_hex(temp->valuestring, param->extended_panid.m8, OT_EXT_PAN_ID_SIZE)) {
        ESP_LOGW(BASE_TAG, "Error: Extended PanId requires 16 bytes");
        cJSON_SetValuestring(log, "Error: Extended PanId requires 16 bytes");
        return ESP_ERR_INVALID_ARG;
    }

    if (!cJSON_IsString(temp = cJSON_GetObjectItem(root, "networkKey")) || /* patch 55 */
        strlen(temp->valuestring) != OT_NETWORK_KEY_SIZE * 2 ||
        string_to_hex(temp->valuestring, param->network_key.m8, OT_NETWORK_KEY_SIZE)) {
        ESP_LOGW(BASE_TAG, "Error: Network Key requires 32 bytes");
        cJSON_SetValuestring(log, "Error: Network Key requires 32 bytes");
        return ESP_ERR_INVALID_ARG;
    }

    temp = cJSON_GetObjectItem(root, "passphrase");
    if (cJSON_IsString(temp) && temp->valuestring[0] != '\0') {
        size_t passphrase_len = strlen(temp->valuestring);
        if (passphrase_len < OT_COMMISSIONING_PASSPHRASE_MIN_SIZE ||
            passphrase_len > OT_COMMISSIONING_PASSPHRASE_MAX_SIZE) {
            ESP_LOGW(BASE_TAG, "Error: Passphrase length must be %d-%d", OT_COMMISSIONING_PASSPHRASE_MIN_SIZE,
                     OT_COMMISSIONING_PASSPHRASE_MAX_SIZE);
            cJSON_SetValuestring(log, "Error: Passphrase length must be 6-255");
            return ESP_ERR_INVALID_ARG;
        }
        memcpy(param->passphrase, temp->valuestring, passphrase_len + 1);
    }

    return ret;
}

void network_formation_param_reset(thread_network_formation_param_t *param)
{
    memset(param, 0x00, sizeof(thread_network_formation_param_t));
}

/*----------------------------------------------------------------------
                       Join Thread netWork
-----------------------------------------------------------------------*/
void network_join_param_reset(thread_network_join_param_t *param)
{
    memset(param, 0x00, sizeof(thread_network_join_param_t));
}

esp_err_t network_join_param_json_convert2_struct(const cJSON *root, cJSON *log, thread_network_join_param_t *param)
{
    cJSON *temp = cJSON_GetObjectItem(root, "index");
    ESP_RETURN_ON_FALSE(log, OT_ERROR_INVALID_ARGS, BASE_TAG, "Invalid argument");
    if ((temp) && temp->valueint >= 0) {
        param->index = temp->valueint;
    } else {
        ESP_LOGW(BASE_TAG, "Error: Invalid Index");
        cJSON_SetValuestring(log, "Error: Invalid Index");
        return ESP_ERR_INVALID_ARG;
    }

    temp = cJSON_GetObjectItem(root, "credentialType");
    if (cJSON_IsString(temp) && strlen(temp->valuestring) < sizeof(param->credentialType)) { /* patch 55 */
        memcpy(param->credentialType, temp->valuestring, strlen(temp->valuestring) + 1);
    } else {
        ESP_LOGW(BASE_TAG, "Error: Invalid Credential Type");
        cJSON_SetValuestring(log, "Error: Invalid Credential Type");
        return ESP_ERR_INVALID_ARG;
    }

    if (strcmp((char *)param->credentialType, CREDENTIAL_TYPE_NETWORK_KEY) == 0) {
        temp = cJSON_GetObjectItem(root, "networkKey");
        if (cJSON_IsString(temp) && strlen(temp->valuestring) == OT_NETWORK_KEY_SIZE * 2) { /* patch 55 */
            string_to_hex(temp->valuestring, param->networkKey.m8, OT_NETWORK_KEY_SIZE);
        } else {
            ESP_LOGW(BASE_TAG, "Error: Invalid Network Key");
            cJSON_SetValuestring(log, "Error: Invalid Network Key");
            return ESP_ERR_INVALID_ARG;
        }
    } else if (strcmp((char *)param->credentialType, CREDENTIAL_TYPE_PSKD) == 0) {
        temp = cJSON_GetObjectItem(root, "pskd");
        if (cJSON_IsString(temp) && strlen(temp->valuestring) > 0 && /* patch 55 */
            strlen(temp->valuestring) + 1 < NETWORK_PSKD_MAX_SIZE) {
            memcpy(param->pskd, temp->valuestring, strlen(temp->valuestring) + 1);
        } else {
            ESP_LOGW(BASE_TAG, "Error: Invalid PSKd");
            cJSON_SetValuestring(log, "Error: Invalid PSKd");
            return ESP_ERR_INVALID_ARG;
        }
    } else {
        ESP_LOGW(BASE_TAG, "Error: Invalid Credential Type");
        cJSON_SetValuestring(log, "Error: Invalid Credential Type");
        return ESP_ERR_INVALID_ARG;
    }

    temp = cJSON_GetObjectItem(root, "prefix");
    if (cJSON_IsString(temp) && strlen(temp->valuestring) > 0 && /* patch 55 */
        strlen(temp->valuestring) + 1 < OT_IP6_PREFIX_STRING_SIZE) {
        if (!strstr(temp->valuestring, "/")) {
            memcpy(param->prefix, temp->valuestring, strlen(temp->valuestring) + 1);
            strcat(param->prefix, "/64");
        } else {
            memcpy(param->prefix, temp->valuestring, strlen(temp->valuestring) + 1);
        }
    } else {
        /* Prefix is optional for join — leave empty */
        param->prefix[0] = '\0';
    }

    temp = cJSON_GetObjectItem(root, "defaultRoute");
    param->defaultRoute = cJSON_IsTrue(temp);
    return ESP_OK;
}
