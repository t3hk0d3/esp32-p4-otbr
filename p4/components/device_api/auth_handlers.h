#pragma once

// Handlers of /auth/ and /device/auth (spec docs/superpowers/specs/2026-12-03-auth-design.md, API). Registered by
// device_api.c behind gated_handler, which has checked the network and the login already. Bodies are in auth_json.c.

#include "esp_err.h"
#include "esp_http_server.h"

#ifdef __cplusplus
extern "C" {
#endif

esp_err_t device_api_auth_state_handler(httpd_req_t *req);        /* GET /auth/state */
esp_err_t device_api_auth_login_handler(httpd_req_t *req);        /* POST /auth/login */
esp_err_t device_api_auth_logout_handler(httpd_req_t *req);       /* POST /auth/logout */
esp_err_t device_api_auth_get_handler(httpd_req_t *req);          /* GET /device/auth */
esp_err_t device_api_auth_put_handler(httpd_req_t *req);          /* PUT /device/auth */
esp_err_t device_api_auth_token_post_handler(httpd_req_t *req);   /* POST /device/auth/tokens */
esp_err_t device_api_auth_token_delete_handler(httpd_req_t *req); /* DELETE /device/auth/tokens/{id} */

#ifdef __cplusplus
}
#endif
