// The C side of the layout assertions of types that rust_core shares with this component. The Rust side asserts the same
// numbers (rust_core/ffi/src/netcfg_dns.rs), so a change on one side alone does not build.
#include <assert.h>
#include <stddef.h>

#include "netcfg_dns.h"

#define WORD sizeof(size_t)

static_assert(sizeof(netcfg_dns_section_t) == 4);
static_assert(NETCFG_DNS_QUESTION == 0 && NETCFG_DNS_ANSWER == 1 && NETCFG_DNS_AUTHORITY == 2 && NETCFG_DNS_ADDITIONAL == 3);

static_assert(sizeof(netcfg_dns_result_t) == 4);
static_assert(NETCFG_DNS_UNCHANGED == 0 && NETCFG_DNS_REWRITTEN == 1 && NETCFG_DNS_EMPTY == 2 && NETCFG_DNS_MALFORMED == 3);

static_assert(offsetof(netcfg_dns_entry_t, section) == 0);
static_assert(offsetof(netcfg_dns_entry_t, type) == 4);
static_assert(offsetof(netcfg_dns_entry_t, name) == 8);
static_assert(offsetof(netcfg_dns_entry_t, target) == 8 + WORD);
static_assert(offsetof(netcfg_dns_entry_t, addr) == 8 + 2 * WORD);
static_assert(offsetof(netcfg_dns_entry_t, addr_len) == 8 + 3 * WORD);
static_assert(sizeof(netcfg_dns_entry_t) == 8 + 4 * WORD);

static_assert(offsetof(netcfg_dns_stats_t, removed) == 0);
static_assert(offsetof(netcfg_dns_stats_t, left_out) == 8);
static_assert(sizeof(netcfg_dns_stats_t) == 10);
