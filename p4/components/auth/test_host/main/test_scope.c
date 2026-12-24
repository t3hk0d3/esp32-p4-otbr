#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "unity.h"
#include "unity_test_runner.h"
#include "http_parser.h"
#include "auth_priv.h"

#define COUNT(a) (sizeof(a) / sizeof((a)[0]))

static const int ALL_METHODS[] = {HTTP_GET, HTTP_HEAD, HTTP_POST, HTTP_PUT, HTTP_DELETE, HTTP_PATCH};

static void expect(auth_scope_t scope, int method, const char *uri)
{
    char message[160];

    snprintf(message, sizeof(message), "%s %.120s", http_method_str(method), uri);
    TEST_ASSERT_EQUAL_STRING_MESSAGE(auth_scope_name(scope), auth_scope_name(auth_classify(uri, method)), message);
}

static void expect_each(auth_scope_t scope, int method, const char *const *uris, size_t count)
{
    for (size_t i = 0; i < count; i++) {
        expect(scope, method, uris[i]);
    }
}

/* ---- auth_classify ---- */

TEST_CASE("On /node, /node/*, the four Thread APIs below /api, /.well-known/thread/br-rest: needs THREAD", "[auth]")
{
    static const char *const uris[] = {"/node", "/node/", "/node/state", "/node/dataset/active", "/api/node",
                                       "/api/actions", "/api/actions/1234", "/api/devices", "/api/devices/00112233",
                                       "/api/diagnostics", "/api/diagnostics/1234", "/.well-known/thread/br-rest"
                                      };

    for (size_t m = 0; m < COUNT(ALL_METHODS); m++) {
        expect_each(AUTH_SCOPE_THREAD, ALL_METHODS[m], uris, COUNT(uris));
    }
}

TEST_CASE("On anything else below /api: needs ADMIN, whatever moves there", "[auth]")
{
    static const char *const uris[] = {
        "/api", "/api/", "/api/device/ota", "/api/device/auth/tokens", "/api/device/status", "/api/node/x",
        "/api/actionsx", "/api//node", "/api/new"
    };

    for (size_t m = 0; m < COUNT(ALL_METHODS); m++) {
        expect_each(AUTH_SCOPE_ADMIN, ALL_METHODS[m], uris, COUNT(uris));
    }
}

TEST_CASE("On /zigbee: needs ZIGBEE", "[auth]")
{
    expect(AUTH_SCOPE_ZIGBEE, HTTP_GET, "/zigbee");
}

TEST_CASE("On GET /metrics and the read-only GET /device/ routes: needs READ", "[auth]")
{
    static const char *const uris[] = {
        "/metrics", "/device/status", "/device/diag", "/device/network", "/device/names", "/device/time",
        "/device/thread", "/device/thread/router_bans", "/device/topology", "/device/routing", "/device/console",
        "/device/logging", "/device/channels", "/device/zigbee", "/device/usbip", "/device/usb", "/device/pins",
        "/device/update"
    };

    expect_each(AUTH_SCOPE_READ, HTTP_GET, uris, COUNT(uris));
}

TEST_CASE("On GET /device/update?check=true: needs ADMIN", "[auth]")
{
    static const char *const uris[] = {
        "/device/update?check=true", "/device/update?x=1&check=true", "/device/update?check=true&x=1",
        "/device/update?check=false&check=true", "/device/update?&&check=true",
        // The handler percent-decodes the value, and stops at an encoded NUL.
        "/device/update?check=%74rue", "/device/update?check=tru%65", "/device/update?check=true%00x",
        // Refused or ignored by the handler, but not plainly "no check": the stronger scope.
        "/device/update?check", "/device/update?check=", "/device/update?check=TRUE", "/device/update?check=falsely",
        "/device/update#?check=true", "/device/update?a=1#&check=true"
    };

    expect_each(AUTH_SCOPE_ADMIN, HTTP_GET, uris, COUNT(uris));
}

TEST_CASE("On GET /device/update with check false or absent: needs READ", "[auth]")
{
    static const char *const uris[] = {
        "/device/update?", "/device/update?check=false", "/device/update?check=false&x=1",
        "/device/update?xcheck=true", "/device/update?checked=true", "/device/update?x=check=true",
        "/device/update#top"
    };

    expect_each(AUTH_SCOPE_READ, HTTP_GET, uris, COUNT(uris));
}

TEST_CASE("On GET /device/sniffer.pcap, /device/radio/log, the WebSockets, /device/auth: needs ADMIN", "[auth]")
{
    static const char *const uris[] = {"/device/sniffer.pcap", "/device/sniffer.pcap?channel=20", "/device/radio/log",
                                       "/device/console/ws", "/device/logging/ws", "/device/logging/ws?level=debug",
                                       "/device/auth"
                                      };

    expect_each(AUTH_SCOPE_ADMIN, HTTP_GET, uris, COUNT(uris));
}

TEST_CASE("On any other method on /device/*: needs ADMIN", "[auth]")
{
    static const char *const uris[] = {
        "/device/status", "/device/network", "/device/network/confirm", "/device/update", "/device/thread",
        "/device/thread/router_bans", "/device/channels", "/device/auth", "/device/auth/tokens/1"
    };
    static const int methods[] = {HTTP_HEAD, HTTP_POST, HTTP_PUT, HTTP_DELETE, HTTP_PATCH};

    for (size_t m = 0; m < COUNT(methods); m++) {
        expect_each(AUTH_SCOPE_ADMIN, methods[m], uris, COUNT(uris));
    }
    expect(AUTH_SCOPE_ADMIN, HTTP_HEAD, "/metrics");
}

TEST_CASE("On the web UI's files, the old page names and the login routes: needs NONE", "[auth]")
{
    // The old page names are the redirect table of esp_br_web_route.c.
    static const char *const pages[] = {
        "/", "/index.html", "/diagnostics.html", "/network.html", "/topology.html", "/routing.html",
        "/commission.html", "/addresses.html", "/tools.html", "/console.html", "/radios.html", "/ethernet.html",
        "/usbip.html", "/firmware.html", "/logs.html", "/capture.html", "/about.html", "/ui", "/ui/",
        "/ui/thread/network", "/ui/a/index-1a2b.js", "/favicon.ico", "/favicon.ico?v=2", "/?x=1", "/ui?x=1#y",
        "/auth/state"
    };

    expect_each(AUTH_SCOPE_NONE, HTTP_GET, pages, COUNT(pages));
    expect(AUTH_SCOPE_NONE, HTTP_POST, "/auth/login");
    expect(AUTH_SCOPE_NONE, HTTP_POST, "/auth/logout");
}

TEST_CASE("On any OPTIONS: needs NONE", "[auth]")
{
    static const char *const uris[] = {"/node", "/api/node", "/device/reboot", "/form_network", "/nothing", "*", ""};

    expect_each(AUTH_SCOPE_NONE, HTTP_OPTIONS, uris, COUNT(uris));
}

TEST_CASE("On a public path with another method: needs ADMIN", "[auth]")
{
    static const char *const files[] = {"/", "/ui", "/ui/", "/favicon.ico", "/index.html"};

    // Nothing serves HEAD outside the Thread REST API, so it gets no GET rule.
    expect_each(AUTH_SCOPE_ADMIN, HTTP_HEAD, files, COUNT(files));
    expect_each(AUTH_SCOPE_ADMIN, HTTP_POST, files, COUNT(files));
    expect(AUTH_SCOPE_ADMIN, HTTP_POST, "/auth/state");
    expect(AUTH_SCOPE_ADMIN, HTTP_GET, "/auth/login");
    expect(AUTH_SCOPE_ADMIN, HTTP_GET, "/auth/logout");
}

TEST_CASE("On the Thread web GUI's routes: needs ADMIN", "[auth]")
{
    static const char *const uris[] = {
        "/get_properties", "/available_network", "/join_network", "/form_network", "/add_prefix", "/delete_prefix",
        "/commission", "/topology", "/node_information", "/ping", "/ipaddr", "/add_ipaddr", "/delete_ipaddr",
        "/diagnostics", "/.well-known/thread/esp-br-rest"
    };

    expect_each(AUTH_SCOPE_ADMIN, HTTP_GET, uris, COUNT(uris));
    expect_each(AUTH_SCOPE_ADMIN, HTTP_POST, uris, COUNT(uris));
}

TEST_CASE("On a path no rule names: needs ADMIN", "[auth]")
{
    static const char *const uris[] = {
        "/device/new_thing", "/device", "/device/", "/uix", "/nodes", "/api", "/apix/node", "/zigbee/x", "/zigbeex",
        "/metricsx", "/auth", "/auth/state/x", "/x.html", "/index.html/x", "/favicon.icon",
        "/.well-known/thread/br-rest/x", "/NODE", "/UI/", "", "?check=true", "#/ui/", "ui/", "*"
    };

    expect_each(AUTH_SCOPE_ADMIN, HTTP_GET, uris, COUNT(uris));
    TEST_ASSERT_EQUAL(AUTH_SCOPE_ADMIN, auth_classify(NULL, HTTP_GET));
}

TEST_CASE("On a percent-encoded, doubled or trailing slash, or absolute form: needs ADMIN", "[auth]")
{
    // httpd matches handlers against the path as received, so none of these is the route it looks like.
    static const char *const uris[] = {
        "/device/statu%73", "/device%2Fstatus", "/%6eode", "/node%2fstate", "/%75i/", "//device/status",
        "/device//status", "//node", "//ui/", "/device/status/", "/metrics/", "/zigbee/", "/auth/state/",
        "/device/status%3F", "/device/status;x", "http://192.0.2.5/device/status", "http://192.0.2.5/ui/"
    };

    expect_each(AUTH_SCOPE_ADMIN, HTTP_GET, uris, COUNT(uris));
}

TEST_CASE("On a very long URI: classifies by the whole of it", "[auth]")
{
    static char uri[4096];

    // A rule's path followed by more is another path, however far the difference is.
    memset(uri, 'a', sizeof(uri) - 1);
    memcpy(uri, "/device/status", strlen("/device/status"));
    expect(AUTH_SCOPE_ADMIN, HTTP_GET, uri);

    memcpy(uri, "/device/update?", strlen("/device/update?"));
    memcpy(uri + sizeof(uri) - 1 - strlen("&check=true"), "&check=true", strlen("&check=true"));
    expect(AUTH_SCOPE_ADMIN, HTTP_GET, uri);
}

TEST_CASE("On a query string: classifies by the path", "[auth]")
{
    expect(AUTH_SCOPE_READ, HTTP_GET, "/device/status?x=/device/reboot");
    expect(AUTH_SCOPE_READ, HTTP_GET, "/device/status?check=true");
    expect(AUTH_SCOPE_THREAD, HTTP_GET, "/node?x=1");
    expect(AUTH_SCOPE_ZIGBEE, HTTP_GET, "/zigbee?x=1");
    expect(AUTH_SCOPE_NONE, HTTP_GET, "/ui/thread?x=/device/reboot");
    expect(AUTH_SCOPE_ADMIN, HTTP_GET, "/device/reboot?x=/ui/");
    expect(AUTH_SCOPE_ADMIN, HTTP_GET, "/form_network?x=1&y=/node");
}

TEST_CASE("On every route device_api registers: needs the scope listed, and is guarded while the login is off where listed", "[auth]")
{
    // device_api_register()'s table and its two WebSockets, with an id where the pattern ends in "*". A new route fails
    // tools/tests/test_access_checks.py until it has a row here. What a web page could use to take over a board whose
    // login is off needs a guard, which is a row in scope.c.
    static const struct {
        const char *uri;
        int method;
        auth_scope_t scope;
        enum { UNGUARDED, ACCESS, FIRMWARE } guard;
    } routes[] = {
        {"/device/status", HTTP_GET, AUTH_SCOPE_READ, UNGUARDED},
        {"/device/sniffer.pcap", HTTP_GET, AUTH_SCOPE_ADMIN, UNGUARDED},
        {"/device/sniffer", HTTP_DELETE, AUTH_SCOPE_ADMIN, UNGUARDED},
        {"/device/ota", HTTP_POST, AUTH_SCOPE_ADMIN, FIRMWARE},
        {"/device/ota/url", HTTP_POST, AUTH_SCOPE_ADMIN, FIRMWARE},
        {"/device/update", HTTP_GET, AUTH_SCOPE_READ, UNGUARDED},
        {"/device/update", HTTP_POST, AUTH_SCOPE_ADMIN, FIRMWARE},
        {"/device/radio/firmware", HTTP_POST, AUTH_SCOPE_ADMIN, FIRMWARE},
        {"/device/radio/recover", HTTP_POST, AUTH_SCOPE_ADMIN, FIRMWARE},
        {"/device/radio/log", HTTP_GET, AUTH_SCOPE_ADMIN, UNGUARDED},
        {"/device/reboot", HTTP_POST, AUTH_SCOPE_ADMIN, UNGUARDED},
        {"/device/diag", HTTP_GET, AUTH_SCOPE_READ, UNGUARDED},
        {"/device/network", HTTP_GET, AUTH_SCOPE_READ, UNGUARDED},
        {"/device/network", HTTP_PUT, AUTH_SCOPE_ADMIN, UNGUARDED},
        {"/device/network/confirm", HTTP_POST, AUTH_SCOPE_ADMIN, UNGUARDED},
        {"/device/zigbee", HTTP_GET, AUTH_SCOPE_READ, UNGUARDED},
        {"/device/usbip", HTTP_GET, AUTH_SCOPE_READ, UNGUARDED},
        {"/device/usbip", HTTP_PUT, AUTH_SCOPE_ADMIN, UNGUARDED},
        {"/device/usb", HTTP_GET, AUTH_SCOPE_READ, UNGUARDED},
        {"/device/usb", HTTP_PUT, AUTH_SCOPE_ADMIN, UNGUARDED},
        {"/device/names", HTTP_GET, AUTH_SCOPE_READ, UNGUARDED},
        {"/device/names", HTTP_PUT, AUTH_SCOPE_ADMIN, UNGUARDED},
        {"/device/time", HTTP_GET, AUTH_SCOPE_READ, UNGUARDED},
        {"/device/time", HTTP_PUT, AUTH_SCOPE_ADMIN, UNGUARDED},
        {"/device/thread", HTTP_GET, AUTH_SCOPE_READ, UNGUARDED},
        {"/device/thread", HTTP_PUT, AUTH_SCOPE_ADMIN, UNGUARDED},
        {"/device/thread/router_bans", HTTP_GET, AUTH_SCOPE_READ, UNGUARDED},
        {"/device/thread/router_bans", HTTP_POST, AUTH_SCOPE_ADMIN, UNGUARDED},
        {"/device/topology", HTTP_POST, AUTH_SCOPE_ADMIN, UNGUARDED},
        {"/device/topology", HTTP_GET, AUTH_SCOPE_READ, UNGUARDED},
        {"/device/routing", HTTP_GET, AUTH_SCOPE_READ, UNGUARDED},
        {"/device/routing", HTTP_PUT, AUTH_SCOPE_ADMIN, UNGUARDED},
        {"/device/console", HTTP_GET, AUTH_SCOPE_READ, UNGUARDED},
        {"/device/console", HTTP_PUT, AUTH_SCOPE_ADMIN, UNGUARDED},
        {"/device/logging", HTTP_GET, AUTH_SCOPE_READ, UNGUARDED},
        {"/device/logging", HTTP_PUT, AUTH_SCOPE_ADMIN, UNGUARDED},
        {"/device/channels", HTTP_GET, AUTH_SCOPE_READ, UNGUARDED},
        {"/device/channels", HTTP_POST, AUTH_SCOPE_ADMIN, UNGUARDED},
        {"/device/pins", HTTP_GET, AUTH_SCOPE_READ, UNGUARDED},
        {"/device/radio/jumper", HTTP_PUT, AUTH_SCOPE_ADMIN, UNGUARDED},
        {"/device/channels/builtin-c6", HTTP_PUT, AUTH_SCOPE_ADMIN, UNGUARDED},
        {"/device/channels/builtin-c6", HTTP_DELETE, AUTH_SCOPE_ADMIN, UNGUARDED},
        {"/device/thread/router_bans/0011223344556677", HTTP_DELETE, AUTH_SCOPE_ADMIN, UNGUARDED},
        {"/metrics", HTTP_GET, AUTH_SCOPE_READ, UNGUARDED},
        {"/auth/state", HTTP_GET, AUTH_SCOPE_NONE, UNGUARDED},
        {"/auth/login", HTTP_POST, AUTH_SCOPE_NONE, UNGUARDED},
        {"/auth/logout", HTTP_POST, AUTH_SCOPE_NONE, UNGUARDED},
        {"/device/auth", HTTP_GET, AUTH_SCOPE_ADMIN, UNGUARDED},
        {"/device/auth", HTTP_PUT, AUTH_SCOPE_ADMIN, ACCESS},
        {"/device/auth/tokens", HTTP_POST, AUTH_SCOPE_ADMIN, ACCESS},
        {"/device/auth/tokens/0a1b2c3d", HTTP_DELETE, AUTH_SCOPE_ADMIN, ACCESS},
        {"/device/console/ws", HTTP_GET, AUTH_SCOPE_ADMIN, UNGUARDED},
        {"/device/logging/ws", HTTP_GET, AUTH_SCOPE_ADMIN, UNGUARDED},
    };

    for (size_t i = 0; i < COUNT(routes); i++) {
        expect(routes[i].scope, routes[i].method, routes[i].uri);
        TEST_ASSERT_EQUAL_MESSAGE(routes[i].guard == ACCESS, auth_changes_access(routes[i].uri, routes[i].method),
                                  routes[i].uri);
        TEST_ASSERT_EQUAL_MESSAGE(routes[i].guard == FIRMWARE, auth_writes_firmware(routes[i].uri, routes[i].method),
                                  routes[i].uri);
    }
}

/* ---- auth_scope_allows ---- */

static const auth_scope_t SCOPES[] = {AUTH_SCOPE_NONE, AUTH_SCOPE_READ, AUTH_SCOPE_THREAD, AUTH_SCOPE_ZIGBEE,
                                      AUTH_SCOPE_ADMIN
                                     };

TEST_CASE("On have ADMIN: allows every need", "[auth]")
{
    for (size_t i = 0; i < COUNT(SCOPES); i++) {
        TEST_ASSERT_TRUE_MESSAGE(auth_scope_allows(AUTH_SCOPE_ADMIN, SCOPES[i]), auth_scope_name(SCOPES[i]));
    }
}

TEST_CASE("On have THREAD, ZIGBEE or READ: allows only the same need and NONE", "[auth]")
{
    static const auth_scope_t have[] = {AUTH_SCOPE_THREAD, AUTH_SCOPE_ZIGBEE, AUTH_SCOPE_READ};

    for (size_t h = 0; h < COUNT(have); h++) {
        for (size_t i = 0; i < COUNT(SCOPES); i++) {
            const bool expected = SCOPES[i] == have[h] || SCOPES[i] == AUTH_SCOPE_NONE;

            TEST_ASSERT_EQUAL_MESSAGE(expected, auth_scope_allows(have[h], SCOPES[i]), auth_scope_name(have[h]));
        }
    }
}

/* ---- auth_scope_name, auth_scope_parse ---- */

TEST_CASE("On admin, thread, zigbee, read: round-trips", "[auth]")
{
    static const struct {
        const char *name;
        auth_scope_t scope;
    } cases[] = {{"admin", AUTH_SCOPE_ADMIN}, {"thread", AUTH_SCOPE_THREAD}, {"zigbee", AUTH_SCOPE_ZIGBEE},
        {"read", AUTH_SCOPE_READ}
    };

    for (size_t i = 0; i < COUNT(cases); i++) {
        auth_scope_t scope = AUTH_SCOPE_NONE;

        TEST_ASSERT_EQUAL(ESP_OK, auth_scope_parse(cases[i].name, &scope));
        TEST_ASSERT_EQUAL(cases[i].scope, scope);
        TEST_ASSERT_EQUAL_STRING(cases[i].name, auth_scope_name(scope));
    }
}

TEST_CASE("On an unknown or empty name: ESP_ERR_INVALID_ARG", "[auth]")
{
    static const char *const names[] = {"", "none", "unknown", "Admin", "admin ", "adm", "root"};
    auth_scope_t scope = AUTH_SCOPE_READ;

    for (size_t i = 0; i < COUNT(names); i++) {
        TEST_ASSERT_EQUAL_MESSAGE(ESP_ERR_INVALID_ARG, auth_scope_parse(names[i], &scope), names[i]);
    }
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, auth_scope_parse(NULL, &scope));
    TEST_ASSERT_EQUAL(AUTH_SCOPE_READ, scope);
}

void app_main(void)
{
    UNITY_BEGIN();
    unity_run_all_tests();
    int failures = (int)UNITY_END();
    exit(failures == 0 ? 0 : 1);
}

/* ---- auth_changes_access, auth_reply_is_private ---- */

TEST_CASE("On a write to /device/auth or below: changes the access; a read or another path does not", "[auth]")
{
    TEST_ASSERT_TRUE(auth_changes_access("/device/auth", HTTP_PUT));
    TEST_ASSERT_TRUE(auth_changes_access("/device/auth?x=1", HTTP_PUT));
    TEST_ASSERT_TRUE(auth_changes_access("/device/auth/tokens", HTTP_POST));
    TEST_ASSERT_TRUE(auth_changes_access("/device/auth/tokens/0a1b2c3d", HTTP_DELETE));
    TEST_ASSERT_FALSE(auth_changes_access("/device/auth", HTTP_GET));
    TEST_ASSERT_FALSE(auth_changes_access("/device/auth", HTTP_OPTIONS));
    TEST_ASSERT_FALSE(auth_changes_access("/device/authority", HTTP_PUT));
    TEST_ASSERT_FALSE(auth_changes_access("/device/network", HTTP_PUT));
    TEST_ASSERT_FALSE(auth_changes_access("/auth/login", HTTP_POST));
    TEST_ASSERT_FALSE(auth_changes_access(NULL, HTTP_PUT));
}

TEST_CASE("On a write of the board's or the radio's firmware: auth_writes_firmware; no read, and no other change", "[auth]")
{
    TEST_ASSERT_TRUE(auth_writes_firmware("/device/ota", HTTP_POST));
    TEST_ASSERT_TRUE(auth_writes_firmware("/device/ota/url", HTTP_POST));
    TEST_ASSERT_TRUE(auth_writes_firmware("/device/update?force=1", HTTP_POST));
    TEST_ASSERT_TRUE(auth_writes_firmware("/device/radio/firmware?from_url=x", HTTP_POST));
    TEST_ASSERT_TRUE(auth_writes_firmware("/device/radio/recover", HTTP_POST));
    TEST_ASSERT_FALSE(auth_writes_firmware("/device/update?check=true", HTTP_GET));
    TEST_ASSERT_FALSE(auth_writes_firmware("/device/ota", HTTP_OPTIONS));
    TEST_ASSERT_FALSE(auth_writes_firmware("/device/radio/jumper", HTTP_PUT));
    TEST_ASSERT_FALSE(auth_writes_firmware("/device/reboot", HTTP_POST));
    TEST_ASSERT_FALSE(auth_writes_firmware(NULL, HTTP_POST));
}

TEST_CASE("On any reply but the UI's files, redirects and OPTIONS: private", "[auth]")
{
    TEST_ASSERT_TRUE(auth_reply_is_private("/node/dataset/active", HTTP_GET));
    TEST_ASSERT_TRUE(auth_reply_is_private("/api/node", HTTP_GET));
    TEST_ASSERT_TRUE(auth_reply_is_private("/metrics", HTTP_GET));
    TEST_ASSERT_TRUE(auth_reply_is_private("/device/auth", HTTP_GET));
    TEST_ASSERT_TRUE(auth_reply_is_private("/auth/state", HTTP_GET));
    TEST_ASSERT_TRUE(auth_reply_is_private("/auth/login", HTTP_POST));
    TEST_ASSERT_TRUE(auth_reply_is_private("/no/such/route", HTTP_GET));
    TEST_ASSERT_TRUE(auth_reply_is_private(NULL, HTTP_GET));
    TEST_ASSERT_FALSE(auth_reply_is_private("/ui/", HTTP_GET));
    TEST_ASSERT_FALSE(auth_reply_is_private("/ui/assets/index.js", HTTP_GET));
    TEST_ASSERT_FALSE(auth_reply_is_private("/favicon.ico", HTTP_GET));
    TEST_ASSERT_FALSE(auth_reply_is_private("/", HTTP_GET));
    TEST_ASSERT_FALSE(auth_reply_is_private("/node", HTTP_OPTIONS));
}
