"""Send one Router Advertisement with a short-lived prefix (test_multicast_ra.py).

Usage: ra_sender.py DEST PREFIX, DEST ff02::1 or a link-local unicast address; sent on eth0 with hop limit 255.
Router lifetime 0 (not a default router); one PIO with the on-link and autonomous flags, valid and preferred 60 s.
"""

import ipaddress
import socket
import struct
import sys

dest, prefix = sys.argv[1], ipaddress.ip_network(sys.argv[2])
ra = struct.pack(
    "!BBHBBHII", 134, 0, 0, 0, 0, 0, 0, 0
)  # router lifetime 0: not a default router
pio = (
    struct.pack("!BBBBII4x", 3, 4, 64, 0xC0, 60, 60) + prefix.network_address.packed
)  # on-link + autonomous, 60 s
s = socket.socket(socket.AF_INET6, socket.SOCK_RAW, socket.IPPROTO_ICMPV6)
s.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_MULTICAST_HOPS, 255)
s.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_UNICAST_HOPS, 255)
scope = socket.if_nametoindex("eth0")
s.sendto(ra + pio, (dest, 0, 0, scope))
print("sent RA", prefix, "to", dest)
