// The address solicit filter (spec section 7): the patched Mle::ProcessAddressSolicit of the generated OpenThread
// component (tools/ot_radio_port.cmake) asks it before it grants a router ID, and leaves with OpenThread's default
// answer when the filter refuses. Nothing registered: upstream's path.
#pragma once

#include <stdbool.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

// true means refuse. Runs on the OpenThread task with the OpenThread lock held: it must not block.
typedef bool (*ot_port_address_solicit_filter_t)(void *context, const uint8_t ext_address[8]);

// Registers `filter` with `context`; NULL clears. The pair is swapped atomically with respect to a running call;
// callable from any task.
void ot_port_set_address_solicit_filter(ot_port_address_solicit_filter_t filter, void *context);

// Whether the registered filter refuses `ext_address`; false when no filter is registered. What the patch calls.
bool ot_port_address_solicit_refused(const uint8_t ext_address[8]);

#ifdef __cplusplus
}
#endif
