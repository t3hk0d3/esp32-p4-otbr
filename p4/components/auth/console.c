// Console command `auth` in every build: `auth show`, and `auth reset` for a forgotten password.
#include <stdio.h>
#include <string.h>
#include "esp_check.h"
#include "esp_console.h"
#include "auth.h"

static const char *TAG = "auth";

// The REPL runs one command at a time on its own task, whose stack is small: the state stays static.
static auth_state_t s_state;

static int cmd_show(void)
{
    auth_get_state(&s_state);
    printf("auth: %s, sessions: %u, tokens: %u\n", s_state.enabled ? "on" : "off", (unsigned)s_state.sessions,
           (unsigned)s_state.token_count);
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
    const esp_err_t err = auth_disable();

    if (err != ESP_OK) {
        printf("auth: reset failed: %s\n", esp_err_to_name(err));
        return 1;
    }
    auth_close_ended();
    printf("auth off; password cleared; tokens kept\n");
    return 0;
}

static int cmd_auth(int argc, char **argv)
{
    if (argc == 2 && strcmp(argv[1], "show") == 0) {
        return cmd_show();
    }
    if (argc == 2 && strcmp(argv[1], "reset") == 0) {
        return cmd_reset();
    }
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
