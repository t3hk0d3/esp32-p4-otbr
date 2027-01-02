#include <stdlib.h>
#include <string.h>
#include "unity.h"
#include "unity_test_runner.h"
#include "dns_gen.h"
#include "netcfg_dns.h"

#define PACKET_MAX 2048
#define HEADER_LEN 12
#define GUARD_LEN 32
#define GUARD_BYTE 0xA5
#define LOG_MAX 24

#define TYPE_TXT 16
#define CLASS_IN 1
#define CLASS_IN_FLUSH 0x8001
#define ALL_LABELS 0xff

// ---- Packet builder ----

typedef struct {
    bool plain; // names are written out in full: the form of a re-written packet
    size_t len;
    size_t rdlen_at;
    uint8_t buf[PACKET_MAX];
} packet_t;

// Static: too large for the test task's stack.
static packet_t s_in;
static packet_t s_expected;

static void put_bytes(packet_t *p, const void *bytes, size_t len)
{
    TEST_ASSERT_LESS_OR_EQUAL(PACKET_MAX, p->len + len);
    memcpy(p->buf + p->len, bytes, len);
    p->len += len;
}

static void put8(packet_t *p, uint8_t value)
{
    put_bytes(p, &value, 1);
}

static void put16(packet_t *p, uint16_t value)
{
    put8(p, (uint8_t)(value >> 8));
    put8(p, (uint8_t)value);
}

static void begin(packet_t *p, bool plain, uint16_t id, uint16_t flags)
{
    memset(p, 0, sizeof(*p));
    p->plain = plain;
    put16(p, id);
    put16(p, flags);
    p->len = HEADER_LEN;
}

static void add_to_count(packet_t *p, netcfg_dns_section_t section)
{
    p->buf[4 + 2 * section + 1]++;
}

// Writes `text` as a name and returns its offset. With a pointer (not 0) only the first `labels` labels are written, then
// the pointer; a plain packet ignores the pointer.
static size_t put_name(packet_t *p, const char *text, size_t labels, size_t pointer)
{
    const size_t start = p->len;
    const bool compressed = pointer != 0 && !p->plain;

    for (size_t i = 0; *text && (!compressed || i < labels); i++) {
        const size_t len = strcspn(text, ".");

        put8(p, (uint8_t)len);
        put_bytes(p, text, len);
        text += len + (text[len] == '.');
    }
    if (compressed) {
        put16(p, (uint16_t)(0xc000 | pointer));
    } else {
        put8(p, 0);
    }
    return start;
}

static size_t put_question(packet_t *p, const char *text, size_t labels, size_t pointer, uint16_t type)
{
    const size_t name = put_name(p, text, labels, pointer);

    put16(p, type);
    put16(p, CLASS_IN);
    add_to_count(p, NETCFG_DNS_QUESTION);
    return name;
}

// The record up to its data; end_record() after the data sets the data length.
static size_t begin_record(packet_t *p, netcfg_dns_section_t section, const char *text, size_t labels, size_t pointer,
                           uint16_t type, uint16_t class, uint32_t ttl)
{
    const size_t name = put_name(p, text, labels, pointer);

    put16(p, type);
    put16(p, class);
    put16(p, (uint16_t)(ttl >> 16));
    put16(p, (uint16_t)ttl);
    p->rdlen_at = p->len;
    put16(p, 0);
    add_to_count(p, section);
    return name;
}

static void end_record(packet_t *p)
{
    const size_t len = p->len - p->rdlen_at - 2;

    p->buf[p->rdlen_at] = (uint8_t)(len >> 8);
    p->buf[p->rdlen_at + 1] = (uint8_t)len;
}

static void put_record(packet_t *p, netcfg_dns_section_t section, const char *text, uint16_t type, const void *data, size_t len)
{
    begin_record(p, section, text, ALL_LABELS, 0, type, CLASS_IN, 120);
    put_bytes(p, data, len);
    end_record(p);
}

// ---- Callbacks ----

typedef struct {
    size_t count;
    struct {
        netcfg_dns_section_t section;
        uint16_t type;
        char name[NETCFG_DNS_NAME_TEXT_MAX];
        bool has_target;
        char target[NETCFG_DNS_NAME_TEXT_MAX];
        bool has_addr;
        uint8_t addr[16];
        size_t addr_len;
    } entry[LOG_MAX];
} log_t;

static log_t s_seen;
static log_t s_reread;

static bool keep_and_log(const netcfg_dns_entry_t *entry, void *ctx)
{
    log_t *log = ctx;

    TEST_ASSERT_LESS_THAN(LOG_MAX, log->count);
    log->entry[log->count].section = entry->section;
    log->entry[log->count].type = entry->type;
    strcpy(log->entry[log->count].name, entry->name);
    log->entry[log->count].has_target = entry->target != NULL;
    strcpy(log->entry[log->count].target, entry->target ? entry->target : "");
    log->entry[log->count].has_addr = entry->addr != NULL;
    log->entry[log->count].addr_len = entry->addr_len;
    if (entry->addr) {
        TEST_ASSERT_LESS_OR_EQUAL(16, entry->addr_len);
        memcpy(log->entry[log->count].addr, entry->addr, entry->addr_len);
    }
    log->count++;
    return true;
}

static bool keep_all(const netcfg_dns_entry_t *entry, void *ctx)
{
    return true;
}

static bool refuse_all(const netcfg_dns_entry_t *entry, void *ctx)
{
    return false;
}

// ctx: a text; refuses the entries whose name or target holds it.
static bool refuse_text(const netcfg_dns_entry_t *entry, void *ctx)
{
    return !strstr(entry->name, ctx) && !(entry->target && strstr(entry->target, ctx));
}

static bool refuse_questions(const netcfg_dns_entry_t *entry, void *ctx)
{
    return entry->section != NETCFG_DNS_QUESTION;
}

// ---- Running the filter ----

static struct {
    netcfg_dns_result_t result;
    netcfg_dns_stats_t stats;
    size_t len;
    bool written; // some byte of the output changed
    uint8_t out[PACKET_MAX];
} s_run;

// Runs the filter with input and output in heap blocks of the exact size, guard bytes behind the output.
static netcfg_dns_result_t run_capped(const packet_t *p, netcfg_dns_keep_fn keep, void *ctx, size_t cap)
{
    uint8_t *in = malloc(p->len);
    uint8_t *out = malloc(cap + GUARD_LEN);

    TEST_ASSERT_TRUE(in || p->len == 0);
    TEST_ASSERT_NOT_NULL(out);
    memcpy(in, p->buf, p->len);
    memset(out, GUARD_BYTE, cap + GUARD_LEN);
    memset(&s_run, 0, sizeof(s_run));
    memset(&s_run.stats, 0xff, sizeof(s_run.stats));
    s_run.len = SIZE_MAX;
    s_run.result = netcfg_dns_filter(in, p->len, out, cap, &s_run.len, keep, ctx, &s_run.stats);
    TEST_ASSERT_EACH_EQUAL_HEX8(GUARD_BYTE, out + cap, GUARD_LEN);
    TEST_ASSERT_EQUAL_MESSAGE(0, memcmp(p->buf, in, p->len), "the input was written");
    for (size_t i = 0; i < cap; i++) {
        s_run.written |= out[i] != GUARD_BYTE;
    }
    if (s_run.result == NETCFG_DNS_REWRITTEN) {
        TEST_ASSERT_LESS_OR_EQUAL(cap, s_run.len);
        memcpy(s_run.out, out, s_run.len);
    }
    free(in);
    free(out);
    return s_run.result;
}

static netcfg_dns_result_t run(const packet_t *p, netcfg_dns_keep_fn keep, void *ctx)
{
    return run_capped(p, keep, ctx, PACKET_MAX);
}

static void assert_output(const packet_t *expected)
{
    TEST_ASSERT_EQUAL(NETCFG_DNS_REWRITTEN, s_run.result);
    TEST_ASSERT_EQUAL(expected->len, s_run.len);
    TEST_ASSERT_EQUAL_HEX8_ARRAY(expected->buf, s_run.out, expected->len);
}

// Malformed whether the callback keeps or refuses: with refuse_all no entry hides a later error.
static void assert_malformed(const packet_t *p)
{
    TEST_ASSERT_EQUAL(NETCFG_DNS_MALFORMED, run(p, keep_all, NULL));
    TEST_ASSERT_EQUAL(NETCFG_DNS_MALFORMED, run(p, refuse_all, NULL));
}

// ---- Packets ----

static const uint8_t ADDR4[] = {10, 0, 20, 5};
static const uint8_t ADDR6[] = {0x20, 0x01, 0x0d, 0xb8, 0, 0, 0, 20, 0, 0, 0, 0, 0, 0, 0, 1};
static const uint8_t HOST_BITMAP[] = {0x00, 0x04, 0x40, 0x00, 0x00, 0x08}; // A and AAAA
// Text whose bytes look like a compression pointer: the data of other types must not be interpreted.
static const uint8_t TXT[] = {5, 'x', 'p', '=', 0xc0, 0x0c, 4, 'r', 'v', '=', '1'};

#define HOST "esp-otbr-d2cafc.local"
#define SERVICES "_services._dns-sd._udp.local"

// Service list, PTR, SRV and TXT of one service. `services` and `host` are offsets of the first copies, 0 before them.
static void put_service(packet_t *p, const char *type, const char *instance, uint16_t port, size_t *services, size_t *host)
{
    const size_t list = begin_record(p, NETCFG_DNS_ANSWER, SERVICES, 0, *services, NETCFG_DNS_TYPE_PTR, CLASS_IN, 4500);

    if (*services == 0) {
        *services = list;
    }
    const size_t udp = *services + 18; // "_udp.local" in the service list's name
    const size_t type_at = put_name(p, type, 1, udp);
    end_record(p);
    begin_record(p, NETCFG_DNS_ANSWER, type, 0, type_at, NETCFG_DNS_TYPE_PTR, CLASS_IN, 4500);
    const size_t instance_at = put_name(p, instance, 1, type_at);
    end_record(p);
    begin_record(p, NETCFG_DNS_ANSWER, instance, 0, instance_at, NETCFG_DNS_TYPE_SRV, CLASS_IN_FLUSH, 120);
    put16(p, 0);
    put16(p, 0);
    put16(p, port);
    const size_t host_at = put_name(p, HOST, *host ? 0 : 1, *host ? *host : udp + 5);
    if (*host == 0) {
        *host = host_at;
    }
    end_record(p);
    begin_record(p, NETCFG_DNS_ANSWER, instance, 0, instance_at, TYPE_TXT, CLASS_IN_FLUSH, 4500);
    put_bytes(p, TXT, sizeof(TXT));
    end_record(p);
}

// The board's announcement in the style of espressif/mdns: later names are pointers into earlier ones, names in the data
// too. Without _meshcop._udp and plain it is what a filter that refuses _meshcop._udp must write.
static void announcement(packet_t *p, bool plain, bool with_meshcop)
{
    size_t services = 0;
    size_t host = 0;

    begin(p, plain, 0, 0x8400);
    if (with_meshcop) {
        put_service(p, "_meshcop._udp.local", "OTBR D2CAFC._meshcop._udp.local", 49154, &services, &host);
    }
    put_service(p, "_trel._udp.local", "d2cafc0011223344._trel._udp.local", 12390, &services, &host);
    begin_record(p, NETCFG_DNS_ANSWER, HOST, 0, host, NETCFG_DNS_TYPE_A, CLASS_IN_FLUSH, 120);
    put_bytes(p, ADDR4, sizeof(ADDR4));
    end_record(p);
    begin_record(p, NETCFG_DNS_ANSWER, HOST, 0, host, NETCFG_DNS_TYPE_AAAA, CLASS_IN_FLUSH, 120);
    put_bytes(p, ADDR6, sizeof(ADDR6));
    end_record(p);
    begin_record(p, NETCFG_DNS_ADDITIONAL, HOST, 0, host, NETCFG_DNS_TYPE_NSEC, CLASS_IN_FLUSH, 120);
    put_name(p, HOST, 0, host);
    put_bytes(p, HOST_BITMAP, sizeof(HOST_BITMAP));
    end_record(p);
}

// A packet with entries in all four sections: a question, a refused answer, then so many kept ones per section.
static void sections(packet_t *p, bool with_refused, int answers, int authority, int additional)
{
    begin(p, false, 0x1234, 0);
    put_question(p, "q.local", ALL_LABELS, 0, NETCFG_DNS_TYPE_A);
    if (with_refused) {
        put_record(p, NETCFG_DNS_ANSWER, "refused.local", NETCFG_DNS_TYPE_A, ADDR4, sizeof(ADDR4));
    }
    for (int i = 0; i < answers; i++) {
        put_record(p, NETCFG_DNS_ANSWER, i ? "answer2.local" : "answer1.local", NETCFG_DNS_TYPE_A, ADDR4, sizeof(ADDR4));
    }
    for (int i = 0; i < authority; i++) {
        put_record(p, NETCFG_DNS_AUTHORITY, "authority.local", NETCFG_DNS_TYPE_AAAA, ADDR6, sizeof(ADDR6));
    }
    for (int i = 0; i < additional; i++) {
        put_record(p, NETCFG_DNS_ADDITIONAL, i ? "extra2.local" : "extra1.local", TYPE_TXT, TXT, sizeof(TXT));
    }
}

// ---- Results ----

TEST_CASE("On a DNS packet of which everything is kept: unchanged, the output is not written", "[netcfg]")
{
    announcement(&s_in, false, true);
    TEST_ASSERT_EQUAL(NETCFG_DNS_UNCHANGED, run(&s_in, keep_all, NULL));
    TEST_ASSERT_FALSE(s_run.written);
    TEST_ASSERT_EQUAL(SIZE_MAX, s_run.len);
    TEST_ASSERT_EACH_EQUAL_UINT16(0, s_run.stats.removed, 4);
    TEST_ASSERT_EQUAL(0, s_run.stats.left_out);
}

TEST_CASE("On a DNS packet without entries: unchanged", "[netcfg]")
{
    begin(&s_in, false, 0, 0);
    TEST_ASSERT_EQUAL(NETCFG_DNS_UNCHANGED, run(&s_in, refuse_all, NULL));
}

TEST_CASE("On one refused DNS answer: re-written, with the new length", "[netcfg]")
{
    sections(&s_in, true, 2, 1, 1);
    sections(&s_expected, false, 2, 1, 1);
    TEST_ASSERT_EQUAL(NETCFG_DNS_REWRITTEN, run(&s_in, refuse_text, "refused"));
    TEST_ASSERT_EQUAL(s_expected.len, s_run.len);
}

TEST_CASE("On one refused DNS answer: the header keeps id and flags, the counts are those of the kept entries", "[netcfg]")
{
    static const uint8_t HEADER[HEADER_LEN] = {0xbe, 0xef, 0x84, 0x01, 0, 1, 0, 2, 0, 1, 0, 1};

    sections(&s_in, true, 2, 1, 1);
    memcpy(s_in.buf, HEADER, 4);
    run(&s_in, refuse_text, "refused");
    TEST_ASSERT_EQUAL(NETCFG_DNS_REWRITTEN, s_run.result);
    TEST_ASSERT_EQUAL_HEX8_ARRAY(HEADER, s_run.out, HEADER_LEN);
}

TEST_CASE("On one refused DNS answer: every kept entry reads the same", "[netcfg]")
{
    sections(&s_in, true, 2, 1, 2);
    sections(&s_expected, false, 2, 1, 2);
    run(&s_in, refuse_text, "refused");
    assert_output(&s_expected);
}

TEST_CASE("On refused DNS entries: they are counted per section", "[netcfg]")
{
    sections(&s_in, true, 2, 1, 2);
    run(&s_in, refuse_text, "e"); // in every name but those of the question and the authority record
    TEST_ASSERT_EQUAL(NETCFG_DNS_REWRITTEN, s_run.result);
    TEST_ASSERT_EQUAL(0, s_run.stats.left_out);
    TEST_ASSERT_EQUAL(0, s_run.stats.removed[NETCFG_DNS_QUESTION]);
    TEST_ASSERT_EQUAL(3, s_run.stats.removed[NETCFG_DNS_ANSWER]);
    TEST_ASSERT_EQUAL(0, s_run.stats.removed[NETCFG_DNS_AUTHORITY]);
    TEST_ASSERT_EQUAL(2, s_run.stats.removed[NETCFG_DNS_ADDITIONAL]);
}

TEST_CASE("On every DNS question and record refused: empty, the output is not written", "[netcfg]")
{
    sections(&s_in, true, 2, 1, 2);
    TEST_ASSERT_EQUAL(NETCFG_DNS_EMPTY, run(&s_in, refuse_all, NULL));
    TEST_ASSERT_FALSE(s_run.written);
    TEST_ASSERT_EQUAL(SIZE_MAX, s_run.len);
    TEST_ASSERT_EQUAL(3, s_run.stats.removed[NETCFG_DNS_ANSWER]);
}

TEST_CASE("On a refused DNS question with an authority record for its name: the record stays", "[netcfg]")
{
    for (int plain = 0; plain < 2; plain++) {
        packet_t *p = plain ? &s_expected : &s_in;
        size_t name = 0;

        begin(p, plain, 0, 0);
        if (!plain) {
            name = put_question(p, HOST, ALL_LABELS, 0, 255);
        }
        begin_record(p, NETCFG_DNS_AUTHORITY, HOST, 0, name, NETCFG_DNS_TYPE_A, CLASS_IN, 120);
        put_bytes(p, ADDR4, sizeof(ADDR4));
        end_record(p);
    }
    run(&s_in, refuse_questions, NULL);
    assert_output(&s_expected);
    TEST_ASSERT_EQUAL(1, s_run.stats.removed[NETCFG_DNS_QUESTION]);
}

TEST_CASE("On no place for DNS statistics: the packet is filtered the same", "[netcfg]")
{
    static uint8_t out[PACKET_MAX];
    size_t len = 0;

    sections(&s_in, true, 1, 0, 0);
    sections(&s_expected, false, 1, 0, 0);
    TEST_ASSERT_EQUAL(NETCFG_DNS_REWRITTEN,
                      netcfg_dns_filter(s_in.buf, s_in.len, out, sizeof(out), &len, refuse_text, "refused", NULL));
    TEST_ASSERT_EQUAL(s_expected.len, len);
    TEST_ASSERT_EQUAL_HEX8_ARRAY(s_expected.buf, out, len);
}

TEST_CASE("On no DNS packet (NULL, length 0): malformed", "[netcfg]")
{
    netcfg_dns_stats_t stats = {.left_out = 1};
    uint8_t out[HEADER_LEN] = {0};
    size_t len = SIZE_MAX;

    TEST_ASSERT_EQUAL(NETCFG_DNS_MALFORMED, netcfg_dns_filter(NULL, 0, out, sizeof(out), &len, keep_all, NULL, &stats));
    TEST_ASSERT_EQUAL(0, stats.left_out);
    TEST_ASSERT_EQUAL(SIZE_MAX, len);
}

TEST_CASE("On no output for a DNS packet (NULL, size 0): only the result", "[netcfg]")
{
    static const struct {
        netcfg_dns_keep_fn keep;
        netcfg_dns_result_t result;
    } CASES[] = {
        {keep_all, NETCFG_DNS_UNCHANGED}, {refuse_all, NETCFG_DNS_EMPTY}, {refuse_questions, NETCFG_DNS_MALFORMED},
    };

    sections(&s_in, false, 1, 0, 0);
    for (size_t i = 0; i < sizeof(CASES) / sizeof(CASES[0]); i++) {
        size_t len = SIZE_MAX;

        TEST_ASSERT_EQUAL(CASES[i].result, netcfg_dns_filter(s_in.buf, s_in.len, NULL, 0, &len, CASES[i].keep, NULL, NULL));
        TEST_ASSERT_EQUAL(SIZE_MAX, len);
    }
}

// ---- Names and data ----

TEST_CASE("On a kept DNS name that points into a refused record: the name is written out in full", "[netcfg]")
{
    static const uint8_t IN[] = {
        0, 0, 0x84, 0, 0, 0, 0, 2, 0, 0, 0, 0,
        4, 'G', 'o', 'n', 'e', 5, 'L', 'o', 'c', 'a', 'l', 0, 0, 1, 0, 1, 0, 0, 0, 120, 0, 4, 10, 0, 10, 5,
        4, 'K', 'e', 'p', 't', 0xc0, 17, 0, 1, 0x80, 1, 0, 0, 0, 60, 0, 4, 10, 0, 20, 5,
    };
    static const uint8_t OUT[] = {
        0, 0, 0x84, 0, 0, 0, 0, 1, 0, 0, 0, 0,
        4, 'K', 'e', 'p', 't', 5, 'L', 'o', 'c', 'a', 'l', 0, 0, 1, 0x80, 1, 0, 0, 0, 60, 0, 4, 10, 0, 20, 5,
    };

    begin(&s_in, false, 0, 0);
    s_in.len = 0;
    put_bytes(&s_in, IN, sizeof(IN));
    TEST_ASSERT_EQUAL(NETCFG_DNS_REWRITTEN, run(&s_in, refuse_text, "gone"));
    TEST_ASSERT_EQUAL(sizeof(OUT), s_run.len);
    TEST_ASSERT_EQUAL_HEX8_ARRAY(OUT, s_run.out, sizeof(OUT));
}

// A refused A record for HOST, then a kept record of `type` whose data is `before`, HOST and `after`.
static void name_in_data(uint16_t type, const void *before, size_t before_len, const void *after, size_t after_len)
{
    for (int plain = 0; plain < 2; plain++) {
        packet_t *p = plain ? &s_expected : &s_in;
        size_t host = 0;

        begin(p, plain, 0, 0x8400);
        if (!plain) {
            host = begin_record(p, NETCFG_DNS_ANSWER, "refused.local", ALL_LABELS, 0, NETCFG_DNS_TYPE_PTR, CLASS_IN, 120);
            host = put_name(p, HOST, ALL_LABELS, 0);
            end_record(p);
        }
        begin_record(p, NETCFG_DNS_ANSWER, "kept.local", 1, host + 16, type, CLASS_IN_FLUSH, 120);
        put_bytes(p, before, before_len);
        put_name(p, HOST, 0, host);
        put_bytes(p, after, after_len);
        end_record(p);
    }
    run(&s_in, refuse_text, "refused");
    assert_output(&s_expected);
}

TEST_CASE("On a kept PTR record with a compressed name: it is written out, the data length is the new one", "[netcfg]")
{
    name_in_data(NETCFG_DNS_TYPE_PTR, "", 0, "", 0);
    TEST_ASSERT_EQUAL(23, s_run.out[s_run.len - 23 - 1]);
}

TEST_CASE("On a kept SRV record with a compressed name: priority, weight and port stay, the name is written out", "[netcfg]")
{
    static const uint8_t BEFORE[] = {0, 1, 0, 2, 0xc0, 0x0c};

    name_in_data(NETCFG_DNS_TYPE_SRV, BEFORE, sizeof(BEFORE), "", 0);
}

TEST_CASE("On a kept NSEC record with a compressed name: it is written out, the type bitmap is unchanged", "[netcfg]")
{
    name_in_data(NETCFG_DNS_TYPE_NSEC, "", 0, HOST_BITMAP, sizeof(HOST_BITMAP));
}

TEST_CASE("On a kept DNS record of another type: its data is copied byte for byte", "[netcfg]")
{
    static const uint16_t TYPES[] = {TYPE_TXT, 41, 65, 0xff01};

    for (size_t i = 0; i < sizeof(TYPES) / sizeof(TYPES[0]); i++) {
        begin(&s_in, false, 0, 0);
        begin(&s_expected, true, 0, 0);
        put_question(&s_in, "refused.local", ALL_LABELS, 0, 255);
        put_record(&s_in, NETCFG_DNS_ADDITIONAL, "", TYPES[i], TXT, sizeof(TXT));
        put_record(&s_expected, NETCFG_DNS_ADDITIONAL, "", TYPES[i], TXT, sizeof(TXT));
        run(&s_in, refuse_text, "refused");
        assert_output(&s_expected);
    }
}

TEST_CASE("On the board's announcement with _meshcop._udp refused: the rest is written out in full", "[netcfg]")
{
    announcement(&s_in, false, true);
    announcement(&s_expected, true, false);
    run(&s_in, refuse_text, "_meshcop._udp");
    assert_output(&s_expected);
    TEST_ASSERT_EQUAL(4, s_run.stats.removed[NETCFG_DNS_ANSWER]);
}

TEST_CASE("On the board's announcement with _meshcop._udp refused: the output parses to the kept entries", "[netcfg]")
{
    size_t next = 0;

    announcement(&s_in, false, true);
    memset(&s_seen, 0, sizeof(s_seen));
    TEST_ASSERT_EQUAL(NETCFG_DNS_UNCHANGED, run(&s_in, keep_and_log, &s_seen));
    TEST_ASSERT_EQUAL(NETCFG_DNS_REWRITTEN, run(&s_in, refuse_text, "_meshcop._udp"));

    s_expected.len = s_run.len;
    memcpy(s_expected.buf, s_run.out, s_run.len);
    memset(&s_reread, 0, sizeof(s_reread));
    TEST_ASSERT_EQUAL(NETCFG_DNS_UNCHANGED, run(&s_expected, keep_and_log, &s_reread));

    TEST_ASSERT_EQUAL(11, s_seen.count);
    for (size_t i = 0; i < s_seen.count; i++) {
        if (strstr(s_seen.entry[i].name, "_meshcop._udp") || strstr(s_seen.entry[i].target, "_meshcop._udp")) {
            continue;
        }
        TEST_ASSERT_LESS_THAN(s_reread.count, next);
        TEST_ASSERT_EQUAL_MEMORY(&s_seen.entry[i], &s_reread.entry[next], sizeof(s_seen.entry[i]));
        next++;
    }
    TEST_ASSERT_EQUAL(7, next);
    TEST_ASSERT_EQUAL(next, s_reread.count);
}

// ---- Output size ----

TEST_CASE("On a DNS packet too large for the output: additional records go first, then authority, then answers", "[netcfg]")
{
    static const struct {
        int answers;
        int authority;
        int additional;
    } STEPS[] = {{2, 1, 2}, {2, 1, 1}, {2, 1, 0}, {2, 0, 0}, {1, 0, 0}, {0, 0, 0}};
    const size_t count = sizeof(STEPS) / sizeof(STEPS[0]);

    sections(&s_in, true, 2, 1, 2);
    for (size_t i = 0; i < count; i++) {
        sections(&s_expected, false, STEPS[i].answers, STEPS[i].authority, STEPS[i].additional);
        run_capped(&s_in, refuse_text, "refused", s_expected.len);
        assert_output(&s_expected);
        if (i > 0) { // one byte short of the step before still gives this step
            sections(&s_expected, false, STEPS[i - 1].answers, STEPS[i - 1].authority, STEPS[i - 1].additional);
            run_capped(&s_in, refuse_text, "refused", s_expected.len - 1);
            sections(&s_expected, false, STEPS[i].answers, STEPS[i].authority, STEPS[i].additional);
            assert_output(&s_expected);
        }
    }
}

TEST_CASE("On a small DNS record behind one that does not fit: it is left out too", "[netcfg]")
{
    static const uint8_t BIG[200] = {0};

    begin(&s_in, false, 0, 0);
    put_record(&s_in, NETCFG_DNS_ANSWER, "refused.local", TYPE_TXT, TXT, sizeof(TXT));
    put_record(&s_in, NETCFG_DNS_ANSWER, "a.local", TYPE_TXT, TXT, sizeof(TXT));
    put_record(&s_in, NETCFG_DNS_ANSWER, "big.local", TYPE_TXT, BIG, sizeof(BIG));
    put_record(&s_in, NETCFG_DNS_ADDITIONAL, "b.local", TYPE_TXT, TXT, sizeof(TXT));
    begin(&s_expected, true, 0, 0);
    put_record(&s_expected, NETCFG_DNS_ANSWER, "a.local", TYPE_TXT, TXT, sizeof(TXT));
    run_capped(&s_in, refuse_text, "refused", 150);
    assert_output(&s_expected);
    TEST_ASSERT_EQUAL(2, s_run.stats.left_out);
}

TEST_CASE("On a DNS packet too large for the output: the left-out records are counted", "[netcfg]")
{
    sections(&s_in, true, 2, 1, 2);
    sections(&s_expected, false, 2, 0, 0);
    run_capped(&s_in, refuse_text, "refused", s_expected.len);
    TEST_ASSERT_EQUAL(NETCFG_DNS_REWRITTEN, s_run.result);
    TEST_ASSERT_EQUAL(3, s_run.stats.left_out);
    TEST_ASSERT_EQUAL(1, s_run.stats.removed[NETCFG_DNS_ANSWER]);
}

TEST_CASE("On an output too small for the DNS header and questions: malformed", "[netcfg]")
{
    sections(&s_in, true, 1, 0, 0);
    sections(&s_expected, false, 0, 0, 0);
    for (size_t cap = 0; cap < s_expected.len; cap++) {
        TEST_ASSERT_EQUAL(NETCFG_DNS_MALFORMED, run_capped(&s_in, refuse_text, "refused", cap));
        TEST_ASSERT_EACH_EQUAL_UINT16(0, s_run.stats.removed, 4);
    }
}

// ---- Malformed packets ----

TEST_CASE("On a DNS packet shorter than its header: malformed", "[netcfg]")
{
    begin(&s_in, false, 0, 0);
    for (s_in.len = 0; s_in.len < HEADER_LEN; s_in.len++) {
        assert_malformed(&s_in);
    }
}

TEST_CASE("On the board's announcement cut short at any byte: malformed", "[netcfg]")
{
    announcement(&s_in, false, true);
    for (size_t len = s_in.len; len-- > 0;) {
        s_in.len = len;
        assert_malformed(&s_in);
    }
}

TEST_CASE("On a DNS name past the end of the packet: malformed", "[netcfg]")
{
    begin(&s_in, false, 0, 0); // a label longer than the rest
    add_to_count(&s_in, NETCFG_DNS_QUESTION);
    put8(&s_in, 40);
    put_bytes(&s_in, "abc", 3);
    assert_malformed(&s_in);

    begin(&s_in, false, 0, 0); // a pointer to behind the packet
    put_question(&s_in, "", 0, 0x3fff, NETCFG_DNS_TYPE_A);
    assert_malformed(&s_in);

    begin(&s_in, false, 0, 0); // a pointer to the first byte behind the packet
    put_question(&s_in, "", 0, HEADER_LEN + 6, NETCFG_DNS_TYPE_A);
    TEST_ASSERT_EQUAL(HEADER_LEN + 6, s_in.len);
    assert_malformed(&s_in);
}

TEST_CASE("On a DNS name in record data that runs past the data: malformed", "[netcfg]")
{
    static const uint16_t TYPES[] = {NETCFG_DNS_TYPE_PTR, NETCFG_DNS_TYPE_SRV, NETCFG_DNS_TYPE_NSEC};

    for (size_t i = 0; i < sizeof(TYPES) / sizeof(TYPES[0]); i++) {
        begin(&s_in, false, 0, 0);
        begin_record(&s_in, NETCFG_DNS_ANSWER, "a.local", ALL_LABELS, 0, TYPES[i], CLASS_IN, 120);
        put_bytes(&s_in, "\0\0\0\0\0\0", TYPES[i] == NETCFG_DNS_TYPE_SRV ? 6 : 0);
        put8(&s_in, 1);
        put8(&s_in, 'x');
        end_record(&s_in); // the data ends before the name's last byte, which follows as the next entry's first
        put_question(&s_in, "", 0, 0, NETCFG_DNS_TYPE_A);
        s_in.buf[5] = 0;
        assert_malformed(&s_in);
    }
}

TEST_CASE("On an SRV record too short for priority, weight and port: malformed", "[netcfg]")
{
    begin(&s_in, false, 0, 0);
    put_record(&s_in, NETCFG_DNS_ANSWER, "a.local", NETCFG_DNS_TYPE_SRV, "\0\0\0\0\0", 5);
    put_record(&s_in, NETCFG_DNS_ANSWER, "b.local", NETCFG_DNS_TYPE_A, ADDR4, sizeof(ADDR4));
    assert_malformed(&s_in);
}

TEST_CASE("On a DNS name with a pointer loop: malformed", "[netcfg]")
{
    begin(&s_in, false, 0, 0); // to itself
    put_question(&s_in, "", 0, HEADER_LEN, NETCFG_DNS_TYPE_A);
    assert_malformed(&s_in);

    begin(&s_in, false, 0, 0); // through a label
    put_question(&s_in, "a", 1, HEADER_LEN, NETCFG_DNS_TYPE_A);
    assert_malformed(&s_in);

    begin(&s_in, false, 0, 0); // two names to each other
    put_question(&s_in, "", 0, HEADER_LEN + 6, NETCFG_DNS_TYPE_A);
    put_question(&s_in, "", 0, HEADER_LEN, NETCFG_DNS_TYPE_A);
    assert_malformed(&s_in);
}

TEST_CASE("On a DNS label over 63 bytes: malformed", "[netcfg]")
{
    static const uint8_t LENGTHS[] = {0x40, 0x7f, 0x80, 0xbf};

    for (size_t i = 0; i < sizeof(LENGTHS); i++) {
        begin(&s_in, false, 0, 0);
        add_to_count(&s_in, NETCFG_DNS_QUESTION);
        put8(&s_in, LENGTHS[i]);
        s_in.len += LENGTHS[i]; // the bytes are there: only the length is wrong
        put_bytes(&s_in, "\0\0\1\0\1", 5);
        assert_malformed(&s_in);
    }
}

// A question whose name has three labels of 63 bytes and one of `last`: 194 + last bytes with the closing one.
static void long_name(packet_t *p, size_t last)
{
    const size_t lengths[] = {63, 63, 63, last};

    for (size_t i = 0; i < 4; i++) {
        put8(p, (uint8_t)lengths[i]);
        memset(p->buf + p->len, 'x', lengths[i]);
        p->len += lengths[i];
    }
    put_bytes(p, "\0\0\1\0\1", 5);
    add_to_count(p, NETCFG_DNS_QUESTION);
}

TEST_CASE("On a DNS name over 255 bytes: malformed", "[netcfg]")
{
    begin(&s_in, false, 0, 0);
    long_name(&s_in, 62);
    assert_malformed(&s_in);

    begin(&s_in, false, 0, 0); // legal by itself, too long behind the label that points to it
    long_name(&s_in, 61);
    put_question(&s_in, "a", 1, HEADER_LEN, NETCFG_DNS_TYPE_A);
    assert_malformed(&s_in);
}

TEST_CASE("On a DNS name of 255 bytes: it is read and written", "[netcfg]")
{
    begin(&s_in, false, 0, 0);
    put_question(&s_in, "refused", ALL_LABELS, 0, NETCFG_DNS_TYPE_A);
    long_name(&s_in, 61);
    begin(&s_expected, true, 0, 0);
    long_name(&s_expected, 61);
    run(&s_in, refuse_text, "refused");
    assert_output(&s_expected);

    memset(&s_seen, 0, sizeof(s_seen));
    run(&s_expected, keep_and_log, &s_seen);
    TEST_ASSERT_EQUAL(1, s_seen.count);
    TEST_ASSERT_EQUAL(253, strlen(s_seen.entry[0].name));
}

TEST_CASE("On a DNS record whose data runs past the end: malformed", "[netcfg]")
{
    static const uint16_t TYPES[] = {NETCFG_DNS_TYPE_A, NETCFG_DNS_TYPE_PTR, TYPE_TXT};
    static const uint16_t LENGTHS[] = {5, 0xffff};

    for (size_t i = 0; i < sizeof(TYPES) / sizeof(TYPES[0]); i++) {
        for (size_t j = 0; j < sizeof(LENGTHS) / sizeof(LENGTHS[0]); j++) {
            begin(&s_in, false, 0, 0);
            put_record(&s_in, NETCFG_DNS_ANSWER, "a.local", TYPES[i], "\2xy", 4);
            s_in.buf[s_in.rdlen_at] = (uint8_t)(LENGTHS[j] >> 8);
            s_in.buf[s_in.rdlen_at + 1] = (uint8_t)LENGTHS[j];
            assert_malformed(&s_in);
        }
    }
}

TEST_CASE("On DNS counts larger than the packet holds: malformed", "[netcfg]")
{
    for (int section = NETCFG_DNS_QUESTION; section <= NETCFG_DNS_ADDITIONAL; section++) {
        sections(&s_in, true, 1, 1, 1);
        add_to_count(&s_in, section);
        assert_malformed(&s_in);
        s_in.buf[4 + 2 * section] = 0xff;
        assert_malformed(&s_in);
    }
}

TEST_CASE("On a DNS packet that breaks off behind refused entries: malformed, no statistics, no length", "[netcfg]")
{
    sections(&s_in, true, 1, 1, 1);
    s_in.len--;
    TEST_ASSERT_EQUAL(NETCFG_DNS_MALFORMED, run(&s_in, refuse_text, "refused"));
    TEST_ASSERT_EACH_EQUAL_UINT16(0, s_run.stats.removed, 4);
    TEST_ASSERT_EQUAL(0, s_run.stats.left_out);
    TEST_ASSERT_EQUAL(SIZE_MAX, s_run.len);
}

// An answer whose data is the name "x" and `chain` pointers, each to the one before, then an answer whose name points to
// the last of them: reading that name follows `chain` + 1 pointers.
static void pointer_chain(packet_t *p, int chain)
{
    begin(p, false, 0, 0);
    begin_record(p, NETCFG_DNS_ANSWER, "", 0, 0, TYPE_TXT, CLASS_IN, 120);
    size_t last = put_name(p, "x", ALL_LABELS, 0);
    for (int i = 0; i < chain; i++) {
        last = put_name(p, "", 0, last);
    }
    end_record(p);
    begin_record(p, NETCFG_DNS_ANSWER, "", 0, last, TYPE_TXT, CLASS_IN, 120);
    end_record(p);
}

TEST_CASE("On a DNS name behind 127 pointers: it is read", "[netcfg]")
{
    pointer_chain(&s_in, 126);
    memset(&s_seen, 0, sizeof(s_seen));
    TEST_ASSERT_EQUAL(NETCFG_DNS_UNCHANGED, run(&s_in, keep_and_log, &s_seen));
    TEST_ASSERT_EQUAL_STRING("x", s_seen.entry[1].name);
}

TEST_CASE("On a DNS name behind 128 pointers: malformed", "[netcfg]")
{
    pointer_chain(&s_in, 127);
    assert_malformed(&s_in);
}

TEST_CASE("On kept DNS questions and no record that fits: re-written, the header and the questions only", "[netcfg]")
{
    sections(&s_in, true, 1, 0, 0);
    sections(&s_expected, false, 0, 0, 0);
    run_capped(&s_in, refuse_text, "refused", s_expected.len + 1);
    assert_output(&s_expected);
    TEST_ASSERT_EQUAL(1, s_run.stats.left_out);
}

// ---- The callback ----

// A name with a label that holds a dot and a NUL, in wire form and as the callback gets it.
static const uint8_t ODD_NAME[] = {5, 'a', '.', 'B', 0, 'c', 5, 'l', 'o', 'c', 'a', 'l', 0};
static const char ODD_TEXT[] = "a.b\0c.local";

static bool refuse_question_expect_odd_text(const netcfg_dns_entry_t *entry, void *ctx)
{
    if (entry->section == NETCFG_DNS_QUESTION) {
        return false;
    }
    TEST_ASSERT_EQUAL_MEMORY(ODD_TEXT, entry->name, sizeof(ODD_TEXT));
    (*(int *)ctx)++;
    return true;
}

TEST_CASE("On a DNS label that holds a dot and a NUL: the callback gets the bytes, the label is written unchanged", "[netcfg]")
{
    int asked = 0;

    begin(&s_in, false, 0, 0);
    put_question(&s_in, "q.local", ALL_LABELS, 0, NETCFG_DNS_TYPE_A);
    begin(&s_expected, true, 0, 0);
    for (int i = 0; i < 2; i++) {
        packet_t *p = i ? &s_expected : &s_in;

        put_bytes(p, ODD_NAME, sizeof(ODD_NAME));
        put_bytes(p, "\0\20\0\1\0\0\0\0\0\0", 10); // a TXT record without data
        add_to_count(p, NETCFG_DNS_ANSWER);
    }
    run(&s_in, refuse_question_expect_odd_text, &asked);
    assert_output(&s_expected);
    TEST_ASSERT_EQUAL(2, asked);
}

static bool log_and_refuse_text(const netcfg_dns_entry_t *entry, void *ctx)
{
    keep_and_log(entry, ctx);
    return refuse_text(entry, "refused");
}

TEST_CASE("On a re-written DNS packet: the callback is asked for every entry a second time, in the same order", "[netcfg]")
{
    sections(&s_in, true, 1, 1, 1);
    memset(&s_seen, 0, sizeof(s_seen));
    TEST_ASSERT_EQUAL(NETCFG_DNS_REWRITTEN, run(&s_in, log_and_refuse_text, &s_seen));
    TEST_ASSERT_EQUAL(2 * 5, s_seen.count);
    TEST_ASSERT_EQUAL_MEMORY(&s_seen.entry[0], &s_seen.entry[5], 5 * sizeof(s_seen.entry[0]));
}

TEST_CASE("On a DNS packet with all sections: the callback gets each entry once, with its section and type", "[netcfg]")
{
    static const netcfg_dns_section_t SECTIONS[] = {
        NETCFG_DNS_QUESTION, NETCFG_DNS_ANSWER, NETCFG_DNS_AUTHORITY, NETCFG_DNS_ADDITIONAL,
    };
    static const uint16_t TYPES[] = {NETCFG_DNS_TYPE_A, NETCFG_DNS_TYPE_A, NETCFG_DNS_TYPE_AAAA, TYPE_TXT};

    sections(&s_in, false, 1, 1, 1);
    memset(&s_seen, 0, sizeof(s_seen));
    run(&s_in, keep_and_log, &s_seen);
    TEST_ASSERT_EQUAL(4, s_seen.count);
    for (size_t i = 0; i < 4; i++) {
        TEST_ASSERT_EQUAL(SECTIONS[i], s_seen.entry[i].section);
        TEST_ASSERT_EQUAL(TYPES[i], s_seen.entry[i].type);
    }
}

TEST_CASE("On a DNS name with capitals: the callback gets lower-case dotted text, the output keeps the letters", "[netcfg]")
{
    begin(&s_in, false, 0, 0);
    put_question(&s_in, "refused.local", ALL_LABELS, 0, NETCFG_DNS_TYPE_A);
    begin(&s_expected, true, 0, 0);
    for (int i = 0; i < 2; i++) {
        packet_t *p = i ? &s_expected : &s_in;

        begin_record(p, NETCFG_DNS_ANSWER, "Living Room [Z@\xc3\x89]._HTTP._tcp.Local", ALL_LABELS, 0, NETCFG_DNS_TYPE_PTR,
                     CLASS_IN, 120);
        put_name(p, "ESP-otbr.LOCAL", ALL_LABELS, 0);
        end_record(p);
    }
    run(&s_in, refuse_text, "refused");
    assert_output(&s_expected);
    memset(&s_seen, 0, sizeof(s_seen));
    run(&s_expected, keep_and_log, &s_seen);
    TEST_ASSERT_EQUAL_STRING("living room [z@\xc3\x89]._http._tcp.local", s_seen.entry[0].name);
    TEST_ASSERT_EQUAL_STRING("esp-otbr.local", s_seen.entry[0].target);
}

TEST_CASE("On the root as a DNS name: the callback gets an empty text", "[netcfg]")
{
    begin(&s_in, false, 0, 0);
    put_question(&s_in, "", 0, 0, 255);
    memset(&s_seen, 0xff, sizeof(s_seen));
    s_seen.count = 0;
    run(&s_in, keep_and_log, &s_seen);
    TEST_ASSERT_EQUAL_STRING("", s_seen.entry[0].name);
}

TEST_CASE("On PTR and SRV records: the callback gets the name they point to, for other types none", "[netcfg]")
{
    announcement(&s_in, false, true);
    memset(&s_seen, 0, sizeof(s_seen));
    run(&s_in, keep_and_log, &s_seen);
    TEST_ASSERT_EQUAL(11, s_seen.count);
    TEST_ASSERT_EQUAL_STRING(SERVICES, s_seen.entry[0].name);
    TEST_ASSERT_EQUAL_STRING("_meshcop._udp.local", s_seen.entry[0].target);
    TEST_ASSERT_EQUAL_STRING("otbr d2cafc._meshcop._udp.local", s_seen.entry[1].target);
    TEST_ASSERT_EQUAL(NETCFG_DNS_TYPE_SRV, s_seen.entry[2].type);
    TEST_ASSERT_EQUAL_STRING(HOST, s_seen.entry[2].target);
    for (size_t i = 0; i < s_seen.count; i++) {
        const bool points = s_seen.entry[i].type == NETCFG_DNS_TYPE_PTR || s_seen.entry[i].type == NETCFG_DNS_TYPE_SRV;

        TEST_ASSERT_EQUAL(points, s_seen.entry[i].has_target);
    }
}

TEST_CASE("On a PTR question: the callback gets no pointed-to name", "[netcfg]")
{
    begin(&s_in, false, 0, 0);
    put_question(&s_in, "_trel._udp.local", ALL_LABELS, 0, NETCFG_DNS_TYPE_PTR);
    memset(&s_seen, 0, sizeof(s_seen));
    run(&s_in, keep_and_log, &s_seen);
    TEST_ASSERT_EQUAL_STRING("_trel._udp.local", s_seen.entry[0].name);
    TEST_ASSERT_FALSE(s_seen.entry[0].has_target);
}

TEST_CASE("On A and AAAA records: the callback gets the address bytes, for other types none", "[netcfg]")
{
    announcement(&s_in, false, true);
    memset(&s_seen, 0, sizeof(s_seen));
    run(&s_in, keep_and_log, &s_seen);
    TEST_ASSERT_EQUAL(11, s_seen.count);
    TEST_ASSERT_EQUAL(4, s_seen.entry[8].addr_len);
    TEST_ASSERT_EQUAL_HEX8_ARRAY(ADDR4, s_seen.entry[8].addr, 4);
    TEST_ASSERT_EQUAL(16, s_seen.entry[9].addr_len);
    TEST_ASSERT_EQUAL_HEX8_ARRAY(ADDR6, s_seen.entry[9].addr, 16);
    for (size_t i = 0; i < s_seen.count; i++) {
        TEST_ASSERT_EQUAL(i == 8 || i == 9, s_seen.entry[i].has_addr);
    }
}

TEST_CASE("On A and AAAA records with data of another length: the callback gets no address", "[netcfg]")
{
    begin(&s_in, false, 0, 0);
    put_record(&s_in, NETCFG_DNS_ANSWER, "a.local", NETCFG_DNS_TYPE_A, ADDR6, 3);
    put_record(&s_in, NETCFG_DNS_ANSWER, "a.local", NETCFG_DNS_TYPE_A, ADDR6, 16);
    put_record(&s_in, NETCFG_DNS_ANSWER, "a.local", NETCFG_DNS_TYPE_AAAA, ADDR4, 4);
    memset(&s_seen, 0, sizeof(s_seen));
    run(&s_in, keep_and_log, &s_seen);
    TEST_ASSERT_EQUAL(3, s_seen.count);
    for (size_t i = 0; i < s_seen.count; i++) {
        TEST_ASSERT_FALSE(s_seen.entry[i].has_addr);
        TEST_ASSERT_EQUAL(0, s_seen.entry[i].addr_len);
    }
}

// ---- Generated packets ----

#define GENERATED_PACKETS 100000
#define GENERATED_OUT_MAX (4 * DNS_GEN_PACKET_MAX)

// Refuses about half of the entries; the answer depends on the entry only.
static bool refuse_half(const netcfg_dns_entry_t *entry, void *ctx)
{
    uint32_t hash = entry->type;

    for (const char *c = entry->name; *c; c++) {
        hash = hash * 31 + (uint8_t) * c;
    }
    return (hash >> 3) & 1;
}

TEST_CASE("On 100000 generated DNS packets: bounds, statistics and re-written packets are right", "[netcfg]")
{
    static uint8_t in[DNS_GEN_PACKET_MAX];
    static uint8_t out[GENERATED_OUT_MAX + GUARD_LEN];
    static uint8_t again[GENERATED_OUT_MAX];
    size_t results[4] = {0};
    dns_gen_t gen;

    dns_gen_init(&gen, 1);
    for (int i = 0; i < GENERATED_PACKETS; i++) {
        const size_t in_len = dns_gen_packet(&gen, in, sizeof(in));
        const size_t cap = dns_gen_next(&gen) % 3 ? GENERATED_OUT_MAX : dns_gen_next(&gen) % (2 * in_len + 20);
        size_t len = SIZE_MAX;
        netcfg_dns_stats_t stats;

        memset(&stats, 0xff, sizeof(stats));
        memset(out + cap, GUARD_BYTE, GUARD_LEN);
        const netcfg_dns_result_t result = netcfg_dns_filter(in, in_len, out, cap, &len, refuse_half, NULL, &stats);

        results[result]++;
        for (size_t k = 0; k < GUARD_LEN; k++) {
            TEST_ASSERT_EQUAL_MESSAGE(GUARD_BYTE, out[cap + k], "written behind the output");
        }
        if (result == NETCFG_DNS_MALFORMED) {
            TEST_ASSERT_EACH_EQUAL_UINT16(0, stats.removed, 4);
            TEST_ASSERT_EQUAL(0, stats.left_out);
        }
        if (result == NETCFG_DNS_REWRITTEN) {
            TEST_ASSERT_LESS_OR_EQUAL(cap, len);
            TEST_ASSERT_EQUAL(NETCFG_DNS_UNCHANGED, netcfg_dns_filter(out, len, again, sizeof(again), &len, keep_all, NULL, NULL));
        }
    }
    for (int i = 0; i < 4; i++) {
        TEST_ASSERT_GREATER_THAN(GENERATED_PACKETS / 50, results[i]); // the generator still reaches every result
    }
}
