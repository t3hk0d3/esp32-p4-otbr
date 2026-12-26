"""OpenThread options the P4's memory budget relies on."""

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
# The message pool (1024 buffers) comes from the platform, which takes it from PSRAM. ESP-IDF v6.1 turned this on by
# default and v6.1.1 does not: without it the buffers are part of the OpenThread instance, in internal RAM.
OPTION = "CONFIG_OPENTHREAD_PLATFORM_MSGPOOL_MANAGEMENT"


def enabled(path):
    return re.search(rf"^{OPTION}=y$", path.read_text(), re.MULTILINE) is not None


def test_message_pool_is_managed_by_the_platform_in_the_defaults():
    assert enabled(ROOT / "p4/sdkconfig.defaults")


def test_message_pool_is_managed_by_the_platform_in_the_generated_sdkconfig():
    generated = ROOT / "p4/sdkconfig"
    if not generated.exists():
        return  # not configured yet: the defaults test covers the source
    assert enabled(generated)
