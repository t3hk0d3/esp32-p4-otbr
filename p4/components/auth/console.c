// Console command `auth` in every build: `auth show`, and `auth reset` for a forgotten password. Test builds add
// `auth kdf`: whether the SHA engine gives the same keys as PSA.
#include <stdio.h>
#include <string.h>
#include "esp_check.h"
#include "esp_console.h"
#include "auth.h"
#ifdef OTBR_TEST_BUILD
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "freertos/task.h"
#include "auth_priv.h"
#endif

static const char *TAG = "auth";

// The REPL runs one command at a time on its own task, whose stack is small: the state stays static.
static auth_state_t s_state;

static int cmd_show(void)
{
    auth_get_state(&s_state);
    printf("auth: %s, sessions: %u, tokens: %u\n", s_state.enabled ? "on" : "off", (unsigned)s_state.sessions,
           (unsigned)s_state.token_count);
    if (s_state.problem != AUTH_PROBLEM_NONE) {
        printf("auth: no password is right: %s\n",
               s_state.problem == AUTH_PROBLEM_STORAGE ? "the storage did not start" : "the stored one is damaged");
    }
    for (size_t i = 0; i < s_state.token_count; i++) {
        const auth_token_info_t *t = &s_state.tokens[i];

        char name[AUTH_TOKEN_NAME_MAX + 1];

        auth_token_name_printable(t->name, name);
        printf("auth: token %s \"%s\" %s\n", t->id, name, auth_scope_name(t->scope));
    }
    return 0;
}

static int cmd_reset(void)
{
    const esp_err_t err = auth_reset();

    auth_close_ended();
    if (err != ESP_OK) {
        printf("auth off until the next restart: the storage cannot be changed (%s)\n", esp_err_to_name(err));
        return 0;
    }
    printf("auth off; password cleared; tokens kept\n");
    return 0;
}

#ifdef OTBR_TEST_BUILD
static int64_t kdf_time_us(auth_pbkdf2_t kdf, esp_err_t *err)
{
    static const uint8_t salt[AUTH_SALT_LEN];
    uint8_t key[AUTH_KEY_LEN];
    const int64_t start = esp_timer_get_time();

    *err = kdf("correct horse", 13, AUTH_PBKDF2_ITERATIONS, salt, key);
    return esp_timer_get_time() - start;
}

/* One line: PASS or FAIL, then the cases and the times. */
static void kdf_task(void *done)
{
    static const uint8_t LENGTHS[] = {1, 8, 13, 55, 56, 63, 64};
    static const uint32_t COUNTS[] = {1, 2, 256, 257, 1000};
    int cases = 0;
    int wrong = 0;
    esp_err_t psa_err;
    esp_err_t engine_err;

    for (size_t l = 0; l < sizeof(LENGTHS) / sizeof(LENGTHS[0]); l++) {
        for (size_t c = 0; c < sizeof(COUNTS) / sizeof(COUNTS[0]); c++) {
            cases++;
            wrong += auth_pbkdf2_compare(auth_pbkdf2_engine, LENGTHS[l], COUNTS[c]) != ESP_OK;
        }
    }
    cases++;
    wrong += auth_pbkdf2_compare(auth_pbkdf2_engine, AUTH_PASSWORD_MAX, AUTH_PBKDF2_ITERATIONS) != ESP_OK;

    const int64_t psa_us = kdf_time_us(auth_pbkdf2_psa, &psa_err);
    const int64_t engine_us = kdf_time_us(auth_pbkdf2_engine, &engine_err);
    const bool ok = wrong == 0 && psa_err == ESP_OK && engine_err == ESP_OK;

    printf("auth kdf: %s, %d of %d cases differ; %d iterations: PSA %d us, engine %d us\n", ok ? "PASS" : "FAIL", wrong,
           cases, AUTH_PBKDF2_ITERATIONS, (int)psa_us, (int)engine_us);
    xSemaphoreGive(done);
    vTaskDelete(NULL);
}

/* About 5 s, on a task of its own: the console's stack is too small for PSA. */
static int cmd_kdf(void)
{
    static StaticSemaphore_t buffer;
    const SemaphoreHandle_t done = xSemaphoreCreateBinaryStatic(&buffer);

    if (xTaskCreate(kdf_task, "auth_kdf", 8192, done, uxTaskPriorityGet(NULL), NULL) != pdPASS) {
        printf("auth kdf: FAIL, no memory for its task\n");
        return 1;
    }
    xSemaphoreTake(done, portMAX_DELAY);
    return 0;
}
#endif

static int cmd_auth(int argc, char **argv)
{
    if (argc == 2 && strcmp(argv[1], "show") == 0) {
        return cmd_show();
    }
    if (argc == 2 && strcmp(argv[1], "reset") == 0) {
        return cmd_reset();
    }
#ifdef OTBR_TEST_BUILD
    if (argc == 2 && strcmp(argv[1], "kdf") == 0) {
        return cmd_kdf();
    }
#endif
    printf("usage: auth show | auth reset\n");
    return 1;
}

esp_err_t auth_console_register(void)
{
    const esp_console_cmd_t command = {
        .command = "auth",
        .help = "auth show: login state and API tokens; auth reset: turn the login off and clear the password",
        .func = cmd_auth,
    };

    ESP_RETURN_ON_ERROR(esp_console_cmd_register(&command), TAG, "registering the auth command failed");
    return ESP_OK;
}
