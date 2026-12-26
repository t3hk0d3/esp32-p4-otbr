// Ethernet multicast filter of every netcfg netif (issue 88): the group table of mcast_table.c over the EMAC, plus
// netcfg's own join of all-nodes.
//
// IDF v6.1.1 facts this relies on (read from ~/esp/esp-idf-v6.1.1/components):
// - esp_hal_emac/emac_hal.c emac_hal_add_addr_da_filter_auto: 8 address filter slots besides the board's own MAC
//   (EMAC_LL_MAX_MAC_ADDR_NUM), the first free one is taken, nothing is deduplicated, ESP_FAIL when all are taken.
// - lwip/lwip/src/core/ipv6/mld6.c (header): all-nodes ff02::1 is assumed received by the netif, so lwIP never joins it.
//   The EMAC does not pass all multicast by itself: without a filter entry no multicast Router Advertisement reaches
//   lwIP or OpenThread.
// - esp_netif/lwip/esp_netif_lwip.c esp_netif_lwip_add (run by esp_netif_start): the MLD and IGMP filter callbacks are
//   registered only when the netif's driver_set_mac_filter is set, and lwIP's groups are replayed into it there.
//
// Why netcfg joins all-nodes although esp_netif_lwip_add adds it too: it adds it before lwip_set_esp_netif. With
// CONFIG_LWIP_PPP_SUPPORT=y (which the struct netif layout of the prebuilt border router library needs) the esp_netif
// pointer is in netif->client_data, which netif_add has just cleared, so the callback finds no esp_netif and returns
// without a message. The removal at teardown (esp_netif_lwip_remove) does run and takes netcfg's reference; that is
// harmless there, because netcfg removes netifs only in netcfg_ifaces_destroy, which then resets the table. If IDF
// fixes the order, every netif adds a reference of its own and takes it back, and the count stays balanced. The join
// here can go once the IDF in use calls lwip_set_esp_netif before that add.
//
// Read in the code, not checked on a board: the replays of the MLD and IGMP groups are lost the same way, so a group that
// lwIP joined before the callbacks were registered (224.0.0.1, by igmp_start) is not in the filter.
#include "esp_check.h"
#include "esp_eth_driver.h"
#include "esp_log.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "netcfg_glue.h"
#include "netcfg_mcast.h"

static const char *TAG = "netcfg";

static const uint8_t ALL_NODES_MAC[NETCFG_MCAST_MAC_LEN] = {0x33, 0x33, 0x00, 0x00, 0x00, 0x01};

static struct {
    esp_eth_handle_t eth;
    netcfg_mcast_t table;
    SemaphoreHandle_t lock;
    StaticSemaphore_t lock_buf;
    const uint8_t *failed_mac; /* the MAC whose add_filter failed in the current call, for the log line */
} s_mcast;

static esp_err_t emac_add(void *ctx, const uint8_t mac[NETCFG_MCAST_MAC_LEN])
{
    const esp_err_t err = esp_eth_ioctl(s_mcast.eth, ETH_CMD_ADD_MAC_FILTER, (void *)mac);

    if (err != ESP_OK) {
        s_mcast.failed_mac = mac;
    }
    return err;
}

static esp_err_t emac_remove(void *ctx, const uint8_t mac[NETCFG_MCAST_MAC_LEN])
{
    return esp_eth_ioctl(s_mcast.eth, ETH_CMD_DEL_MAC_FILTER, (void *)mac);
}

static esp_err_t emac_set_all(void *ctx, bool enable)
{
    return esp_eth_ioctl(s_mcast.eth, ETH_CMD_S_ALL_MULTICAST, &enable);
}

static const netcfg_mcast_ops_t EMAC_OPS = {.add_filter = emac_add, .remove_filter = emac_remove, .set_all_multicast = emac_set_all};

void netcfg_mcast_glue_init(esp_eth_handle_t eth)
{
    if (!s_mcast.lock) {
        s_mcast.lock = xSemaphoreCreateMutexStatic(&s_mcast.lock_buf);
        netcfg_mcast_init(&s_mcast.table, &EMAC_OPS);
    }
    s_mcast.eth = eth;
}

static esp_err_t join(const uint8_t *mac)
{
    xSemaphoreTake(s_mcast.lock, portMAX_DELAY);
    const bool was_all = netcfg_mcast_all_multicast(&s_mcast.table);

    s_mcast.failed_mac = NULL;
    const esp_err_t err = netcfg_mcast_join(&s_mcast.table, mac);

    if (!was_all && netcfg_mcast_all_multicast(&s_mcast.table)) {
        const uint8_t *m = s_mcast.failed_mac ? s_mcast.failed_mac : mac;

        ESP_LOGW(TAG, "Ethernet multicast filter full at %02x:%02x:%02x:%02x:%02x:%02x: receiving all multicast", m[0], m[1], m[2], m[3],
                 m[4], m[5]);
    }
    xSemaphoreGive(s_mcast.lock);
    return err;
}

esp_err_t netcfg_mcast_set_mac_filter(void *handle, const uint8_t *mac, size_t mac_len, bool add)
{
    ESP_RETURN_ON_FALSE(mac_len == NETCFG_MCAST_MAC_LEN, ESP_ERR_INVALID_ARG, TAG, "invalid MAC length");
    if (add) {
        return join(mac);
    }
    xSemaphoreTake(s_mcast.lock, portMAX_DELAY);
    const esp_err_t err = netcfg_mcast_leave(&s_mcast.table, mac);

    xSemaphoreGive(s_mcast.lock);
    // Not counted: a MAC beyond the table, a group whose add was lost, or all-nodes already taken by another netif's
    // removal (see the file header for both).
    return err == ESP_ERR_NOT_FOUND ? ESP_OK : err;
}

esp_err_t netcfg_mcast_glue_join_all_nodes(void)
{
    return join(ALL_NODES_MAC);
}

esp_err_t netcfg_mcast_glue_reset(void)
{
    xSemaphoreTake(s_mcast.lock, portMAX_DELAY);
    const esp_err_t err = netcfg_mcast_reset(&s_mcast.table);

    xSemaphoreGive(s_mcast.lock);
    return err;
}
