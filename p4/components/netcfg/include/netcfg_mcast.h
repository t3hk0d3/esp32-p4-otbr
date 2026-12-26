#pragma once

// Multicast group table of the Ethernet MAC filter (issue 88). Pure; host-tested in test_host/.
//
// Every netcfg netif's MAC filter callback lands here. A MAC gets one EMAC filter slot however many netifs or joins
// reference it; the first slot the EMAC cannot give (or a group beyond the table) turns pass-all-multicast on, which
// stays on until netcfg_mcast_reset. Not thread-safe and silent: mcast_glue.c locks and logs.

#include <stdbool.h>
#include <stdint.h>
#include "esp_err.h"

#ifdef __cplusplus
extern "C" {
#endif

#define NETCFG_MCAST_MAC_LEN 6
#define NETCFG_MCAST_GROUPS_MAX 16 /* above the EMAC's 8 filter slots, so groups stay counted after the fallback */

typedef struct {
    esp_err_t (*add_filter)(void *ctx, const uint8_t mac[NETCFG_MCAST_MAC_LEN]);
    esp_err_t (*remove_filter)(void *ctx, const uint8_t mac[NETCFG_MCAST_MAC_LEN]);
    esp_err_t (*set_all_multicast)(void *ctx, bool enable);
    void *ctx;
} netcfg_mcast_ops_t;

typedef struct {
    const netcfg_mcast_ops_t *ops;
    bool all_multicast;
    struct {
        uint8_t mac[NETCFG_MCAST_MAC_LEN];
        uint16_t refs; /**< 0 = free entry */
        bool slotted;  /**< add_filter succeeded: the only MACs ever passed to remove_filter */
    } group[NETCFG_MCAST_GROUPS_MAX];
} netcfg_mcast_t;

void netcfg_mcast_init(netcfg_mcast_t *m, const netcfg_mcast_ops_t *ops);
/**
 * One more reference to `mac`. ESP_OK whenever the group will be received (a filter slot or pass-all-multicast); a MAC
 * beyond the table is not counted. ESP_ERR_INVALID_ARG for NULL; the error of set_all_multicast when the fallback fails.
 */
esp_err_t netcfg_mcast_join(netcfg_mcast_t *m, const uint8_t *mac);
/** One reference less; the last one frees the MAC's slot. ESP_ERR_NOT_FOUND for a MAC not counted, remove_filter's error otherwise. */
esp_err_t netcfg_mcast_leave(netcfg_mcast_t *m, const uint8_t *mac);
/** Free every slot, turn pass-all-multicast off, empty the table; tries every op and returns the first error. */
esp_err_t netcfg_mcast_reset(netcfg_mcast_t *m);
bool netcfg_mcast_all_multicast(const netcfg_mcast_t *m);
/** References to `mac`; 0 for a MAC not counted. */
uint16_t netcfg_mcast_refs(const netcfg_mcast_t *m, const uint8_t *mac);

#ifdef __cplusplus
}
#endif
