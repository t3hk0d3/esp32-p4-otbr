# Packet capture in the browser: design

Status: approved by the user on 2026-12-26. **Revised the same day** after six specialist reviews (security, 802.15.4
and Wireshark, frontend, UX and accessibility, testing, firmware); the revision waits for approval. What changed:
section 12.

Marks used below: *(my call)* is a choice made while writing this spec, not one the user made. Everything else was
decided with the user or approved in the sketches. "Tested" means checked in the spike of 2026-12-25 and 2026-12-26
(section 10).

Sketches: `2026-12-25-browser-sniffer-mockup.html` (17 screens, sample data). Their texts are the texts of the feature
unless this spec says otherwise.

## 1. Purpose

The board can already record 802.15.4 traffic, but reading it needs Wireshark on a computer, the right command and the
network key typed into Wireshark's settings. This feature shows the frames live on the **Packet capture** page:
decoded, decrypted, filtered and explorable, with nothing to install.

The decoder is [Wiregasm](https://github.com/good-tools/wiregasm) 2.1.0, which is Wireshark 5.0 compiled for the
browser. It is too big for the board (22 MB packed; the web partition is 1 MB on 16 MB boards), so the browser
downloads it from the jsDelivr CDN when the user asks for it. In the UI it is called the **packet analyzer**.

## 2. Goals, non-goals, anti-goals

Goals:

- Watch a Thread or Zigbee channel live on the board's own page, on a computer or a phone.
- Read encrypted traffic: the board's own Thread key is used by itself; the user adds more Thread keys and Zigbee keys,
  separately, as many as they like.
- Nothing is downloaded from the CDN until the user presses **Load packet analyzer**.
- Without the CDN the UI keeps working. The user is told what failed and what to do, and Thread is not stopped.
- Saving a file and streaming into Wireshark keep working as today, and never need the analyzer.

Non-goals:

- Staying on Thread during a capture. The radio can only listen or take part. A second radio for capturing is a
  separate firmware project.
- Capturing on a board that runs only Zigbee. It is refused today and stays refused.
- Reading the Zigbee key from the board. The coordinator software (ZHA, Zigbee2MQTT) holds it; the user pastes it.
- Opening a saved `.pcap` on the page, graphs, a network map from captured traffic, sending frames.
- Changes to the board's API. None are needed. One small firmware fix is proposed (section 6.7).

Anti-goals:

- A capture that starts and then cannot be shown because the analyzer failed to load.
- Third-party code that can reach the board. The board's API can change the network and install firmware.
- A slower first screen for people who never capture.

## 3. Constraints

- The board serves plain HTTP, so the page has no `crypto.subtle`, service worker or Cache API.
- One capture at a time, only in the mode `BR_RUNNING`. The capture ends when its HTTP response is closed.
- The first screen is at 89.6 KB of its 90 KB limit (`make web-size`, master of 2026-12-26, with the login).
- The board sends `X-Frame-Options: DENY` and `frame-ancestors 'none'` with the UI's files. This design works with them
  (tested).
- **Styleguide:** `STYLEGUIDE.md`, section "Web UI", applies to all of this. Section 9 lists the lines that change.

## 4. Approaches

1. **Our own decoder in the page.** Small and works offline. But Thread decoding (6LoWPAN, MLE, CoAP) and decryption
   would be written from scratch, and would always know less than Wireshark.
2. **Wiregasm served by the board.** Works without internet access. 22 MB does not fit any board's web partition.
3. **Wiregasm from the CDN, loaded on request** (picked by the user, 2026-12-25). Wireshark's own decoders and filter
   language. Cost: internet access on first use, 22 MB, and third-party code in the browser (section 6.2).

For the live view, patching Wiregasm to take single frames was ruled out: reopening the growing capture is fast enough
(50,000 frames in 0.33 to 0.45 s, tested), and a patch would mean hosting our own build.

## 5. What the user sees

### 5.1 Before the capture (sketches 1 to 4 and 9)

- **Show the frames:** "On this page" (default), "In a file", "In Wireshark". The last two show today's download link
  and command. Channel and length are shared by all three.
- **On this page** shows the analyzer box: not loaded, loading, failed or loaded. **Start capture** appears only when
  it is loaded.
- **Loading** shows the downloaded and total size, and **Cancel**. Before downloading, the page checks that the browser
  has WebAssembly, workers and gzip decompression, so an old browser does not fetch 22 MB for nothing *(my call)*.
- The analyzer stays loaded while the user moves between pages of the UI. After a reload the button is pressed again;
  the browser normally has the files cached.
- **Start capture** needs a running analyzer. If it has stopped, the box says so and offers **Restart analyzer**
  instead, so a capture never starts that cannot be shown.
- Before the start the page says that it must stay open, on a phone also with the screen on. A browser gives a page on
  plain HTTP no way to keep the screen on.

### 5.2 When loading fails (sketches 3, 7 and 10)

The error takes the place of the load button. The form, the keys and the rest of the UI stay usable.

| What happened | Title | Buttons |
| --- | --- | --- |
| No answer, HTTP error, no data for 15 s | The packet analyzer could not be loaded | Try again, Save to a file instead |
| A file's checksum differs | The packet analyzer was refused | Try again, Save to a file instead |
| The browser lacks a feature or ignores checksums, or the analyzer does not start | This browser cannot run the packet analyzer | Save to a file instead |

- Every one says that no capture has started. **Details** holds the file and the technical reason.
- "Save to a file instead" switches to "In a file" and keeps channel and length. It does not start the capture.
- After a refused file, **Try again** goes past the browser's cache. Otherwise it could get the same bad copy for ever.

### 5.3 Keys (sketches 1 and 8)

- Two lists, **Thread network keys** and **Zigbee network keys**, each with its own add button.
- The board's own Thread network is always first and cannot be removed. Its key is read from the board when the
  analyzer loads and again when a capture starts. Its row tells three cases apart: not read yet or not readable, no
  Thread network on this board, and the network's name. The capture may start in all of them *(my call)*.
- A Thread key is 32 hex digits, with or without colons. A Zigbee key is the same, or a list of 16 numbers from 0 to
  255 as in the Zigbee2MQTT configuration. A key that is already in the list is refused *(my call)*.
- Lists show the name and the last four digits, never the whole key. Without a name, the row reads "Thread key" or
  "Zigbee key" *(my call)*.
- **Remember this key in this browser** is off. When it is on, the key is stored unencrypted in the browser's local
  storage; the dialog says so under the checkbox *(my call: the sentence is not in the sketch)*. Other keys are gone
  after a reload.
- Keys can change during a capture. The analyzer restarts with the new keys and decodes all frames again; the capture
  goes on.

### 5.4 During the capture (sketches 5 and 11 to 15)

- **Status:** channel, time left, frames, dropped, **Save .pcap** (what has arrived so far) and **Stop capture**.
- **List:** number, time, source, destination, protocol, RSSI, info. It follows new frames until the user scrolls up,
  selects a frame, or presses **Pause list**; the button then reads **Follow new frames**. The capture goes on. It draws
  only the rows in view, one line each with "…" at the end of a long text.
- **Filter box:** Wireshark's display filter language. An invalid filter shows Wireshark's reason, and the list keeps
  the last valid one; the message says which one that is.
- **Encrypted** marks each frame in the list that the filter "Not decrypted" finds.
- An address that does not fit is cut in its middle: its end is what tells devices apart.
- **Quick filters:** "Hide acks" and "Hide beacons" are on at first. "Thread control", "CoAP", "DNS" and "Not decrypted"
  are off. A frame is shown when it matches the typed filter, and at least one of the switched-on kinds (if any), and
  none of the hidden ones.
- **One frame:** its fields as a tree, and its bytes. Wireshark gives several byte views of one frame, and each gets a
  tab, in its order: Raw, then for example Decrypted, Decompressed and Reassembled. The sketch shows only the first
  two, but the IPv6, UDP and CoAP fields live in the later ones *(my call)*. Selecting a field opens its view and marks
  its bytes *(my call)*. The selected frame stays selected when new frames arrive.
- **Not decrypted:** a line gives the count, with "Show them" and "Keys". Beside the filter
  is **Filter help**: a dialog with examples, each of which can be used with one press. It names two causes, because some frames
  stay unread even with the right key, as long as their sender is not known yet (4 of 826 in the spike).
- **Filter by this frame** (asked for 2026-12-26): a dialog, opened by a button above the fields or a right-click on a row.
  Its lines come from the filter Wireshark gives for each field; each has "Include" and "Exclude" as icons (the user's
  words).
    - Lines: sender, receiver, type, protocol, between these two devices, to or from each of them, and the selected
      field. Type is the most telling one known, such as "MLE Advertisement"; plain data has none.
    - An RLOC counts only together with its PAN, since another network can use the same one. An EUI64 counts everywhere.
    - Sender and receiver are the devices on the radio link, by RLOC or EUI64. What the frame lacks is looked up in other
      frames of the same PAN when the dialog opens; until it is found, the known address is used alone and a note says so.
    - Original sender and final receiver (Zigbee network layer, 6LoWPAN mesh header) show only when they differ. IPv6
      addresses show when they are not made from the radio addresses: nobody can tell whose those are *(my call)*.
    - A choice joins the typed filter with "and"; a typed "or" gets brackets. An "Include" replaces the one added before
      for the same thing (type and protocol count as one), and takes back its "Exclude". What a person typed is never
      replaced.
    - On a phone the button is on the frame's own screen, and a choice goes back to the list *(my call)*.
- **Rolling window** (sketches 7 and 15; decided by the user): the page keeps the newest frames and lets the oldest go,
  so a capture runs for its whole length. It keeps at least the newest 20,000 *(my call, reasons in section 6.6)*.
    - Once frames have left, a line says how many, and that "In a file" keeps all of them.
    - "Frames" in the status counts everything received. The count beside the filter is about the frames on the page.
    - **Save .pcap** saves what the page still holds.
    - A frame keeps its number and its time for the whole capture, whatever has left before it.
    - A selected frame that leaves stays open, with "This frame has left the page", until another one is selected
      *(my call)*. A list that is paused or scrolled up stays where it is until its frames leave, then shows the oldest
      ones left.

**On a phone** (below 700 px, the width the UI already uses) nothing is missing, it is only arranged differently:

- The list shows two lines per frame. All quick filters sit in a row that scrolls sideways. With a mouse, as in a narrow
  window, they wrap instead.
- Scrolling the list down hides the top bar, the notes and the filters, so the list has the screen; scrolling up brings
  them back (asked for 2026-12-26). The row with Stop stays. They slide over the list, whose place
  and size never change: a first version gave the list their room, and its rows jumped under the finger. Only a person's
  scrolling counts, a list that fits hides nothing, and new frames do not move the list while a finger is on it. They also come back when the capture ends, the analyzer stops, or one
  of them gets the focus.
- **More** opens a sheet from the bottom with the counts (frames, dropped, not decrypted), Pause list, Save .pcap,
  Keys and Filter help. Stop stays in view above the list.
- A frame opens on a screen of its own with the tabs **Fields** and **Bytes**, and Previous and Next at the bottom,
  which follow the filtered list. A selected field has a **Bytes** button, which opens the Bytes tab in the right byte
  view with the field's bytes marked and its name above them. Bytes come 8 to a row, so nothing scrolls sideways.
- "All frames" and the browser's Back button return to the list, at the place it was left. Only leaving the list asks
  about the capture (section 5.7).

### 5.5 How a capture ends

| Cause | What the page shows |
| --- | --- |
| Time is up, or Stop | "Ended": frames and length; Thread is reconnecting |
| Radio fault (`sniffer.ended_by_fault`) | "Ended early": a radio fault ended it |
| Connection lost | "Ended early": the connection broke |

The frames stay on the page, with **Save .pcap** and **New capture** (sketch 16 on a phone) in all three cases. If older
frames have left, the line also says how many are still here; if frames were dropped, how many. **New capture** asks
first when the frames were not saved. What is said about Thread follows the board's status, not a guess.

### 5.6 The analyzer stops during a capture (sketches 6 and 17)

**It starts again by itself** (approved by the user 2026-12-27), at most three times within 60 s, and leaves out what it
stopped on as described below. Only when that did not help, or when the typed filter was the cause, the page shows the
box with **Restart analyzer**. One crafted packet from nearby would otherwise stop the decoding until somebody looks.

The capture goes on and the page keeps the frames. The list stays as it was, and says how many frames are not decoded
yet. **Restart analyzer** decodes everything again; **Save .pcap** always works. An analyzer that has not answered for
30 s counts as stopped *(my call)*; time in which the computer or phone slept does not count. While it is stopped the
page keeps up to 50,000 frames, the most that was tested, before the oldest leave *(my call)*.

It can also stop after the capture has ended; the text then does not claim that a capture is running.

**A frame can be the cause.** One unencrypted packet from anyone nearby can crash Wiregasm (tested: 13 frames with 130
nested IPv6 headers). Opening the same frames again would crash it again. So a restart leaves out the frames that came
with the failed opening, and the page says how many. They keep their numbers, and "Save .pcap" keeps their real bytes
(tested: with these records emptied, the file opens and later frames decode). If the fields of one frame were the cause,
that frame is not asked for again by itself.

**Frames that were fine before can be the cause too**, because another key makes other bytes readable. When a new
analyzer stops while it opens all frames, the next one opens them in 16 portions and leaves out the portion it stops
on. Each further portion with such a frame takes one more restart.

**A typed filter can be the cause.** The next analyzer then starts with the last filter that worked, no frame is left
out, and the text stays in the box with the reason. **Keys** can be opened while the analyzer is stopped.

### 5.7 Leaving the page

- During a capture, any way out asks first: "Stop the capture?", Stay or Leave and discard. This covers links in the UI,
  the Back button, and closing or reloading the tab (there the browser shows its own text).
- After the capture has ended, it asks only when the frames were not saved *(my call)*.
- When there are frames, the question also has **Save .pcap**. It saves them and stays on the page.
- Closing the tab ends the capture on the board without a request: the board notices the closed connection.
- **Log out** does not ask, in this tab and in every other one. It ends the capture, drops the frames like everything
  else on the page, and deletes the remembered keys from the browser *(my call)*. The same happens to the capture when
  the login screen takes the page's place.

### 5.8 A capture started elsewhere

When the board is capturing for somebody else (a file, Wireshark, another browser), the page shows today's running
panel with **Stop capture**, and no frames.

### 5.9 Texts that the sketches do not have

| Where | Text |
| --- | --- |
| Above Start capture | Keep this tab open. Closing it ends the capture. |
| The same, on a phone | Keep this page open and the screen on. If the phone locks, frames get lost, and Thread can stay off until the time is up. |
| Invalid filter | Not a valid filter: … The list still shows the frames for "mle". "Filter help" has examples. (without an earlier one: The list is shown without it.) |
| Thread warning | The Thread network of this board stops while a capture runs, because the radio only listens. Thread devices may not respond in Home Assistant until it ends. Then they reconnect. |
| Length "1 h", "On this page" | This page keeps at least the newest 20,000 frames, about half an hour on a busy network. To keep every frame, choose "In a file". |
| Files downloaded, analyzer starting | Downloaded. Starting the analyzer… |
| Start pressed | Starting the capture. Thread is stopping. (button: Starting…) |
| Analyzer stopped, before a capture | The packet analyzer has stopped. Restart it to start a capture. |
| Decoding again | Decoding the frames again. The capture goes on. (second sentence only while it runs) |
| No frame yet | No frames yet on channel 15. Frames appear here as devices send them. |
| No frame matches | None of the 120 frames match the filters. (button: Clear filters) |
| No frame selected | Select a frame to see its fields and bytes. |
| Older frames have left | 10,000 older frames have left this page and cannot be brought back. It keeps at least the newest 20,000, and "Save .pcap" saves only those. To keep every frame next time, choose "In a file". |
| Frames dropped | 12 frames were dropped, so the list has gaps. |
| Analyzer stopped, after the end | It could not go on decoding. The capture has ended, and this page still has its frames. |
| It gave no answer | It stopped answering, also after it was started again. (in place of "It could not handle one of the frames, also after it was started again.") |
| Stopped, everywhere | If it stops again, restart it once more: it then looks for the frames it cannot handle and leaves them out. If that does not help, save the frames and open them in Wireshark. |
| Stopped on the typed filter | It stopped on the filter you typed. … Restarting takes a few seconds, and leaves that filter out. |
| That filter, after the restart | The packet analyzer stopped on this filter, so it is not applied. |
| Frames left out | 13 frames are not decoded, because one or more of them stopped the analyzer. "Save .pcap" has them. |
| Fields of one frame | This frame could not be decoded. |
| Stop, no answer | The board did not answer, so this page closed the capture itself. The board ends it when it notices. |
| Ended by a radio fault | Thread cannot run until the radio works again. See the status above. |
| Ended, connection lost | This also happens when a phone locks or a computer goes to sleep. Thread reconnects when the board notices. |
| Thread is back | Thread is running again. |
| Start too early after an end | Thread is still starting after the last capture. Try again in a few seconds. |
| New capture, not saved | Title: Discard these frames? The 4,310 frames on this page are not saved. A new capture replaces them. Buttons: Keep them, Save .pcap, Discard and continue |
| Leaving, not saved | Title: Leave without saving? The 4,310 frames on this page are not saved. Buttons: Stay, Save .pcap, Leave and discard |
| Leaving, no frame yet | Leaving this page stops the capture. |
| Keys, intro, also on a phone | The packet analyzer needs a network's key to show what is inside its frames. Keys are never sent anywhere. They are forgotten when you reload this page, unless you choose to remember them. |
| Under "Remember this key" | The key is stored unencrypted. Anyone who can use this browser can read it. Leave this off on a shared computer. |
| Board's row | Not read yet: Key read when the analyzer loads. No network: This board has no Thread network. Not readable: This board's key could not be read. Its frames may stay encrypted. You can add the key yourself. |
| CDN answered with an error | cdn.jsdelivr.net answered with an error (HTTP 503). |
| Too little memory | Close other tabs, reload this page and try again. |

### 5.10 Keyboard, focus and announcements

- On a wide screen a click on a frame brings its details into view; the keyboard stays with the list, for the arrow
  keys.
- The list, the field tree and the byte tabs are one Tab stop each, used with the arrow keys.
- When a pressed button disappears, focus goes to what replaced it, never to the top of the page.
- Announced once each: capture started, capture ended and why, analyzer stopped, decoding again, first frames left,
  first frames dropped. Never announced: time left, counts, new rows, downloaded bytes. A filter error is announced on
  Enter or when the field is left, not at every pause while typing.
- The selected row and field have a bar at their left as well as the tint, whose contrast alone is 1.2.
- On screens under 500 px high (a phone held sideways, a page zoomed to 200 %) only the row with Stop stays in place.

## 6. How it works

### 6.1 Parts

All in `p4/web/src/pages/capture/`; components only render, decisions are in the modules below.

| Module | Job |
| --- | --- |
| `analyzer_files` | Downloads the three files with progress, checks them, names what failed |
| `analyzer_client` | Starts, asks and stops the analyzer in its sealed frame |
| `analyzer_worker` | Runs inside the sealed frame: writes keys and settings, opens the capture, answers |
| `capture_stream` | Reads `/device/sniffer.pcap`, keeps the bytes, counts whole frames |
| `capture_session` | The state of loading, capturing, ending, restarting; what the components show |
| `keys` | Reads and checks keys, stores remembered ones, writes them in Wireshark's format |
| `frame_window` | Decides which frames leave, which old ones are still needed, and turns numbers into the capture's |
| `filters` | Turns the typed filter and the quick filters into one filter |
| `leave_guard` | Asks before leaving |

### 6.2 The analyzer runs sealed off

Wiregasm is third-party code that gets the network keys, on a page whose API can reconfigure the board. Two things
protect against a bad file or a bug in it (both tested in Chromium and Firefox):

- **Pinned files.** The URLs name version 2.1.0, and each file's SHA-256 is in our code. The page downloads a file with
  progress, then checks it through the browser's `integrity` option on a local copy, which works on plain HTTP. No code
  of a file that fails runs.
- **A sealed frame.** The analyzer runs in a worker inside a hidden `<iframe sandbox="allow-scripts">`, whose content
  security policy forbids every connection. The frame could still open an address by navigating itself, which its own
  policy cannot forbid. So our page carries the policy `frame-src 'none'`, which stops that and still lets the frame and
  its worker run (tested in Chromium and Firefox; without it, the navigation reached the server in both). With both, it
  reaches neither the board nor the internet, and only exchanges messages with our page. Its policy must allow
  `unsafe-eval`, because Wiregasm does not start without it; that applies inside the frame only.

Further rules:

- CDN requests carry no referrer and no credentials. The CDN still sees the user's public address and, in the `Origin`
  header, the address the UI was opened with (tested), usually a private one such as `http://192.168.1.20`. The guide
  says so. No captured data and no key is ever sent.
- Wiregasm's code runs only in the worker. The frame's own script starts it and passes messages on.
- Whether the browser checks `integrity` on a local copy is tried first with a wrong checksum. A browser that lets it
  pass counts as unsupported.
- The page takes only the fields it knows from an answer, checks their types and sizes, and renders everything as
  text: frame contents come from whoever transmits nearby.
- Key names typed by the user are not written into Wireshark's files.

### 6.3 From radio to list

1. **Start** reads the board's Thread key, then opens the capture with `fetch`. Closing that request ends the capture.
   Today's `request()` reads whole answers, so `api/client.ts` gets a second call that hands out the body as it
   arrives, with the same error results.
2. The page appends the bytes to its own copy. It is the source for "Save .pcap" and for a restarted analyzer.
3. New bytes go to the analyzer, up to the last whole frame. The analyzer appends them to its file and opens it again.
4. After each opening the page asks for the number of matching frames and the rows in view.

```
when frames arrived since the last opening, and no opening is running:
    wait until max(1 s, 4 x the time the last opening and its questions took) has passed since it began,
        but at most 15 s after it ended (a phone may have slept during it)
    send the whole frames that are new; open; ask for the matching count and the visible rows
```

Everything asked of the analyzer is a job in one queue: opening, trimming, rows for a scroll, one frame. A job works out
its frame numbers when it starts and translates its answer before the next one starts, so a click during a trim cannot
hit another frame.

**A connection that dies silently** looks to the browser like a quiet channel. So the page also watches the board's
status, which it reads every 5 s anyway. It ends the capture as "connection lost" when the board stops answering
and no frame has arrived for 10 s, when the board says that no capture runs and nothing has arrived for 3 s although
the stream stays open, or when the length has passed by 15 s.

This keeps the analyzer idle most of the time also on slow devices. On the test computer it means once a second at
first, and every few seconds with a full window.

### 6.4 Settings given to Wiregasm

The table was tested. The files are written after the module is loaded and before its `init()`, which is the only time
they are read; hence the restart when keys change. Folder: `/home/web_user/.config/wireshark/`.

| What | Where | Content |
| --- | --- | --- |
| Thread keys | file `ieee802154_keys` | per key `"<hex with colons>","0","Thread hash"` |
| Zigbee keys | file `zigbee_pc_keys` | per key `"<hex with colons>","Normal","<label>"`, and always the public key that Zigbee networks join with |
| "Encrypted" in the list | the same `gui.column.format` as RSSI | a column not shown, with the expression of the filter "Not decrypted" |
| RSSI column | file `preferences` | `gui.column.format`, with the column `"RSSI","%Cus:wpan-tap.rss"` |
| Teaching frames (section 6.6) | the same `gui.column.format` | columns not shown: `%Cus:wpan.src64.origin`, `%Cus:zbee.sec.key.origin`, `%Cus:6lowpan.fragment` |
| Thread management | preference `coap` / `udp.port`, set after `init()` and applied | `5683,61631` |
| Service registration (SRP) | preference `dns` / `udp.port`, the same way | `53,53535-53554`, OpenThread's SRP ports |
| Mesh-local addresses | preference `6lowpan` / `context0`, the same way | the board's mesh-local prefix, e.g. `fd11:2233:4455::/64`, from its dataset. Without it pings are shown with a wrong checksum |

- Several keys of both kinds work together, also with a wrong one first.
- Policy of the sealed frame: `default-src 'none'; script-src 'unsafe-inline' blob: 'wasm-unsafe-eval' 'unsafe-eval';
  worker-src blob:; connect-src 'none'`. The page hands the checked files to the frame in a message, and the frame
  starts its worker from a blob URL.
- A capture that ends in half a frame reports the code -12 and still opens; whole frames avoid it.
- `context0` is one value for the whole capture, so the addresses of another Thread network on the channel get the wrong
  prefix. Addresses with other prefixes are shown without theirs. The guide says so.
- Every list Wiregasm returns must be freed after reading; otherwise its memory grows (128 to 221 MB in 20 queries).
- Fields name their byte view by its index (`data_source_idx`) in the frame's `data_sources` (read in its source, not
  tried).

### 6.5 Where the code goes

The Capture page moves out of the entry chunk into a third lazy chunk, loaded when the page is opened. The entry chunk
has no room for it. A board that cannot serve the chunk shows the existing "Page not loaded" panel.

Measured on master of 2026-12-26: the first screen is at 89.6 KB of 90. The UI has one stylesheet for all pages, so this
page's CSS would count for the first screen even in a chunk. So each lazy chunk gets its own stylesheet
(`cssCodeSplit`): that alone gives 86.0 KB, and moving the page saves about 2 KB more. The cost is one more request at
the first visit of a lazy page. This reverses the choice noted in `vite.config.ts`. The 90 KB limit is not raised.

Splitting a dataset into its fields is needed by this page and by Thread › Network: that function moves to `lib/` and
is shared as the styleguide describes.

### 6.6 The rolling window

**The trap.** Most encrypted Thread frames carry only the sender's short address, but decrypting them takes the long
one. Wireshark learns which belongs to which from earlier frames. If those leave, newer frames can no longer be read:
cutting the spike's capture in half made 122 readable frames unreadable (tested). Zigbee frames carry the long address
themselves, but Wireshark also learns Zigbee keys from the frames that hand them to a device. Without those frames, all
that these keys unlocked is lost too (tested).

**The way out.** Wireshark says for every such frame which earlier one taught it the address (`wpan.src64.origin`) or
the key (`zbee.sec.key.origin`). The page keeps those **teaching frames**, about one per device, in front of the window,
and hides them. If one is the end of a split packet, all its pieces are kept (`6lowpan.fragment`), because the end alone
teaches nothing (tested). A teaching frame stays for the whole capture, for devices that are silent for long; at most
300 are kept, the newest. With them, none of
the 122 was lost. In a hard test (a window of 300 to 500 frames, moved every 100) the frames that ever lost something
fell from 647 to 11 of 1,894; the six of them looked at were the ends of split packets whose beginning had left, which
is unavoidable.

```
after an opening, when the window holds 22,000 frames or more:
    leaving  = the oldest frames, so that 20,000 stay
    teaching = the already hidden frames, and those among the leaving that any frame names as an origin, with the
               other pieces of their packet; at most 300, the newest
    new file = teaching frames in their order, then the frames that stay
    give the analyzer the new file; from now on add only new frames again
```

- Frames leave 2,000 at a time, because the analyzer gets a whole new file each time.
- **Why 20,000:** with a full window every update costs the full opening time, for as long as the capture runs. On a
  busy computer, opening and filtering took about 2.4 s with 50,000 frames and 1.1 s with 20,000. At the 10 frames a
  second of the spike's network, 20,000 frames are half an hour.
- **Hiding:** the page adds "frame number above the count of teaching frames" to every filter, and leaves them out of
  every count. A saved file does contain them, at its start, so it can also be read in Wireshark.
- **Numbers:** the analyzer numbers the frames of its file from 1. The page turns that into the number in the capture,
  in the list, in the frame's title and in references to other frames. In the fields, Wiregasm marks references with the
  type `framenum`, and their number is in the field's `filter` (tested); in texts they come in many forms, such as
  "reply in N", "Response To: N", "in frame N" and "#N(96)". A reference to a frame that has left is shown without a
  link. Times are counted from the first frame of the capture; they come from the radio's own clock, so a radio that
  restarts is bridged, and absolute dates in Wireshark are not real.
- When frames leave while the list does not follow, it keeps showing the same frames, or the oldest ones left.
- A typed filter on `frame.number` uses the analyzer's own numbers. The guide says so.
- A device that was heard only in leaving frames, and not yet with a short address, is forgotten. Its frames stay unread
  until it announces itself again.

### 6.7 The board notices a vanished browser (firmware, needs the user's yes)

Closing the tab ends a capture at once. But a phone or computer that disappears without closing the connection is
noticed only when a send fails. On a quiet channel that can take until the time is up, and Thread stays off that long.
Today's download has the same flaw; longer captures and phones make it matter more.

- Proposed: `pcap_task` in `p4/components/device_api/device_api.c` turns on TCP keepalive for its connection with the
  values of `rcp_proxy` (10 s, then 3 tries every 2 s), so a vanished client is noticed within about 16 s. After a
  failed send it also closes the connection instead of handing it back to the server.
- Without it, everything else works the same, and the guide says that Thread can stay off until the time is up.

## 7. Errors when starting

| Case | Shown |
| --- | --- |
| Channel not empty and not 11 to 26 | Today's message; nothing is sent |
| Border router not running, or a capture already runs | Today's messages |
| The board answers with an error | The board's text, through `errorMessage()`; the form stays |
| No answer from the board within 10 s | The usual "No answer" text; the form stays; the status is read again, because the board may have started |
| Login needed | The same handling as every other request of the UI |

## 8. Behaviour (BDD skeleton)

The skeleton is in the plan, `docs/superpowers/plans/2026-12-26-browser-sniffer.md`, with each task. It was here too
until the revision; one place keeps the two from drifting apart.

## 9. Tests, docs and house rules

- **Unit tests** (Vitest) come from section 8, with a fake analyzer and a fake CDN.
- **The real analyzer** is used in unit tests (it runs in Node) and in the **end-to-end tests** (Playwright), which run
  under a host name so that the browser treats the page like a board's plain HTTP. `@goodtools/wiregasm` 2.1.0 (44 MB to
  download, 100 MB unpacked, byte for byte the CDN's files) goes into a test-only package of its own, so firmware builds
  do not download it. One test compares our pinned checksums with it. The flows: load and capture, CDN blocked, wrong
  checksum, Thread and Zigbee keys, crash and restart, leaving, phone size, and a rolling window with small numbers in
  which encrypted Thread frames stay readable.
- **Test captures** are made by scripts in `tools/`, for Thread and for Zigbee, with keys made up for them. That gives a
  list of what each frame is, which the filters are tested against, and needs no bench. Real traffic was decoded in the
  spike and is checked again on the board. No key or traffic of a real network goes into the repository.
- **On the board**, once, after review: a live Thread capture, the network's return after each
  way of ending, a tab closed during a capture, one real phone, and Safari if there is a device for it.
- **Docs:** `docs/sniffer.md` (the new way first, the internet need, keys), `docs/web-ui.md`, new screenshots, and
  `NOTICE` and the About page name Wiregasm, its licence and where it is loaded from.
- **`STYLEGUIDE.md`:** three lazy chunks instead of two (also in `check_size.mjs`). The dependency rule allows MIT,
  ISC, BSD, Apache-2.0 and OFL; it gets one exception for Wiregasm (GPL-2.0-or-later, compatible with this project's
  AGPL-3.0-or-later): loaded by the browser at run time and used in tests, never bundled into the firmware. Each lazy
  chunk has its own stylesheet.

## 10. What was tested, what was not

Tested in the spike, on plain HTTP:

- Chromium and Firefox load it from the CDN, ready 1 to 2 s after pressing the button on a fast connection.
- 1,894 frames of a real Thread network decode exactly as in desktop Wireshark.
- 2,000 generated Zigbee frames decode; no real Zigbee traffic was tried.
- A live capture from a board, reopened every second for 35 s; 150 reopenings without memory growth.
- Download progress, checksum refusal, and the worker in the sealed frame with no way to the board or the internet.
- The rolling window: teaching frames in front of a cut capture, hidden by a filter, and the origin column, in Wiregasm
  in Chromium; the repeated trimming in desktop Wireshark.

Tested after the reviews:

- The frame's navigation and its fix, in Chromium and Firefox.
- The crash packet, and opening the file with its records emptied.
- The filter behind "Not decrypted", the origins, split teaching frames and the settings of 6.4, on generated captures.
- Holding Back in Chromium: pressed twice, two steps at once, a second capture, a reload, one frame on a phone, a page
  opened directly.

Not tested: Safari, phones and their real Back button, slow computers, more than 50,000 frames, real Zigbee traffic,
encrypted Green Power frames.

## 11. Left to the builder

- Row heights, breakpoints and how the panes share a wide screen, close to the sketches.
- The message format between page and analyzer, and how the worker's source gets into the chunk. The spike's code is
  throwaway and not kept; section 6.4 has what it found out.

## 12. What the reviews changed

| Before | Now | Section |
| --- | --- | --- |
| The sealed frame alone keeps the analyzer in | The page also forbids the frame to navigate | 6.2 |
| Restarting decodes everything again | Frames that crash the analyzer are left out | 5.6 |
| Teaching frames for Thread only, one frame each | Also Zigbee keys, and all pieces of a split packet | 6.6 |
| A lost connection shows as an error | The page watches the board's status as well | 6.3 |
| "New capture" discards at once | Asks when the frames were not saved | 5.5 |
| Selecting a frame keeps following | It stops following | 5.4 |
| Thread test capture recorded on three boards | Generated by a script | 9 |
| Wiregasm as a dependency of the UI | In a test-only package | 9 |
| One stylesheet | One per lazy chunk | 6.5 |
| No firmware change | One small fix, if the user agrees | 6.7 |
| The login still to come | Merged, and part of this work | 5.7, 7 |
