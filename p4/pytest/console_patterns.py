"""Console lines from which the on-board tests read a value of variable length.

The serial data arrives in pieces and pexpect matches as soon as a pattern fits, so each pattern ends with LINE_END: a
board address cut off after 192.168.1.1 must not be taken for the board's (192.168.1.117).
"""

import re

LINE_END = rb"(?=[\r\n\x1b])"  # \x1b: the colour reset of a log line, in a build with log colours

GOT_IP = re.compile(rb"eth: got ip (\d+\.\d+\.\d+\.\d+)" + LINE_END)
INSTALLED_RCP = re.compile(
    rb"builtin_rcp: installed RCP firmware ([^\s\x1b]+)" + LINE_END
)
BR_STATUS = re.compile(
    rb"br_status: mode=(\w+) installed=(\S*) known=(\d) compatible=(\d) dataset=(\d) channel=(\d+) pd=(-?\d+)"
    rb" prefix=(\S*) fault=([^\r\n\x1b]*)" + LINE_END
)
MODE_LOG = re.compile(rb"netcfg: mode (single|split)( \(trial\))?" + LINE_END)
OTA_RESULT = re.compile(rb"ota_url: (\w+)" + LINE_END)
OTA_STATE = re.compile(rb"ota_state: running=(\d) state=(\w+)" + LINE_END)
WEB_SLOT = re.compile(rb"cat: /web/slot.txt: (not found|[^\r\n\x1b]*)" + LINE_END)
