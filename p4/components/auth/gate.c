/*
 * The board's side of the login: the clocks and the random generator for core.c, and the web server's requests.
 *
 * auth_gate() runs on the web server's task. WebSockets whose credential ended are taken from the table and closed on
 * that task too: only it closes and accepts sockets, so a number cannot get a new owner in between. Other tasks, and
 * the periodic look for expired sessions, go through the task "auth_tick": queueing work for the server sends through
 * lwIP and may block, which the esp_timer task and holders of the OpenThread lock must not (STYLEGUIDE, tasks and
 * locks).
 */
#include <inttypes.h>
#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include "board_cores.h"
#include "bootloader_random.h"
#include "esp_check.h"
#include "esp_log.h"
#include "esp_random.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/idf_additions.h"
#include "freertos/task.h"
#include "lwip/sockets.h"
#include "mbedtls/platform_util.h"
#include "timesync.h"
#include "auth_priv.h"

static const char *TAG = "auth";

#define TICK_STACK 3072
#define TICK_PRIORITY 3
#define TICK_MS (30 * 1000) // how long a WebSocket can outlive its expired session
#define RETRY_MS 500        // the server's queue was full
#define DISCARD_MAX 4096    // the largest unread body that is read before a refusal
#define DISCARD_MS 500      // and the longest that takes, however slowly it arrives

static bool s_ready;                         // written once, before the server starts
static _Atomic(httpd_handle_t) s_server;
static _Atomic(TaskHandle_t) s_server_task;  // known from the first request
static _Atomic(TaskHandle_t) s_tick;

/* ---- the board ---- */

static uint64_t mono_ms(void)
{
    return (uint64_t)esp_timer_get_time() / 1000;
}

static int64_t wall_s(void)
{
    return timesync_clock_valid() ? (int64_t)time(NULL) : -1;
}

static esp_err_t random_bytes(void *buf, size_t len)
{
    return auth_random_fill(buf, len, esp_fill_random);
}

esp_err_t auth_seed_random(void)
{
    uint8_t seed[AUTH_SEED_LEN];

    bootloader_random_enable();
    esp_fill_random(seed, sizeof(seed)); // it waits between its reads, for the noise to add up
    bootloader_random_disable();

    const esp_err_t err = auth_random_seed(seed);

    mbedtls_platform_zeroize(seed, sizeof(seed));
    return err;
}

esp_err_t auth_init(void)
{
    static const auth_ops_t ops = {
        .random = random_bytes,
        .mono_ms = mono_ms,
        .wall_s = wall_s,
        .load = auth_nvs_load,
        .save = auth_nvs_save,
        .erase = auth_nvs_erase,
    };

    const esp_err_t kdf_err = auth_pbkdf2_use(auth_pbkdf2_engine);

    if (kdf_err != ESP_OK) {
        ESP_LOGE(TAG, "the SHA engine's PBKDF2 fails its check (%s): password checks are right, but take about 1 s",
                 esp_err_to_name(kdf_err));
    }
    ESP_RETURN_ON_ERROR(auth_core_init(&ops), TAG, "only the public pages are served");
    s_ready = true;
    return ESP_OK;
}

/* ---- closing what ended ---- */

static void wake_tick(void)
{
    const TaskHandle_t tick = atomic_load(&s_tick);

    if (tick != NULL) {
        xTaskNotifyGive(tick);
    }
}

/* On the server's task. */
static void close_ended(void *arg)
{
    const httpd_handle_t server = atomic_load(&s_server);
    int fds[AUTH_CONNS_MAX]; // all there can be
    bool again = false;

    (void)arg;
    if (server == NULL) {
        return;
    }
    const size_t n = auth_take_ended_websockets(fds, AUTH_CONNS_MAX);

    for (size_t i = 0; i < n; i++) {
        const esp_err_t err = httpd_sess_trigger_close(server, fds[i]);

        if (err != ESP_OK && err != ESP_ERR_NOT_FOUND) {
            // The server's queue holds only a few closes. This socket is open until this task closes it, so its number
            // is still its own.
            auth_return_ended_websocket(fds[i]);
            again = true;
        }
    }
    if (again) {
        wake_tick();
    }
}

static void tick_task(void *arg)
{
    TickType_t wait = pdMS_TO_TICKS(TICK_MS);

    (void)arg;
    for (;;) {
        if (ulTaskNotifyTake(pdTRUE, wait) != 0) {
            vTaskDelay(pdMS_TO_TICKS(RETRY_MS)); // let a full queue drain
        }
        wait = httpd_queue_work(atomic_load(&s_server), close_ended, NULL) == ESP_OK ? pdMS_TO_TICKS(TICK_MS)
               : pdMS_TO_TICKS(RETRY_MS);
    }
}

void auth_bind_server(httpd_handle_t server)
{
    TaskHandle_t tick = NULL;

    atomic_store(&s_server, server);
    if (atomic_load(&s_tick) != NULL) {
        return;
    }
    // Its stack is in PSRAM: it sleeps almost always and never writes to flash.
    if (xTaskCreatePinnedToCoreWithCaps(tick_task, "auth_tick", TICK_STACK, NULL, TICK_PRIORITY, &tick, MGMT_CORE,
                                        MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT) != pdPASS) {
        ESP_LOGE(TAG, "cannot start auth_tick: a WebSocket stays open when its session expires");
        return;
    }
    atomic_store(&s_tick, tick);
}

void auth_close_ended(void)
{
    if (xTaskGetCurrentTaskHandle() == atomic_load(&s_server_task)) {
        close_ended(NULL);
    } else {
        wake_tick();
    }
}

/* ---- a request's headers ---- */

typedef struct {
    char *authorization, *cookie, *origin, *host; /* NULL: not sent */
} headers_t;

/* A header at its real length, in a heap buffer; `out` is NULL when it was not sent. */
static esp_err_t read_header(httpd_req_t *req, const char *name, char **out)
{
    const size_t size = httpd_req_get_hdr_value_len(req, name) + 1;
    char *value = malloc(size);

    *out = NULL;
    if (value == NULL) {
        return ESP_ERR_NO_MEM;
    }
    const esp_err_t err = httpd_req_get_hdr_value_str(req, name, value, size);

    if (err != ESP_OK) {
        free(value);
        return err == ESP_ERR_NOT_FOUND ? ESP_OK : err;
    }
    *out = value;
    return ESP_OK;
}

static void free_secret(char *text)
{
    if (text != NULL) {
        mbedtls_platform_zeroize(text, strlen(text));
        free(text);
    }
}

static void free_headers(headers_t *h)
{
    free_secret(h->authorization);
    free_secret(h->cookie);
    free(h->origin);
    free(h->host);
}

/* On an error there is nothing to free. */
static esp_err_t read_headers(httpd_req_t *req, headers_t *h)
{
    memset(h, 0, sizeof(*h));
    esp_err_t err = read_header(req, "Authorization", &h->authorization);

    if (err == ESP_OK) {
        err = read_header(req, "Cookie", &h->cookie);
    }
    if (err == ESP_OK) {
        err = read_header(req, "Origin", &h->origin);
    }
    if (err == ESP_OK) {
        err = read_header(req, "Host", &h->host);
    }
    if (err != ESP_OK) {
        free_headers(h);
    }
    return err;
}

esp_err_t auth_peer_ip(httpd_req_t *req, uint8_t ip[16])
{
    static const uint8_t V4_MAPPED[12] = {[10] = 0xff, [11] = 0xff};
    struct sockaddr_storage addr;
    socklen_t len = sizeof(addr);

    memset(ip, 0, 16);
    if (getpeername(httpd_req_to_sockfd(req), (struct sockaddr *)&addr, &len) != 0) {
        return ESP_FAIL;
    }
    if (addr.ss_family == AF_INET6) {
        memcpy(ip, &((const struct sockaddr_in6 *)&addr)->sin6_addr, 16);
        return ESP_OK;
    }
    if (addr.ss_family == AF_INET) {
        memcpy(ip, V4_MAPPED, sizeof(V4_MAPPED));
        memcpy(ip + sizeof(V4_MAPPED), &((const struct sockaddr_in *)&addr)->sin_addr, 4);
        return ESP_OK;
    }
    return ESP_ERR_NOT_SUPPORTED;
}

/* `h` must outlive the result. */
static auth_request_t describe(httpd_req_t *req, auth_conn_t conn, const headers_t *h)
{
    auth_request_t rq = {
        .uri = req->uri,
        .method = req->method,
        .conn = conn,
        .fd = httpd_req_to_sockfd(req),
        .authorization = h->authorization,
        .cookie = h->cookie,
        .origin = h->origin,
        .host = h->host,
    };

    auth_peer_ip(req, rq.ip); // without an address: all zero, throttled as one more client
    return rq;
}

/* ---- a request's body ---- */

bool auth_recv_body(httpd_req_t *req, char *buf, size_t len, uint32_t timeout_ms)
{
    const int fd = httpd_req_to_sockfd(req);
    const int64_t end_us = esp_timer_get_time() + (int64_t)timeout_ms * 1000;
    char scratch[128];
    size_t got = 0;

    while (got < len) {
        const int64_t wait_us = end_us - esp_timer_get_time();

        if (wait_us < 1000) { // lwIP counts milliseconds, and 0 would wait forever
            break;
        }
        const struct timeval wait = {.tv_sec = wait_us / 1000000, .tv_usec = wait_us % 1000000};

        if (setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &wait, sizeof(wait)) != 0) {
            break;
        }
        const size_t left = len - got;
        const int n = buf != NULL ? httpd_req_recv(req, buf + got, left)
                      : httpd_req_recv(req, scratch, left < sizeof(scratch) ? left : sizeof(scratch));

        if (n <= 0) {
            break;
        }
        got += (size_t)n;
    }
    if (buf == NULL) {
        mbedtls_platform_zeroize(scratch, sizeof(scratch)); // it can hold a password
    }
    return got == len;
}

/* Larger and chunked bodies (content_len 0) are left unread. */
void auth_discard_body(httpd_req_t *req)
{
    if (req->content_len <= DISCARD_MAX) {
        // What a handler has read already is not there to read: that ends it at once.
        auth_recv_body(req, NULL, req->content_len, DISCARD_MS);
    }
}

esp_err_t auth_check_origin(httpd_req_t *req)
{
    char *origin, *host = NULL;
    esp_err_t err = read_header(req, "Origin", &origin);

    if (err == ESP_OK) {
        err = read_header(req, "Host", &host);
    }
    if (err == ESP_OK && !auth_origin_matches(origin, host)) {
        err = ESP_ERR_NOT_ALLOWED;
    }
    free(origin);
    free(host);
    return err;
}

/* ---- the gate ---- */

/* Never with WWW-Authenticate: a browser would ask for a password itself, and keep it. */
static void send_refusal(httpd_req_t *req, const char *status, const char *code, const char *detail)
{
    char body[192];

    snprintf(body, sizeof(body), "{\"error\":\"%s\",\"detail\":\"%s\"}", code, detail);
    httpd_resp_set_status(req, status);
    httpd_resp_set_type(req, "application/json");
    httpd_resp_set_hdr(req, "Connection", "close");
    httpd_resp_send(req, body, HTTPD_RESP_USE_STRLEN);
}

static void refuse(httpd_req_t *req, const auth_decision_t *d)
{
    char text[64];
    char seconds[11];

    switch (d->verdict) {
    case AUTH_FORBIDDEN:
        snprintf(text, sizeof(text), "scope %s cannot %s", auth_scope_name(d->have), auth_scope_name(d->need));
        send_refusal(req, "403 Forbidden", "forbidden", text);
        break;
    case AUTH_BAD_ORIGIN:
        send_refusal(req, "403 Forbidden", "bad_origin", "the request comes from another site");
        break;
    case AUTH_BAD_HOST:
        send_refusal(req, "403 Forbidden", "bad_host",
                     "while the login is off, open the board by its IP address to change login, tokens or firmware");
        break;
    case AUTH_TOO_MANY:
        snprintf(text, sizeof(text), "try again in %" PRIu32 " s", d->retry_after_s);
        snprintf(seconds, sizeof(seconds), "%" PRIu32, d->retry_after_s);
        httpd_resp_set_hdr(req, "Retry-After", seconds);
        send_refusal(req, "429 Too Many Requests", "too_many_attempts", text);
        break;
    case AUTH_INTERNAL:
        send_refusal(req, "500 Internal Server Error", "internal", "the password could not be checked");
        break;
    default:
        send_refusal(req, "401 Unauthorized", "unauthorized", "log in or send a valid token");
        break;
    }
}

esp_err_t auth_gate(httpd_req_t *req, auth_conn_t conn)
{
    auth_decision_t decision = {.verdict = AUTH_UNAUTHORIZED};

    atomic_store(&s_server_task, xTaskGetCurrentTaskHandle());
    // Here, before every reply, so that no handler can forget it: after Log out the browser must hold none of them.
    if (auth_reply_is_private(req->uri, req->method)) {
        httpd_resp_set_hdr(req, "Cache-Control", "no-store");
    }
    if (s_ready) {
        headers_t headers;

        if (read_headers(req, &headers) != ESP_OK) {
            if (conn != AUTH_CONN_WEBSOCKET) {
                auth_discard_body(req);
            }
            send_refusal(req, "500 Internal Server Error", "internal", "cannot read the request's headers");
            return ESP_FAIL;
        }
        const auth_request_t rq = describe(req, conn, &headers);

        auth_decide(&rq, &decision);
        free_headers(&headers);
    } else if (auth_classify(req->uri, req->method) == AUTH_SCOPE_NONE) {
        decision.verdict = AUTH_ALLOW;
    }
    if (decision.verdict == AUTH_ALLOW) {
        return ESP_OK;
    }
    if (conn != AUTH_CONN_WEBSOCKET) { // a handshake has no body
        auth_discard_body(req);
    }
    refuse(req, &decision);
    return ESP_FAIL;
}

bool auth_request_scope(httpd_req_t *req, auth_scope_t *scope)
{
    headers_t headers;

    *scope = AUTH_SCOPE_NONE;
    if (!s_ready || read_headers(req, &headers) != ESP_OK) {
        return false;
    }
    const auth_request_t rq = describe(req, AUTH_CONN_REQUEST, &headers);
    const bool found = auth_identify(&rq, scope);

    free_headers(&headers);
    return found;
}

esp_err_t auth_request_session(httpd_req_t *req, char id[33])
{
    char *cookie;

    id[0] = '\0';
    ESP_RETURN_ON_ERROR(read_header(req, "Cookie", &cookie), TAG, "cannot read the cookie");
    const esp_err_t err = auth_find_session(cookie, id);

    free_secret(cookie);
    return err;
}
