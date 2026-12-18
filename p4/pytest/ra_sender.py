"""Send one Router Advertisement with a short-lived prefix (test_multicast_ra.py).

Usage: ra_sender.py DEST PREFIX, DEST ff02::1 or a link-local unicast address; sent on eth0 with hop limit 255.
Router lifetime 0 (not a default router); one PIO with the on-link and autonomous flags, valid and preferred 60 s.
The source is eth0's link-local address (receivers drop an RA from any other source), waited for until duplicate
address detection is over: in a fresh container it is still tentative and Linux would pick the global address.
"""

import ipaddress
import socket
import struct
import sys
import time

IFACE = "eth0"
TENTATIVE = 0x40  # IFA_F_TENTATIVE in /proc/net/if_inet6
LINK_LOCAL_WAIT_S = 10


def link_local(iface):
    """eth0's link-local address once it is no longer tentative."""
    deadline = time.monotonic() + LINK_LOCAL_WAIT_S
    while time.monotonic() < deadline:
        with open("/proc/net/if_inet6") as f:
            for line in f:
                addr, _index, _plen, _scope, flags, name = line.split()
                ip = ipaddress.IPv6Address(bytes.fromhex(addr))
                if (
                    name == iface
                    and ip.is_link_local
                    and not int(flags, 16) & TENTATIVE
                ):
                    return str(ip)
        time.sleep(0.2)
    sys.exit(f"no usable link-local address on {iface} within {LINK_LOCAL_WAIT_S} s")


dest, prefix = sys.argv[1], ipaddress.ip_network(sys.argv[2])
ra = struct.pack(
    "!BBHBBHII", 134, 0, 0, 0, 0, 0, 0, 0
)  # router lifetime 0: not a default router
pio = (
    struct.pack("!BBBBII4x", 3, 4, 64, 0xC0, 60, 60) + prefix.network_address.packed
)  # on-link + autonomous, 60 s
scope = socket.if_nametoindex(IFACE)
s = socket.socket(socket.AF_INET6, socket.SOCK_RAW, socket.IPPROTO_ICMPV6)
s.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_MULTICAST_HOPS, 255)
s.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_UNICAST_HOPS, 255)
s.bind((link_local(IFACE), 0, 0, scope))
s.sendto(ra + pio, (dest, 0, 0, scope))
print("sent RA", prefix, "to", dest)
