"""Capture files as the board writes them: pcap with link type 283 (IEEE 802.15.4 TAP). For the *_capture.py tools."""

import argparse
import json
import struct
from pathlib import Path

LINK_TYPE_TAP = 283
START_S = 1000  # the radio's own clock: seconds since it started, not a date
STEP_US = 100_000


def tap_record(index, frame, channel, rssi, lqi=200):
    """One pcap record: `frame` (without FCS) behind the board's TAP header, 0.1 s after the one before."""
    tlvs = struct.pack("<HHB3x", 0, 1, 0)  # no FCS
    tlvs += struct.pack("<HHf", 1, 4, rssi)
    tlvs += struct.pack("<HHHBx", 3, 3, channel, 0)
    tlvs += struct.pack("<HHB3x", 10, 1, lqi)
    data = struct.pack("<BBH", 0, 0, 4 + len(tlvs)) + tlvs + frame
    seconds, micros = divmod(index * STEP_US, 1_000_000)
    return struct.pack("<IIII", START_S + seconds, micros, len(data), len(data)) + data


class Capture:
    """Frames in their order, each with its kind, whether the keys make it readable, and its RSSI."""

    def __init__(self, channel):
        self.channel = channel
        self.records = []
        self.frames = []
        self.split = None

    def add(self, kind, frame, rssi, readable=True):
        self.records.append(
            tap_record(len(self.records), frame, self.channel, float(rssi))
        )
        self.frames.append({"kind": kind, "readable": readable, "rssi": rssi})

    def second_half_starts(self):
        self.split = len(self.records) + 1

    def write(self, out_dir, name, **facts):
        """Writes `name`.pcap and its entry in captures.json, whose other entries stay."""
        header = struct.pack("<IHHiIII", 0xA1B2C3D4, 2, 4, 0, 0, 65535, LINK_TYPE_TAP)
        (out_dir / f"{name}.pcap").write_bytes(header + b"".join(self.records))
        index = out_dir / "captures.json"
        captures = json.loads(index.read_text()) if index.exists() else {}
        entry = {"file": f"{name}.pcap", "channel": self.channel, **facts}
        if self.split is not None:
            entry["split"] = self.split
        captures[name] = {**entry, "frames": self.frames}
        index.write_text(json.dumps(captures, indent=2, sort_keys=True) + "\n")


def out_dir_argument(description):
    """The tools' only argument, an existing directory. Exits 2 and names it when it is missing."""
    parser = argparse.ArgumentParser(description=description)
    parser.add_argument("out_dir", type=Path, metavar="OUT_DIR")
    out_dir = parser.parse_args().out_dir
    if not out_dir.is_dir():
        parser.error(f"no such directory: {out_dir}")
    return out_dir
