#include "dns_gen.h"

#include <stdbool.h>
#include <string.h>

#define HEADER_LEN 12
#define SECTIONS 4
#define NAMES_MAX 64
#define ENTRY_MAX 700 // room an entry may need: two names of 4 labels and data

enum { TYPE_A = 1, TYPE_PTR = 12, TYPE_TXT = 16, TYPE_AAAA = 28, TYPE_SRV = 33, TYPE_NSEC = 47, TYPE_UNKNOWN = 0xff01 };

typedef struct {
    dns_gen_t *gen;
    uint8_t *buf;
    size_t len;
    uint16_t names[NAMES_MAX]; // where names start: targets for pointers
    size_t name_count;
} writer_t;

void dns_gen_init(dns_gen_t *gen, uint64_t seed)
{
    gen->state = (seed + 1) * 0x9e3779b97f4a7c15ull;
}

uint32_t dns_gen_next(dns_gen_t *gen)
{
    gen->state ^= gen->state >> 12;
    gen->state ^= gen->state << 25;
    gen->state ^= gen->state >> 27;
    return (uint32_t)((gen->state * 0x2545f4914f6cdd1dull) >> 32);
}

static uint32_t below(dns_gen_t *gen, uint32_t limit)
{
    return dns_gen_next(gen) % limit;
}

static bool one_in(dns_gen_t *gen, uint32_t n)
{
    return below(gen, n) == 0;
}

static void put8(writer_t *w, uint32_t value)
{
    w->buf[w->len++] = (uint8_t)value;
}

static void put16(writer_t *w, uint32_t value)
{
    put8(w, value >> 8);
    put8(w, value);
}

static void put_random(writer_t *w, size_t count)
{
    while (count--) {
        put8(w, dns_gen_next(w->gen));
    }
}

static void put_name(writer_t *w)
{
    static const char LETTERS[] = "abcXYZ019-_";
    const size_t start = w->len;

    for (uint32_t labels = below(w->gen, 5); labels > 0; labels--) {
        const uint32_t len = 1 + below(w->gen, one_in(w->gen, 8) ? 63 : 8);

        put8(w, len);
        for (uint32_t i = 0; i < len; i++) { // now and then any byte: a dot, a NUL, one above 127
            put8(w, one_in(w->gen, 16) ? dns_gen_next(w->gen) : (uint32_t)LETTERS[below(w->gen, sizeof(LETTERS) - 1)]);
        }
    }
    if (w->name_count && !one_in(w->gen, 3)) {
        put16(w, 0xc000 | w->names[below(w->gen, (uint32_t)w->name_count)]);
    } else {
        put8(w, 0);
    }
    if (w->name_count < NAMES_MAX) {
        w->names[w->name_count++] = (uint16_t)start;
    }
}

static void put_data(writer_t *w, uint16_t type)
{
    switch (type) {
    case TYPE_A:
        put_random(w, one_in(w->gen, 8) ? below(w->gen, 20) : 4);
        break;
    case TYPE_AAAA:
        put_random(w, one_in(w->gen, 8) ? below(w->gen, 20) : 16);
        break;
    case TYPE_SRV:
        put_random(w, 6);
        put_name(w);
        break;
    case TYPE_PTR:
        put_name(w);
        break;
    case TYPE_NSEC:
        put_name(w);
        put_random(w, below(w->gen, 8));
        break;
    default:
        put_random(w, below(w->gen, 40));
        break;
    }
}

static void put_entry(writer_t *w, int section)
{
    static const uint16_t TYPES[] = {TYPE_A, TYPE_PTR, TYPE_TXT, TYPE_AAAA, TYPE_SRV, TYPE_NSEC, TYPE_UNKNOWN};
    const uint16_t type = TYPES[below(w->gen, sizeof(TYPES) / sizeof(TYPES[0]))];

    put_name(w);
    put16(w, type);
    put16(w, one_in(w->gen, 2) ? 0x8001 : 1);
    if (section > 0) {
        put_random(w, 4); // TTL
        const size_t len_at = w->len;
        put16(w, 0);
        put_data(w, type);
        const size_t len = w->len - len_at - 2;
        w->buf[len_at] = (uint8_t)(len >> 8);
        w->buf[len_at + 1] = (uint8_t)len;
    }
    w->buf[4 + 2 * section + 1]++;
}

// Changes a few bytes, half of them to what a pointer starts with, or cuts the packet.
static void damage(writer_t *w)
{
    if (one_in(w->gen, 3)) {
        w->len = below(w->gen, (uint32_t)w->len);
        return;
    }
    for (uint32_t changes = 1 + below(w->gen, 3); changes > 0; changes--) {
        w->buf[below(w->gen, (uint32_t)w->len)] = (uint8_t)(one_in(w->gen, 2) ? 0xc0 : dns_gen_next(w->gen));
    }
}

size_t dns_gen_packet(dns_gen_t *gen, uint8_t *out, size_t cap)
{
    writer_t w = {.gen = gen, .buf = out};

    memset(out, 0, HEADER_LEN);
    put_random(&w, 4);
    w.len = HEADER_LEN;
    for (int section = 0; section < SECTIONS; section++) {
        for (uint32_t left = below(gen, 4); left > 0 && cap - w.len >= ENTRY_MAX; left--) {
            put_entry(&w, section);
        }
    }
    if (one_in(gen, 3)) {
        damage(&w);
    }
    return w.len;
}
