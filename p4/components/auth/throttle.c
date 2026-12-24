/*
 * The limits on password checks: a backoff per source IP, a budget for all of them together while anyone is failing
 * (source addresses are cheap on IPv6), and the headers that were right lately, which need no check. Tokens and
 * sessions are never limited.
 */
#include <string.h>
#include "mbedtls/constant_time.h"
#include "auth_priv.h"

#define IP_LEN 16
#define IP_ENTRIES 16
#define FREE_FAILS 5
#define FIRST_WAIT_MS 1000
#define MAX_WAIT_MS 60000
#define BUDGET 10
#define BUDGET_MS 60000
/* One password, but each user name a script puts before it is another header. */
#define CACHE_ENTRIES 4
#define CACHE_MS 60000

typedef struct {
    uint8_t ip[IP_LEN];
    uint32_t fails; /* in a row; 0 is a free entry */
    uint64_t last_fail_ms;
} ip_entry_t;

typedef struct {
    bool used;
    uint8_t hash[AUTH_HASH_LEN];
    uint64_t at_ms;
} cache_entry_t;

static struct {
    ip_entry_t ip[IP_ENTRIES];
    uint64_t checks[BUDGET]; /* times of the latest allowed checks, oldest first */
    size_t check_count;
    bool failed; /* since boot, so that last_fail_ms says something */
    uint64_t last_fail_ms;
    cache_entry_t cache[CACHE_ENTRIES];
} s_throttle;

static ip_entry_t *find_ip(const uint8_t ip[IP_LEN])
{
    for (int i = 0; i < IP_ENTRIES; i++) {
        if (s_throttle.ip[i].fails > 0 && memcmp(s_throttle.ip[i].ip, ip, IP_LEN) == 0) {
            return &s_throttle.ip[i];
        }
    }
    return NULL;
}

/* A free entry, else the one whose last failure is the oldest. */
static ip_entry_t *new_ip(const uint8_t ip[IP_LEN])
{
    ip_entry_t *e = &s_throttle.ip[0];

    for (int i = 1; i < IP_ENTRIES && e->fails > 0; i++) {
        if (s_throttle.ip[i].fails == 0 || s_throttle.ip[i].last_fail_ms < e->last_fail_ms) {
            e = &s_throttle.ip[i];
        }
    }
    memset(e, 0, sizeof(*e));
    memcpy(e->ip, ip, IP_LEN);
    return e;
}

/* 1 s after the 5th failure, doubling for each further one, at most 60 s. */
static uint64_t wait_ms(uint32_t fails)
{
    uint64_t wait = FIRST_WAIT_MS;

    for (uint32_t n = FREE_FAILS; n < fails && wait < MAX_WAIT_MS; n++) {
        wait *= 2;
    }
    return wait < MAX_WAIT_MS ? wait : MAX_WAIT_MS;
}

static auth_throttle_t refused(uint64_t ms)
{
    return (auth_throttle_t) {
        .allowed = false, .retry_after_s = (uint32_t)((ms + 999) / 1000)
    };
}

static void forget_oldest_check(void)
{
    s_throttle.check_count--;
    memmove(s_throttle.checks, s_throttle.checks + 1, s_throttle.check_count * sizeof(s_throttle.checks[0]));
}

auth_throttle_t auth_throttle_begin(const uint8_t ip[IP_LEN], uint64_t now_ms)
{
    const ip_entry_t *e = find_ip(ip);

    if (e != NULL && e->fails >= FREE_FAILS) {
        const uint64_t until = e->last_fail_ms + wait_ms(e->fails);

        if (now_ms < until) {
            return refused(until - now_ms);
        }
    }
    while (s_throttle.check_count > 0 && s_throttle.checks[0] + BUDGET_MS <= now_ms) {
        forget_oldest_check();
    }
    if (s_throttle.check_count == BUDGET) {
        if (s_throttle.failed && now_ms < s_throttle.last_fail_ms + BUDGET_MS) {
            return refused(s_throttle.checks[0] + BUDGET_MS - now_ms);
        }
        forget_oldest_check();
    }
    s_throttle.checks[s_throttle.check_count++] = now_ms;
    return (auth_throttle_t) {
        .allowed = true
    };
}

void auth_throttle_end(const uint8_t ip[IP_LEN], bool ok, uint64_t now_ms)
{
    ip_entry_t *e = find_ip(ip);

    if (ok) {
        if (e != NULL) {
            memset(e, 0, sizeof(*e));
        }
        return;
    }
    if (e == NULL) {
        e = new_ip(ip);
    }
    if (e->fails < UINT32_MAX) {
        e->fails++;
    }
    e->last_fail_ms = now_ms;
    s_throttle.failed = true;
    s_throttle.last_fail_ms = now_ms;
}

void auth_throttle_cancel(void)
{
    if (s_throttle.check_count > 0) {
        s_throttle.check_count--;
    }
}

/* The entry of this hash, or NULL. Every entry is compared, whichever matches. */
static cache_entry_t *find_cached(const uint8_t header_hash[AUTH_HASH_LEN])
{
    cache_entry_t *found = NULL;

    for (int i = 0; i < CACHE_ENTRIES; i++) {
        if (mbedtls_ct_memcmp(s_throttle.cache[i].hash, header_hash, AUTH_HASH_LEN) == 0 && s_throttle.cache[i].used) {
            found = &s_throttle.cache[i];
        }
    }
    return found;
}

bool auth_throttle_cached(const uint8_t header_hash[AUTH_HASH_LEN], uint64_t now_ms)
{
    const cache_entry_t *e = find_cached(header_hash);

    return e != NULL && now_ms < e->at_ms + CACHE_MS;
}

void auth_throttle_cache(const uint8_t header_hash[AUTH_HASH_LEN], uint64_t now_ms)
{
    cache_entry_t *e = find_cached(header_hash);

    if (e == NULL) {
        e = &s_throttle.cache[0];
        for (int i = 1; i < CACHE_ENTRIES && e->used; i++) {
            if (!s_throttle.cache[i].used || s_throttle.cache[i].at_ms < e->at_ms) {
                e = &s_throttle.cache[i];
            }
        }
    }
    e->used = true;
    memcpy(e->hash, header_hash, AUTH_HASH_LEN);
    e->at_ms = now_ms;
}

void auth_throttle_cache_clear(void)
{
    memset(s_throttle.cache, 0, sizeof(s_throttle.cache));
}

void auth_throttle_reset(void)
{
    memset(&s_throttle, 0, sizeof(s_throttle));
}
