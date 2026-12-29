/* SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 * SPDX-License-Identifier: Apache-2.0 */
#include "host_platform.h"
#define ESP_OT_REST_API_VERSION "2.0.0"

/* Low heap: after `allocs_left` more allocations of cJSON and calloc() one fails, or with `heap_stays_low` every one
 * from there on. UINT_MAX: none fails. */
static unsigned allocs_left = UINT_MAX;
static bool heap_stays_low;
static bool alloc_failed;
static bool alloc_fails(void)
{
    if (allocs_left == UINT_MAX) {
        return false;
    }
    if (allocs_left) {
        allocs_left--;
        return false;
    }
    alloc_failed = true;
    if (!heap_stays_low) {
        allocs_left = UINT_MAX;
    }
    return true;
}
static void *test_malloc(size_t size)
{
    return alloc_fails() ? NULL : malloc(size);
}
static void *test_calloc(size_t count, size_t size)
{
    return alloc_fails() ? NULL : calloc(count, size);
}
#define calloc(count, size) test_calloc(count, size)
#include "rest_api.inc"
#include "rest_web.inc"

#undef assert
#define assert(expression)                                               \
    do {                                                                 \
        if (!(expression)) {                                             \
            printf("FAIL %s:%d: %s\n", __FILE__, __LINE__, #expression); \
            fflush(stdout);                                              \
            exit(1);                                                     \
        }                                                                \
    } while (0)

static void run_case(const char *name, void (*test)(void))
{
    printf("RUN  %s\n", name);
    fflush(stdout);
    test();
    printf("PASS %s\n", name);
    fflush(stdout);
}

static httpd_req_t request(httpd_method_t method, const char *uri, const char *body, const char *accept,
                           const char *type)
{
    httpd_req_t req = {
        .method = method, .uri = uri, .input = body ? body : "", .content_len = body ? strlen(body) : 0, .fragment = 3};
    req.headers = cJSON_CreateObject();
    if (accept) {
        cJSON_AddStringToObject(req.headers, "aCcEpT", accept);
    }
    if (type) {
        cJSON_AddStringToObject(req.headers, "content-type", type);
    }
    return req;
}
static cJSON *run_request(httpd_req_t *req, int status)
{
    esp_otbr_thread_rest_handler(req);
    assert(req->status && atoi(req->status) == status);
    cJSON *header = NULL;
    cJSON_ArrayForEach(header, req->sent_headers) {
        assert(strncasecmp(header->string, "Access-Control-", strlen("Access-Control-")));
    }
    return cJSON_Parse(req->body);
}
static void release(httpd_req_t *req, cJSON *json)
{
    cJSON_Delete(req->headers);
    cJSON_Delete(req->sent_headers);
    cJSON_Delete(json);
    free(req->body);
    free(req->status);
    free(req->type);
}
static void test_node(void)
{
    httpd_req_t req = request(HTTP_GET, "/node", NULL, NULL, NULL);
    cJSON *json = run_request(&req, 200);
    assert(!strcmp(rest_string(json, "state"), "disabled"));
    assert(rest_get(json, "leaderData") && !rest_get(json, "LeaderData"));
    assert(!strcmp(rest_string(json, "rloc16"), "0x0000"));
    assert(!strcmp(rest_string(json, "rlocAddress"), "::"));
    assert(rest_get(json, "routerCount")->valueint == 1);
    release(&req, json);
    req = request(HTTP_GET, "/node/coprocessor/version", NULL, NULL, NULL);
    json = run_request(&req, 200);
    assert(!strcmp(cJSON_GetStringValue(json), "test-rcp"));
    release(&req, json);
    req = request(HTTP_GET, "/.well-known/thread/br-rest", NULL, NULL, NULL);
    json = run_request(&req, 200);
    assert(!strcmp(rest_string(rest_get(json, "api"), "version"), ESP_OT_REST_API_VERSION));
    release(&req, json);
}
static void test_routing(void)
{
    httpd_req_t req = request(HTTP_OPTIONS, "/node/state", NULL, NULL, NULL);
    cJSON *json = run_request(&req, 200);
    assert(!strcmp(rest_string(req.sent_headers, "Allow"), "GET, PUT, OPTIONS"));
    release(&req, json);
    req = request(HTTP_PATCH, "/node/state", NULL, NULL, NULL);
    json = run_request(&req, 405);
    assert(rest_get(json, "status")->valueint == 405);
    release(&req, json);
    req = request(HTTP_GET, "/node/unknown", NULL, NULL, NULL);
    json = run_request(&req, 404);
    release(&req, json);
    req = request(HTTP_GET, "/node/%00", NULL, NULL, NULL);
    json = run_request(&req, 400);
    release(&req, json);
    req = request(HTTP_GET, "/api/actions?fields%5BupdateDeviceCollectionTask%5D=%GG", NULL, "*/*", NULL);
    json = run_request(&req, 400);
    release(&req, json);
    req = request(HTTP_POST, "/api/actions", NULL, NULL, "application/vnd.api+json");
    req.content_len = 16385;
    json = run_request(&req, 413);
    assert(!strcmp(rest_string(req.sent_headers, "Connection"), "close"));
    release(&req, json);
    req = request(HTTP_PUT, "/node/state", "\"enable\"", NULL, "application/json");
    req.content_len += 3;
    json = run_request(&req, 400);
    release(&req, json);
}
static void test_route_matrix(void)
{
    unsigned operations = 0;
    for (unsigned i = 0; i < sizeof(s_thread_rest_routes) / sizeof(s_thread_rest_routes[0]); i++) {
        const thread_rest_route_t *route = &s_thread_rest_routes[i];
        operations += __builtin_popcount(route->methods);
        char uri[128];
        snprintf(uri, sizeof(uri), "%s%s", route->path, route->item ? "item" : "");
        httpd_req_t req = request(HTTP_OPTIONS, uri, NULL, NULL, NULL);
        cJSON *json = run_request(&req, 200);
        assert(strstr(rest_string(req.sent_headers, "Allow"), "OPTIONS"));
        release(&req, json);
    }
    assert(operations == 42);
}

static void test_commissioner_and_energy(void)
{
    httpd_req_t req = request(HTTP_PUT, "/node/commissioner/state", "\"enable\"", NULL, "application/json");
    cJSON *json = run_request(&req, 200);
    release(&req, json);
    req = request(HTTP_POST, "/node/commissioner/joiner", "{\"pskd\":\"ABC123\",\"joinerId\":\"*\"}", NULL,
                  "application/json");
    json = run_request(&req, 200);
    release(&req, json);
    const char *body =
        "{\"data\":[{\"type\":\"addThreadDeviceTask\",\"attributes\":{\"pskd\":\"ABC123\",\"joinerId\":\"*\"}}]}";
    req = request(HTTP_POST, "/api/actions", body, NULL, THREAD_REST_JSON_API);
    json = run_request(&req, 200);
    assert(rest_get(rest_get(cJSON_GetArrayItem(rest_get(json, "data"), 0), "attributes"), "timeout")->valueint == 60);
    release(&req, json);
    rest_poll(esp_openthread_get_instance());
    thread_rest_item_t *action = s_rest_actions;
    assert(action->joiner_registered);
    rest_joiner_callback(OT_COMMISSIONER_JOINER_START, &action->joiner, NULL, NULL);
    assert(!strcmp(rest_string(action->attributes, "status"), "attempted"));
    rest_joiner_callback(OT_COMMISSIONER_JOINER_END, &action->joiner, NULL, NULL);
    rest_poll(esp_openthread_get_instance());
    assert(action->complete && !action->joiner_registered);
    rest_collection_delete(&s_rest_actions, NULL, esp_openthread_get_instance());
    body = "{\"data\":[{\"type\":\"getEnergyScanTask\",\"attributes\":{\"destination\":\"0x0000\",\"channelMask\":[11,"
           "12],\"count\":1,\"period\":100,\"scanDuration\":10,\"timeout\":60}}]}";
    req = request(HTTP_POST, "/api/actions", body, NULL, THREAD_REST_JSON_API);
    json = run_request(&req, 200);
    release(&req, json);
    rest_poll(esp_openthread_get_instance());
    action = s_rest_energy_action;
    assert(action);
    const uint8_t energy[] = {156, 166, 176, 186};
    rest_energy_callback((1u << 11) | (1u << 12), energy, 4, (void *)(uintptr_t)action->token);
    assert(action->complete && !s_rest_energy_action);
    cJSON *report = rest_get(s_rest_diagnostics->attributes, "report");
    assert(cJSON_GetArraySize(report) == 2);
    cJSON *rssi = rest_get(cJSON_GetArrayItem(report, 0), "maxRssi");
    assert(cJSON_GetArrayItem(rssi, 0)->valueint == -100);
    rest_collection_delete(&s_rest_actions, NULL, esp_openthread_get_instance());
    body = "{\"data\":[{\"type\":\"resetNetworkDiagCounterTask\",\"attributes\":{\"types\":[\"macCounters\"],"
           "\"timeout\":5}}]}";
    req = request(HTTP_POST, "/api/actions", body, NULL, THREAD_REST_JSON_API);
    json = run_request(&req, 200);
    release(&req, json);
    rest_poll(esp_openthread_get_instance());
    assert(s_rest_actions->complete);
    rest_collection_delete(&s_rest_actions, NULL, esp_openthread_get_instance());
}

static void test_dataset(void)
{
    cJSON *json = cJSON_Parse("{\"networkName\":\"mesh\",\"networkKey\":\"00112233445566778899aabbccddeeff\","
                              "\"channel\":15,\"activeTimestamp\":{\"seconds\":42}}");
    otOperationalDataset dataset = {0};
    assert(rest_parse_dataset(json, &dataset, false));
    assert(!strcmp(dataset.mNetworkName.m8, "mesh") && dataset.mChannel == 15 &&
           dataset.mActiveTimestamp.mSeconds == 42);
    cJSON_Delete(json);
    json = cJSON_Parse("{\"networkKey\":\"abc\"}");
    assert(!rest_parse_dataset(json, &dataset, false));
    cJSON_Delete(json);
    json = cJSON_Parse("{\"activeDataset\":{},\"delay\":30000}");
    assert(rest_parse_dataset(json, &dataset, true));
    cJSON_Delete(json);
    json = cJSON_Parse("{\"delay\":30000}");
    assert(!rest_parse_dataset(json, &dataset, true));
    cJSON_Delete(json);
    httpd_req_t req = request(HTTP_GET, "/node/dataset/active", NULL, NULL, NULL);
    json = run_request(&req, 200);
    assert(!strcmp(rest_string(json, "networkName"), "test-mesh"));
    release(&req, json);
    req = request(HTTP_GET, "/node/dataset/active", NULL, "text/plain", NULL);
    json = run_request(&req, 200);
    assert(!strcmp(req.body, "ABCD") && !strcmp(req.type, "text/plain"));
    release(&req, json);
    req = request(HTTP_PUT, "/node/dataset/active", "{}", NULL, "application/json");
    cJSON_AddStringToObject(req.headers, "If-None-Match", " * ");
    json = run_request(&req, 412);
    release(&req, json);
    mock_role = OT_DEVICE_ROLE_CHILD;
    req =
        request(HTTP_PUT, "/node/dataset/pending", "{\"activeDataset\":{},\"delay\":30000}", NULL, "application/json");
    json = run_request(&req, 201);
    release(&req, json);
    mock_pending_result = OT_ERROR_REJECTED;
    req =
        request(HTTP_PUT, "/node/dataset/pending", "{\"activeDataset\":{},\"delay\":30000}", NULL, "application/json");
    json = run_request(&req, 409);
    assert(!strcmp(rest_string(json, "detail"), "rejected by leader"));
    release(&req, json);
    mock_pending_result = OT_ERROR_RESPONSE_TIMEOUT;
    req =
        request(HTTP_PUT, "/node/dataset/pending", "{\"activeDataset\":{},\"delay\":30000}", NULL, "application/json");
    json = run_request(&req, 504);
    release(&req, json);
    mock_role = OT_DEVICE_ROLE_DISABLED;
}
#define GUARD_DATASET                                                                                     \
    "{\"networkName\":\"mesh\",\"networkKey\":\"00112233445566778899aabbccddeeff\",\"channel\":15," \
    "\"activeTimestamp\":{\"seconds\":42}}"
#define COMPLETE_JSON_DATASET                                                                         \
    "{\"networkName\":\"mesh\",\"networkKey\":\"00112233445566778899aabbccddeeff\",\"channel\":15,"  \
    "\"panId\":4660,\"extPanId\":\"1111111122222222\",\"meshLocalPrefix\":\"fd11:22::/64\","       \
    "\"activeTimestamp\":{\"seconds\":42}}"
/* Patch 14: PUT /node/dataset/active while Thread runs stops Thread, stores the dataset and starts Thread again. */
static const uint8_t s_new_tlvs[] = {0x01, 0x02, 0x03};
static void dataset_case(otDeviceRole role, bool changes)
{
    mock_role = role;
    mock_ot_writes = 0;
    mock_calls[0] = 0;
    mock_dataset_error = OT_ERROR_NONE;
    mock_set_active_error = OT_ERROR_NONE;
    mock_thread_enable_error = OT_ERROR_NONE;
    mock_clear_pending_error = OT_ERROR_NONE;
    memset(&mock_active_tlvs, 0, sizeof(mock_active_tlvs));
    mock_active_tlvs.mLength = 2;
    mock_active_tlvs.mTlvs[0] = 0xab;
    mock_active_tlvs.mTlvs[1] = 0xcd;
    memset(&mock_update_tlvs, 0, sizeof(mock_update_tlvs));
    memset(&mock_convert_tlvs, 0, sizeof(mock_convert_tlvs));
    otOperationalDatasetComponents *has = &mock_dataset.mComponents; /* what otDatasetParseTlvs reports: complete */
    has->mIsActiveTimestampPresent = has->mIsNetworkKeyPresent = has->mIsNetworkNamePresent = true;
    has->mIsExtendedPanIdPresent = has->mIsMeshLocalPrefixPresent = has->mIsPanIdPresent = has->mIsChannelPresent = true;
    if (changes) {
        mock_update_tlvs.mLength = sizeof(s_new_tlvs);
        memcpy(mock_update_tlvs.mTlvs, s_new_tlvs, sizeof(s_new_tlvs));
    }
}
static bool stored_is_new(void)
{
    return mock_active_tlvs.mLength == sizeof(s_new_tlvs) && !memcmp(mock_active_tlvs.mTlvs, s_new_tlvs, sizeof(s_new_tlvs));
}
static bool stored_is_old(void)
{
    return mock_active_tlvs.mLength == 2 && mock_active_tlvs.mTlvs[0] == 0xab && mock_active_tlvs.mTlvs[1] == 0xcd;
}
static void put_active(const char *body, const char *type, int status)
{
    httpd_req_t req = request(HTTP_PUT, "/node/dataset/active", body, NULL, type);
    cJSON *json = run_request(&req, status);
    release(&req, json);
}
static void test_dataset_active_while_running(void)
{
    /* Thread disabled, no dataset stored: stored, 201, Thread is not touched. */
    dataset_case(OT_DEVICE_ROLE_DISABLED, true);
    mock_dataset_error = OT_ERROR_NOT_FOUND;
    put_active("010203", "text/plain", 201);
    assert(!strcmp(mock_calls, "S") && stored_is_new());
    /* Thread disabled, dataset stored: the pending dataset of the old network is deleted, stored, 200, Thread is
     * not touched. */
    dataset_case(OT_DEVICE_ROLE_DISABLED, true);
    put_active("010203", "text/plain", 200);
    assert(!strcmp(mock_calls, "PS") && stored_is_new());
    /* Thread disabled, the same dataset again: stored, the pending dataset is kept. */
    dataset_case(OT_DEVICE_ROLE_DISABLED, false);
    put_active("abcd", "text/plain", 200);
    assert(!strcmp(mock_calls, "S") && stored_is_old());
    /* Thread attached (any role but disabled), different TLVs: stop, delete the old network's pending dataset,
     * store, start; 200 instead of 409. */
    static const otDeviceRole running[] = {OT_DEVICE_ROLE_DETACHED, OT_DEVICE_ROLE_CHILD, OT_DEVICE_ROLE_ROUTER,
                                           OT_DEVICE_ROLE_LEADER
                                          };
    for (unsigned i = 0; i < sizeof(running) / sizeof(running[0]); i++) {
        dataset_case(running[i], true);
        put_active("010203", "text/plain", 200);
        assert(!strcmp(mock_calls, "DPSE") && stored_is_new());
    }
    /* Thread attached, text/plain: the request's TLVs are stored as sent, not their merge with the old dataset (no
     * leftover TLVs of the old network, e.g. its Wake-up Channel) and not rebuilt from the parsed dataset (TLVs the
     * parser does not map are kept). */
    dataset_case(OT_DEVICE_ROLE_LEADER, true);
    mock_update_tlvs.mLength = 5; /* the merge would differ from the request */
    memset(mock_update_tlvs.mTlvs, 0x07, 5);
    mock_convert_tlvs.mLength = 4; /* and so would a rebuild */
    memset(mock_convert_tlvs.mTlvs, 0x09, 4);
    put_active("010203", "text/plain", 200);
    assert(!strcmp(mock_calls, "DPSE") && stored_is_new());
    /* Thread attached, JSON: the request's dataset converted to TLVs is stored, not the merge. */
    dataset_case(OT_DEVICE_ROLE_LEADER, true);
    mock_convert_tlvs.mLength = 4;
    memset(mock_convert_tlvs.mTlvs, 0x09, 4);
    put_active(COMPLETE_JSON_DATASET, "application/json", 200);
    assert(!strcmp(mock_calls, "DPSE") && mock_active_tlvs.mLength == 4 && mock_active_tlvs.mTlvs[3] == 0x09);
    /* Thread attached, the request's TLVs equal the stored ones: 200 without any OpenThread write. */
    dataset_case(OT_DEVICE_ROLE_LEADER, false);
    put_active("abcd", "text/plain", 200);
    assert(mock_ot_writes == 0 && !mock_calls[0] && mock_role == OT_DEVICE_ROLE_LEADER && stored_is_old());
    /* Thread attached, the merge equals the stored TLVs but the request does not (it omits a TLV the old dataset has):
     * the request is stored, not taken as a no-op. */
    dataset_case(OT_DEVICE_ROLE_LEADER, false); /* mock merge leaves the stored TLVs unchanged */
    put_active("010203", "text/plain", 200);
    assert(!strcmp(mock_calls, "DPSE") && stored_is_new());
    /* Thread attached, a partial request that would change nothing: still 409 (the completeness check comes first). */
    dataset_case(OT_DEVICE_ROLE_LEADER, false);
    mock_dataset.mComponents.mIsNetworkKeyPresent = false;
    put_active("abcd", "text/plain", 409);
    assert(mock_ot_writes == 0 && stored_is_old());
    /* Thread attached, the store fails: Thread is started again on the old dataset, 500. */
    dataset_case(OT_DEVICE_ROLE_LEADER, true);
    mock_set_active_error = OT_ERROR_FAILED;
    put_active("010203", "text/plain", 500);
    assert(!strcmp(mock_calls, "DPSE") && stored_is_old());
    /* Thread attached, deleting the pending dataset fails: nothing stored, Thread started again, 500. */
    dataset_case(OT_DEVICE_ROLE_LEADER, true);
    mock_clear_pending_error = OT_ERROR_FAILED;
    put_active("010203", "text/plain", 500);
    assert(!strcmp(mock_calls, "DPE") && stored_is_old());
    /* Thread attached, the restart fails: the new dataset stays stored, 500. */
    dataset_case(OT_DEVICE_ROLE_LEADER, true);
    mock_thread_enable_error = OT_ERROR_FAILED;
    put_active("010203", "text/plain", 500);
    assert(!strcmp(mock_calls, "DPSE") && stored_is_new());
    /* If-None-Match: * with a stored dataset while attached: 412, nothing written. */
    dataset_case(OT_DEVICE_ROLE_LEADER, true);
    httpd_req_t req = request(HTTP_PUT, "/node/dataset/active", "010203", NULL, "text/plain");
    cJSON_AddStringToObject(req.headers, "If-None-Match", "*");
    cJSON *json = run_request(&req, 412);
    release(&req, json);
    assert(mock_ot_writes == 0 && stored_is_old());
    /* A complete JSON body (create_active_dataset) while attached takes the same path. */
    dataset_case(OT_DEVICE_ROLE_ROUTER, true);
    mock_convert_tlvs = mock_update_tlvs; /* the request converted to TLVs */
    put_active(COMPLETE_JSON_DATASET, "application/json", 200);
    assert(!strcmp(mock_calls, "DPSE") && stored_is_new());
    /* A partial dataset while attached (here only the channel) would move this node alone: 409, nothing written. */
    dataset_case(OT_DEVICE_ROLE_ROUTER, true);
    put_active("{\"channel\":20}", "application/json", 409);
    assert(mock_ot_writes == 0 && stored_is_old());
    dataset_case(OT_DEVICE_ROLE_ROUTER, true);
    mock_dataset.mComponents.mIsNetworkKeyPresent = false;
    put_active("010203", "text/plain", 409);
    assert(mock_ot_writes == 0 && stored_is_old());
    /* Partial while Thread is disabled: stored as before (the caller starts Thread). */
    dataset_case(OT_DEVICE_ROLE_DISABLED, true);
    put_active("{\"channel\":20}", "application/json", 200);
    assert(!strcmp(mock_calls, "PS"));
    dataset_case(OT_DEVICE_ROLE_DISABLED, false);
    memset(&mock_dataset.mComponents, 0, sizeof(mock_dataset.mComponents));
    mock_dataset.mComponents.mIsNetworkNamePresent = true;
}
static void test_actions(void)
{
    httpd_req_t req = request(HTTP_GET, "/api/actions", NULL, NULL, NULL);
    cJSON *json = run_request(&req, 406);
    release(&req, json);
    req = request(HTTP_POST, "/api/actions", "{\"data\":[]}", NULL, "application/json");
    json = run_request(&req, 415);
    release(&req, json);
    req = request(HTTP_POST, "/api/actions", "{\"data\":[{\"type\":\"unknown\",\"attributes\":{}}]}", NULL,
                  THREAD_REST_JSON_API);
    json = run_request(&req, 422);
    release(&req, json);
    const char *body = "{\"data\":[{\"type\":\"updateDeviceCollectionTask\",\"attributes\":{\"maxAge\":1.5,"
                       "\"maxRetries\":3,\"deviceCount\":5,\"timeout\":5}}]}";
    req = request(HTTP_POST, "/api/actions", body, NULL, THREAD_REST_JSON_API);
    json = run_request(&req, 200);
    cJSON *item = cJSON_GetArrayItem(rest_get(json, "data"), 0);
    char id[37];
    strlcpy(id, rest_string(item, "id"), sizeof(id));
    assert(strlen(id) == 36);
    release(&req, json);
    rest_poll(esp_openthread_get_instance());
    assert(s_rest_mesh_action && s_rest_mesh_action->active);
    /* Patch 17: discovery sends through netdiag_mux with the peer filter (multicast: unfiltered in the mux anyway). */
    assert(mock_netdiag_sends == 1 && mock_netdiag_filtered_sends == 1);
    /* An answer without TLV 0 creates no device. */
    unsigned devices = rest_count(s_rest_devices);
    mock_deliver_diagnostic(s_rest_mesh_action->token);
    assert(rest_count(s_rest_devices) == devices);
    char uri[160];
    snprintf(uri, sizeof(uri), "/api/actions/%s?fields%%5BupdateDeviceCollectionTask%%5D=status", id);
    req = request(HTTP_GET, uri, NULL, THREAD_REST_JSON_API, NULL);
    json = run_request(&req, 200);
    item = rest_get(rest_get(json, "data"), "attributes");
    assert(rest_get(item, "status") && !rest_get(item, "maxAge"));
    release(&req, json);
    snprintf(uri, sizeof(uri), "/api/actions/%s", id);
    req = request(HTTP_DELETE, uri, NULL, NULL, NULL);
    json = run_request(&req, 204);
    release(&req, json);
    assert(!s_rest_mesh_action);
    body = "{\"data\":[{\"type\":\"getNetworkDiagnosticTask\",\"attributes\":{\"destination\":\"0x0000\",\"types\":["
           "\"children\"],\"timeout\":60}}]}";
    req = request(HTTP_POST, "/api/actions", body, NULL, THREAD_REST_JSON_API);
    json = run_request(&req, 200);
    release(&req, json);
    rest_poll(esp_openthread_get_instance());
    rest_poll(esp_openthread_get_instance());
    assert(s_rest_query_action);
    otMeshDiagChildEntry child = {.mRloc16 = 1, .mFrameErrorRate = 65535, .mSupportsErrRate = true};
    rest_children_callback(OT_ERROR_NONE, &child, (void *)(uintptr_t)s_rest_query_action->token);
    rest_poll(esp_openthread_get_instance());
    assert(s_rest_diagnostics && s_rest_actions->complete);
    cJSON *children = rest_get(s_rest_diagnostics->attributes, "children");
    assert(cJSON_GetArraySize(children) == 1);
    assert(rest_get(cJSON_GetArrayItem(children, 0), "frameErrorRate")->valuedouble == 1);
    rest_collection_delete(&s_rest_actions, NULL, esp_openthread_get_instance());
    body = "{\"data\":[{\"type\":\"getNetworkDiagnosticTask\",\"attributes\":{\"destination\":\"0x0000\",\"types\":["
           "\"extAddress\"],\"timeout\":60}}]}";
    req = request(HTTP_POST, "/api/actions", body, NULL, THREAD_REST_JSON_API);
    json = run_request(&req, 200);
    release(&req, json);
    rest_poll(esp_openthread_get_instance());
    assert(mock_netdiag_sends == 2 && mock_netdiag_filtered_sends == 2); /* patch 17 */
    uint32_t old_token = s_rest_actions->token;
    rest_collection_delete(&s_rest_actions, NULL, esp_openthread_get_instance());
    req = request(HTTP_POST, "/api/actions", body, NULL, THREAD_REST_JSON_API);
    json = run_request(&req, 200);
    release(&req, json);
    rest_poll(esp_openthread_get_instance());
    mock_deliver_diagnostic(old_token);
    assert(!s_rest_actions->complete);
    mock_deliver_diagnostic(0);
    assert(s_rest_actions->complete);
}
/* Patches 2 and 9: the mode guard of the Thread REST API. */
static cJSON *guard_request(httpd_req_t *req, httpd_method_t method, const char *uri, const char *body, int status,
                            const char *detail)
{
    *req = request(method, uri, body, NULL, body ? "application/json" : NULL);
    cJSON *json = run_request(req, status);
    if (detail) {
        assert(rest_get(json, "status")->valueint == status);
        assert(!strcmp(rest_string(json, "detail"), detail));
        assert(!strcmp(rest_string(json, "title"), status == 409 ? "Conflict" : "Service Unavailable"));
    }
    return json;
}
static void guard_enter_mode(br_core_mode_t mode, bool ready)
{
    mock_mode = mode;
    mock_ot_ready = ready;
    mock_ot_writes = 0;
}
static void guard_flip_to_sniffer(void)
{
    mock_ot_ready = false;
    mock_mode = BR_MODE_SNIFFER;
}
static void test_guard_sniffer(void)
{
    static const struct {
        httpd_method_t method;
        const char *uri;
        const char *body;
    } writes[] = {
        {HTTP_PUT, "/node/dataset/active", GUARD_DATASET},
        {HTTP_PUT, "/node/dataset/pending", "{\"activeDataset\":{},\"delay\":30000}"},
        {HTTP_PUT, "/node/state", "\"enable\""},
        {HTTP_PUT, "/node/commissioner/state", "\"enable\""},
        {HTTP_PUT, "/node/ba-epskc/state", "\"enable\""},
        {HTTP_POST, "/node/ba-epskc/key", ""},
        {HTTP_POST, "/api/actions", ""},
        {HTTP_DELETE, "/node", NULL},
    };
    guard_enter_mode(BR_MODE_SNIFFER, false);
    for (unsigned i = 0; i < sizeof(writes) / sizeof(writes[0]); i++) {
        httpd_req_t req;
        cJSON *json = guard_request(&req, writes[i].method, writes[i].uri, writes[i].body, 409, "sniffer active");
        release(&req, json);
    }
    assert(mock_ot_writes == 0);
    httpd_req_t req = request(HTTP_GET, "/node/state", NULL, NULL, NULL);
    cJSON *json = run_request(&req, 503); /* Thread REST reads are off in the sniffer (OpenThread switched off) */
    release(&req, json);
    req = request(HTTP_GET, "/.well-known/thread/br-rest", NULL, NULL, NULL);
    json = run_request(&req, 200);
    release(&req, json);
    guard_enter_mode(BR_MODE_BR_RUNNING, true);
}
static void test_guard_radio_fault(void)
{
    guard_enter_mode(BR_MODE_RADIO_FAULT, false);
    httpd_req_t req;
    cJSON *json = guard_request(&req, HTTP_PUT, "/node/dataset/active", GUARD_DATASET, 503, "radio not available");
    release(&req, json);
    json = guard_request(&req, HTTP_GET, "/node/state", NULL, 503, "radio not available");
    release(&req, json);
    assert(mock_ot_writes == 0);
    req = request(HTTP_GET, "/.well-known/thread/br-rest", NULL, NULL, NULL);
    json = run_request(&req, 200);
    release(&req, json);
    guard_enter_mode(BR_MODE_BR_RUNNING, true);
}
static void test_guard_no_radio(void)
{
    guard_enter_mode(BR_MODE_NO_RADIO, true); /* the REST flag may lag while OpenThread is torn down: still 503 */
    httpd_req_t req;
    cJSON *json = guard_request(&req, HTTP_PUT, "/node/dataset/active", GUARD_DATASET, 503, "no radio in OTBR mode");
    release(&req, json);
    json = guard_request(&req, HTTP_GET, "/node/state", NULL, 503, "no radio in OTBR mode");
    release(&req, json);
    assert(mock_ot_writes == 0);
    req = request(HTTP_GET, "/.well-known/thread/br-rest", NULL, NULL, NULL);
    json = run_request(&req, 200);
    release(&req, json);
    guard_enter_mode(BR_MODE_BR_RUNNING, true);
}
static void test_guard_br_running(void)
{
    guard_enter_mode(BR_MODE_BR_RUNNING, true);
    httpd_req_t req = request(HTTP_PUT, "/node/state", "\"enable\"", NULL, "application/json");
    cJSON *json = run_request(&req, 200);
    assert(mock_ot_writes > 0);
    release(&req, json);
    req = request(HTTP_PUT, "/node/state", "\"disable\"", NULL, "application/json");
    json = run_request(&req, 200);
    release(&req, json);
    req = request(HTTP_GET, "/node/state", NULL, NULL, NULL);
    json = run_request(&req, 200);
    release(&req, json);
}
static void test_guard_mode_change_while_waiting_for_the_lock(void)
{
    /* The sniffer starts after the pre-check and before the handler holds the OpenThread lock. */
    guard_enter_mode(BR_MODE_BR_RUNNING, true);
    mock_on_lock = guard_flip_to_sniffer;
    httpd_req_t req;
    cJSON *json = guard_request(&req, HTTP_PUT, "/node/dataset/active", GUARD_DATASET, 409, "sniffer active");
    release(&req, json);
    assert(mock_mode == BR_MODE_SNIFFER && mock_ot_writes == 0);
    guard_enter_mode(BR_MODE_BR_RUNNING, true);
}
static void test_guard_background_poll(void)
{
    /* The background poll starts queued actions only where Thread changes are allowed. */
    guard_enter_mode(BR_MODE_BR_RUNNING, true);
    httpd_req_t req = request(HTTP_PUT, "/node/commissioner/state", "\"enable\"", NULL, "application/json");
    cJSON *json = run_request(&req, 200);
    release(&req, json);
    const char *body =
        "{\"data\":[{\"type\":\"addThreadDeviceTask\",\"attributes\":{\"pskd\":\"ABC123\",\"joinerId\":\"*\"}}]}";
    req = request(HTTP_POST, "/api/actions", body, NULL, THREAD_REST_JSON_API);
    json = run_request(&req, 200);
    release(&req, json);
    thread_rest_item_t *action = s_rest_actions;
    guard_enter_mode(BR_MODE_SNIFFER, false);
    rest_poll_guarded();
    assert(!action->active && !action->joiner_registered && mock_ot_writes == 0);
    guard_enter_mode(BR_MODE_RADIO_FAULT, false);
    rest_poll_guarded();
    assert(!action->active && !action->joiner_registered && mock_ot_writes == 0);
    guard_enter_mode(BR_MODE_BR_RUNNING, true);
    rest_poll_guarded();
    assert(action->joiner_registered);
    rest_collection_delete(&s_rest_actions, NULL, esp_openthread_get_instance());
}
/* Patch 2: the worker never touches the OpenThread lock (it may be deleted during a radio push) while not ready. */
static void test_worker_does_not_touch_the_lock_when_not_ready(void)
{
    guard_enter_mode(BR_MODE_BR_RUNNING, false);
    unsigned before = mock_lock_acquires;
    rest_process_once();
    assert(mock_lock_acquires == before);
    guard_enter_mode(BR_MODE_RADIO_FAULT, false);
    rest_process_once();
    assert(mock_lock_acquires == before);
}
/* Forgets the worker and its data, as after a boot. */
static void rest_forget_worker(void)
{
    rest_collection_delete(&s_rest_devices, NULL, esp_openthread_get_instance());
    s_rest_task = NULL;
    s_rest_self_read = false;
}

static void own_data_not_read_yet(void)
{
    assert(!s_rest_devices);
}

/* 70b8bef and patch 11: the own data is read by the worker, once, under the lock, and only when OpenThread is ready. */
static void test_worker_reads_its_own_data_once_ready(void)
{
    rest_forget_worker();
    guard_enter_mode(BR_MODE_BR_RUNNING, false);
    unsigned before = mock_lock_acquires;
    assert(esp_br_thread_rest_init() == ESP_OK);
    rest_process_once();
    assert(mock_lock_acquires == before && !s_rest_devices);
    /* A capture starts while the worker waits for the lock: nothing is read. */
    guard_enter_mode(BR_MODE_BR_RUNNING, true);
    mock_on_lock = guard_flip_to_sniffer;
    rest_process_once();
    assert(mock_mode == BR_MODE_SNIFFER && !s_rest_devices && !s_rest_self_read);
    guard_enter_mode(BR_MODE_BR_RUNNING, true);
    before = mock_lock_acquires;
    mock_on_lock = own_data_not_read_yet;
    rest_process_once();
    assert(!mock_on_lock && mock_lock_acquires == before + 1 && mock_sessions_open == 0);
    assert(rest_count(s_rest_devices) == 1 && !strcmp(s_rest_devices->type, "threadBorderRouter"));
    /* Once: an item deleted through the API stays deleted. */
    rest_collection_delete(&s_rest_devices, NULL, esp_openthread_get_instance());
    rest_process_once();
    assert(rest_count(s_rest_devices) == 0);
}

/* Patch 11: whichever allocation of the first read fails, the next one has the board's own item, once; the sanitizers
 * find what a failed read leaves behind. */
static void own_data_survives_low_heap(bool stays_low)
{
    cJSON_Hooks hooks = {.malloc_fn = test_malloc, .free_fn = free};
    cJSON_InitHooks(&hooks);
    heap_stays_low = stays_low;
    unsigned without_item = 0;
    unsigned failures = 0;
    for (;; failures++) {
        rest_forget_worker();
        guard_enter_mode(BR_MODE_BR_RUNNING, true);
        alloc_failed = false;
        allocs_left = failures;
        rest_process_once();
        allocs_left = UINT_MAX;
        assert(s_rest_self_read == (rest_count(s_rest_devices) == 1));
        without_item += !s_rest_devices;
        rest_process_once();
        assert(s_rest_self_read && rest_count(s_rest_devices) == 1);
        httpd_req_t req = request(HTTP_GET, "/api/node", NULL, "application/json", NULL);
        release(&req, run_request(&req, 200));
        if (!alloc_failed) {
            break;
        }
    }
    assert(failures > 20 && without_item >= 2);
    cJSON_InitHooks(NULL);
}
static void test_own_data_survives_one_failed_allocation(void)
{
    own_data_survives_low_heap(false);
}
static void test_own_data_survives_low_heap(void)
{
    own_data_survives_low_heap(true);
}

/* Patch 9 creates the worker on the first request, which must not have to wait for the worker's first cycle. */
static void test_first_request_finds_the_own_device(void)
{
    rest_forget_worker();
    guard_enter_mode(BR_MODE_BR_RUNNING, true);
    httpd_req_t req = request(HTTP_GET, "/api/node", NULL, "application/json", NULL);
    cJSON *json = run_request(&req, 200);
    release(&req, json);
    req = request(HTTP_GET, "/api/devices", NULL, "application/json", NULL);
    json = run_request(&req, 200);
    assert(cJSON_GetArraySize(json) == 1);
    release(&req, json);
}

static void test_worker_polls_under_the_lock_when_ready(void)
{
    guard_enter_mode(BR_MODE_BR_RUNNING, true);
    unsigned before = mock_lock_acquires;
    rest_process_once();
    assert(mock_lock_acquires == before + 1);
    assert(mock_sessions_open == 0);
}
/* Patch 22: without a br_core session (a radio push is about to delete the lock) nothing touches OpenThread, and every
 * session opened is closed again. */
static void test_no_openthread_without_a_session(void)
{
    guard_enter_mode(BR_MODE_BR_RUNNING, true);
    mock_session_refused = true;
    unsigned before = mock_lock_acquires;
    rest_process_once();
    assert(mock_lock_acquires == before);
    httpd_req_t req = request(HTTP_GET, "/node/state", NULL, NULL, NULL);
    cJSON *json = run_request(&req, 503);
    release(&req, json);
    req = request(HTTP_PUT, "/node/state", "\"enable\"", NULL, "application/json");
    json = run_request(&req, 503);
    release(&req, json);
    assert(mock_lock_acquires == before && mock_ot_writes == 0);
    mock_session_refused = false;
    req = request(HTTP_GET, "/node/state", NULL, NULL, NULL);
    json = run_request(&req, 200);
    release(&req, json);
    assert(mock_sessions_open == 0);
}
/* Patch 22: a callback wait ends early once the REST flag is off (a radio push waits for the session), and still
 * returns what the callback gave while it is on. */
static void test_callback_wait_ends_when_not_ready(void)
{
    SemaphoreHandle_t semaphore = xSemaphoreCreateBinary();
    xSemaphoreTake(semaphore, 0);
    guard_enter_mode(BR_MODE_STARTING, false);
    assert(!ot_wait_callback(semaphore, 30000));
    guard_enter_mode(BR_MODE_BR_RUNNING, true);
    xSemaphoreGive(semaphore);
    assert(ot_wait_callback(semaphore, 30000));
}
/* Patch 12: a request the per-interface policy refuses never reaches the dispatcher; GET/HEAD read, the rest writes. */
static void test_netcfg_gate(void)
{
    const struct {
        httpd_method_t method;
        netcfg_service_t service;
    } rows[] = {{HTTP_GET, NETCFG_SVC_REST_READ}, {HTTP_HEAD, NETCFG_SVC_REST_READ}, {HTTP_PUT, NETCFG_SVC_REST_WRITE},
                {HTTP_POST, NETCFG_SVC_REST_WRITE}, {HTTP_DELETE, NETCFG_SVC_REST_WRITE}};
    for (unsigned i = 0; i < sizeof(rows) / sizeof(rows[0]); i++) {
        httpd_req_t req = request(rows[i].method, "/node/state", "", NULL, NULL);
        mock_netcfg_deny = true;
        assert(esp_otbr_thread_rest_handler(&req) == ESP_FAIL);
        assert(mock_netcfg_last_service == rows[i].service && req.status == NULL);
        cJSON_Delete(req.headers);
        mock_netcfg_deny = false;
    }
}
/* Patch 61: a request the login refuses never reaches the dispatcher, whatever its method; one that the interface policy
 * refuses is not asked for a login. */
static void test_auth_gate(void)
{
    const httpd_method_t methods[] = {HTTP_GET, HTTP_HEAD, HTTP_PUT, HTTP_POST, HTTP_DELETE};
    for (unsigned i = 0; i < sizeof(methods) / sizeof(methods[0]); i++) {
        httpd_req_t req = request(methods[i], "/node/state", "", NULL, NULL);
        mock_auth_calls = 0;
        mock_auth_deny = true;
        assert(esp_otbr_thread_rest_handler(&req) == ESP_FAIL);
        assert(mock_auth_calls == 1 && req.status == NULL);
        mock_netcfg_deny = true;
        assert(esp_otbr_thread_rest_handler(&req) == ESP_FAIL);
        assert(mock_auth_calls == 1 && req.status == NULL);
        cJSON_Delete(req.headers);
        mock_netcfg_deny = false;
        mock_auth_deny = false;
    }
}
/* Patch 61: the login forgets a socket while its number is still taken; the server leaves the closing to the hook. */
static void test_close_hook(void)
{
    int fd = dup(0);
    assert(fd >= 0);
    close_socket(NULL, fd);
    assert(mock_conn_closed_fd == fd && mock_conn_closed_was_open);
    assert(fcntl(fd, F_GETFD) == -1);
}

/* Patch 17: /topology collects an answer only when it has the Address16 TLV; others would land under "0xffee". */
static void deliver_with_tlvs(const otNetworkDiagTlv *tlvs, unsigned count)
{
    memcpy(mock_diag_tlvs, tlvs, count * sizeof(*tlvs));
    mock_diag_tlv_count = count;
    mock_deliver_diagnostic(0);
}
static void deliver_answers(void)
{
    otNetworkDiagTlv without_address16[] = {{.mType = OT_NETWORK_DIAGNOSTIC_TLV_MODE}};
    otNetworkDiagTlv with_address16[] = {{.mType = OT_NETWORK_DIAGNOSTIC_TLV_SHORT_ADDRESS, .mData.mAddr16 = 0x0400}};
    deliver_with_tlvs(without_address16, 1);
    deliver_with_tlvs(with_address16, 1);
}
static void deliver_only_without_address16(void)
{
    otNetworkDiagTlv without_address16[] = {{.mType = OT_NETWORK_DIAGNOSTIC_TLV_MODE}};
    deliver_with_tlvs(without_address16, 1);
}
/* Sends the set of `count` routers with rloc16 0x0400 * (i + 1); router `empty` (from 0) has no TLVs. */
static esp_err_t stream_routers(httpd_req_t *req, unsigned count, int empty)
{
    thread_diagnosticTlv_set_t *set = calloc(1, sizeof(*set));
    thread_diagnosticTlv_set_t *last = set;
    for (unsigned i = 0; i < count; i++) {
        last = last->next = calloc(1, sizeof(*set));
        if ((int)i != empty) {
            last->diagTlv_next = calloc(1, sizeof(*last->diagTlv_next));
            last->diagTlv_next->diagTlv = calloc(1, sizeof(otNetworkDiagTlv));
            last->diagTlv_next->diagTlv->mType = OT_NETWORK_DIAGNOSTIC_TLV_SHORT_ADDRESS;
            last->diagTlv_next->diagTlv->mData.mAddr16 = 0x0400 * (i + 1);
        }
    }
    esp_err_t err = stream_diagnostic_set(req, set);
    destroy_thread_diagnosticTlv_set(set);
    return err;
}

/* 76ff959: /topology and /diagnostics send one router at a time; the sanitizers find a leak on every way out. */
static void test_diagnostic_stream(void)
{
    mock_reset();
    httpd_req_t req = {0};
    assert(stream_routers(&req, 3, -1) == ESP_OK);
    assert(!strcmp(mock_chunks, "{\"Rloc16\":1024},{\"Rloc16\":2048},{\"Rloc16\":3072}"));
    assert(mock_chunk_count == 5);
    /* A router without TLVs leaves no entry and no separator, also when it is the first one. */
    mock_reset();
    assert(stream_routers(&req, 2, 0) == ESP_OK);
    assert(!strcmp(mock_chunks, "{\"Rloc16\":2048}"));
    mock_reset();
    assert(stream_routers(&req, 0, -1) == ESP_OK && !mock_chunk_count);
    /* The client is gone: the first failed send ends the stream with its error. */
    mock_reset();
    mock_chunks_until_failure = 2;
    assert(stream_routers(&req, 3, -1) == ESP_FAIL);
    assert(mock_chunk_count == 2);
}

static void test_topology_collector(void)
{
    mock_reset();
    s_diagnostic_semaphore = xSemaphoreCreateBinary();
    xSemaphoreGive(s_diagnostic_semaphore);
    /* An answer without TLV 1 is skipped: nothing under "0xffee", and it does not count towards the router count. */
    mock_on_delay = deliver_answers;
    thread_diagnosticTlv_set_t *set = handle_ot_resource_network_diagnostics_collect();
    assert(set->next && !set->next->next); /* the first node is the set's header */
    cJSON *router = diagnosticTlv_node_convert2_json(set->next);
    assert(cJSON_GetObjectItem(router, "Rloc16")->valueint == 0x0400);
    cJSON_Delete(router);
    assert(s_diag_response_count == 1);
    destroy_thread_diagnosticTlv_set(set);
    /* Patch 23: the collection releases its netdiag_mux listener, and a late answer is dropped without counting. */
    assert(mock_netdiag_releases == 1);
    otNetworkDiagTlv late[] = {{.mType = OT_NETWORK_DIAGNOSTIC_TLV_SHORT_ADDRESS, .mData.mAddr16 = 0x0800}};
    deliver_with_tlvs(late, 1);
    assert(s_diag_response_count == 1 && s_diagnosticTlv_set == NULL);
    /* Only such answers: no entry, and the collection is not ended early by them (it runs to the hard cap). */
    mock_reset();
    xSemaphoreGive(s_diagnostic_semaphore);
    mock_on_delay = deliver_only_without_address16;
    set = handle_ot_resource_network_diagnostics_collect();
    assert(!set->next);
    assert(s_diag_response_count == 0);
    assert(mock_ticks >= DIAG_MAX_TIMEOUT_MS);
    destroy_thread_diagnosticTlv_set(set);
}

int main(void)
{
    mock_reset();
    assert(esp_otbr_thread_rest_register(NULL) == ESP_OK && mock_registered == 28);
    run_case("node", test_node);
    run_case("route_matrix", test_route_matrix);
    run_case("routing", test_routing);
    run_case("dataset", test_dataset);
    run_case("dataset_active_while_running", test_dataset_active_while_running);
    run_case("actions", test_actions);
    run_case("commissioner_and_energy", test_commissioner_and_energy);
    run_case("guard_br_running", test_guard_br_running);
    run_case("guard_sniffer", test_guard_sniffer);
    run_case("guard_radio_fault", test_guard_radio_fault);
    run_case("guard_no_radio", test_guard_no_radio);
    run_case("guard_mode_change_while_waiting_for_the_lock", test_guard_mode_change_while_waiting_for_the_lock);
    run_case("guard_background_poll", test_guard_background_poll);
    run_case("worker_does_not_touch_the_lock_when_not_ready", test_worker_does_not_touch_the_lock_when_not_ready);
    run_case("worker_reads_its_own_data_once_ready", test_worker_reads_its_own_data_once_ready);
    run_case("own_data_survives_one_failed_allocation", test_own_data_survives_one_failed_allocation);
    run_case("own_data_survives_low_heap", test_own_data_survives_low_heap);
    run_case("first_request_finds_the_own_device", test_first_request_finds_the_own_device);
    run_case("worker_polls_under_the_lock_when_ready", test_worker_polls_under_the_lock_when_ready);
    run_case("no_openthread_without_a_session", test_no_openthread_without_a_session);
    run_case("callback_wait_ends_when_not_ready", test_callback_wait_ends_when_not_ready);
    run_case("netcfg_gate", test_netcfg_gate);
    run_case("auth_gate", test_auth_gate);
    run_case("close_hook", test_close_hook);
    run_case("diagnostic_stream", test_diagnostic_stream);
    run_case("topology_collector", test_topology_collector);
    rest_collection_delete(&s_rest_actions, NULL, esp_openthread_get_instance());
    rest_collection_delete(&s_rest_devices, NULL, esp_openthread_get_instance());
    rest_collection_delete(&s_rest_diagnostics, NULL, esp_openthread_get_instance());
    puts("ESP-native REST routes, datasets, collections, callbacks, and HTTP transport passed");
    return 0;
}
