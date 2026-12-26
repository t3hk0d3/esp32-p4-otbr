// Host stand-in for the few names of espressif/mdns that trel_gate.c needs.
#pragma once

typedef struct mdns_browse_s mdns_browse_t;
typedef struct mdns_result_s mdns_result_t;
typedef void (*mdns_browse_notify_t)(mdns_result_t *result);
