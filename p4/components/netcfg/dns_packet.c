// DNS packet filter of the mDNS rules (VLAN roles, stage 2). Pure: no lwIP, no mDNS library.
#include "netcfg_dns.h"

#include <string.h>

#define HEADER_LEN 12
#define COUNTS_OFFSET 4 /* the four section counts behind id and flags */
#define SECTIONS 4
#define LABEL_MAX 63
#define NAME_MAX_LEN 255 /* length bytes, labels and the closing root label */
#define POINTER_MASK 0xc0
#define POINTER_OFFSET_MASK 0x3fff
#define POINTER_LEN 2
#define HOPS_MAX 127 /* pointers followed in one name: as many as a legal name can have labels */
#define TYPE_CLASS_LEN 4
#define TYPE_CLASS_TTL_LEN 8
#define RDLEN_LEN 2
#define SRV_FIXED_LEN 6 /* priority, weight, port */
#define ADDR4_LEN 4
#define ADDR6_LEN 16

typedef struct {
    const uint8_t *data;
    size_t len;
} packet_t;

// Where the parts of one entry are in the input; the *_len of a name is its length written out in full.
typedef struct {
    size_t name;
    size_t name_len;
    size_t fixed; // type, class and, for a record, TTL
    size_t fixed_len;
    bool has_data; // a record: data length and data follow
    size_t data; // the data: `prefix_len` bytes, the name if `data_name_len` is not 0, `tail_len` bytes
    size_t prefix_len;
    size_t data_name_len;
    size_t tail;
    size_t tail_len;
} layout_t;

typedef struct {
    netcfg_dns_entry_t entry; // its texts point to the two buffers
    layout_t at;
    char name[NETCFG_DNS_NAME_TEXT_MAX];
    char target[NETCFG_DNS_NAME_TEXT_MAX];
} parsed_t;

static uint16_t get16(const uint8_t *p)
{
    return (uint16_t)((p[0] << 8) | p[1]);
}

static void set16(uint8_t *p, uint16_t value)
{
    p[0] = (uint8_t)(value >> 8);
    p[1] = (uint8_t)value;
}

static uint16_t section_count(const packet_t *pkt, int section)
{
    return get16(pkt->data + COUNTS_OFFSET + 2 * section);
}

static char lower(uint8_t c)
{
    return (char)(c >= 'A' && c <= 'Z' ? c - 'A' + 'a' : c);
}

// Reads the name at `*pos`, whose own bytes must end before `end`, and moves `*pos` behind it; pointers may lead anywhere
// in the packet. `text` (NETCFG_DNS_NAME_TEXT_MAX bytes) and `wire` (the name in full) may be NULL. Returns the name's
// length in full, 0 for a malformed name.
static size_t read_name(const packet_t *pkt, size_t *pos, size_t end, char *text, uint8_t *wire)
{
    size_t at = *pos;
    size_t total = 0;
    int hops = 0;

    while (at < end) {
        const uint8_t head = pkt->data[at];

        if ((head & POINTER_MASK) == POINTER_MASK) {
            if (end - at < POINTER_LEN || hops == HOPS_MAX) {
                return 0;
            }
            if (hops++ == 0) {
                *pos = at + POINTER_LEN;
            }
            at = get16(pkt->data + at) & POINTER_OFFSET_MASK;
            end = pkt->len;
            continue;
        }

        const size_t label_len = 1 + (size_t)head;

        if (head > LABEL_MAX || label_len > end - at || total + label_len > NAME_MAX_LEN) {
            return 0;
        }
        if (wire) {
            memcpy(wire + total, pkt->data + at, label_len);
        }
        if (text) { // each length byte becomes the dot before its label, except the first
            if (head == 0) {
                text[total ? total - 1 : 0] = '\0';
            } else if (total) {
                text[total - 1] = '.';
            }
            for (size_t i = 0; i < head; i++) {
                text[total + i] = lower(pkt->data[at + 1 + i]);
            }
        }
        total += label_len;
        at += label_len;
        if (head == 0) {
            if (hops == 0) {
                *pos = at;
            }
            return total;
        }
    }
    return 0;
}

// The `len` bytes of record data at `at->data`.
static bool parse_data(const packet_t *pkt, size_t len, parsed_t *out)
{
    netcfg_dns_entry_t *entry = &out->entry;
    layout_t *at = &out->at;
    const size_t end = at->data + len;

    at->tail = at->data;
    switch (entry->type) {
    case NETCFG_DNS_TYPE_A:
    case NETCFG_DNS_TYPE_AAAA:
        if (len == (entry->type == NETCFG_DNS_TYPE_A ? ADDR4_LEN : ADDR6_LEN)) {
            entry->addr = pkt->data + at->data;
            entry->addr_len = len;
        }
        break;
    case NETCFG_DNS_TYPE_PTR:
    case NETCFG_DNS_TYPE_SRV:
    case NETCFG_DNS_TYPE_NSEC:
        at->prefix_len = entry->type == NETCFG_DNS_TYPE_SRV ? SRV_FIXED_LEN : 0;
        if (len < at->prefix_len) {
            return false;
        }
        if (entry->type != NETCFG_DNS_TYPE_NSEC) {
            entry->target = out->target;
        }
        at->tail = at->data + at->prefix_len;
        at->data_name_len = read_name(pkt, &at->tail, end, out->target, NULL);
        if (at->data_name_len == 0) {
            return false;
        }
        break;
    default:
        break;
    }
    at->tail_len = end - at->tail;
    return at->prefix_len + at->data_name_len + at->tail_len <= UINT16_MAX; // the data length written out
}

// Reads the entry at `*pos` and moves `*pos` behind it; false for a malformed one.
static bool parse_entry(const packet_t *pkt, size_t *pos, netcfg_dns_section_t section, parsed_t *out)
{
    layout_t *at = &out->at;

    out->entry = (netcfg_dns_entry_t) {
        .section = section, .name = out->name
    };
    *at = (layout_t) {
        .name = *pos, .has_data = section != NETCFG_DNS_QUESTION
    };
    at->name_len = read_name(pkt, pos, pkt->len, out->name, NULL);
    if (at->name_len == 0) {
        return false;
    }
    at->fixed = *pos;
    at->fixed_len = at->has_data ? TYPE_CLASS_TTL_LEN : TYPE_CLASS_LEN;
    if (pkt->len - *pos < at->fixed_len + (at->has_data ? RDLEN_LEN : 0)) {
        return false;
    }
    out->entry.type = get16(pkt->data + at->fixed);
    *pos += at->fixed_len;
    if (!at->has_data) {
        return true;
    }

    const size_t data_len = get16(pkt->data + *pos);

    at->data = *pos + RDLEN_LEN;
    if (data_len > pkt->len - at->data) {
        return false;
    }
    *pos = at->data + data_len;
    return parse_data(pkt, data_len, out);
}

static size_t written_data_len(const layout_t *at)
{
    return at->prefix_len + at->data_name_len + at->tail_len;
}

static size_t written_len(const layout_t *at)
{
    return at->name_len + at->fixed_len + (at->has_data ? RDLEN_LEN + written_data_len(at) : 0);
}

// Writes the written_len() bytes of the entry.
static void write_entry(const packet_t *pkt, const layout_t *at, uint8_t *out)
{
    size_t pos = at->name;

    read_name(pkt, &pos, pkt->len, NULL, out);
    out += at->name_len;
    memcpy(out, pkt->data + at->fixed, at->fixed_len);
    out += at->fixed_len;
    if (!at->has_data) {
        return;
    }
    set16(out, (uint16_t)written_data_len(at));
    out += RDLEN_LEN;
    memcpy(out, pkt->data + at->data, at->prefix_len);
    out += at->prefix_len;
    if (at->data_name_len) {
        pos = at->data + at->prefix_len;
        read_name(pkt, &pos, pkt->len, NULL, out);
        out += at->data_name_len;
    }
    memcpy(out, pkt->data + at->tail, at->tail_len);
}

// First pass: ask for every entry and count the refused ones; writes nothing.
static netcfg_dns_result_t decide(const packet_t *pkt, parsed_t *parsed, netcfg_dns_keep_fn keep, void *ctx,
                                  netcfg_dns_stats_t *stats)
{
    size_t pos = HEADER_LEN;
    bool any_kept = false;
    bool any_removed = false;

    for (int section = 0; section < SECTIONS; section++) {
        for (uint16_t left = section_count(pkt, section); left > 0; left--) {
            if (!parse_entry(pkt, &pos, section, parsed)) {
                return NETCFG_DNS_MALFORMED;
            }
            if (keep(&parsed->entry, ctx)) {
                any_kept = true;
            } else {
                any_removed = true;
                stats->removed[section]++;
            }
        }
    }
    if (!any_removed) {
        return NETCFG_DNS_UNCHANGED;
    }
    return any_kept ? NETCFG_DNS_REWRITTEN : NETCFG_DNS_EMPTY;
}

// Second pass: write the kept entries. The sections come in the order in which they are given up from the end, so leaving
// out everything from the first entry that does not fit drops additional records first, then authority, then answers.
static netcfg_dns_result_t rewrite(const packet_t *pkt, parsed_t *parsed, netcfg_dns_keep_fn keep, void *ctx, uint8_t *out,
                                   size_t out_cap, size_t *out_len, netcfg_dns_stats_t *stats)
{
    size_t pos = HEADER_LEN;
    size_t len = HEADER_LEN;
    bool full = false;

    if (out_cap < HEADER_LEN) {
        return NETCFG_DNS_MALFORMED;
    }
    memcpy(out, pkt->data, COUNTS_OFFSET);
    for (int section = 0; section < SECTIONS; section++) {
        uint16_t written = 0;

        for (uint16_t left = section_count(pkt, section); left > 0; left--) {
            if (!parse_entry(pkt, &pos, section, parsed)) {
                return NETCFG_DNS_MALFORMED;
            }
            if (!keep(&parsed->entry, ctx)) {
                continue;
            }
            full = full || written_len(&parsed->at) > out_cap - len;
            if (full && section == NETCFG_DNS_QUESTION) {
                return NETCFG_DNS_MALFORMED;
            }
            if (full) {
                stats->left_out++;
                continue;
            }
            write_entry(pkt, &parsed->at, out + len);
            len += written_len(&parsed->at);
            written++;
        }
        set16(out + COUNTS_OFFSET + 2 * section, written);
    }
    *out_len = len;
    return NETCFG_DNS_REWRITTEN;
}

netcfg_dns_result_t netcfg_dns_filter(const uint8_t *in, size_t in_len, uint8_t *out, size_t out_cap, size_t *out_len,
                                      netcfg_dns_keep_fn keep, void *ctx, netcfg_dns_stats_t *stats)
{
    const packet_t pkt = {in, in_len};
    netcfg_dns_stats_t counted = {0};
    netcfg_dns_result_t result = NETCFG_DNS_MALFORMED;
    parsed_t parsed;

    if (in_len >= HEADER_LEN) {
        result = decide(&pkt, &parsed, keep, ctx, &counted);
    }
    if (result == NETCFG_DNS_REWRITTEN) {
        result = rewrite(&pkt, &parsed, keep, ctx, out, out_cap, out_len, &counted);
    }
    if (result == NETCFG_DNS_MALFORMED) {
        memset(&counted, 0, sizeof(counted));
    }
    if (stats) {
        *stats = counted;
    }
    return result;
}
