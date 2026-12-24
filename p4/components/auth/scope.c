#include <string.h>
#include "http_parser.h"
#include "auth.h"

#define ANY_METHOD (-1)
#define UPDATE_PATH "/device/update"
#define ACCESS_PATH "/device/auth"
#define LOGIN_PATH "/auth"

typedef enum {
    EXACT,
    UNDER, // the path followed by '/' and anything
} match_t;

typedef struct {
    int method;
    const char *path;
    match_t match;
    auth_scope_t scope;
} rule_t;

#define GET_EXACT(path, scope) {HTTP_GET, (path), EXACT, (scope)}

/* First match wins; what no row matches needs ADMIN. Paths are compared as received, not decoded: httpd picks the
 * handler that way. The Thread REST dispatcher decodes afterwards, but it serves only what these rows call THREAD. */
static const rule_t RULES[] = {
    {ANY_METHOD, "/node", EXACT, AUTH_SCOPE_THREAD},
    {ANY_METHOD, "/node", UNDER, AUTH_SCOPE_THREAD},
    {ANY_METHOD, "/api", UNDER, AUTH_SCOPE_THREAD},
    {ANY_METHOD, "/.well-known/thread/br-rest", EXACT, AUTH_SCOPE_THREAD},
    {ANY_METHOD, "/zigbee", EXACT, AUTH_SCOPE_ZIGBEE},

    // Named one by one: a new GET route stays ADMIN until it gets a row.
    GET_EXACT("/metrics", AUTH_SCOPE_READ),
    GET_EXACT("/device/status", AUTH_SCOPE_READ),
    GET_EXACT("/device/diag", AUTH_SCOPE_READ),
    GET_EXACT("/device/network", AUTH_SCOPE_READ),
    GET_EXACT("/device/names", AUTH_SCOPE_READ),
    GET_EXACT("/device/time", AUTH_SCOPE_READ),
    GET_EXACT("/device/thread", AUTH_SCOPE_READ),
    GET_EXACT("/device/thread/router_bans", AUTH_SCOPE_READ),
    GET_EXACT("/device/topology", AUTH_SCOPE_READ),
    GET_EXACT("/device/routing", AUTH_SCOPE_READ),
    GET_EXACT("/device/console", AUTH_SCOPE_READ),
    GET_EXACT("/device/logging", AUTH_SCOPE_READ),
    GET_EXACT("/device/channels", AUTH_SCOPE_READ),
    GET_EXACT("/device/zigbee", AUTH_SCOPE_READ),
    GET_EXACT("/device/usbip", AUTH_SCOPE_READ),
    GET_EXACT("/device/usb", AUTH_SCOPE_READ),
    GET_EXACT("/device/pins", AUTH_SCOPE_READ),
    GET_EXACT(UPDATE_PATH, AUTH_SCOPE_READ), // but see update_without_check()

    // The web UI's files hold no board data.
    GET_EXACT("/ui", AUTH_SCOPE_NONE),
    {HTTP_GET, "/ui", UNDER, AUTH_SCOPE_NONE},
    GET_EXACT("/favicon.ico", AUTH_SCOPE_NONE),
    // "/" and the old page names: the redirect table of esp_br_web_route.c.
    GET_EXACT("/", AUTH_SCOPE_NONE),
    GET_EXACT("/index.html", AUTH_SCOPE_NONE),
    GET_EXACT("/diagnostics.html", AUTH_SCOPE_NONE),
    GET_EXACT("/network.html", AUTH_SCOPE_NONE),
    GET_EXACT("/topology.html", AUTH_SCOPE_NONE),
    GET_EXACT("/routing.html", AUTH_SCOPE_NONE),
    GET_EXACT("/commission.html", AUTH_SCOPE_NONE),
    GET_EXACT("/addresses.html", AUTH_SCOPE_NONE),
    GET_EXACT("/tools.html", AUTH_SCOPE_NONE),
    GET_EXACT("/console.html", AUTH_SCOPE_NONE),
    GET_EXACT("/radios.html", AUTH_SCOPE_NONE),
    GET_EXACT("/ethernet.html", AUTH_SCOPE_NONE),
    GET_EXACT("/usbip.html", AUTH_SCOPE_NONE),
    GET_EXACT("/firmware.html", AUTH_SCOPE_NONE),
    GET_EXACT("/logs.html", AUTH_SCOPE_NONE),
    GET_EXACT("/capture.html", AUTH_SCOPE_NONE),
    GET_EXACT("/about.html", AUTH_SCOPE_NONE),

    GET_EXACT("/auth/state", AUTH_SCOPE_NONE),
    {HTTP_POST, "/auth/login", EXACT, AUTH_SCOPE_NONE},
    {HTTP_POST, "/auth/logout", EXACT, AUTH_SCOPE_NONE},
};

static const struct {
    const char *name;
    auth_scope_t scope;
} TOKEN_SCOPES[] = {
    {"read", AUTH_SCOPE_READ},
    {"thread", AUTH_SCOPE_THREAD},
    {"zigbee", AUTH_SCOPE_ZIGBEE},
    {"admin", AUTH_SCOPE_ADMIN},
};

static bool rule_matches(const rule_t *rule, const char *path, size_t len, int method)
{
    const size_t n = strlen(rule->path);

    if ((rule->method != ANY_METHOD && rule->method != method) || len < n || memcmp(path, rule->path, n) != 0) {
        return false;
    }
    return rule->match == EXACT ? len == n : len > n && path[n] == '/';
}

/* Whether GET /device/update with this query surely starts no check: every `check` parameter is literally
 * "check=false". Stricter than the handler on purpose, so that no encoding of "true" (it percent-decodes the value)
 * gets through: '#' and '?' also separate here, so a parameter behind them counts although the handler never sees it. */
static bool update_without_check(const char *query)
{
    while (*query) {
        const size_t len = strcspn(query, "&#?");

        const bool is_check = len >= 5 && memcmp(query, "check", 5) == 0 && (len == 5 || query[5] == '=');

        if (is_check && !(len == 11 && memcmp(query, "check=false", 11) == 0)) {
            return false;
        }
        query += len;
        if (*query) {
            query++;
        }
    }
    return true;
}

auth_scope_t auth_classify(const char *uri, int method)
{
    if (uri == NULL) {
        return AUTH_SCOPE_ADMIN;
    }
    if (method == HTTP_OPTIONS) {
        return AUTH_SCOPE_NONE;
    }
    const size_t len = strcspn(uri, "?#");

    for (size_t i = 0; i < sizeof(RULES) / sizeof(RULES[0]); i++) {
        if (!rule_matches(&RULES[i], uri, len, method)) {
            continue;
        }
        if (len == strlen(UPDATE_PATH) && memcmp(uri, UPDATE_PATH, len) == 0 && uri[len] != '\0' &&
                !update_without_check(uri + len + 1)) {
            return AUTH_SCOPE_ADMIN;
        }
        return RULES[i].scope;
    }
    return AUTH_SCOPE_ADMIN;
}

/* Whether the uri's path is this one or under it. */
static bool path_is_in(const char *uri, const char *path)
{
    const size_t n = strlen(path);

    return strncmp(uri, path, n) == 0 && (uri[n] == '\0' || strchr("/?#", uri[n]) != NULL);
}

static bool changes_something(int method)
{
    return method != HTTP_GET && method != HTTP_HEAD && method != HTTP_OPTIONS;
}

bool auth_changes_access(const char *uri, int method)
{
    return uri != NULL && changes_something(method) && path_is_in(uri, ACCESS_PATH);
}

bool auth_writes_firmware(const char *uri, int method)
{
    static const char *const PATHS[] = {"/device/ota", UPDATE_PATH, "/device/radio/firmware", "/device/radio/recover"};

    if (uri == NULL || !changes_something(method)) {
        return false;
    }
    for (size_t i = 0; i < sizeof(PATHS) / sizeof(PATHS[0]); i++) {
        if (path_is_in(uri, PATHS[i])) {
            return true;
        }
    }
    return false;
}

bool auth_reply_is_private(const char *uri, int method)
{
    // What needs no scope is the UI's files, redirects to them, and the login's own routes.
    return auth_classify(uri, method) != AUTH_SCOPE_NONE || (method != HTTP_OPTIONS && path_is_in(uri, LOGIN_PATH));
}

bool auth_scope_allows(auth_scope_t have, auth_scope_t need)
{
    return need == AUTH_SCOPE_NONE || have == AUTH_SCOPE_ADMIN || have == need;
}

const char *auth_scope_name(auth_scope_t scope)
{
    if (scope == AUTH_SCOPE_NONE) {
        return "none";
    }
    for (size_t i = 0; i < sizeof(TOKEN_SCOPES) / sizeof(TOKEN_SCOPES[0]); i++) {
        if (TOKEN_SCOPES[i].scope == scope) {
            return TOKEN_SCOPES[i].name;
        }
    }
    return "unknown";
}

esp_err_t auth_scope_parse(const char *name, auth_scope_t *out)
{
    if (name == NULL || out == NULL) {
        return ESP_ERR_INVALID_ARG;
    }
    for (size_t i = 0; i < sizeof(TOKEN_SCOPES) / sizeof(TOKEN_SCOPES[0]); i++) {
        if (strcmp(name, TOKEN_SCOPES[i].name) == 0) {
            *out = TOKEN_SCOPES[i].scope;
            return ESP_OK;
        }
    }
    return ESP_ERR_INVALID_ARG;
}
