"""Generated Thread captures for the web UI's packet capture tests.

Usage: python3 tools/thread_capture.py OUT_DIR

Writes thread.pcap and crash.pcap, and their entries in captures.json. Every key, address and name is made up; no
frame comes from a radio. Needs the Python package `cryptography`.

thread.pcap holds two halves. The first one teaches a decoder every device's long address (MLE advertisements, and a
Child ID Response in two pieces). In the second one the devices talk and never announce themselves again.
crash.pcap holds a packet with 130 nested IPv6 option headers between two pings: Wiregasm 2.1.0 runs out of its stack.
"""

import hashlib
import hmac
import ipaddress
import struct

from pcap_tap import Capture, out_dir_argument

KEY = bytes.fromhex("00112233445566778899aabbccddeeff")
OTHER_KEY = b"\x55" * 16
CHANNEL = 26
PAN_ID = 0x1234
EXT_PAN_ID = bytes.fromhex("1111111122222222")
NAME = "capture-test"
MESH_LOCAL = bytes.fromhex("fd11223344550000")
OMR = bytes.fromhex(
    "fd99888877770001"
)  # the routable prefix, context 1 of the network data
HTML_HOST = b"<img src=x onerror=alert(1)>"

DATA, ACK, COMMAND = 1, 2, 3
SECURED, ACK_REQUEST, SAME_PAN = 0x08, 0x20, 0x40
SHORT, LONG = 2, 3
BROADCAST = 0xFFFF
MLE_PORT, TMF_PORT, COAP_PORT, DNS_PORT, SRP_PORT = 19788, 61631, 5683, 53, 53535
UDP, ICMP6, DEST_OPTIONS = 17, 58, 60
ADVERTISEMENT, DATA_RESPONSE, CHILD_ID_RESPONSE = 4, 8, 12
ENC_MIC_32 = 5


class Device:
    """A Thread device: its addresses, frame counters and how strong the sniffer hears it."""

    def __init__(self, ext, short, rssi):
        self.ext = bytes.fromhex(ext)
        self.short = short
        self.rssi = rssi
        self.frame_counter = 100
        self.mle_counter = 1000
        self.sequence = 0

    @property
    def link_local(self):
        return (
            bytes.fromhex("fe80000000000000") + bytes([self.ext[0] ^ 2]) + self.ext[1:]
        )

    @property
    def rloc(self):
        return (
            MESH_LOCAL + bytes.fromhex("000000fffe00") + struct.pack(">H", self.short)
        )

    @property
    def omr_id(self):
        return b"\xaa" * 6 + struct.pack(">H", self.short)

    def next_sequence(self):
        self.sequence = (self.sequence + 1) & 0xFF
        return self.sequence


def ccm(key, device, counter, plain, header):
    from cryptography.hazmat.primitives.ciphers.aead import AESCCM

    nonce = device.ext + struct.pack(">IB", counter, ENC_MIC_32)
    return AESCCM(key, tag_length=4).encrypt(nonce, plain, header)


def derived_keys(network_key):
    """The MLE key and the MAC key of key sequence 0."""
    digest = hmac.new(
        network_key, struct.pack(">I", 0) + b"Thread", hashlib.sha256
    ).digest()
    return digest[:16], digest[16:]


def checksum(source, destination, next_header, payload):
    data = (
        source
        + destination
        + struct.pack(">IxxxB", len(payload), next_header)
        + payload
    )
    data += b"\0" * (len(data) % 2)
    total = sum(struct.unpack(f">{len(data) // 2}H", data))
    while total >> 16:
        total = (total & 0xFFFF) + (total >> 16)
    return (~total & 0xFFFF) or 0xFFFF


# --- 802.15.4 frames


def mac_header(sender, receiver, frame_type, flags, version=1, long=False):
    """The header up to the addresses. `receiver` None is the broadcast address; `long` uses extended addresses."""
    mode = LONG if long else SHORT
    to_mode = SHORT if receiver is None else mode
    control = frame_type | flags | SAME_PAN | to_mode << 10 | version << 12 | mode << 14
    if receiver is None:
        to = struct.pack("<H", BROADCAST)
    else:
        control |= ACK_REQUEST
        to = receiver.ext[::-1] if long else struct.pack("<H", receiver.short)
    source = sender.ext[::-1] if long else struct.pack("<H", sender.short)
    return struct.pack("<HBH", control, sender.next_sequence(), PAN_ID) + to + source


def auxiliary_header(counter):
    return bytes([0x0D]) + struct.pack("<I", counter) + b"\x01"


def secured(
    sender, receiver, payload, *, frame_type=DATA, command=b"", version=1, key=KEY
):
    sender.frame_counter += 1
    header = mac_header(sender, receiver, frame_type, SECURED, version)
    header += auxiliary_header(sender.frame_counter) + command
    return header + ccm(
        derived_keys(key)[1], sender, sender.frame_counter, payload, header
    )


def plain(sender, receiver, payload):
    return mac_header(sender, receiver, DATA, 0, long=True) + payload


def ack_of(sender):
    return struct.pack("<HB", ACK, sender.sequence)


def enhanced_ack(receiver):
    return struct.pack("<HBHH", ACK | SHORT << 10 | 2 << 12, 9, PAN_ID, receiver.short)


def secured_enhanced_ack(sender, receiver):
    """With the CSL header element of a sleepy device; nothing in it is encrypted, it only carries a MIC."""
    sender.frame_counter += 1
    control = ACK | SECURED | 0x200 | SHORT << 10 | 2 << 12
    header = struct.pack(
        "<HBHH", control, 9, PAN_ID, receiver.short
    ) + auxiliary_header(sender.frame_counter)
    header += bytes.fromhex("040d") + struct.pack("<HH", 100, 3125)
    return header + ccm(derived_keys(KEY)[1], sender, sender.frame_counter, b"", header)


def beacon_request():
    return struct.pack("<HBHHB", COMMAND | SHORT << 10, 5, BROADCAST, BROADCAST, 7)


def beacon(sender):
    body = (
        bytes.fromhex("ff0f0000")
        + b"\x03\x91"
        + NAME.encode().ljust(16, b"\0")
        + EXT_PAN_ID
    )
    return struct.pack("<HBH", LONG << 14, 6, PAN_ID) + sender.ext[::-1] + body


# --- 6LoWPAN packets: the compressed bytes, and the size of the IPv6 packet they stand for


def udp(sender, receiver, source_port, port, body):
    ports = struct.pack(">HHH", source_port, port, 8 + len(body))
    total = checksum(sender.rloc, receiver.rloc, UDP, ports + b"\0\0" + body)
    return b"\x7e\x77\xf0" + struct.pack(
        ">HHH", source_port, port, total
    ) + body, 48 + len(body)


def udp_routable(sender, receiver, source_port, port, body):
    ports = struct.pack(">HHH", source_port, port, 8 + len(body))
    total = checksum(
        OMR + sender.omr_id, OMR + receiver.omr_id, UDP, ports + b"\0\0" + body
    )
    addresses = b"\x11" + sender.omr_id + receiver.omr_id
    return b"\x7e\xd5" + addresses + b"\xf0" + struct.pack(
        ">HHH", source_port, port, total
    ) + body, 48 + len(body)


def ping(sender, receiver, sequence, size=32, reply=False):
    head = struct.pack(">BB", 129 if reply else 128, 0)
    rest = struct.pack(">HH", 1, sequence) + bytes(i & 0xFF for i in range(size))
    total = checksum(sender.rloc, receiver.rloc, ICMP6, head + b"\0\0" + rest)
    message = head + struct.pack(">H", total) + rest
    return b"\x7a\x77\x3a" + message, 40 + len(message)


def tlv(kind, value):
    return bytes([kind, len(value)]) + value


def mle(sender, receiver, command, tlvs, key=KEY):
    sender.mle_counter += 1
    to = (
        bytes.fromhex("ff020000000000000000000000000001")
        if receiver is None
        else receiver.link_local
    )
    header = (
        bytes([0x15])
        + struct.pack("<I", sender.mle_counter)
        + struct.pack(">I", 0)
        + b"\x01"
    )
    secret = derived_keys(key)[0]
    body = (
        b"\0"
        + header
        + ccm(
            secret,
            sender,
            sender.mle_counter,
            bytes([command]) + tlvs,
            sender.link_local + to + header,
        )
    )
    ports = struct.pack(">HHH", MLE_PORT, MLE_PORT, 8 + len(body))
    total = checksum(sender.link_local, to, UDP, ports + b"\0\0" + body)
    compressed = b"\x7f\x3b\x01" if receiver is None else b"\x7f\x33"
    return compressed + b"\xf0" + struct.pack(
        ">HHH", MLE_PORT, MLE_PORT, total
    ) + body, 48 + len(body)


def pieces(packet, tag, first=64, rest=72):
    """The 6LoWPAN fragments of a packet."""
    compressed, size = packet
    saved = size - len(compressed)
    end = (first + saved) // 8 * 8 - saved
    out = [struct.pack(">HH", 0xC000 | size, tag) + compressed[:end]]
    while end < len(compressed):
        part = compressed[end : end + rest]
        out.append(struct.pack(">HHB", 0xE000 | size, tag, (end + saved) // 8) + part)
        end += len(part)
    return out


# --- the captures


def dns_name(*labels):
    return b"".join(bytes([len(label)]) + label for label in labels) + b"\0"


def dns_query():
    return (
        struct.pack(">6H", 1, 0x0100, 1, 0, 0, 0)
        + dns_name(b"lamp", b"default", b"service", b"arpa")
        + b"\0\x1c\0\x01"
    )


def srp_update(host):
    zone = (b"default", b"service", b"arpa")
    head = struct.pack(">6H", 2, 0x2800, 1, 0, 1, 0) + dns_name(*zone) + b"\0\x06\0\x01"
    return (
        head
        + dns_name(host, *zone)
        + struct.pack(">HHIH", 28, 1, 256, 16)
        + OMR
        + bytes(8)
    )


def dataset():
    """The network's operational dataset, as the board gives it out."""
    fields = [
        (14, bytes.fromhex("0000000000010000")),
        (0, struct.pack(">BH", 0, CHANNEL)),
        (53, bytes.fromhex("000407fff800")),
        (2, EXT_PAN_ID),
        (7, MESH_LOCAL),
        (5, KEY),
        (3, NAME.encode()),
        (1, struct.pack(">H", PAN_ID)),
        (4, b"\x66" * 16),
        (12, bytes.fromhex("02a0f7f8")),
    ]
    return b"".join(tlv(kind, value) for kind, value in fields).hex()


def network_data():
    """The routable prefix with its 6LoWPAN context 1."""
    prefix = bytes([0, 64]) + OMR + bytes([3 << 1 | 1, 2, 0x11, 64])
    return tlv(1 << 1 | 1, prefix)


def thread_capture():
    router = Device("0200000000000a01", 0x0400, -48)
    other = Device("0200000000000b02", 0x0800, -61)
    child = Device("0200000000000c03", 0x0401, -74)
    stranger = Device("0200000000000d04", 0x0802, -88)
    capture = Capture(CHANNEL)

    def add(kind, sender, frame, readable=True):
        capture.add(kind, frame, sender.rssi, readable)

    def send(kind, sender, receiver, packet):
        add(kind, sender, secured(sender, receiver, packet[0]))

    def source(device):
        return tlv(0, struct.pack(">H", device.short)) + tlv(
            11, bytes.fromhex("1122334440010101")
        )

    def announce(kind, sender, command, more=b"", key=KEY):
        packet = mle(sender, None, command, source(sender) + more, key)
        add(kind, sender, plain(sender, None, packet[0]), key == KEY)

    announce("mle-advertisement", router, ADVERTISEMENT)
    announce("mle-advertisement", other, ADVERTISEMENT)
    announce("mle-data-response", router, DATA_RESPONSE, tlv(12, network_data()))
    # Long enough to be split: only this packet says which long address the child's short one stands for.
    joined = (
        source(router)
        + tlv(10, struct.pack(">H", child.short))
        + tlv(12, tlv(11, bytes(60)))
    )
    for piece in pieces(mle(router, child, CHILD_ID_RESPONSE, joined), tag=1):
        add("mle-child-id-response", router, plain(router, child, piece))

    send("ping", router, other, ping(router, other, 1))
    add("ack", other, ack_of(router))
    send("ping-reply", other, router, ping(other, router, 1, reply=True))
    add("ack", router, ack_of(other))
    for piece in pieces(ping(router, other, 2, size=300), tag=2):
        add("ping-split", router, secured(router, other, piece))
    add(
        "data-2015",
        router,
        secured(router, other, ping(router, other, 3)[0], version=2),
    )

    address_query = (
        bytes([0x44, 2, 0, 1, 1, 2, 3, 4, 0xB1]) + b"a\x02aq\xff" + tlv(0, child.rloc)
    )
    send(
        "coap-management",
        router,
        other,
        udp(router, other, TMF_PORT, TMF_PORT, address_query),
    )
    send(
        "coap",
        other,
        router,
        udp(
            other,
            router,
            COAP_PORT,
            COAP_PORT,
            bytes([0x50, 1, 0, 2, 0xB4]) + b"temp\xff21.5",
        ),
    )
    send(
        "dns", child, router, udp_routable(child, router, 50000, DNS_PORT, dns_query())
    )
    send(
        "srp",
        child,
        router,
        udp_routable(child, router, 50001, SRP_PORT, srp_update(HTML_HOST)),
    )
    send("udp-unknown", other, router, udp(other, router, 40000, 40001, b"hello world"))
    add("poll", child, secured(child, router, b"", frame_type=COMMAND, command=b"\x04"))
    add("enhanced-ack", router, enhanced_ack(child))
    add("enhanced-ack-secured", child, secured_enhanced_ack(child, router))
    add("beacon-request", stranger, beacon_request())
    add("beacon", router, beacon(router))
    add(
        "ping-other-key",
        stranger,
        secured(router, other, ping(router, other, 4)[0], key=OTHER_KEY),
        readable=False,
    )
    announce("mle-other-key", stranger, ADVERTISEMENT, key=OTHER_KEY)
    add(
        "ping-unknown-sender",
        stranger,
        secured(stranger, router, ping(stranger, router, 5)[0]),
        readable=False,
    )

    capture.second_half_starts()
    for sequence in (10, 11):
        for sender, receiver in ((router, other), (other, router), (child, router)):
            send("ping", sender, receiver, ping(sender, receiver, sequence))
            add("ack", receiver, ack_of(sender))
            send(
                "ping-reply",
                receiver,
                sender,
                ping(receiver, sender, sequence, reply=True),
            )
    send(
        "coap",
        child,
        router,
        udp(
            child, router, COAP_PORT, COAP_PORT, bytes([0x50, 1, 0, 3, 0xB4]) + b"temp"
        ),
    )
    add("poll", child, secured(child, router, b"", frame_type=COMMAND, command=b"\x04"))
    return capture


def nested_options(sender, receiver):
    """130 IPv6 destination options headers inside each other, in 13 pieces of 88 bytes."""
    options = (bytes([DEST_OPTIONS, 0, 1, 4]) + bytes(4)) * 130
    source = ipaddress.IPv6Address("fe80::1").packed
    everyone = ipaddress.IPv6Address("ff02::1").packed
    packet = (
        b"\x7a\x08" + bytes([DEST_OPTIONS]) + source + everyone + options,
        40 + len(options),
    )
    return [
        plain(sender, receiver, piece)
        for piece in pieces(packet, tag=3, first=83, rest=88)
    ]


def crash_capture():
    sender = Device("0200000000000a01", 0x0400, -48)
    receiver = Device("0200000000000b02", 0x0800, -61)
    capture = Capture(CHANNEL)
    capture.add(
        "ping", plain(sender, receiver, ping(sender, receiver, 1)[0]), sender.rssi
    )
    for frame in nested_options(sender, receiver):
        capture.add("nested-options", frame, sender.rssi)
    capture.add(
        "ping", plain(sender, receiver, ping(sender, receiver, 2)[0]), sender.rssi
    )
    return capture


def main():
    out_dir = out_dir_argument(
        "Writes generated Thread captures for the web UI's tests."
    )
    thread_capture().write(out_dir, "thread", keys=[KEY.hex()], dataset=dataset())
    crash_capture().write(out_dir, "crash", keys=[])


if __name__ == "__main__":
    main()
