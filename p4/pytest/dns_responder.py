"""A DNS server for the tests: answers the A and AAAA queries for one name (test_vlan.py).

Usage: dns_responder.py LISTEN NAME ADDRESS | dns_responder.py LISTEN NAME --deny
Listens on UDP port 53 of LISTEN, an IPv4 or IPv6 address of eth0, and replies from it (a resolver drops a reply from
another address). A query for NAME gets ADDRESS, or an empty answer when it asks for the other address family; with
--deny, and for every other name, the reply is "no such name". Prints "ready" once it listens, then `query <type> <name>`
for each query it receives, whatever the name.
Standard library only: runs in a Docker `macvlan` container on the board's segment.
"""

import argparse
import errno
import ipaddress
import socket
import struct
import sys
import time

IFACE = "eth0"
PORT = 53
BIND_WAIT_S = (
    10  # a fresh IPv6 address cannot be bound until duplicate address detection is over
)
TYPE_NAMES = {1: "A", 28: "AAAA"}
TTL_S = 60
FLAGS_ANSWER = 0x8580  # response, authoritative, recursion desired and available
NO_SUCH_NAME = 3


def question(packet):
    """(name, type, end offset) of the only question of a query; queries carry no compressed names."""
    labels, offset = [], 12
    while packet[offset]:
        end = offset + 1 + packet[offset]
        labels.append(packet[offset + 1 : end].decode(errors="replace"))
        offset = end
    return (
        ".".join(labels),
        struct.unpack(">H", packet[offset + 1 : offset + 3])[0],
        offset + 5,
    )


def reply(packet, end, known, records):
    """The reply to `packet`, whose question ends at `end`: `records` for a known name, or "no such name"."""
    flags = FLAGS_ANSWER | (0 if known else NO_SUCH_NAME)
    header = packet[:2] + struct.pack(">HHHHH", flags, 1, len(records), 0, 0)
    answers = b"".join(
        struct.pack(">HHHIH", 0xC00C, rtype, 1, TTL_S, len(data)) + data
        for rtype, data in records
    )
    return header + packet[12:end] + answers


def listen(address):
    """A UDP socket bound to `address`, once the address is usable."""
    if address.version == 4:
        family, target = socket.AF_INET, (str(address), PORT)
    else:
        zone = socket.if_nametoindex(IFACE) if address.is_link_local else 0
        family, target = socket.AF_INET6, (str(address), PORT, 0, zone)
    sock = socket.socket(family, socket.SOCK_DGRAM)
    deadline = time.monotonic() + BIND_WAIT_S
    while True:
        try:
            sock.bind(target)
            return sock
        except OSError as error:
            if error.errno != errno.EADDRNOTAVAIL or time.monotonic() > deadline:
                sys.exit(f"cannot listen on {address}: {error}")
            time.sleep(0.2)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("listen", type=ipaddress.ip_address)
    parser.add_argument("name")
    parser.add_argument("address", type=ipaddress.ip_address, nargs="?")
    parser.add_argument("--deny", action="store_true")
    args = parser.parse_args()
    if args.deny == (args.address is not None):
        parser.error("give either ADDRESS or --deny")
    sock = listen(args.listen)
    print("ready", flush=True)
    while True:
        packet, source = sock.recvfrom(1500)
        try:
            name, qtype, end = question(packet)
        except (IndexError, struct.error):
            continue
        print("query", TYPE_NAMES.get(qtype, qtype), name, flush=True)
        known = not args.deny and name.lower() == args.name.lower()
        wanted = known and qtype == (1 if args.address.version == 4 else 28)
        records = [(qtype, args.address.packed)] if wanted else []
        sock.sendto(reply(packet, end, known, records), source)


if __name__ == "__main__":
    main()
