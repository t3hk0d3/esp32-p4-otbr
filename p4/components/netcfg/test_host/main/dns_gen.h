#pragma once

// Generator of DNS packets for tests of netcfg_dns_filter: mostly valid ones in the style of mDNS, with name compression,
// and some of them damaged. Pure C without Unity; the comparison of C with Rust uses it too.

#include <stddef.h>
#include <stdint.h>

#define DNS_GEN_PACKET_MAX 4096

typedef struct {
    uint64_t state;
} dns_gen_t;

// The same seed gives the same packets.
void dns_gen_init(dns_gen_t *gen, uint64_t seed);

uint32_t dns_gen_next(dns_gen_t *gen);

// Writes one packet into `out`, of at most `cap` bytes (at least 1024), and returns its length.
size_t dns_gen_packet(dns_gen_t *gen, uint8_t *out, size_t cap);
