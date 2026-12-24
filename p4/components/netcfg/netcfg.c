// netcfg lifecycle: loads the config from NVS, brings up the interfaces, runs the confirm timer and serves the runtime API
// (spec 5.13). Decisions live in the pure files (trial.c, policy.c, config.c); this file is storage, timers and locks.
#include "netcfg.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "board_cores.h"
#include "esp_check.h"
#include "esp_log.h"
#include "esp_system.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "netcfg_glue.h"
#include "netcfg_priv.h"
#include "nvs.h"
#include "reboot_gate.h"

static const char *TAG = "netcfg";

#define NVS_NAMESPACE "otbr_net"
#define REBOOT_DELAY_MS 1000 /* lets the caller of a request get its reply before the reboot */
#define US_PER_MS 1000ULL
#define US_PER_S (1000ULL * US_PER_MS)
#define ROLES_TEXT_MAX 64 /* the six wire names with commas: 57 characters */
#define FORBIDDEN_BODY "{\"error\":\"forbidden\",\"detail\":\"this service is not available on this interface\"}"

static struct {
    SemaphoreHandle_t lock; /* guards trial and running; never held across network I/O */
    nvs_handle_t nvs;
    bool nvs_open;
    netcfg_trial_t trial;
    netcfg_config_t running;
    esp_timer_handle_t trial_timer;
    bool start_called;
    bool ready;         /* lock, storage and trial state exist: the API that needs only those works (net reset, PUT, confirm) */
    bool fallback;      /* the stored config could not be applied: the defaults run */
    char fallback_error[48];
} s;

/* ---- storage, clock and restart for the trial state machine ---- */

static esp_err_t nvs_read(void *ctx, const char *key, char *buf, size_t cap)
{
    size_t len = cap;

    if (!s.nvs_open) {
        return ESP_ERR_INVALID_STATE;
    }
    const esp_err_t err = nvs_get_str(s.nvs, key, buf, &len);

    return err == ESP_ERR_NVS_NOT_FOUND ? ESP_ERR_NOT_FOUND : err;
}

static esp_err_t nvs_write(void *ctx, const char *key, const char *text)
{
    ESP_RETURN_ON_FALSE(s.nvs_open, ESP_ERR_INVALID_STATE, TAG, "no storage");
    ESP_RETURN_ON_ERROR(nvs_set_str(s.nvs, key, text), TAG, "storing %s failed", key);
    return nvs_commit(s.nvs);
}

static esp_err_t nvs_read_u8(void *ctx, const char *key, uint8_t *value)
{
    if (!s.nvs_open) {
        return ESP_ERR_INVALID_STATE;
    }
    const esp_err_t err = nvs_get_u8(s.nvs, key, value);

    return err == ESP_ERR_NVS_NOT_FOUND ? ESP_ERR_NOT_FOUND : err;
}

static esp_err_t nvs_write_u8(void *ctx, const char *key, uint8_t value)
{
    ESP_RETURN_ON_FALSE(s.nvs_open, ESP_ERR_INVALID_STATE, TAG, "no storage");
    ESP_RETURN_ON_ERROR(nvs_set_u8(s.nvs, key, value), TAG, "storing %s failed", key);
    return nvs_commit(s.nvs);
}

static esp_err_t nvs_erase(void *ctx, const char *key)
{
    ESP_RETURN_ON_FALSE(s.nvs_open, ESP_ERR_INVALID_STATE, TAG, "no storage");
    const esp_err_t err = nvs_erase_key(s.nvs, key);

    if (err != ESP_OK && err != ESP_ERR_NVS_NOT_FOUND) {
        return err;
    }
    return nvs_commit(s.nvs);
}

static uint64_t clock_ms(void *ctx)
{
    return (uint64_t)esp_timer_get_time() / US_PER_MS;
}

// The trial expiry, a trial store and `net reset` reboot through the gate: a running update, radio push or ROM
// recovery is not cut off; the reboot follows once it ends.
static void request_restart(void *ctx)
{
    reboot_gate_restart(REBOOT_DELAY_MS);
}

static const netcfg_env_t s_env = {
    .read = nvs_read, .write = nvs_write, .read_u8 = nvs_read_u8, .write_u8 = nvs_write_u8,
    .erase = nvs_erase, .now_ms = clock_ms, .restart = request_restart,
};

/* ---- confirm timer ---- */

static void on_trial_timer(void *arg)
{
    xSemaphoreTake(s.lock, portMAX_DELAY);
    const bool expired = netcfg_trial_poll(&s.trial);

    xSemaphoreGive(s.lock);
    if (expired) {
        ESP_LOGW(TAG, "trial not confirmed in %d s: discarded, rebooting into the previous config", NETCFG_TRIAL_TIMEOUT_S);
    }
}

static esp_err_t start_trial_timer(void)
{
    const esp_timer_create_args_t args = {.callback = on_trial_timer, .name = "netcfg_trial"};

    ESP_RETURN_ON_ERROR(esp_timer_create(&args, &s.trial_timer), TAG, "creating the trial timer failed");
    return esp_timer_start_once(s.trial_timer, netcfg_trial_remaining_s(&s.trial) * US_PER_S);
}

/* ---- API ---- */

// Today's mode words, derived from the VLAN count.
static const char *mode_name(const netcfg_config_t *cfg)
{
    return cfg->count == 2 ? "split" : "single";
}

// One line per VLAN: `<name> vlan <tag|untagged> roles <comma list>`, roles in matrix order (the bit order).
static void log_vlans(const netcfg_config_t *cfg)
{
    for (size_t i = 0; i < cfg->count && i < NETCFG_VLANS_MAX; i++) {
        const netcfg_vlan_cfg_t *vlan = &cfg->vlans[i];
        char tag[sizeof("untagged")] = "untagged";
        char roles[ROLES_TEXT_MAX] = "";
        size_t len = 0;

        if (vlan->vlan != NETCFG_VLAN_UNTAGGED) {
            snprintf(tag, sizeof(tag), "%u", (unsigned)vlan->vlan);
        }
        for (netcfg_roles_t bit = 1; bit != 0 && bit <= NETCFG_ROLES_ALL; bit = (netcfg_roles_t)(bit << 1)) {
            const char *name = (vlan->roles & bit) ? netcfg_role_name(bit) : NULL;

            if (name && len < sizeof(roles)) {
                len += (size_t)snprintf(roles + len, sizeof(roles) - len, "%s%s", len ? "," : "", name);
            }
        }
        ESP_LOGI(TAG, "%s vlan %s roles %s", netcfg_vlan_name(cfg, i), tag, roles);
    }
}

static esp_err_t bring_up(esp_eth_handle_t eth)
{
    ESP_RETURN_ON_ERROR(netcfg_ifaces_create(eth, &s.running), TAG, "creating the interfaces failed");
    return netcfg_ifaces_start();
}

static bool running_is_defaults(void)
{
    netcfg_config_t defaults;

    netcfg_defaults(&defaults);
    defaults.trel = s.running.trel; // only the interfaces decide whether a fallback can help
    return netcfg_equal(&defaults, &s.running);
}

esp_err_t netcfg_start(esp_eth_handle_t eth)
{
    ESP_RETURN_ON_FALSE(xPortGetCoreID() == NET_CORE, ESP_ERR_INVALID_STATE, TAG, "must run on core %d", NET_CORE);
    ESP_RETURN_ON_FALSE(!s.start_called, ESP_ERR_INVALID_STATE, TAG, "already started");
    s.start_called = true;
    s.lock = xSemaphoreCreateMutex();
    ESP_RETURN_ON_FALSE(s.lock, ESP_ERR_NO_MEM, TAG, "no memory");
    s.nvs_open = nvs_open(NVS_NAMESPACE, NVS_READWRITE, &s.nvs) == ESP_OK;
    if (!s.nvs_open) {
        ESP_LOGE(TAG, "cannot open the %s storage: running the defaults, nothing can be saved", NVS_NAMESPACE);
    }
    netcfg_trial_boot(&s.trial, &s_env, &s.running);
    // From here on `net reset` and the other storage-only calls work, whatever happens to the interfaces below.
    s.ready = true;
    ESP_LOGI(TAG, "mode %s%s", mode_name(&s.running), s.trial.on_trial ? " (trial)" : "");
    log_vlans(&s.running);

    if (s.trial.on_trial) {
        // First, so that a trial whose interfaces cannot be brought up still reverts after the confirm time.
        const esp_err_t timer_err = start_trial_timer();

        if (timer_err != ESP_OK) {
            ESP_LOGE(TAG, "starting the trial timer failed (%s): reverting the trial", esp_err_to_name(timer_err));
            netcfg_trial_revert(&s.trial);
            return timer_err;
        }
        ESP_LOGW(TAG, "network trial: POST /device/network/confirm within %d s or the previous config returns", NETCFG_TRIAL_TIMEOUT_S);
    }
    // Before the first interface, so that no DNS server is set around it. On a trial the confirm timer already runs.
    ESP_RETURN_ON_ERROR(netcfg_dns_glue_init(), TAG, "DNS server callback failed");
    esp_err_t err = bring_up(eth);
    netcfg_apply_action_t action = netcfg_apply_decide(err == ESP_OK, s.trial.on_trial, running_is_defaults());

    if (action == NETCFG_APPLY_TRY_DEFAULTS) {
        ESP_LOGE(TAG, "the stored network config cannot be applied (%s): falling back to the defaults", esp_err_to_name(err));
        snprintf(s.fallback_error, sizeof(s.fallback_error), "%s", esp_err_to_name(err));
        netcfg_ifaces_destroy();
        const bool trel = s.running.trel; // the stored TREL choice survives an interface fallback

        netcfg_defaults(&s.running);
        s.running.trel = trel;
        s.fallback = true;
        log_vlans(&s.running);
        err = bring_up(eth);
        action = netcfg_apply_decide(err == ESP_OK, false, true);
    }
    if (action == NETCFG_APPLY_REVERT_TRIAL) {
        ESP_LOGE(TAG, "the network trial cannot be applied (%s): reverting to the previous config", esp_err_to_name(err));
        netcfg_ifaces_destroy();
        netcfg_trial_revert(&s.trial);
        return err;
    }
    if (action == NETCFG_APPLY_GIVE_UP) {
        ESP_LOGE(TAG, "no network interface could be brought up (%s): HTTP and console stay, `net reset` and a reboot are the way out",
                 esp_err_to_name(err));
        netcfg_ifaces_destroy();
        return err;
    }
    return ESP_OK;
}

// One VLAN (or none yet): nothing to separate.
static bool is_one_vlan(void)
{
    return netcfg_ifaces_vlan_count() < 2;
}

bool netcfg_request_allowed(httpd_req_t *req, netcfg_service_t svc)
{
    if (is_one_vlan()) { /* also before the interfaces exist */
        return true;
    }
    netcfg_roles_t roles = 0;

    if (netcfg_ifaces_request_roles(req, &roles) && netcfg_policy_allows(roles, svc)) {
        return true;
    }
    ESP_LOGW(TAG, "refused %s: not served on this interface", req->uri);
    httpd_resp_set_status(req, "403 Forbidden");
    httpd_resp_set_type(req, "application/json");
    httpd_resp_set_hdr(req, "Connection", "close");
    httpd_resp_send(req, FORBIDDEN_BODY, HTTPD_RESP_USE_STRLEN);
    return false;
}

#define SOCKET_LOCK_WAIT_MS 100 /* the interface lookup is short; a longer wait means a trial is being applied */

#define WHY_LOCK "the interface lookup did not get the lock"
#define WHY_MESH "on a mesh address"
#define WHY_UNKNOWN "its interface is unknown"
#define WHY_SERVICE "service not available on this interface"

// The verdict of netcfg_policy_conn_allowed for `what`. A refusal is logged, or with `why` set (not NULL) only its
// reason (a string literal) is put there.
static bool conn_verdict(const char *what, bool one_vlan, bool found, netcfg_roles_t roles, bool on_mesh,
                         netcfg_service_t svc, const char **why)
{
    if (netcfg_policy_conn_allowed(one_vlan, found, roles, on_mesh, svc)) {
        return true;
    }
    const char *reason = on_mesh ? WHY_MESH : !found ? WHY_UNKNOWN : WHY_SERVICE;

    if (why) {
        *why = reason;
    } else if (on_mesh) {
        ESP_LOGW(TAG, "refused %s " WHY_MESH, what);
    } else {
        ESP_LOGW(TAG, "refused %s: %s", what, reason);
    }
    return false;
}

// The interface lookup of netcfg_socket_allowed (socket_roles: by a socket's local address), netcfg_peer_allowed
// (peer_roles: by the route to a peer address) or netcfg_client_allowed (client_roles: that of a connected TCP client).
typedef bool (*roles_lookup_fn)(const void *what, netcfg_roles_t *roles, bool *on_mesh);

// The lookup under the netcfg lock (at most SOCKET_LOCK_WAIT_MS; refused when it cannot get it), then the verdict;
// `noun` names the refused thing in the log ("a connection", "a source"). With `why` (not NULL) nothing is logged: the
// refusal's reason goes there.
static bool lookup_allowed(roles_lookup_fn roles_of, const void *what, const char *noun, netcfg_service_t svc,
                           const char **why)
{
    netcfg_roles_t roles = 0;
    bool on_mesh = false;
    bool found;
    bool one_vlan;

    if (s.ready) {
        if (xSemaphoreTake(s.lock, pdMS_TO_TICKS(SOCKET_LOCK_WAIT_MS)) != pdTRUE) {
            if (why) {
                *why = WHY_LOCK;
            } else {
                ESP_LOGW(TAG, "refused %s: " WHY_LOCK " in %d ms", noun, SOCKET_LOCK_WAIT_MS);
            }
            return false;
        }
        one_vlan = is_one_vlan();
        found = roles_of(what, &roles, &on_mesh);
        xSemaphoreGive(s.lock);
    } else { /* netcfg not started: no lock, no second VLAN, only the mesh rule applies */
        one_vlan = true;
        found = roles_of(what, &roles, &on_mesh);
    }
    return conn_verdict(noun, one_vlan, found, roles, on_mesh, svc, why);
}

static bool socket_roles(const void *what, netcfg_roles_t *roles, bool *on_mesh)
{
    return netcfg_ifaces_socket_roles(*(const int *)what, roles, on_mesh);
}

static bool peer_roles(const void *what, netcfg_roles_t *roles, bool *on_mesh)
{
    return netcfg_ifaces_peer_roles(what, false, roles, on_mesh);
}

static bool client_roles(const void *what, netcfg_roles_t *roles, bool *on_mesh)
{
    return netcfg_ifaces_peer_roles(what, true, roles, on_mesh);
}

bool netcfg_socket_allowed(int fd, netcfg_service_t svc)
{
    return lookup_allowed(socket_roles, &fd, "a connection", svc, NULL);
}

bool netcfg_peer_allowed_as(const struct sockaddr *peer, netcfg_service_t svc, const char *noun)
{
    return lookup_allowed(peer_roles, peer, noun, svc, NULL);
}

bool netcfg_client_allowed(const struct sockaddr *client, netcfg_service_t svc)
{
    return lookup_allowed(client_roles, client, "a client", svc, NULL);
}

bool netcfg_peer_check(const struct sockaddr *peer, netcfg_service_t svc, const char **why)
{
    const char *reason = "";
    const bool allowed = lookup_allowed(peer_roles, peer, "a source", svc, &reason);

    if (why) {
        *why = allowed ? NULL : reason;
    }
    return allowed;
}

bool netcfg_peer_allowed(const struct sockaddr *peer, netcfg_service_t svc)
{
    return netcfg_peer_allowed_as(peer, svc, "a source");
}

esp_err_t netcfg_set_trial(const netcfg_config_t *cfg)
{
    ESP_RETURN_ON_FALSE(s.ready, ESP_ERR_INVALID_STATE, TAG, "not started");
    xSemaphoreTake(s.lock, portMAX_DELAY);
    const esp_err_t err = netcfg_trial_apply(&s_env, cfg, NULL);

    xSemaphoreGive(s.lock);
    return err;
}

esp_err_t netcfg_confirm(httpd_req_t *req)
{
    ESP_RETURN_ON_FALSE(s.ready, ESP_ERR_INVALID_STATE, TAG, "not started");
    netcfg_roles_t roles = 0;
    bool on_mesh = false;

    // The place is checked first, so a network without the admin role learns nothing about a trial.
    // A mesh address is never the place to confirm (as today, also with one VLAN, where it used to count as thread_bb).
    if (!netcfg_ifaces_socket_roles(httpd_req_to_sockfd(req), &roles, &on_mesh) || on_mesh || !netcfg_confirm_allowed(roles)) {
        return ESP_ERR_NOT_ALLOWED;
    }
    xSemaphoreTake(s.lock, portMAX_DELAY);
    const bool on_trial = s.trial.on_trial;

    xSemaphoreGive(s.lock);
    if (!on_trial) {
        return ESP_ERR_INVALID_STATE;
    }
    xSemaphoreTake(s.lock, portMAX_DELAY);
    const esp_err_t err = netcfg_trial_confirm(&s.trial);

    xSemaphoreGive(s.lock);
    if (err == ESP_OK) {
        esp_timer_stop(s.trial_timer);
        ESP_LOGI(TAG, "trial confirmed: now the active config");
    }
    return err;
}

esp_err_t netcfg_get_running(netcfg_config_t *out)
{
    ESP_RETURN_ON_FALSE(s.ready, ESP_ERR_INVALID_STATE, TAG, "not started");
    xSemaphoreTake(s.lock, portMAX_DELAY);
    *out = s.running;
    xSemaphoreGive(s.lock);
    return ESP_OK;
}

esp_err_t netcfg_set_trel(bool enabled)
{
    ESP_RETURN_ON_FALSE(s.ready, ESP_ERR_INVALID_STATE, TAG, "not started");
    xSemaphoreTake(s.lock, portMAX_DELAY);
    const esp_err_t err = netcfg_trial_set_trel(&s.trial, enabled);

    if (err == ESP_OK) {
        s.running.trel = enabled;
    }
    xSemaphoreGive(s.lock);
    if (err == ESP_OK) {
        ESP_LOGI(TAG, "TREL %s", enabled ? "on" : "off");
    }
    return err;
}

bool netcfg_trel_enabled(void)
{
    if (!s.ready) {
        return true;
    }
    xSemaphoreTake(s.lock, portMAX_DELAY);
    const bool enabled = s.running.trel;

    xSemaphoreGive(s.lock);
    return enabled;
}

esp_err_t netcfg_reset(void)
{
    ESP_RETURN_ON_FALSE(s.ready, ESP_ERR_INVALID_STATE, TAG, "not started");
    xSemaphoreTake(s.lock, portMAX_DELAY);
    const esp_err_t err = netcfg_trial_reset(&s_env);

    xSemaphoreGive(s.lock);
    return err;
}

/* ---- state JSON ---- */

static cJSON *interface_json(const netcfg_iface_state_t *iface)
{
    cJSON *obj = cJSON_CreateObject();
    cJSON *ipv6 = cJSON_CreateArray();

    if (!obj || !ipv6) {
        cJSON_Delete(obj);
        cJSON_Delete(ipv6);
        return NULL;
    }
    cJSON_AddStringToObject(obj, "name", iface->name);
    cJSON_AddNumberToObject(obj, "vlan", iface->vlan);
    cJSON *roles = netcfg_roles_to_cjson(iface->roles);

    if (!roles || !cJSON_AddItemToObject(obj, "roles", roles)) {
        cJSON_Delete(roles);
        cJSON_Delete(obj);
        cJSON_Delete(ipv6);
        return NULL;
    }
    cJSON_AddBoolToObject(obj, "link", iface->link);
    if (iface->ipv4[0]) {
        cJSON_AddStringToObject(obj, "ipv4", iface->ipv4);
    } else {
        cJSON_AddNullToObject(obj, "ipv4");
    }
    for (size_t i = 0; i < iface->ipv6_count; i++) {
        cJSON_AddItemToArray(ipv6, cJSON_CreateString(iface->ipv6[i]));
    }
    cJSON_AddItemToObject(obj, "ipv6", ipv6);
    return obj;
}

// The stored active config (what the next boot uses without a trial); the running one when no trial is on.
static void active_config(netcfg_config_t *out)
{
    char text[NETCFG_STORED_MAX];

    if (nvs_read(NULL, NETCFG_KEY_ACTIVE, text, sizeof(text)) != ESP_OK || netcfg_from_json(text, out, NULL) != ESP_OK) {
        netcfg_defaults(out);
    }
}

// Add `item` to `parent`; the item is freed when it cannot be added. False for a NULL item.
static bool attach(cJSON *parent, const char *name, cJSON *item)
{
    if (!item) {
        return false;
    }
    if (!cJSON_AddItemToObject(parent, name, item)) {
        cJSON_Delete(item);
        return false;
    }
    return true;
}

static cJSON *trial_json(const netcfg_config_t *cfg, uint32_t remaining_s)
{
    cJSON *item = netcfg_config_to_cjson(cfg);

    if (item && !cJSON_AddNumberToObject(item, "remaining_s", remaining_s)) {
        cJSON_Delete(item);
        return NULL;
    }
    return item;
}

esp_err_t netcfg_set_dhcp_hostname(const char *name)
{
    ESP_RETURN_ON_FALSE(name && strlen(name) <= NETCFG_DHCP_NAME_MAX, ESP_ERR_INVALID_ARG, TAG, "bad DHCP name");
    return netcfg_ifaces_set_dhcp_name(name);
}

size_t netcfg_vlan_count(void)
{
    return netcfg_ifaces_vlan_count();
}

bool netcfg_trial_pending(void)
{
    if (!s.ready) {
        return false;
    }
    xSemaphoreTake(s.lock, portMAX_DELAY);
    const bool pending = s.trial.on_trial;

    xSemaphoreGive(s.lock);
    return pending;
}

char *netcfg_state_json(void)
{
    netcfg_config_t running, active;
    netcfg_trial_t trial;
    netcfg_iface_state_t ifaces[NETCFG_MAX_IFACES];
    char dns_servers[NETCFG_DNS_SLOTS][NETCFG_IP6_TEXT_MAX] = {0};

    if (!s.ready) {
        return NULL;
    }
    xSemaphoreTake(s.lock, portMAX_DELAY);
    running = s.running;
    trial = s.trial;
    const bool fallback = s.fallback;
    char fallback_error[sizeof(s.fallback_error)];

    memcpy(fallback_error, s.fallback_error, sizeof(fallback_error));
    const uint32_t remaining = netcfg_trial_remaining_s(&s.trial);

    if (trial.on_trial) {
        active_config(&active);
    } else {
        active = running;
    }
    xSemaphoreGive(s.lock);
    const size_t count = netcfg_ifaces_state(ifaces);
    const esp_err_t dns_err = netcfg_dns_glue_servers(dns_servers);

    if (dns_err != ESP_OK) {
        ESP_LOGW(TAG, "reading the DNS servers failed: %s", esp_err_to_name(dns_err));
    }

    cJSON *root = cJSON_CreateObject();
    cJSON *list = cJSON_CreateArray();
    bool ok = root && list && cJSON_AddStringToObject(root, "mode", mode_name(&running)) &&
              attach(root, "active", netcfg_config_to_cjson(&active)) &&
              attach(root, "trial", trial.on_trial ? trial_json(&trial.trial, remaining) : cJSON_CreateNull()) &&
              attach(root, "dns_servers", netcfg_dns_servers_cjson(dns_servers)) &&
              cJSON_AddNumberToObject(root, "vlan_rx_dropped", netcfg_vlan_dropped()) && cJSON_AddBoolToObject(root, "fallback", fallback) &&
              (!fallback || cJSON_AddStringToObject(root, "error", fallback_error));

    const bool list_handed_over = ok; /* attach() takes the list, and frees it when it fails */

    if (ok) {
        ok = attach(root, "interfaces", list); /* root owns the list from here on, also for the items added below */
    }
    for (size_t i = 0; ok && i < count; i++) {
        cJSON *item = interface_json(&ifaces[i]);

        ok = item && cJSON_AddItemToArray(list, item);
        if (item && !ok) {
            cJSON_Delete(item);
        }
    }
    char *text = ok ? cJSON_PrintUnformatted(root) : NULL;

    cJSON_Delete(root);
    if (!list_handed_over) {
        cJSON_Delete(list);
    }
    return text;
}
