#pragma once

/* Patch 58: routing of the new web UI under /ui/ (Preact SPA, hashed assets under /ui/a/). Pure decision logic (host
 * tested): the handler asks it what to send and sends it. */

#include <stdbool.h>

#ifdef __cplusplus
extern "C" {
#endif

/** Longest routed path (query and fragment cut off) plus its terminating NUL, and the size of esp_br_web_route_t.file. */
#define ESP_BR_WEB_ROUTE_PATH_MAX 64

typedef enum {
    ESP_BR_WEB_ROUTE_FILE,      /**< send `file` with `content_type` and `cache_control` */
    ESP_BR_WEB_ROUTE_APP_INDEX, /**< send /ui/index.html (an app route, the client router resolves it) */
    ESP_BR_WEB_ROUTE_REDIRECT,  /**< 302 to `location` (the old page names and "/") */
    ESP_BR_WEB_ROUTE_NOT_FOUND, /**< 404 */
} esp_br_web_route_kind_t;

typedef struct {
    esp_br_web_route_kind_t kind;
    char file[ESP_BR_WEB_ROUTE_PATH_MAX]; /**< relative to the SPIFFS base path, e.g. /ui/a/3f9c2b1d.js; empty on NOT_FOUND */
    const char *content_type;             /**< NULL on NOT_FOUND */
    const char *cache_control;            /**< NULL on NOT_FOUND */
    const char *location;                 /**< a path, valid for the life of the program; NULL unless kind is REDIRECT */
} esp_br_web_route_t;

/**
 * Routes a request uri (query and fragment are ignored). `exists(file, ctx)` is asked for `file` and for `file` + ".gz"
 * (relative to the SPIFFS base path). A path outside /ui, longer than the buffer, or with a ".." segment is NOT_FOUND.
 * Only "/" and the old page names ("/index.html", "/ethernet.html", ...) outside /ui are REDIRECT to their page.
 */
void esp_br_web_route(const char *uri, bool (*exists)(const char *file, void *ctx), void *ctx, esp_br_web_route_t *out);

#ifdef __cplusplus
}
#endif
