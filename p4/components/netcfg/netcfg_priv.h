#pragma once

// Internal interfaces of netcfg (not part of the public API).

#include "cJSON.h"
#include "netcfg_config.h"
#include "netcfg_ip6.h"

/** A JSON array of the wire names of `roles`, in matrix order. NULL when out of memory. */
cJSON *netcfg_roles_to_cjson(netcfg_roles_t roles);

/** The JSON object of a configuration (the shape of netcfg_to_json), for embedding in other documents. NULL when out of memory. */
cJSON *netcfg_config_to_cjson(const netcfg_config_t *cfg);

/** A JSON array with one entry per DNS slot: the server's address text, null for an empty one. NULL when out of memory. */
cJSON *netcfg_dns_servers_cjson(const char servers[NETCFG_DNS_SLOTS][NETCFG_IP6_TEXT_MAX]);
