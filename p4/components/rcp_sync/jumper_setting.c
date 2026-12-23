// The maintenance jumper setting's decode (spec 5.12), kept pure so the host tests cover it.
#include "rcp_sync.h"

bool rcp_sync_jumper_setting_decode(bool found, uint8_t raw)
{
    return !found || raw != 0;
}
