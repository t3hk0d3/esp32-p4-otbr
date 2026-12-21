// Multicast group table (issue 88): reference counts per MAC over the EMAC's address filter, with the
// pass-all-multicast fallback. See netcfg_mcast.h.
#include <string.h>
#include "netcfg_mcast.h"

static int find(const netcfg_mcast_t *m, const uint8_t *mac)
{
    for (int i = 0; i < NETCFG_MCAST_GROUPS_MAX; i++) {
        if (m->group[i].refs && memcmp(m->group[i].mac, mac, NETCFG_MCAST_MAC_LEN) == 0) {
            return i;
        }
    }
    return -1;
}

static int find_free(const netcfg_mcast_t *m)
{
    for (int i = 0; i < NETCFG_MCAST_GROUPS_MAX; i++) {
        if (!m->group[i].refs) {
            return i;
        }
    }
    return -1;
}

static esp_err_t fall_back(netcfg_mcast_t *m)
{
    const esp_err_t err = m->ops->set_all_multicast(m->ops->ctx, true);

    if (err == ESP_OK) {
        m->all_multicast = true;
    }
    return err;
}

void netcfg_mcast_init(netcfg_mcast_t *m, const netcfg_mcast_ops_t *ops)
{
    memset(m, 0, sizeof(*m));
    m->ops = ops;
}

esp_err_t netcfg_mcast_join(netcfg_mcast_t *m, const uint8_t *mac)
{
    if (!mac) {
        return ESP_ERR_INVALID_ARG;
    }
    int i = find(m, mac);

    if (i >= 0) {
        m->group[i].refs++;
        return ESP_OK;
    }
    i = find_free(m);
    if (i < 0) {
        return m->all_multicast ? ESP_OK : fall_back(m); // received, not counted
    }
    bool slotted = false;

    if (!m->all_multicast) {
        slotted = m->ops->add_filter(m->ops->ctx, mac) == ESP_OK;
        if (!slotted) {
            const esp_err_t err = fall_back(m);

            if (err != ESP_OK) {
                return err;
            }
        }
    }
    memcpy(m->group[i].mac, mac, NETCFG_MCAST_MAC_LEN);
    m->group[i].refs = 1;
    m->group[i].slotted = slotted;
    return ESP_OK;
}

esp_err_t netcfg_mcast_leave(netcfg_mcast_t *m, const uint8_t *mac)
{
    const int i = mac ? find(m, mac) : -1;

    if (i < 0) {
        return ESP_ERR_NOT_FOUND;
    }
    if (--m->group[i].refs || !m->group[i].slotted) {
        return ESP_OK;
    }
    m->group[i].slotted = false;
    return m->ops->remove_filter(m->ops->ctx, mac);
}

esp_err_t netcfg_mcast_reset(netcfg_mcast_t *m)
{
    esp_err_t first = ESP_OK;

    for (int i = 0; i < NETCFG_MCAST_GROUPS_MAX; i++) {
        if (m->group[i].refs && m->group[i].slotted) {
            const esp_err_t err = m->ops->remove_filter(m->ops->ctx, m->group[i].mac);

            first = first == ESP_OK ? err : first;
        }
    }
    if (m->all_multicast) {
        const esp_err_t err = m->ops->set_all_multicast(m->ops->ctx, false);

        first = first == ESP_OK ? err : first;
    }
    const netcfg_mcast_ops_t *ops = m->ops;

    netcfg_mcast_init(m, ops);
    return first;
}

bool netcfg_mcast_all_multicast(const netcfg_mcast_t *m)
{
    return m->all_multicast;
}

uint16_t netcfg_mcast_refs(const netcfg_mcast_t *m, const uint8_t *mac)
{
    const int i = mac ? find(m, mac) : -1;

    return i < 0 ? 0 : m->group[i].refs;
}
