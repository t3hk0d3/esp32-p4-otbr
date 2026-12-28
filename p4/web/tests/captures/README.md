# Test captures

Generated captures for the tests of the packet capture page, in the board's format (pcap, link type 283). Every key,
address and name in them is made up, apart from the well-known key all Zigbee networks join with. No frame comes from a
radio.

| File | Written by |
| --- | --- |
| `thread.pcap`, `crash.pcap` | `tools/thread_capture.py` |
| `zigbee.pcap` | `tools/zigbee_capture.py` |
| `captures.json` | both |

Write them again with `make captures`. `make test-tools` fails when they differ from what the scripts write.

`captures.json` describes each capture:

- `keys`: the keys a decoder gets, in hex; `dataset`: the Thread network's dataset, in hex.
- `frames`: one entry per frame, the first one is frame 1. `kind` names what it is, `rssi` is its signal in dBm.
  `readable` is false when the keys do not decrypt it: another key, or a sender that never announced itself.
- `split`: the frame the second half starts with. Without the first half, a decoder cannot read all of the second.

`crash.pcap` stops Wiregasm 2.1.0: 130 IPv6 option headers inside each other need more stack than it has.
