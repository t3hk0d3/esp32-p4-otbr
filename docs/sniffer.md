# Packet capture

The board can listen to one Thread or Zigbee channel and show what devices actually send: on its own page in the
browser, as a file, or live in [Wireshark](https://www.wireshark.org/).

!!! warning "Thread stops while it captures"
    The radio can only listen or take part, not both. During a capture this board leaves the Thread network, and it
    rejoins by itself when the capture ends. Other border routers keep Thread connected to your home network. If this
    board is your only one, your Thread devices can't be reached until the capture ends.

## On the Packet capture page

**System › Packet capture**, with **On this page** selected:

<img src="images/capture.png" width="640" alt="System › Packet capture page before a capture: On this page, In a file and In Wireshark; channel and length; Load packet analyzer; the lists of Thread and Zigbee network keys">

1. **Channel:** 11 to 26. Leave it empty for the Thread network's channel. Pick the length: 30 s, 1 min, 10 min (selected
   at first) or 1 h.
2. **Load packet analyzer.** Your browser downloads it from the internet, about 22 MB (see
   [below](#the-packet-analyzer)). Nothing is downloaded before you press the button, and Thread keeps running.
3. Add the keys of other networks you want to read (see [Keys](#keys)). The board's own Thread key is always used.
4. **Start capture.**

<img src="images/capture-live.png" width="640" alt="Packet capture page during a capture: status with channel, time left, frames and dropped, Save .pcap and Stop capture; the filter box with quick filters; the list of frames; the fields and bytes of the selected frame">

- The list follows new frames until you scroll up, select a frame or press **Pause list**. The capture goes on.
- Select a frame to see its fields and bytes. Selecting a field marks its bytes.
- The filter box takes Wireshark's
  [display filters](https://www.wireshark.org/docs/wsug_html_chunked/ChWorkBuildDisplayFilterSection.html), such as
  `ipv6.addr == fe80::1` or `coap`. The buttons below it hide or show common kinds of frames; acks and beacons are
  hidden at first. The cross in the box empties it. **Filter help** has examples you can use with one press.
- **Filter by this frame**, above the fields, makes the filter for you. It lists what the frame has: its sender, receiver,
  type and protocol, the two devices together, and the selected field. The plus shows only such frames (Include), the
  minus leaves them out (Exclude). Each choice is added to the filter box, where you can change it. A right-click on a
  frame in the list opens it too.
    - Sender and receiver are the devices on the radio link, matched by both RLOC and EUI64. The EUI64 is learned from
      other frames, so it can be missing at first. An RLOC counts only within its own network.
    - A filter on a device's full IPv6 address can find nothing: the address is often shortened on the air. Filter by the
      device's RLOC or EUI64 instead.
    - When a router passed the frame on, the **Original sender** and **Final receiver** have lines of their own.
- **Save .pcap** saves the frames on the page for Wireshark, during the capture or after it.
- **Dropped** counts frames lost because the computer read too slowly.

Keep the page open: closing or reloading it ends the capture and discards its frames. If the computer or phone
disappears from the network, the board ends the capture by itself. On a quiet channel that takes about 16 seconds, on a
busy one somewhat longer.

On a phone keep the screen on too. A locked phone stops reading, but can stay on the Wi-Fi. Then the board may not
notice, and Thread stays off until the capture's time is up. Choose a short length if the phone may lock.

On a phone a frame opens on a screen of its own, and **More** has Pause list, Save .pcap, Keys and Filter help. Scroll
the list down to hide the filters and the top bar, and up to bring them back:

<img src="images/capture-phone.png" width="300" alt="Packet capture on a phone: Stop, the filter box, the quick filters in one row and the list with two lines per frame">

### Long captures

The page keeps at least the newest 20,000 frames, about half an hour on a busy network. Then the oldest ones leave, and
**Save .pcap** saves what is left. To keep everything, capture [into a file](#into-a-file).

A frame keeps its number for the whole capture. But a filter on `frame.number` counts only the frames the analyzer has
at that moment, so after old frames have left it finds other frames than the numbers in the list.

### Keys

The contents of most frames are encrypted. The board's own Thread network key is read from the board. For another
network, press **Add Thread key** or **Add Zigbee key**:

- **Thread:** the network key, 32 hex digits. Home Assistant shows it for its preferred network.
- **Zigbee:** the network key as ZHA shows it, or the list of numbers from the Zigbee2MQTT configuration.

Keys stay in your browser: they go neither to the board nor to the internet. A key is gone when you reload the page,
unless you tick **Remember this key in this browser**. Then it is stored there unencrypted, until you remove it or
[log out](security.md).

!!! warning "Never share a key along with a capture"
    Whoever has both can read everything in the capture, and with the key join your network. The same goes for a capture
    in which a Zigbee device joins: the network's key can be read from it.

A Zigbee network that a device joins during the capture needs no key: the network's key is sent to the new device, and
the analyzer reads it there. Devices that join with an install code are an exception.

Decoding Zigbee was tested with generated frames only, not yet with the traffic of a real network.

**Not decrypted** counts the frames that stayed unreadable, and the list marks them as "Encrypted". Either the key is
missing, or the analyzer does not know the sender yet: most Thread frames carry only a short address, and the long one,
which decrypting needs, comes in some other frame. A few such frames are normal at the start of a capture.

### The packet analyzer

The page uses [Wiregasm](https://github.com/good-tools/wiregasm) 2.1.0, Wireshark built for the browser. It is not part
of the firmware. Your browser loads it from the public server cdn.jsdelivr.net and normally keeps it, so the next time
is quick.

- **What the server sees:** your public address and the address you opened the web UI with, such as
  `http://192.168.1.20`. No key and no frame is sent.
- **What protects you:** the page accepts only the exact files it was tested with, and runs them sealed off from the
  board and from the internet.
- **Without internet access** the page says that the analyzer could not be loaded. Everything else keeps working, and
  you can still capture into a file.
- **If it stops** during a capture, the capture goes on, and the analyzer starts again by itself, at most three times
  within a minute. It leaves out the frames it could not handle: the list shows those as "Left out of decoding",
  together with others next to them, and **Save .pcap** still has them all. After that, or when a filter you typed made
  it stop, press **Restart analyzer**. Such a filter is then switched off.

## Into a file

Select **In a file**, pick the channel and the length, then **Start capture**. Your browser saves `sniffer.pcap` as the
frames arrive, and no internet access is needed. Open the file in Wireshark. You can stop early with **Stop capture**.

<img src="images/capture-running.png" width="640" alt="Packet capture page while a file is saved: Capturing on channel 15 with a progress bar, time left, frames and dropped frames, Stop capture; the status strip says Packet capture running">

## Live in Wireshark

**In Wireshark** on the page shows a command that streams the capture straight into Wireshark from a
terminal:

```
curl -N "http://<board>/device/sniffer.pcap?channel=15" | wireshark -k -i -
```

`duration` (seconds, default 600, at most 3600) sets the length; `curl -X DELETE http://<board>/device/sniffer` stops
it.

While the board's [login](security.md) is on, both commands need a token with full control. The command on the page then
has a place for it: `curl -N -H 'Authorization: Bearer <token>' ...`. The capture ends if you delete that token.

## Good to know

- A capture needs a radio in Thread border router mode, running.
- The frames carry the signal strength (RSSI) and link quality (LQI) of each frame, but no checksum (FCS): Wireshark's
  checksum warnings don't apply.
- A capture never survives a reboot: the board always starts as a border router.
- Times count from the start of the capture. They come from the radio's own clock, so the dates Wireshark shows are not
  real.
- On the page, Thread addresses that are shortened on the air are filled in with this board's mesh-local prefix, so those
  of another Thread network on the channel get the wrong one. Shortened addresses with other prefixes show without theirs.
- Service registrations (SRP) are recognised on the ports OpenThread uses. Those of another maker's border router may
  show as plain UDP.
- Thread frames are encrypted. To read them in Wireshark, add the network key under **Preferences > Protocols >
  IEEE 802.15.4 > Decryption keys** with the key hash **Thread hash** (Home Assistant shows the network key; the board
  has it in its dataset).
