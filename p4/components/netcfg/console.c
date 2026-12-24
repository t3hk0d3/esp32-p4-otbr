// Console command `net` in every build (spec 5.13 recovery): `net show`, `net reset`.
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "esp_check.h"
#include "esp_console.h"
#include "netcfg.h"
#include "netcfg_glue.h"

static const char *TAG = "netcfg_console";

#ifdef OTBR_TEST_BUILD
// The state with three more keys: the counters of the mDNS filters (mdns_tx_filter.c, mdns_filter.c) and of the VLAN with
// IPv6 off (ip6_hooks.c). They are not part of the API's state.
static void print_state(const char *json)
{
    netcfg_mdns_tx_counters_t tx;
    netcfg_mdns_rx_counters_t rx;

    netcfg_mdns_tx_counters(&tx);
    netcfg_mdns_rx_counters(&rx);
    netcfg_ip6_off_counters_t off;

    netcfg_ip6_off_counters(&off);
    // the state is an object that is never empty: only its last } goes
    printf("net: %.*s,\"mdns_tx\":{\"passed\":%u,\"rewritten\":%u,\"emptied\":%u,\"malformed\":%u,\"left_out\":%u},"
           "\"mdns_rx\":{\"dropped_responses\":%u,\"reflected_removed\":%u,\"malformed\":%u},"
           "\"ip6_off\":{\"dropped\":%u,\"blocked\":%u}}\n",
           (int)strlen(json) - 1, json, (unsigned)tx.passed, (unsigned)tx.rewritten, (unsigned)tx.emptied,
           (unsigned)tx.malformed, (unsigned)tx.left_out, (unsigned)rx.dropped_responses,
           (unsigned)rx.reflected_removed, (unsigned)rx.malformed, (unsigned)off.dropped, (unsigned)off.blocked);
}
#else
static void print_state(const char *json)
{
    printf("net: %s\n", json);
}
#endif

static int cmd_show(void)
{
    char *json = netcfg_state_json();

    if (!json) {
        printf("net: not available (not started, or out of memory)\n");
        return 1;
    }
    print_state(json);
    free(json);
    return 0;
}

static int cmd_reset(void)
{
    const esp_err_t err = netcfg_reset();

    if (err != ESP_OK) {
        printf("net: reset failed: %s\n", esp_err_to_name(err));
        return 1;
    }
    printf("net: defaults restored (single, untagged, DHCPv4), rebooting\n");
    return 0;
}

static int cmd_net(int argc, char **argv)
{
    if (argc == 2 && strcmp(argv[1], "show") == 0) {
        return cmd_show();
    }
    if (argc == 2 && strcmp(argv[1], "reset") == 0) {
        return cmd_reset();
    }
    printf("usage: net show | net reset\n");
    return 1;
}

esp_err_t netcfg_console_register(void)
{
    const esp_console_cmd_t command = {
        .command = "net",
        .help = "net show: active config, trial and interfaces; net reset: restore single/untagged/DHCPv4 and reboot",
        .func = cmd_net,
    };

    ESP_RETURN_ON_ERROR(esp_console_cmd_register(&command), TAG, "registering the net command failed");
    return ESP_OK;
}
