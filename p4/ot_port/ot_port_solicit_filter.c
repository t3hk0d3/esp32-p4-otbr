#include "ot_port_solicit_filter.h"

#include <stddef.h>
#include "freertos/FreeRTOS.h"

// The pair is read and written under the lock, so a call never takes one registration's filter with another's
// context. The filter itself is called outside the lock (it may log).
static portMUX_TYPE s_lock = portMUX_INITIALIZER_UNLOCKED;
static ot_port_address_solicit_filter_t s_filter;
static void *s_context;

void ot_port_set_address_solicit_filter(ot_port_address_solicit_filter_t filter, void *context)
{
    portENTER_CRITICAL(&s_lock);
    s_filter = filter;
    s_context = filter != NULL ? context : NULL;
    portEXIT_CRITICAL(&s_lock);
}

bool ot_port_address_solicit_refused(const uint8_t ext_address[8])
{
    portENTER_CRITICAL(&s_lock);
    ot_port_address_solicit_filter_t filter = s_filter;
    void *context = s_context;
    portEXIT_CRITICAL(&s_lock);

    return filter != NULL && filter(context, ext_address);
}
