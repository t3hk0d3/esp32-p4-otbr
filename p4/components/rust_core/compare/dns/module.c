// netcfg_dns_filter: result, output length and bytes, statistics, and every entry the callback gets.
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "compare.h"
#include "dns_gen.h"
#include "netcfg_dns.h"

#define GUARD_LEN 64
#define FILL 0xa5
#define SALT_MODES 5

netcfg_dns_result_t old_netcfg_dns_filter(const uint8_t *in, size_t in_len, uint8_t *out, size_t out_cap, size_t *out_len,
                                          netcfg_dns_keep_fn keep, void *ctx, netcfg_dns_stats_t *stats);

typedef struct {
    const uint8_t *in;
    uint32_t salt;
    uint32_t calls;
    uint64_t hash; // over everything the callback got, in order
} seen_t;

static unsigned long s_results[4];
static unsigned long s_left_out;

static void mix(seen_t *seen, const void *bytes, size_t len)
{
    const uint8_t *at = bytes;

    for (size_t i = 0; i < len; i++) {
        seen->hash = (seen->hash ^ at[i]) * 1099511628211ull;
    }
}

static void mix_number(seen_t *seen, uint64_t number)
{
    mix(seen, &number, sizeof(number));
}

// Keeps everything, nothing, or about half, by a hash of the entry and the salt.
static bool keep(const netcfg_dns_entry_t *entry, void *ctx)
{
    seen_t *seen = ctx;
    uint32_t hash = seen->salt + entry->type;

    seen->calls++;
    mix_number(seen, entry->section);
    mix_number(seen, entry->type);
    mix(seen, entry->name, strlen(entry->name) + 1);
    mix_number(seen, entry->target != NULL);
    if (entry->target) {
        mix(seen, entry->target, strlen(entry->target) + 1);
    }
    mix_number(seen, entry->addr ? (uint64_t)(entry->addr - seen->in) : 0);
    mix_number(seen, entry->addr_len);

    for (const char *c = entry->name; *c; c++) {
        hash = hash * 31 + (uint8_t) * c;
    }
    return seen->salt % SALT_MODES == 0 || (seen->salt % SALT_MODES != 1 && ((hash >> 3) & 1));
}

static size_t generate(compare_random_t *random, uint8_t *out, size_t cap)
{
    dns_gen_t gen;

    dns_gen_init(&gen, ((uint64_t)compare_random(random) << 32) | compare_random(random));
    return dns_gen_packet(&gen, out, cap);
}

static compare_result_t run(const uint8_t *in, size_t len, uint32_t salt)
{
    const size_t cap = (salt >> 8) % 3 ? 4 * COMPARE_INPUT_MAX : (salt >> 12) % (2 * len + 20);
    uint8_t *out[2];
    size_t out_len[2] = {SIZE_MAX, SIZE_MAX};
    netcfg_dns_stats_t stats[2];
    seen_t seen[2];
    netcfg_dns_result_t result[2];

    for (int i = 0; i < 2; i++) {
        out[i] = malloc(cap + GUARD_LEN);
        memset(out[i], FILL, cap + GUARD_LEN);
        memset(&stats[i], FILL, sizeof(stats[i]));
        seen[i] = (seen_t) {
            .in = in, .salt = salt
        };
        result[i] = (i ? netcfg_dns_filter : old_netcfg_dns_filter)(in, len, out[i], cap, &out_len[i], keep, &seen[i], &stats[i]);
    }

    bool same = result[0] == result[1] && out_len[0] == out_len[1] && !memcmp(&stats[0], &stats[1], sizeof(stats[0]))
                && seen[0].calls == seen[1].calls && seen[0].hash == seen[1].hash;
    // A malformed packet may leave anything in the output, but nothing behind it.
    const size_t from = result[0] == NETCFG_DNS_MALFORMED ? cap : 0;

    same = same && !memcmp(out[0] + from, out[1] + from, cap + GUARD_LEN - from);
    for (size_t i = 0; i < GUARD_LEN; i++) {
        same = same && out[1][cap + i] == FILL;
    }
    free(out[0]);
    free(out[1]);
    if (!same) {
        printf("old result %d length %zu calls %u, new result %d length %zu calls %u, output size %zu\n", result[0], out_len[0],
               (unsigned)seen[0].calls, result[1], out_len[1], (unsigned)seen[1].calls, cap);
        return COMPARE_DIFFERENT;
    }
    s_results[result[0]]++;
    s_left_out += stats[0].left_out > 0;
    return result[0] == NETCFG_DNS_MALFORMED ? COMPARE_MALFORMED : COMPARE_VALID;
}

static void report(void)
{
    printf("  unchanged %lu, re-written %lu (%lu with records left out), empty %lu, malformed %lu\n",
           s_results[NETCFG_DNS_UNCHANGED], s_results[NETCFG_DNS_REWRITTEN], s_left_out, s_results[NETCFG_DNS_EMPTY],
           s_results[NETCFG_DNS_MALFORMED]);
}

const compare_module_t compare_module = {.name = "dns", .generate = generate, .run = run, .report = report};
