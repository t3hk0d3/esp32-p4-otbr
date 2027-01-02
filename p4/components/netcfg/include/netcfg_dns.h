#pragma once

// DNS packet filter of the mDNS rules (VLAN roles, stage 2). Pure; host-tested in test_host/.
//
// Reads a DNS packet and writes it again without the questions and records a callback refuses. The input is untrusted: it
// is never read outside `in_len`, and nothing is written outside `out_cap`.

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define NETCFG_DNS_NAME_TEXT_MAX 256 /* any legal name as dotted text, with its NUL */

#define NETCFG_DNS_TYPE_A 1
#define NETCFG_DNS_TYPE_PTR 12
#define NETCFG_DNS_TYPE_AAAA 28
#define NETCFG_DNS_TYPE_SRV 33
#define NETCFG_DNS_TYPE_NSEC 47

typedef enum {
    NETCFG_DNS_UNCHANGED, /**< nothing refused: use the input's bytes, the output is not written */
    NETCFG_DNS_REWRITTEN, /**< the output holds the kept entries */
    NETCFG_DNS_EMPTY,     /**< every entry refused, the output is not written */
    NETCFG_DNS_MALFORMED, /**< the input does not parse, or its header and kept questions do not fit in the output */
} netcfg_dns_result_t;

typedef enum {
    NETCFG_DNS_QUESTION,
    NETCFG_DNS_ANSWER,
    NETCFG_DNS_AUTHORITY,
    NETCFG_DNS_ADDITIONAL,
} netcfg_dns_section_t;

/**
 * One question or record, valid during the callback only. A dot or a NUL inside a label is copied into `name` and `target`
 * as it is, so such a name reads like one with other labels, or like a shorter one.
 */
typedef struct {
    netcfg_dns_section_t section;
    uint16_t type;
    const char *name;    /**< owner name: dotted text, ASCII letters in lower case, no trailing dot ("" for the root) */
    const char *target;  /**< the name a PTR or SRV record points to, in the same form; NULL for others and for questions */
    const uint8_t *addr; /**< address of an A (4 bytes) or AAAA (16 bytes) record; NULL for others and for other lengths */
    size_t addr_len;
} netcfg_dns_entry_t;

/**
 * Keep this entry? Asked for every entry in packet order, and for all of them a second time when the packet is
 * re-written: the answer must depend on the entry only. It changes neither the input nor the output.
 */
typedef bool (*netcfg_dns_keep_fn)(const netcfg_dns_entry_t *entry, void *ctx);

typedef struct {
    uint16_t removed[4]; /**< refused entries per netcfg_dns_section_t */
    uint16_t left_out;   /**< kept entries that did not fit in the output */
} netcfg_dns_stats_t;

/**
 * Filter the DNS packet `in` into `out`, which is initialised memory and does not overlap `in`. `out_len` is set for
 * NETCFG_DNS_REWRITTEN only; `stats` may be NULL and is all zero for NETCFG_DNS_MALFORMED.
 *
 * A re-written packet has no name compression (owner names and the names in PTR, SRV and NSEC data are written out), so
 * it can be larger than the input. Entries that do not fit are left out from the end: additional records first, then
 * authority, then answers. When no kept record fits, the result is still NETCFG_DNS_REWRITTEN: the header and the kept
 * questions only.
 *
 * The data of every other type is copied as it is. A name inside it can hold a compression pointer, which is stale after a
 * re-write; the mDNS library emits and parses only PTR, SRV, TXT, A and AAAA records.
 */
netcfg_dns_result_t netcfg_dns_filter(const uint8_t *in, size_t in_len, uint8_t *out, size_t out_cap, size_t *out_len,
                                      netcfg_dns_keep_fn keep, void *ctx, netcfg_dns_stats_t *stats);

#ifdef __cplusplus
}
#endif
