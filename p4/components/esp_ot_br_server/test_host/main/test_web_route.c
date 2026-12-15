#include <stdio.h>
#include <string.h>
#include "unity.h"
#include "unity_test_runner.h"
#include "esp_br_web_route.h"

#define ASSET_CACHE "public, max-age=31536000, immutable"

/* The fake SPIFFS image: names that exist, with their ".gz" suffix where the image stores them gzipped. */
static const char *const IMAGE[] = {
    "/ui/index.html.gz", "/ui/a/3f9c2b1d.js.gz", "/ui/a/3f9c2b1d.css", "/ui/a/font.woff2", "/ui/a/logo.svg",
    "/ui/a/pic.png",     "/ui/a/fav.ico",        "/ui/a/data.json",    "/ui/a/blob.bin", "/ui/a/page.html",
    "/ui/favicon.svg",   "/ui/a/notes.txt.gz",
};

static bool fake_exists(const char *file, void *ctx)
{
    int *calls = ctx;
    if (calls) {
        (*calls)++;
    }
    for (size_t i = 0; i < sizeof(IMAGE) / sizeof(IMAGE[0]); i++) {
        if (strcmp(file, IMAGE[i]) == 0) {
            return true;
        }
    }
    return false;
}

static esp_br_web_route_t route(const char *uri)
{
    esp_br_web_route_t r;
    memset(&r, 0x5a, sizeof(r));
    esp_br_web_route(uri, fake_exists, NULL, &r);
    return r;
}

static void assert_asset(const char *uri, const char *file, const char *type)
{
    esp_br_web_route_t r = route(uri);
    TEST_ASSERT_EQUAL(ESP_BR_WEB_ROUTE_FILE, r.kind);
    TEST_ASSERT_EQUAL_STRING(file, r.file);
    TEST_ASSERT_EQUAL_STRING(type, r.content_type);
    TEST_ASSERT_EQUAL_STRING(ASSET_CACHE, r.cache_control);
}

static void assert_app_index(const char *uri)
{
    esp_br_web_route_t r = route(uri);
    TEST_ASSERT_EQUAL(ESP_BR_WEB_ROUTE_APP_INDEX, r.kind);
    TEST_ASSERT_EQUAL_STRING("/ui/index.html", r.file);
    TEST_ASSERT_EQUAL_STRING("text/html", r.content_type);
    TEST_ASSERT_EQUAL_STRING("no-cache", r.cache_control);
}

static void assert_not_found(const char *uri)
{
    esp_br_web_route_t r = route(uri);
    TEST_ASSERT_EQUAL(ESP_BR_WEB_ROUTE_NOT_FOUND, r.kind);
    TEST_ASSERT_EQUAL_STRING("", r.file);
}

TEST_CASE("On /ui: kind APP_INDEX, file /ui/index.html, text/html, no-cache", "[web_route]")
{
    assert_app_index("/ui");
}

TEST_CASE("On /ui/: kind APP_INDEX, file /ui/index.html, text/html, no-cache", "[web_route]")
{
    assert_app_index("/ui/");
}

TEST_CASE("On a hashed asset that exists: kind FILE, file is the path, immutable cache", "[web_route]")
{
    assert_asset("/ui/a/3f9c2b1d.css", "/ui/a/3f9c2b1d.css", "text/css");
}

TEST_CASE("On a hashed asset of which only the .gz exists: kind FILE, file without .gz", "[web_route]")
{
    assert_asset("/ui/a/3f9c2b1d.js", "/ui/a/3f9c2b1d.js", "application/javascript");
}

TEST_CASE("On a hashed asset: content type comes from the extension", "[web_route]")
{
    assert_asset("/ui/a/page.html", "/ui/a/page.html", "text/html");
    assert_asset("/ui/a/3f9c2b1d.css", "/ui/a/3f9c2b1d.css", "text/css");
    assert_asset("/ui/a/3f9c2b1d.js", "/ui/a/3f9c2b1d.js", "application/javascript");
    assert_asset("/ui/a/font.woff2", "/ui/a/font.woff2", "font/woff2");
    assert_asset("/ui/a/logo.svg", "/ui/a/logo.svg", "image/svg+xml");
    assert_asset("/ui/a/pic.png", "/ui/a/pic.png", "image/png");
    assert_asset("/ui/a/fav.ico", "/ui/a/fav.ico", "image/x-icon");
    assert_asset("/ui/a/data.json", "/ui/a/data.json", "application/json");
    assert_asset("/ui/a/notes.txt", "/ui/a/notes.txt", "text/plain; charset=utf-8");
    assert_asset("/ui/a/blob.bin", "/ui/a/blob.bin", "application/octet-stream");
}

TEST_CASE("On a missing hashed asset: kind NOT_FOUND", "[web_route]")
{
    assert_not_found("/ui/a/deadbeef.js");
}

TEST_CASE("On a file under /ui outside /ui/a/ that exists: kind FILE, no-cache", "[web_route]")
{
    esp_br_web_route_t r = route("/ui/favicon.svg");
    TEST_ASSERT_EQUAL(ESP_BR_WEB_ROUTE_FILE, r.kind);
    TEST_ASSERT_EQUAL_STRING("/ui/favicon.svg", r.file);
    TEST_ASSERT_EQUAL_STRING("image/svg+xml", r.content_type);
    TEST_ASSERT_EQUAL_STRING("no-cache", r.cache_control);
}

TEST_CASE("On an app route: kind APP_INDEX, no-cache", "[web_route]")
{
    assert_app_index("/ui/board");
    assert_app_index("/ui/thread/routing");
    assert_app_index("/ui/thread/routing/");
}

TEST_CASE("On a missing path whose last segment has an extension: kind NOT_FOUND", "[web_route]")
{
    assert_not_found("/ui/missing.png");
}

TEST_CASE("On a query string or fragment: routes on the path only", "[web_route]")
{
    assert_app_index("/ui/board?x=1");
    assert_app_index("/ui?x=1");
    assert_app_index("/ui/board#top");
    assert_asset("/ui/a/3f9c2b1d.js?v=2", "/ui/a/3f9c2b1d.js", "application/javascript");
    assert_not_found("/ui/missing.png?board.x");
}

TEST_CASE("On a .. segment anywhere: kind NOT_FOUND", "[web_route]")
{
    assert_not_found("/ui/../index.html");
    assert_not_found("/ui/a/../../x");
    assert_not_found("/ui/board/..");
    assert_not_found("/ui/..");
}

TEST_CASE("On a path longer than ESP_BR_WEB_ROUTE_PATH_MAX: kind NOT_FOUND, file empty", "[web_route]")
{
    char uri[ESP_BR_WEB_ROUTE_PATH_MAX + 16] = "/ui/";
    memset(uri + 4, 'x', ESP_BR_WEB_ROUTE_PATH_MAX + 4);
    uri[4 + ESP_BR_WEB_ROUTE_PATH_MAX + 4] = '\0';
    assert_not_found(uri);
}

TEST_CASE("On a path of exactly the longest length that fits: is routed", "[web_route]")
{
    char uri[ESP_BR_WEB_ROUTE_PATH_MAX + 1] = "/ui/";
    memset(uri + 4, 'x', ESP_BR_WEB_ROUTE_PATH_MAX - 1 - 4);
    uri[ESP_BR_WEB_ROUTE_PATH_MAX - 1] = '\0';
    assert_app_index(uri);
}

TEST_CASE("On a long query behind a short path: routes on the path only", "[web_route]")
{
    char uri[ESP_BR_WEB_ROUTE_PATH_MAX * 3] = "/ui/board?";
    memset(uri + 10, 'q', sizeof(uri) - 11);
    uri[sizeof(uri) - 1] = '\0';
    assert_app_index(uri);
}

TEST_CASE("On a path that only starts with the letters ui: kind NOT_FOUND", "[web_route]")
{
    assert_not_found("/uix");
    assert_not_found("/ui-old.html");
    assert_not_found("");
}

TEST_CASE("On a missing asset: asks exists for the file and for the file with .gz", "[web_route]")
{
    int calls = 0;
    esp_br_web_route_t r;
    esp_br_web_route("/ui/a/deadbeef.js", fake_exists, &calls, &r);
    TEST_ASSERT_EQUAL(2, calls);
}

/* The redirect table of the switch-over plan, written out again so a change of the table must change a test. */
static const struct {
    const char *old_path;
    const char *target;
} EXPECTED_REDIRECTS[] = {
    {"/", "/ui/"},
    {"/index.html", "/ui/"},
    {"/diagnostics.html", "/ui/board"},
    {"/network.html", "/ui/thread/network"},
    {"/topology.html", "/ui/thread/topology"},
    {"/routing.html", "/ui/thread/routing"},
    {"/commission.html", "/ui/thread/tools"},
    {"/addresses.html", "/ui/thread/tools"},
    {"/tools.html", "/ui/thread/tools"},
    {"/console.html", "/ui/thread/console"},
    {"/radios.html", "/ui/radios"},
    {"/ethernet.html", "/ui/ethernet"},
    {"/usbip.html", "/ui/usbip"},
    {"/firmware.html", "/ui/firmware"},
    {"/logs.html", "/ui/logs"},
    {"/capture.html", "/ui/capture"},
    {"/about.html", "/ui/about"},
};
#define EXPECTED_COUNT (sizeof(EXPECTED_REDIRECTS) / sizeof(EXPECTED_REDIRECTS[0]))

static void assert_redirect(const char *uri, const char *location)
{
    esp_br_web_route_t r = route(uri);
    TEST_ASSERT_EQUAL_MESSAGE(ESP_BR_WEB_ROUTE_REDIRECT, r.kind, uri);
    TEST_ASSERT_NOT_NULL_MESSAGE(r.location, uri);
    TEST_ASSERT_EQUAL_STRING_MESSAGE(location, r.location, uri);
}

TEST_CASE("On \"/\": kind REDIRECT, location /ui/", "[web_route]")
{
    assert_redirect("/", "/ui/");
}

TEST_CASE("On each old name of the table: kind REDIRECT, location as in the table", "[web_route]")
{
    TEST_ASSERT_EQUAL(17, EXPECTED_COUNT);
    for (size_t i = 0; i < EXPECTED_COUNT; i++) {
        assert_redirect(EXPECTED_REDIRECTS[i].old_path, EXPECTED_REDIRECTS[i].target);
    }
}

TEST_CASE("On an old name with a query or a fragment: kind REDIRECT, the same location without the query",
          "[web_route]")
{
    for (size_t i = 0; i < EXPECTED_COUNT; i++) {
        char uri[ESP_BR_WEB_ROUTE_PATH_MAX * 2];
        snprintf(uri, sizeof(uri), "%s?x=1&y=/ui/board", EXPECTED_REDIRECTS[i].old_path);
        assert_redirect(uri, EXPECTED_REDIRECTS[i].target);
        snprintf(uri, sizeof(uri), "%s#top", EXPECTED_REDIRECTS[i].old_path);
        assert_redirect(uri, EXPECTED_REDIRECTS[i].target);
    }
    assert_redirect("/ethernet.html?x=1", "/ui/ethernet");
    assert_redirect("/?x=1", "/ui/");
}

TEST_CASE("On a redirect: the file is empty, no content type, no cache control", "[web_route]")
{
    esp_br_web_route_t r = route("/about.html");
    TEST_ASSERT_EQUAL_STRING("", r.file);
    TEST_ASSERT_NULL(r.content_type);
    TEST_ASSERT_NULL(r.cache_control);
}

TEST_CASE("On every target of the table: the result is not REDIRECT", "[web_route]")
{
    for (size_t i = 0; i < EXPECTED_COUNT; i++) {
        esp_br_web_route_t r = route(EXPECTED_REDIRECTS[i].target);
        TEST_ASSERT_NOT_EQUAL_MESSAGE(ESP_BR_WEB_ROUTE_REDIRECT, r.kind, EXPECTED_REDIRECTS[i].target);
        TEST_ASSERT_EQUAL_MESSAGE(ESP_BR_WEB_ROUTE_APP_INDEX, r.kind, EXPECTED_REDIRECTS[i].target);
    }
}

TEST_CASE("On a kind other than REDIRECT: location is NULL", "[web_route]")
{
    TEST_ASSERT_NULL(route("/ui/").location);
    TEST_ASSERT_NULL(route("/ui/a/3f9c2b1d.css").location);
    TEST_ASSERT_NULL(route("/ui/missing.png").location);
    TEST_ASSERT_NULL(route("/nope").location);
}

TEST_CASE("On a name that differs by case, a trailing slash, a doubled slash or an extra character: NOT_FOUND",
          "[web_route]")
{
    assert_not_found("/index.html/");
    assert_not_found("/INDEX.HTML");
    assert_not_found("/Index.html");
    assert_not_found("/index.htmlx");
    assert_not_found("/index.htm");
    assert_not_found("//index.html");
    assert_not_found("//");
    assert_not_found("/ /");
    assert_not_found("/ethernet.html/");
    assert_not_found("/Ethernet.html");
    assert_not_found("/ethernet.htmlx");
    assert_not_found("//ethernet.html");
    assert_not_found("ethernet.html");
    assert_not_found("/ethernet");
    assert_not_found("/about.html.gz");
    assert_not_found("/about.html%00");
}

TEST_CASE("On a file name of earlier releases that is no page of the UI: NOT_FOUND", "[web_route]")
{
    assert_not_found("/wifi_configuration.html");
    assert_not_found("/static/api.js");
    assert_not_found("/static/style.css");
}

TEST_CASE("On a path outside /ui that is no old name: NOT_FOUND", "[web_route]")
{
    assert_not_found("/favicon.ico");
    assert_not_found("/api/node");
    assert_not_found("/nope");
    assert_not_found("/ui.html");
}

static bool no_file_exists(const char *file, void *ctx)
{
    (void)file;
    (void)ctx;
    return false;
}

TEST_CASE("On no file in the image: / is still REDIRECT, /ui/ is APP_INDEX", "[web_route]")
{
    esp_br_web_route_t r;
    memset(&r, 0x5a, sizeof(r));
    esp_br_web_route("/", no_file_exists, NULL, &r);
    TEST_ASSERT_EQUAL(ESP_BR_WEB_ROUTE_REDIRECT, r.kind);
    TEST_ASSERT_EQUAL_STRING("/ui/", r.location);
    memset(&r, 0x5a, sizeof(r));
    esp_br_web_route("/ui/", no_file_exists, NULL, &r);
    TEST_ASSERT_EQUAL(ESP_BR_WEB_ROUTE_APP_INDEX, r.kind);
    TEST_ASSERT_EQUAL_STRING("/ui/index.html", r.file);
}

TEST_CASE("On a redirect: exists is not asked", "[web_route]")
{
    int calls = 0;
    esp_br_web_route_t r;
    esp_br_web_route("/index.html", fake_exists, &calls, &r);
    TEST_ASSERT_EQUAL(0, calls);
}
