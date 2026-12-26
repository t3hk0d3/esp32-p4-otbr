#include <string.h>
#include "http_parser.h"
#include "auth.h"

#define ANY_METHOD (-1)
#define ANY_WRITE (-2) // not GET, HEAD or OPTIONS
#define UPDATE_PATH "/device/update"
#define LOGIN_PATH "/auth"

typedef enum {
    EXACT,
    WITHIN, // the path itself, or followed by '/' and anything
} match_t;

/* What a web page could take the board over with while the login is off; see judge_source() in core.c. */
typedef enum {
    UNGUARDED,
    ACCESS,   // changes the login or the tokens
    FIRMWARE, // writes firmware, the board's or a radio's
} guard_t;

typedef struct {
    int method;
    const char *path;
    match_t match;
    auth_scope_t scope;
    guard_t guard;
} rule_t;

#define GET_EXACT(path, scope) {HTTP_GET, (path), EXACT, (scope), UNGUARDED}
#define THREAD_API(path, match) {ANY_METHOD, (path), (match), AUTH_SCOPE_THREAD, UNGUARDED}
#define GUARDED_WRITE(path, guard) {ANY_WRITE, (path), WITHIN, AUTH_SCOPE_ADMIN, (guard)}

/* First match wins; what no row matches needs ADMIN and is not guarded. Paths are compared as received, not decoded:
 * httpd picks the handler that way. The Thread REST dispatcher decodes afterwards, but it serves only what these rows
 * call THREAD. */
static const rule_t RULES[] = {
    // Named one by one below /api too: another API there must not open to Home Assistant's token.
    THREAD_API("/node", WITHIN),
    THREAD_API("/api/node", EXACT),
    THREAD_API("/api/actions", WITHIN),
    THREAD_API("/api/devices", WITHIN),
    THREAD_API("/api/diagnostics", WITHIN),
    THREAD_API("/.well-known/thread/br-rest", EXACT),
    {ANY_METHOD, "/zigbee", EXACT, AUTH_SCOPE_ZIGBEE, UNGUARDED},

    // ADMIN as without a row, but guarded.
    GUARDED_WRITE("/device/auth", ACCESS),
    GUARDED_WRITE("/device/ota", FIRMWARE),
    GUARDED_WRITE(UPDATE_PATH, FIRMWARE),
    GUARDED_WRITE("/device/radio/firmware", FIRMWARE),
    GUARDED_WRITE("/device/radio/recover", FIRMWARE),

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
    {HTTP_GET, "/ui", WITHIN, AUTH_SCOPE_NONE, UNGUARDED},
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
    {HTTP_POST, "/auth/login", EXACT, AUTH_SCOPE_NONE, UNGUARDED},
    {HTTP_POST, "/auth/logout", EXACT, AUTH_SCOPE_NONE, UNGUARDED},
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

static bool changes_something(int method)
{
    return method != HTTP_GET && method != HTTP_HEAD && method != HTTP_OPTIONS;
}

static bool method_matches(int rule, int method)
{
    return rule == ANY_METHOD || (rule == ANY_WRITE ? changes_something(method) : rule == method);
}

/* The first row for the path of `uri`, which ends at a '?' or '#'; NULL without one. */
static const rule_t *find_rule(const char *uri, int method)
{
    const size_t len = strcspn(uri, "?#");

    for (size_t i = 0; i < sizeof(RULES) / sizeof(RULES[0]); i++) {
        const rule_t *rule = &RULES[i];
        const size_t n = strlen(rule->path);

        if (method_matches(rule->method, method) && len >= n && memcmp(uri, rule->path, n) == 0 &&
                (len == n || (rule->match == WITHIN && uri[n] == '/'))) {
            return rule;
        }
    }
    return NULL;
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
    const rule_t *rule = find_rule(uri, method);
    const size_t len = strcspn(uri, "?#");

    if (rule == NULL || (strcmp(rule->path, UPDATE_PATH) == 0 && uri[len] != '\0' &&
                         !update_without_check(uri + len + 1))) {
        return AUTH_SCOPE_ADMIN;
    }
    return rule->scope;
}

/* Whether the uri's path is this one or under it. */
static bool path_is_in(const char *uri, const char *path)
{
    const size_t n = strlen(path);

    return strncmp(uri, path, n) == 0 && (uri[n] == '\0' || strchr("/?#", uri[n]) != NULL);
}

static bool is_guarded(const char *uri, int method, guard_t guard)
{
    const rule_t *rule = uri != NULL ? find_rule(uri, method) : NULL;

    return rule != NULL && rule->guard == guard;
}

bool auth_changes_access(const char *uri, int method)
{
    return is_guarded(uri, method, ACCESS);
}

bool auth_writes_firmware(const char *uri, int method)
{
    return is_guarded(uri, method, FIRMWARE);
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
