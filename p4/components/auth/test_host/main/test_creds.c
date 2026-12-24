#include <stdio.h>
#include <string.h>
#include "unity.h"
#include "mbedtls/base64.h"
#include "auth_priv.h"

#define COUNT(a) (sizeof(a) / sizeof((a)[0]))

#define ITERATIONS 1000
static const char PASSWORD[] = "correct horse";
static const uint8_t SALT[16] = {0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15};
// hashlib.pbkdf2_hmac('sha256', b'correct horse', bytes(range(16)), 1000, 32)
static const uint8_t KEY[32] = {0xc9, 0x14, 0xcc, 0x4f, 0x06, 0xcc, 0x6e, 0x8f, 0x46, 0xd1, 0x57,
                                0xe3, 0xa1, 0xb5, 0xaa, 0x7a, 0xbc, 0xee, 0xbb, 0x17, 0xbb, 0x04,
                                0x44, 0xcd, 0x4c, 0x4a, 0xc1, 0x6c, 0xa2, 0xae, 0x98, 0x64
                               };

// "otbr_" + base64.urlsafe_b64encode(bytes(range(32))).rstrip('='), and hashlib.sha256 of that text.
#define TOKEN "otbr_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"
static const uint8_t TOKEN_HASH[32] = {0xe1, 0xc8, 0xaa, 0xf4, 0x4d, 0xaa, 0xad, 0x68, 0xd6, 0x4e, 0x8d,
                                       0xd9, 0x42, 0xb9, 0x5c, 0x7e, 0xe1, 0x83, 0x5a, 0xba, 0x57, 0x6b,
                                       0x9a, 0xdc, 0x6f, 0xf5, 0x30, 0x98, 0xc0, 0x9f, 0xe5, 0x80
                                      };
#define TOKEN_43 "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"

static void random_bytes(uint8_t random[32])
{
    for (int i = 0; i < 32; i++) {
        random[i] = i;
    }
}

static auth_password_record_t record_of(const char *password)
{
    auth_password_record_t rec;

    TEST_ASSERT_EQUAL(ESP_OK, auth_password_derive(password, ITERATIONS, SALT, &rec));
    return rec;
}

/* ---- auth_password_derive ---- */

TEST_CASE("On \"correct horse\", salt 00..0f, 1000 iterations: gives the key of hashlib.pbkdf2_hmac", "[auth]")
{
    const auth_password_record_t rec = record_of(PASSWORD);

    TEST_ASSERT_EQUAL(1, rec.version);
    TEST_ASSERT_EQUAL_UINT32(ITERATIONS, rec.iterations);
    TEST_ASSERT_EQUAL_HEX8_ARRAY(SALT, rec.salt, sizeof(SALT));
    TEST_ASSERT_EQUAL_HEX8_ARRAY(KEY, rec.key, sizeof(KEY));
}

TEST_CASE("On 7 or 65 characters: ESP_ERR_INVALID_SIZE", "[auth]")
{
    char password[66];
    auth_password_record_t rec;

    memset(password, 'a', sizeof(password));
    static const struct {
        size_t len;
        esp_err_t err;
    } cases[] = {{0, ESP_ERR_INVALID_SIZE}, {7, ESP_ERR_INVALID_SIZE}, {8, ESP_OK}, {64, ESP_OK},
        {65, ESP_ERR_INVALID_SIZE}
    };

    for (size_t i = 0; i < COUNT(cases); i++) {
        password[cases[i].len] = '\0';
        TEST_ASSERT_EQUAL(cases[i].err, auth_password_derive(password, ITERATIONS, SALT, &rec));
        password[cases[i].len] = 'a';
    }
}

TEST_CASE("On a derivation PSA refuses: ESP_FAIL and a zeroed record", "[auth]")
{
    static const uint8_t zero[sizeof(auth_password_record_t)];
    auth_password_record_t rec;

    memset(&rec, 0xaa, sizeof(rec));
    TEST_ASSERT_EQUAL(ESP_FAIL, auth_password_derive(PASSWORD, 0, SALT, &rec));
    TEST_ASSERT_EQUAL_HEX8_ARRAY(zero, (const uint8_t *)&rec, sizeof(rec));
}

/* ---- auth_password_verify ---- */

TEST_CASE("On the right password: ESP_OK", "[auth]")
{
    // The record's count is not AUTH_PBKDF2_ITERATIONS, so it is the one used.
    const auth_password_record_t rec = record_of(PASSWORD);

    TEST_ASSERT_EQUAL(ESP_OK, auth_password_verify(&rec, PASSWORD));
}

TEST_CASE("On a wrong, empty, too long or one-byte-different password: ESP_ERR_INVALID_RESPONSE", "[auth]")
{
    static const char *const wrong[] = {"battery staple", "", "correct horsf", "Correct horse", "correct hors",
                                        "correct horse ",
                                        "correct horse correct horse correct horse correct horse correct horse"
                                       };
    auth_password_record_t rec = record_of(PASSWORD);

    for (size_t i = 0; i < COUNT(wrong); i++) {
        TEST_ASSERT_EQUAL_MESSAGE(ESP_ERR_INVALID_RESPONSE, auth_password_verify(&rec, wrong[i]), wrong[i]);
    }

    // The key's last byte is compared too.
    rec.key[sizeof(rec.key) - 1] ^= 1;
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_RESPONSE, auth_password_verify(&rec, PASSWORD));
}

TEST_CASE("On a derivation that PSA refuses: ESP_FAIL, which is no match and no wrong password", "[auth]")
{
    auth_password_record_t rec = record_of(PASSWORD);

    rec.iterations = 0;
    memset(rec.key, 0, sizeof(rec.key));
    TEST_ASSERT_EQUAL(ESP_FAIL, auth_password_verify(&rec, PASSWORD));
}

/* ---- auth_record_encode, auth_record_decode ---- */

TEST_CASE("On a record: round-trips in 53 bytes", "[auth]")
{
    auth_password_record_t rec = record_of(PASSWORD);
    auth_password_record_t decoded = {0};
    uint8_t blob[54];

    rec.iterations = 0x00010203; // every byte differs, so their order shows
    memset(blob, 0xaa, sizeof(blob));
    auth_record_encode(&rec, blob);

    static const uint8_t head[5] = {1, 0x03, 0x02, 0x01, 0x00};
    TEST_ASSERT_EQUAL_HEX8_ARRAY(head, blob, sizeof(head));
    TEST_ASSERT_EQUAL_HEX8_ARRAY(SALT, blob + 5, 16);
    TEST_ASSERT_EQUAL_HEX8_ARRAY(KEY, blob + 21, 32);
    TEST_ASSERT_EQUAL_HEX8(0xaa, blob[53]);

    TEST_ASSERT_EQUAL(ESP_OK, auth_record_decode(blob, 53, &decoded));
    TEST_ASSERT_EQUAL(1, decoded.version);
    TEST_ASSERT_EQUAL_HEX32(0x00010203, decoded.iterations);
    TEST_ASSERT_EQUAL_HEX8_ARRAY(rec.salt, decoded.salt, 16);
    TEST_ASSERT_EQUAL_HEX8_ARRAY(rec.key, decoded.key, 32);
}

TEST_CASE("On a wrong length or an unknown version: ESP_ERR_INVALID_VERSION", "[auth]")
{
    const auth_password_record_t rec = record_of(PASSWORD);
    auth_password_record_t decoded = {.iterations = 7};
    uint8_t blob[54] = {0};

    auth_record_encode(&rec, blob);
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_VERSION, auth_record_decode(blob, 0, &decoded));
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_VERSION, auth_record_decode(blob, 52, &decoded));
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_VERSION, auth_record_decode(blob, 54, &decoded));
    blob[0] = 0;
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_VERSION, auth_record_decode(blob, 53, &decoded));
    blob[0] = 2;
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_VERSION, auth_record_decode(blob, 53, &decoded));
    TEST_ASSERT_EQUAL_UINT32(7, decoded.iterations);
}

TEST_CASE("On an iteration count of 0 or over the maximum: ESP_ERR_INVALID_VERSION", "[auth]")
{
    static const struct {
        uint32_t iterations;
        esp_err_t err;
    } cases[] = {{0, ESP_ERR_INVALID_VERSION}, {1, ESP_OK}, {1000000, ESP_OK}, {1000001, ESP_ERR_INVALID_VERSION},
        {UINT32_MAX, ESP_ERR_INVALID_VERSION}
    };
    auth_password_record_t rec = record_of(PASSWORD);
    uint8_t blob[53];

    for (size_t i = 0; i < COUNT(cases); i++) {
        auth_password_record_t decoded = {.iterations = 7};

        rec.iterations = cases[i].iterations;
        auth_record_encode(&rec, blob);
        TEST_ASSERT_EQUAL(cases[i].err, auth_record_decode(blob, sizeof(blob), &decoded));
        TEST_ASSERT_EQUAL_UINT32(cases[i].err == ESP_OK ? cases[i].iterations : 7, decoded.iterations);
    }
}

/* ---- auth_token_make, auth_token_parse ---- */

TEST_CASE("On 32 random bytes: the text is \"otbr_\" and 43 base64url characters, and parses back", "[auth]")
{
    uint8_t random[32];
    uint8_t made[32];
    uint8_t parsed[32];
    char text[50];

    random_bytes(random);
    memset(text, 'x', sizeof(text));
    TEST_ASSERT_EQUAL(ESP_OK, auth_token_make(random, text, made));
    TEST_ASSERT_EQUAL_STRING(TOKEN, text);
    TEST_ASSERT_EQUAL('x', text[49]);
    TEST_ASSERT_EQUAL_HEX8_ARRAY(TOKEN_HASH, made, sizeof(made));
    TEST_ASSERT_EQUAL(ESP_OK, auth_token_parse(text, parsed));
    TEST_ASSERT_EQUAL_HEX8_ARRAY(TOKEN_HASH, parsed, sizeof(parsed));

    // Bytes whose base64 has '+' and '/': the URL alphabet instead.
    for (int i = 0; i < 30; i += 3) {
        random[i] = 0xfb;
        random[i + 1] = 0xef;
        random[i + 2] = 0xbe;
    }
    random[30] = 0xff;
    random[31] = 0xff;
    TEST_ASSERT_EQUAL(ESP_OK, auth_token_make(random, text, made));
    TEST_ASSERT_EQUAL_STRING("otbr_----------------------------------------__8", text);
    TEST_ASSERT_EQUAL(ESP_OK, auth_token_parse(text, parsed));
    TEST_ASSERT_EQUAL_HEX8_ARRAY(made, parsed, sizeof(parsed));
}

TEST_CASE("On a wrong prefix, length or character: ESP_ERR_INVALID_ARG", "[auth]")
{
    static const char *const texts[] = {
        "", "otbr_", TOKEN_43, "OTBR_" TOKEN_43, "otbx_" TOKEN_43, "otbr-" TOKEN_43,
        "otbr_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh", TOKEN "A", TOKEN " ", " " TOKEN,
        "otbr_+AECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8", "otbr_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh/",
        "otbr_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh="
    };
    uint8_t hash[32] = {0x5a};

    for (size_t i = 0; i < COUNT(texts); i++) {
        TEST_ASSERT_EQUAL_MESSAGE(ESP_ERR_INVALID_ARG, auth_token_parse(texts[i], hash), texts[i]);
    }
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, auth_token_parse(NULL, hash));
    TEST_ASSERT_EQUAL_HEX8(0x5a, hash[0]);
}

/* ---- auth_parse_authorization ---- */

static auth_cred_t parse(const char *header)
{
    auth_cred_t cred;

    memset(&cred, 0xaa, sizeof(cred));
    auth_parse_authorization(header, &cred);
    return cred;
}

// "Basic " and the base64 of `len` bytes of "user:password".
static auth_cred_t parse_basic_bytes(const char *userpass, size_t len)
{
    char header[600] = "Basic ";
    size_t written = 0;

    TEST_ASSERT_EQUAL(0, mbedtls_base64_encode((unsigned char *)header + 6, sizeof(header) - 6, &written,
                                               (const unsigned char *)userpass, len));
    return parse(header);
}

static auth_cred_t parse_basic(const char *userpass)
{
    return parse_basic_bytes(userpass, strlen(userpass));
}

static void expect_token(auth_cred_t cred, const char *message)
{
    TEST_ASSERT_EQUAL_MESSAGE(AUTH_CRED_TOKEN, cred.kind, message);
    TEST_ASSERT_EQUAL_HEX8_ARRAY(TOKEN_HASH, cred.token_hash, 32);
    TEST_ASSERT_EQUAL_STRING_MESSAGE("", cred.password, message);
}

static void expect_password(const char *password, auth_cred_t cred)
{
    TEST_ASSERT_EQUAL_MESSAGE(AUTH_CRED_PASSWORD, cred.kind, password);
    TEST_ASSERT_EQUAL_STRING(password, cred.password);
}

TEST_CASE("On \"Bearer <token>\", or Basic with a token as the password: kind TOKEN, the user ignored", "[auth]")
{
    static const char *const bearer[] = {"Bearer " TOKEN, "bearer " TOKEN, "BEARER " TOKEN, "Bearer   " TOKEN,
                                         "Bearer " TOKEN " \t"
                                        };
    char long_user[150 + 1 + 48 + 1];

    for (size_t i = 0; i < COUNT(bearer); i++) {
        expect_token(parse(bearer[i]), bearer[i]);
    }
    expect_token(parse_basic("ha:" TOKEN), "a user");
    expect_token(parse_basic(":" TOKEN), "no user");
    expect_token(parse_basic("admin:" TOKEN), "another user");
    memset(long_user, 'u', 150);
    strcpy(long_user + 150, ":" TOKEN);
    expect_token(parse_basic(long_user), "a long user");
    // base64.b64encode(b"ha:" + TOKEN)
    expect_token(parse("bAsIc aGE6b3Ricl9BQUVDQXdRRkJnY0lDUW9MREEwT0R4QVJFaE1VRlJZWEdCa2FHeHdkSGg4"), "literal");
}

TEST_CASE("On Basic with any other password: kind PASSWORD with the whole password", "[auth]")
{
    char userpass[3 + 64 + 1] = "ha:";

    expect_password(PASSWORD, parse_basic("ha:correct horse"));
    expect_password(PASSWORD, parse_basic(":correct horse"));
    expect_password("a:b:c", parse_basic("ha:a:b:c"));
    expect_password("otbr", parse_basic("ha:otbr"));
    expect_password("OTBR_correct horse", parse_basic("ha:OTBR_correct horse"));
    expect_password("", parse_basic("ha:"));
    memset(userpass + 3, 'p', 64);
    expect_password(userpass + 3, parse_basic(userpass));
    // base64.b64encode(b"ha:correct horse")
    expect_password(PASSWORD, parse("Basic aGE6Y29ycmVjdCBob3JzZQ=="));
}

TEST_CASE("On Basic with a password that starts like a token but is none: kind INVALID, and the password is wiped", "[auth]")
{
    static const char *const passwords[] = {"ha:otbr_", "ha:otbr_not a token", "ha:" TOKEN "A", "ha:otbr_AAECAwQF"};

    for (size_t i = 0; i < COUNT(passwords); i++) {
        const auth_cred_t cred = parse_basic(passwords[i]);

        TEST_ASSERT_EQUAL_MESSAGE(AUTH_CRED_INVALID, cred.kind, passwords[i]);
        TEST_ASSERT_EQUAL_STRING_MESSAGE("", cred.password, passwords[i]);
    }
}

TEST_CASE("On bad base64, no colon, an unknown scheme or a Bearer that is no token: kind INVALID", "[auth]")
{
    static const char *const headers[] = {
        "", "Basic", "Basic ", "Bearer", "Bearer ", TOKEN, "Token " TOKEN, "Digest username=\"a\"",
        "Bearer" TOKEN, "Bearer\t" TOKEN, "Bearerx " TOKEN, "Bearer abc", "Bearer " TOKEN "A",
        "Bearer " TOKEN " x", "Bearer correct horse", "Basicx aGE6eA==", "Basic !!!!", "Basic aGE6eA",
        "Basic aGE6eA===", "Basic aGE6 eA==", "Basic aGE6\r\neA==", "Basic aGE6\neA==", "Basic aGE6eA==x",
        "Basic ====",
        // base64 of "correct horse": no colon
        "Basic Y29ycmVjdCBob3JzZQ=="
    };
    char userpass[3 + 65 + 1] = "ha:";
    char huge[400];

    for (size_t i = 0; i < COUNT(headers); i++) {
        const auth_cred_t cred = parse(headers[i]);

        TEST_ASSERT_EQUAL_MESSAGE(AUTH_CRED_INVALID, cred.kind, headers[i]);
        TEST_ASSERT_EQUAL_STRING_MESSAGE("", cred.password, headers[i]);
    }

    memset(userpass + 3, 'p', 65);
    TEST_ASSERT_EQUAL_MESSAGE(AUTH_CRED_INVALID, parse_basic(userpass).kind, "a password of 65 bytes");
    TEST_ASSERT_EQUAL_MESSAGE(AUTH_CRED_INVALID, parse_basic_bytes("ha:correct\0horse", 16).kind, "a NUL");
    TEST_ASSERT_EQUAL_MESSAGE(AUTH_CRED_INVALID, parse_basic_bytes("ha:" TOKEN "\0", 3 + 48 + 1).kind,
                              "a token and a NUL");
    memset(huge, 'u', sizeof(huge) - 1);
    huge[sizeof(huge) - 1] = '\0';
    memcpy(huge + sizeof(huge) - 1 - strlen(":" TOKEN), ":" TOKEN, strlen(":" TOKEN));
    TEST_ASSERT_EQUAL_MESSAGE(AUTH_CRED_INVALID, parse_basic(huge).kind, "a header over the decode buffer");
}

TEST_CASE("On no header: kind NONE", "[auth]")
{
    const auth_cred_t cred = parse(NULL);

    TEST_ASSERT_EQUAL(AUTH_CRED_NONE, cred.kind);
    TEST_ASSERT_EQUAL_STRING("", cred.password);
}

/* ---- auth_parse_session_cookie ---- */

#define SESSION "0123456789abcdef0123456789abcdef"

TEST_CASE("On otbr_session among other cookies: finds the 32-hex id", "[auth]")
{
    static const char *const headers[] = {
        "otbr_session=" SESSION, "a=1; otbr_session=" SESSION "; b=2", "a=1;otbr_session=" SESSION,
        "a=1; b; otbr_session=" SESSION " ", "xotbr_session=ffffffffffffffffffffffffffffffff; otbr_session=" SESSION,
        "otbr_session=stale; otbr_session=" SESSION
    };

    for (size_t i = 0; i < COUNT(headers); i++) {
        char id[34];

        memset(id, 'x', sizeof(id));
        TEST_ASSERT_EQUAL_MESSAGE(ESP_OK, auth_parse_session_cookie(headers[i], 0, id), headers[i]);
        TEST_ASSERT_EQUAL_STRING_MESSAGE(SESSION, id, headers[i]);
        TEST_ASSERT_EQUAL('x', id[33]);
    }
}

TEST_CASE("On a missing or malformed value, or a name only ending in otbr_session: ESP_ERR_NOT_FOUND", "[auth]")
{
    static const char *const headers[] = {
        "", ";", "a=1; b=2", "otbr_session", "otbr_session=", "otbr_session=; a=" SESSION,
        "otbr_session=0123456789abcdef0123456789abcde", "otbr_session=" SESSION "0",
        "otbr_session=0123456789abcdef0123456789abcdeg", "otbr_session=\"" SESSION "\"", "otbr_session =" SESSION,
        "OTBR_SESSION=" SESSION, "xotbr_session=" SESSION, "a=1; my_otbr_session=" SESSION,
        "a=otbr_session=" SESSION
    };
    char id[33] = "untouched";

    for (size_t i = 0; i < COUNT(headers); i++) {
        TEST_ASSERT_EQUAL_MESSAGE(ESP_ERR_NOT_FOUND, auth_parse_session_cookie(headers[i], 0, id), headers[i]);
    }
    TEST_ASSERT_EQUAL(ESP_ERR_NOT_FOUND, auth_parse_session_cookie(NULL, 0, id));
    TEST_ASSERT_EQUAL_STRING("untouched", id);
}

TEST_CASE("On several otbr_session: gives each well-formed one by its number, then ESP_ERR_NOT_FOUND", "[auth]")
{
    static const char header[] = "otbr_session=ffffffffffffffffffffffffffffffff; otbr_session=bad; otbr_session=" SESSION;
    char id[33];

    TEST_ASSERT_EQUAL(ESP_OK, auth_parse_session_cookie(header, 0, id));
    TEST_ASSERT_EQUAL_STRING("ffffffffffffffffffffffffffffffff", id);
    TEST_ASSERT_EQUAL(ESP_OK, auth_parse_session_cookie(header, 1, id));
    TEST_ASSERT_EQUAL_STRING(SESSION, id);
    TEST_ASSERT_EQUAL(ESP_ERR_NOT_FOUND, auth_parse_session_cookie(header, 2, id));
}

/* ---- auth_origin_matches ---- */

TEST_CASE("On no Origin, or http://<host> equal to Host with its port: true", "[auth]")
{
    TEST_ASSERT_TRUE(auth_origin_matches(NULL, "192.0.2.5"));
    TEST_ASSERT_TRUE(auth_origin_matches(NULL, NULL));
    TEST_ASSERT_TRUE(auth_origin_matches("http://192.0.2.5", "192.0.2.5"));
    TEST_ASSERT_TRUE(auth_origin_matches("http://192.0.2.5:8080", "192.0.2.5:8080"));
    TEST_ASSERT_TRUE(auth_origin_matches("http://otbr.local", "OTBR.local"));
    TEST_ASSERT_TRUE(auth_origin_matches("http://[fd00::1]", "[fd00::1]"));
    TEST_ASSERT_TRUE(auth_origin_matches("http://[fd00::1]:8080", "[fd00::1]:8080"));
}

TEST_CASE("On another host, another port or \"null\": false", "[auth]")
{
    static const struct {
        const char *origin;
        const char *host;
    } cases[] = {
        {"http://evil.example", "192.0.2.5"}, {"http://192.0.2.50", "192.0.2.5"}, {"http://192.0.2.5", "192.0.2.50"},
        {"http://192.0.2.5.evil.example", "192.0.2.5"}, {"http://192.0.2.5:8080", "192.0.2.5"},
        {"http://192.0.2.5", "192.0.2.5:8080"}, {"http://[fd00::2]", "[fd00::1]"},
        {"https://192.0.2.5", "192.0.2.5"}, {"192.0.2.5", "192.0.2.5"}, {"http://192.0.2.5/", "192.0.2.5"},
        {"null", "192.0.2.5"}, {"null", "null"}, {"", "192.0.2.5"}, {"", ""}, {"http://", ""},
        {"http://192.0.2.5", NULL}
    };

    for (size_t i = 0; i < COUNT(cases); i++) {
        TEST_ASSERT_FALSE_MESSAGE(auth_origin_matches(cases[i].origin, cases[i].host), cases[i].origin);
    }
}

/* ---- auth_password_valid ---- */

TEST_CASE("On a new password: 8 to 64 bytes are valid, but not NULL and not one that starts like a token", "[auth]")
{
    char text[66] = {0};

    memset(text, 'a', 65);
    TEST_ASSERT_FALSE(auth_password_valid(text));
    text[64] = '\0';
    TEST_ASSERT_TRUE(auth_password_valid(text));
    TEST_ASSERT_TRUE(auth_password_valid("12345678"));
    TEST_ASSERT_TRUE(auth_password_valid("my otbr_password"));
    TEST_ASSERT_FALSE(auth_password_valid("1234567"));
    TEST_ASSERT_FALSE(auth_password_valid(""));
    TEST_ASSERT_FALSE(auth_password_valid(NULL));
    TEST_ASSERT_FALSE(auth_password_valid("otbr_password"));
    TEST_ASSERT_FALSE(auth_password_valid(TOKEN));
}

/* ---- auth_host_is_local ---- */

TEST_CASE("On a Host that is an address, a single label or a local name, or none: true", "[auth]")
{
    static const char *const hosts[] = {
        "192.0.2.5", "192.0.2.5:80", "10.0.0.1:8080", "[fd00::1]", "[fd00::1]:80", "[::ffff:192.0.2.5]", "otbr", "OTBR:80",
        "otbr.", "localhost", "otbr.local", "OTBR.Local", "otbr.local.", "otbr.local:80", "otbr.local.:80", "my-otbr.lan",
        "a.b.lan", "otbr.home.arpa", "otbr.internal", "my_otbr.internal:8080"
    };

    TEST_ASSERT_TRUE(auth_host_is_local(NULL));
    for (size_t i = 0; i < COUNT(hosts); i++) {
        TEST_ASSERT_TRUE_MESSAGE(auth_host_is_local(hosts[i]), hosts[i]);
    }
}

TEST_CASE("On a Host that can be a web site's: false", "[auth]")
{
    static const char *const hosts[] = {
        "", ".", ":80", "evil.example", "evil.example:80", "evil.example.", "otbr.example.com", "local.evil.example",
        "evil.example.local.com", "notlocal.xlocal", ".local", "evil.xlan", "otbr.local..", "home.arpa", "192.0.2.5.evil.example",
        "192.0.2.256", "192.0.2", "192.0.2.5.6", "0300.0.2.5", "evil.example/.local", "evil.example?.local",
        "evil.example#.lan", "u@evil.local", "evil.local:80x", "otbr.local:80:80", "[fd00::1", "[]", "[evil.example]",
        "[fd00::1].evil.example", "otbr.local evil", "evil.example,otbr.local",
        "1a2b3c4d.evil.example", "1a2.3.4"
    };

    for (size_t i = 0; i < COUNT(hosts); i++) {
        TEST_ASSERT_FALSE_MESSAGE(auth_host_is_local(hosts[i]), hosts[i]);
    }
}
