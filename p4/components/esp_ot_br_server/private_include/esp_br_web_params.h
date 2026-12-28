/*
 * SPDX-FileCopyrightText: 2022 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

#pragma once

/* Patch 55: the Web GUI's request parameters. The structs, the credential type names and the declarations of the
 * parsers and string_to_hex are moved unchanged out of esp_br_web_base.h (which includes this file) so that the linux
 * host build compiles them
 * (test_host/); esp_br_web_prefix_normalize is new. Only OpenThread's public type headers are used, nothing here calls
 * OpenThread. */

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include "cJSON.h"
#include "esp_err.h"
#include "openthread/commissioner.h"
#include "openthread/dataset.h"
#include "openthread/ip6.h"

#ifdef __cplusplus
extern "C" {
#endif

#define NETWORK_PASSPHRASE_MAX_SIZE (OT_COMMISSIONING_PASSPHRASE_MAX_SIZE + 1)
#define NETWORK_PSKD_MAX_SIZE 64
#define CREDENTIAL_TYPE_NETWORK_KEY "networkKeyType"
#define CREDENTIAL_TYPE_PSKD "pskdType"

/*---------------------------------------------
        Form Thread Network
-----------------------------------------------*/
typedef struct thread_network_form_param {
    otNetworkName network_name;
    uint16_t channel;
    otPanId panid;
    otExtendedPanId extended_panid;
    otNetworkKey network_key;
    char passphrase[NETWORK_PASSPHRASE_MAX_SIZE];
} thread_network_formation_param_t;

/*---------------------------------------------
        Join Thread Network
-----------------------------------------------*/
typedef struct thread_network_join_param {
    int index;
    uint8_t credentialType[16];
    otNetworkKey networkKey;
    char prefix[OT_IP6_PREFIX_STRING_SIZE + 3];
    char pskd[NETWORK_PSKD_MAX_SIZE];
    bool defaultRoute;
} thread_network_join_param_t;

esp_err_t string_to_hex(char str[], uint8_t hex[], size_t size);

void network_formation_param_reset(thread_network_formation_param_t *param);
esp_err_t network_formation_param_json_convert2_struct(const cJSON *root, cJSON *log,
                                                       thread_network_formation_param_t *param);

void network_join_param_reset(thread_network_join_param_t *param);
esp_err_t network_join_param_json_convert2_struct(const cJSON *root, cJSON *log, thread_network_join_param_t *param);

/**
 * Copies the request's on-mesh prefix `prefix` to `out` (`out_size` bytes), with "/64" appended when it names no
 * length. ESP_ERR_INVALID_ARG without a prefix or a buffer, ESP_ERR_INVALID_SIZE when the result with its terminator
 * does not fit; `out` is not written then.
 */
esp_err_t esp_br_web_prefix_normalize(const char *prefix, char *out, size_t out_size);

#ifdef __cplusplus
}
#endif
