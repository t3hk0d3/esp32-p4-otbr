#include <string.h>
#include "unity.h"
#include "auth_priv.h"

#define SEC 1000
#define T0 5000

typedef struct {
    uint8_t b[16];
} ip_t;

/* ::ffff:192.0.2.<n> */
static ip_t ip(uint8_t n)
{
    return (ip_t) {
        .b = {0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff, 192, 0, 2, n}
    };
}

static void fail(uint8_t n, uint64_t now, int times)
{
    const ip_t from = ip(n);

    for (int i = 0; i < times; i++) {
        auth_throttle_end(from.b, false, now);
    }
}

static void expect_allowed(uint8_t n, uint64_t now)
{
    const ip_t from = ip(n);
    const auth_throttle_t got = auth_throttle_begin(from.b, now);

    TEST_ASSERT_TRUE(got.allowed);
    TEST_ASSERT_EQUAL_UINT32(0, got.retry_after_s);
}

static void expect_refused(uint8_t n, uint64_t now, uint32_t retry_after_s)
{
    const ip_t from = ip(n);
    const auth_throttle_t got = auth_throttle_begin(from.b, now);

    TEST_ASSERT_FALSE(got.allowed);
    TEST_ASSERT_EQUAL_UINT32(retry_after_s, got.retry_after_s);
}

/* ---- auth_throttle_begin, auth_throttle_end ---- */

TEST_CASE("On fewer than 5 failures in a row: allowed", "[auth]")
{
    auth_throttle_reset();
    for (int i = 0; i < 5; i++) {
        expect_allowed(1, T0);
        fail(1, T0, 1);
    }
}

TEST_CASE("On the 5th failure and each one after it: refused for 1, 2, 4 ... at most 60 s, with the seconds left",
          "[auth]")
{
    static const uint32_t waits[] = {1, 2, 4, 8, 16, 32, 60, 60};
    uint64_t now = T0;

    auth_throttle_reset();
    fail(1, now, 4);
    for (int i = 0; i < 100; i++) {
        const uint32_t wait = i < 8 ? waits[i] : 60;

        // Each round is far enough on that the global limit plays no part.
        now += 200 * SEC;
        fail(1, now, 1);
        expect_refused(1, now, wait);
        expect_refused(1, now + wait * SEC - 1, 1);
        expect_allowed(1, now + wait * SEC);
    }
}

TEST_CASE("On a refusal: the seconds left are rounded up, and the wait is not extended", "[auth]")
{
    auth_throttle_reset();
    fail(1, T0, 7);
    expect_refused(1, T0, 4);
    expect_refused(1, T0 + 1, 4);
    expect_refused(1, T0 + 1000, 3);
    expect_refused(1, T0 + 3999, 1);
    expect_allowed(1, T0 + 4000);
}

TEST_CASE("On a check without a result: it counts towards no limit, and what was counted before stays", "[auth]")
{
    auth_throttle_reset();
    auth_throttle_cancel(); // nothing to take back
    fail(1, T0, 4);
    for (int i = 0; i < 20; i++) {
        expect_allowed(1, T0);
        auth_throttle_cancel();
    }
    fail(1, T0, 1);
    expect_refused(1, T0, 1);
}

TEST_CASE("On a success: the IP starts again at zero", "[auth]")
{
    const ip_t one = ip(1);

    auth_throttle_reset();
    fail(1, T0, 4);
    auth_throttle_end(one.b, true, T0);
    fail(1, T0, 4);
    expect_allowed(1, T0);
    fail(1, T0, 1);
    expect_refused(1, T0, 1);
}

TEST_CASE("On a 17th IP: replaces the oldest entry", "[auth]")
{
    auth_throttle_reset();
    // IP 1 fails first but fails again last, so IP 2's failure is the oldest.
    fail(1, T0, 4);
    for (int n = 2; n <= 16; n++) {
        fail(n, T0 + n, 4);
    }
    fail(1, T0 + 100, 1);
    fail(17, T0 + 101, 1);

    const uint64_t now = T0 + 102;

    expect_refused(1, now, 1);
    // IP 3 still has its four; IP 2 counts from zero again. In this order: IP 2's return replaces another entry.
    fail(3, now, 1);
    expect_refused(3, now, 1);
    fail(2, now, 1);
    expect_allowed(2, now);
}

TEST_CASE("On 10 checks in the minute after any failure, from any IPs: refused until the oldest is 60 s old", "[auth]")
{
    auth_throttle_reset();
    fail(100, T0, 1);
    for (int n = 0; n < 10; n++) {
        expect_allowed(n, T0 + n * SEC);
    }
    expect_refused(10, T0 + 10 * SEC, 50);
    expect_refused(0, T0 + 60 * SEC - 1, 1);
    // The failure is 60 s old: no limit, whatever was checked.
    for (int n = 0; n < 15; n++) {
        expect_allowed(n, T0 + 60 * SEC);
    }
}

TEST_CASE("On a failure that keeps the minute open: the oldest check makes room when it is 60 s old", "[auth]")
{
    auth_throttle_reset();
    for (int n = 0; n < 10; n++) {
        expect_allowed(n, T0 + n * SEC);
    }
    fail(100, T0 + 30 * SEC, 1);
    // Checks from before the failure count too.
    expect_refused(10, T0 + 30 * SEC, 30);
    expect_allowed(10, T0 + 60 * SEC);
    expect_refused(11, T0 + 60 * SEC, 1);
    expect_allowed(11, T0 + 61 * SEC);
}

TEST_CASE("On no failure: any number of checks is allowed", "[auth]")
{
    auth_throttle_reset();
    for (int n = 0; n < 50; n++) {
        expect_allowed(n, T0);
    }
}

/* ---- auth_throttle_cached ---- */

static const uint8_t HEADER[AUTH_HASH_LEN] = {1, 2, 3};
static const uint8_t OTHER[AUTH_HASH_LEN] = {1, 2, 4};

TEST_CASE("On a header that was right less than 60 s ago: hit", "[auth]")
{
    auth_throttle_reset();
    TEST_ASSERT_FALSE(auth_throttle_cached(HEADER, T0));
    auth_throttle_cache(HEADER, T0);
    TEST_ASSERT_TRUE(auth_throttle_cached(HEADER, T0));
    // Another header's success does not push this one out.
    auth_throttle_cache(OTHER, T0 + SEC);
    TEST_ASSERT_TRUE(auth_throttle_cached(HEADER, T0 + 60 * SEC - 1));
    TEST_ASSERT_TRUE(auth_throttle_cached(OTHER, T0 + 60 * SEC - 1));
}

TEST_CASE("On a later time, or after the password changed: miss", "[auth]")
{
    auth_throttle_reset();
    auth_throttle_cache(HEADER, T0);
    // A hit does not extend the 60 s.
    TEST_ASSERT_TRUE(auth_throttle_cached(HEADER, T0 + 59 * SEC));
    TEST_ASSERT_FALSE(auth_throttle_cached(HEADER, T0 + 60 * SEC));
    TEST_ASSERT_FALSE(auth_throttle_cached(OTHER, T0));

    auth_throttle_cache(HEADER, T0);
    auth_throttle_cache_clear();
    TEST_ASSERT_FALSE(auth_throttle_cached(HEADER, T0));
}

TEST_CASE("On more right headers than the cache holds: the oldest goes", "[auth]")
{
    uint8_t headers[5][AUTH_HASH_LEN] = {0};

    auth_throttle_reset();
    for (int i = 0; i < 5; i++) {
        headers[i][0] = i + 1;
        auth_throttle_cache(headers[i], T0 + i);
    }
    TEST_ASSERT_FALSE(auth_throttle_cached(headers[0], T0 + 10));
    for (int i = 1; i < 5; i++) {
        TEST_ASSERT_TRUE(auth_throttle_cached(headers[i], T0 + 10));
    }
}
