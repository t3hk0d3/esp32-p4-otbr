"""A generated Zigbee capture for the web UI's packet capture tests.

Usage: python3 tools/zigbee_capture.py OUT_DIR

Writes zigbee.pcap and its entry in captures.json. Every key and address is made up, apart from the well-known key all
Zigbee networks join with; no frame comes from a radio. Needs the Python package `cryptography`.

A device joins in the first half: two Transport Key frames hand it the network key and a link key, and everything after
them is encrypted with these. Only the network key is listed, as a person knows it: a decoder needs the join key as well,
and has to learn the link key from those frames. The last frame was passed on by a router.
"""

import struct

from pcap_tap import Capture, out_dir_argument

JOIN_KEY = b"ZigBeeAlliance09"
NETWORK_KEY = bytes.fromhex("0f1e2d3c4b5a69788796a5b4c3d2e1f0")
LINK_KEY = b"\x77" * 16
OTHER_KEY = b"\x44" * 16
CHANNEL = 20
PAN_ID = 0x1A62
EXT_PAN_ID = 0xDDDDDDDDDDDDDDDD
COORDINATOR, LAMP, ROUTER = 0x0000, 0x1234, 0x5678
LONG_ADDRESS = {
    COORDINATOR: 0x00124B0000000001,
    LAMP: 0x00124B0000001234,
    ROUTER: 0x00124B0000005678,
}
RSSI = {COORDINATOR: -52, LAMP: -67, ROUTER: -58}
ON_OFF, HOME_AUTOMATION = 0x0006, 0x0104
ENC_MIC_32 = 5
NETWORK_KEY_TYPE, LINK_KEY_TYPE = 1, 4


def encrypt_block(key, block):
    from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes

    return Cipher(algorithms.AES(key), modes.ECB()).encryptor().update(block)


def zigbee_hash(message):
    """The Matyas-Meyer-Oseas hash of the Zigbee specification, B.6."""
    bits = len(message) * 8
    message += b"\x80"
    message += b"\0" * ((14 - len(message)) % 16) + struct.pack(">H", bits)
    digest = bytes(16)
    for at in range(0, len(message), 16):
        block = message[at : at + 16]
        digest = bytes(
            x ^ y for x, y in zip(encrypt_block(digest, block), block, strict=True)
        )
    return digest


def transport_key_of(link_key):
    """The key-transport key: a keyed hash of the byte 0 (Zigbee specification, 4.5.3)."""
    inner = bytes(x ^ 0x36 for x in link_key)
    outer = bytes(x ^ 0x5C for x in link_key)
    return zigbee_hash(outer + zigbee_hash(inner + b"\0"))


class Network:
    """Builds frames; the counters go on from frame to frame."""

    def __init__(self):
        self.frame_counter = 0
        self.sequence = 0

    def seal(self, key, sender, plain, header, auxiliary):
        """Encrypts with the security level that the header on the air leaves out, as Zigbee does."""
        from cryptography.hazmat.primitives.ciphers.aead import AESCCM

        control = bytes([auxiliary[0] | ENC_MIC_32])
        nonce = struct.pack("<QI", LONG_ADDRESS[sender], self.frame_counter) + control
        return AESCCM(key, tag_length=4).encrypt(
            nonce, plain, header + control + auxiliary[1:]
        )

    def mac(self, sender, receiver):
        return struct.pack("<HBHHH", 0x8861, self.sequence, PAN_ID, receiver, sender)

    def frame(
        self,
        sender,
        receiver,
        payload,
        *,
        key=NETWORK_KEY,
        command=False,
        origin=None,
    ):
        """A network layer frame, encrypted unless `key` is None. A router passes on what `origin` sent."""
        self.frame_counter += 1
        self.sequence = (self.sequence + 1) & 0xFF
        control = 0x0008 | (1 if command else 0) | (0 if key is None else 0x0200)
        source = sender if origin is None else origin
        header = struct.pack("<HHHBB", control, receiver, source, 30, self.sequence)
        start = self.mac(sender, receiver) + header
        if key is None:
            return start + payload
        auxiliary = (
            bytes([0x28])
            + struct.pack("<IQ", self.frame_counter, LONG_ADDRESS[sender])
            + b"\0"
        )
        return start + auxiliary + self.seal(key, sender, payload, header, auxiliary)

    def transport_key(self, kind, key, network_key):
        """Hands `key` to the lamp, encrypted with the join key; the first one has no network encryption yet."""
        self.frame_counter += 1
        header = bytes([0x21, self.sequence])
        auxiliary = bytes([0x30]) + struct.pack(
            "<IQ", self.frame_counter, LONG_ADDRESS[COORDINATOR]
        )
        plain = bytes([5, kind]) + key
        if kind == NETWORK_KEY_TYPE:
            plain += b"\0" + struct.pack(
                "<QQ", LONG_ADDRESS[LAMP], LONG_ADDRESS[COORDINATOR]
            )
        else:
            plain += struct.pack("<QQ", LONG_ADDRESS[LAMP], LONG_ADDRESS[COORDINATOR])
        body = (
            header
            + auxiliary
            + self.seal(
                transport_key_of(JOIN_KEY), COORDINATOR, plain, header, auxiliary
            )
        )
        return self.frame(COORDINATOR, LAMP, body, key=network_key)

    def on_off(self, sender, receiver, *, report=False, key=NETWORK_KEY, origin=None):
        """An On/Off toggle, or the report of the new state."""
        number = self.sequence
        command = (
            bytes([0x18, number, 0x0A, 0, 0, 0x10, 1])
            if report
            else bytes([0x01, number, 0x02])
        )
        header = struct.pack("<BBHHBB", 0, 1, ON_OFF, HOME_AUTOMATION, 1, number)
        return self.frame(sender, receiver, header + command, key=key, origin=origin)

    def aps_secured(self, sender, receiver):
        """A report that is encrypted with the link key as well."""
        self.frame_counter += 1
        header = struct.pack(
            "<BBHHBB", 0x20, 1, ON_OFF, HOME_AUTOMATION, 1, self.sequence
        )
        auxiliary = bytes([0x20]) + struct.pack(
            "<IQ", self.frame_counter, LONG_ADDRESS[sender]
        )
        plain = bytes([0x18, self.sequence, 0x0A, 0, 0, 0x10, 0])
        body = (
            header + auxiliary + self.seal(LINK_KEY, sender, plain, header, auxiliary)
        )
        return self.frame(sender, receiver, body)

    def ack(self):
        return struct.pack("<HB", 2, self.sequence)


def beacon():
    superframe = struct.pack("<HBB", 0xCFFF, 0, 0)
    body = b"\0\x22\x84" + struct.pack("<Q", EXT_PAN_ID) + b"\xff\xff\xff\0"
    return struct.pack("<HBHH", 0x8000, 6, PAN_ID, COORDINATOR) + superframe + body


def zigbee_capture():
    network = Network()
    capture = Capture(CHANNEL)

    def add(kind, sender, frame, readable=True):
        capture.add(kind, frame, RSSI[sender], readable)

    add("beacon-request", LAMP, struct.pack("<HBHHB", 0x0803, 5, 0xFFFF, 0xFFFF, 7))
    add("beacon", COORDINATOR, beacon())
    add(
        "transport-key",
        COORDINATOR,
        network.transport_key(NETWORK_KEY_TYPE, NETWORK_KEY, None),
    )
    add("ack", LAMP, network.ack())
    add(
        "transport-key",
        COORDINATOR,
        network.transport_key(LINK_KEY_TYPE, LINK_KEY, NETWORK_KEY),
    )
    add("ack", LAMP, network.ack())
    for _ in range(3):
        add("on-off", COORDINATOR, network.on_off(COORDINATOR, LAMP))
        add("ack", LAMP, network.ack())
        add("report", LAMP, network.on_off(LAMP, COORDINATOR, report=True))
    add(
        "on-off-other-key",
        LAMP,
        network.on_off(LAMP, COORDINATOR, key=OTHER_KEY),
        readable=False,
    )
    add(
        "link-status",
        COORDINATOR,
        network.frame(COORDINATOR, 0xFFFC, b"\x08\x60", command=True),
    )

    capture.second_half_starts()
    for _ in range(4):
        add("on-off", COORDINATOR, network.on_off(COORDINATOR, LAMP))
        add("ack", LAMP, network.ack())
        add("report", LAMP, network.on_off(LAMP, COORDINATOR, report=True))
        add("aps-secured", LAMP, network.aps_secured(LAMP, COORDINATOR))
    add(
        "relayed-report",
        ROUTER,
        network.on_off(ROUTER, COORDINATOR, report=True, origin=LAMP),
    )
    return capture


def main():
    out_dir = out_dir_argument(
        "Writes a generated Zigbee capture for the web UI's tests."
    )
    zigbee_capture().write(out_dir, "zigbee", keys=[NETWORK_KEY.hex()])


if __name__ == "__main__":
    main()
