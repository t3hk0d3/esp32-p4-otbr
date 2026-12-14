#include <stdbool.h>
#include <stddef.h>
#include <string.h>
#include "esp_br_web_route.h"

#define UI_PREFIX "/ui"
#define ASSET_PREFIX "/ui/a/"
#define INDEX_FILE "/ui/index.html"
#define CACHE_NONE "no-cache"
#define CACHE_ASSET "public, max-age=31536000, immutable"

static const struct {
    const char *ext;
    const char *type;
} CONTENT_TYPES[] = {
    {".html", "text/html"},
    {".css", "text/css"},
    {".js", "application/javascript"},
    {".woff2", "font/woff2"},
    {".svg", "image/svg+xml"},
    {".png", "image/png"},
    {".ico", "image/x-icon"},
    {".json", "application/json"},
    {".txt", "text/plain; charset=utf-8"},
};

/* The old page addresses and where they go. One row per line, plain string literals: tools/tests reads this table. */
static const struct {
    const char *old_path;
    const char *target;
} REDIRECTS[] = {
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

static const char *content_type_of(const char *path)
{
    size_t len = strlen(path);
    for (size_t i = 0; i < sizeof(CONTENT_TYPES) / sizeof(CONTENT_TYPES[0]); i++) {
        size_t ext_len = strlen(CONTENT_TYPES[i].ext);
        if (len >= ext_len && strcmp(path + len - ext_len, CONTENT_TYPES[i].ext) == 0) {
            return CONTENT_TYPES[i].type;
        }
    }
    return "application/octet-stream";
}

static void not_found(esp_br_web_route_t *out)
{
    out->kind = ESP_BR_WEB_ROUTE_NOT_FOUND;
    out->file[0] = '\0';
    out->content_type = NULL;
    out->cache_control = NULL;
    out->location = NULL;
}

static void app_index(esp_br_web_route_t *out)
{
    out->kind = ESP_BR_WEB_ROUTE_APP_INDEX;
    strcpy(out->file, INDEX_FILE);
    out->content_type = "text/html";
    out->cache_control = CACHE_NONE;
}

/* A ".." segment: ".." between slashes or at either end. */
static bool has_dotdot_segment(const char *path)
{
    for (const char *p = path; *p; p++) {
        if ((p == path || p[-1] == '/') && p[0] == '.' && p[1] == '.' && (p[2] == '/' || p[2] == '\0')) {
            return true;
        }
    }
    return false;
}

static bool file_or_gz_exists(const char *file, bool (*exists)(const char *file, void *ctx), void *ctx)
{
    char gz[ESP_BR_WEB_ROUTE_PATH_MAX + sizeof(".gz")];
    if (exists(file, ctx)) {
        return true;
    }
    strcpy(gz, file);
    strcat(gz, ".gz");
    return exists(gz, ctx);
}

void esp_br_web_route(const char *uri, bool (*exists)(const char *file, void *ctx), void *ctx, esp_br_web_route_t *out)
{
    not_found(out);

    size_t len = strcspn(uri, "?#");
    if (len >= ESP_BR_WEB_ROUTE_PATH_MAX) {
        return;
    }
    char path[ESP_BR_WEB_ROUTE_PATH_MAX];
    memcpy(path, uri, len);
    path[len] = '\0';

    for (size_t i = 0; i < sizeof(REDIRECTS) / sizeof(REDIRECTS[0]); i++) {
        if (strcmp(path, REDIRECTS[i].old_path) == 0) {
            out->kind = ESP_BR_WEB_ROUTE_REDIRECT;
            out->location = REDIRECTS[i].target;
            return;
        }
    }

    bool is_ui = strcmp(path, UI_PREFIX) == 0 || strncmp(path, UI_PREFIX "/", sizeof(UI_PREFIX)) == 0;
    if (!is_ui || has_dotdot_segment(path)) {
        return;
    }
    if (strcmp(path, UI_PREFIX) == 0 || strcmp(path, UI_PREFIX "/") == 0) {
        app_index(out);
        return;
    }

    bool is_asset = strncmp(path, ASSET_PREFIX, strlen(ASSET_PREFIX)) == 0;
    if (file_or_gz_exists(path, exists, ctx)) {
        out->kind = ESP_BR_WEB_ROUTE_FILE;
        strcpy(out->file, path);
        out->content_type = content_type_of(path);
        out->cache_control = is_asset ? CACHE_ASSET : CACHE_NONE;
        return;
    }
    if (is_asset) {
        return;
    }
    /* An app route has no extension in its last segment; a missing file with one is a 404, not the app. */
    const char *last = strrchr(path, '/') + 1;
    if (strchr(last, '.') == NULL) {
        app_index(out);
    }
}
