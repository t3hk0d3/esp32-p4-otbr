# Behaviour inventory: old Topology page

This describes the old page as of master `4d5e4a44`. The map sections (3.3, 4.5, 4.11) are replaced by the map
spec, `2026-12-10-topology-map-layout-design.md`.

Sources (all under the worktree root):

- `p4/components/esp_ot_br_server/frontend/topology.html` (178 lines)
- `p4/components/esp_ot_br_server/frontend/static/topology.js` (2650 lines; cited below as `js:N`)
- `p4/components/esp_ot_br_server/frontend/static/device_common.js` (the helpers the page really uses; cited as `dc:N`)
- `tools/tests/test_topology_page.py` (2963 lines, 249 test functions, 259 cases with parameters; cited as `t:N`)
- `tools/tests/device_js.py`, `tools/tests/device_pages_harness.js`, `tools/topology_preview.py`
- `p4/components/mesh_scan/render.c` (the only place that defines the full JSON shape; `docs/api.md` does not)
- `docs/api.md` lines 33-34, 54-135; `docs/topology.md` (user doc; `docs/web-ui.md` only links to it)

Correction to the brief: `topology.js` uses nothing from `mgmt.js` or `api.js`. `api.js` is loaded only to draw the
nav. Every shared helper comes from `device_common.js` (`DeviceCommon` pure functions and `DeviceKit`).

Design specs that explain intent (not re-read here): `docs/superpowers/specs/2026-11-02-topology-page-design.md`,
`2026-11-03-trel-visibility-design.md`, `2026-11-04-device-info-design.md`, `2026-11-04-srp-details-design.md`.

Typography used verbatim below: `…` (U+2026), `–` (U+2013 en dash, the "no value" mark), `·` (U+00B7), `↳` (U+21B3).

---

## 1. Endpoints

### 1.1 Table

| Method, path | When | Interval | Timeout | Request body | Used response fields |
| --- | --- | --- | --- | --- | --- |
| `GET /device/topology` | once at page open (`js:2620`); then while a scan runs | 1000 ms after each answer while `state == "running"` (`POLL_MS`, `js:1351`); on failure 2 s, 4 s, 8 s, 16 s (`dc:125`: period x 2^failures, cap 30 s) | 5000 ms | none | the state object, 1.2 |
| `POST /device/topology` | "Load topology", "Load again" / "Load fresh" | never repeated by itself | 5000 ms | none | the state object; 202 **or** 200 accepted (`js:1622`) |
| `GET /device/names` | once at page open (`js:2614`) | none | 5000 ms | none | `hostname_live`, else `hostname` (trimmed; blank or not a string: none) |
| `POST /ping` | "Ping" beside an address in the dialog | none | 20000 ms | JSON `{"address": <addr>, "count": 4, "size": 32}`, header `Content-Type: application/json` | `error` (must be 0), `message`, `result.replies[]`, `result.statistics.{sent, received, loss_percent, rtt_min, rtt_avg, rtt_max}` |
| `GET /device/status` | (a) `kit.watchThread()`, (b) once after a 503 on POST | (a) every 10 s through the shared poller (backoff, quiet while the tab is hidden) | 5000 ms | none | `otbr_channel`, `mode`, `fault_reason` for the `#threadNotice` banner |
| `GET /device/network` | `kit.start()` trial banner | every 10 s (shared poller) | 5000 ms | none | `trial.remaining_s` |
| `POST /device/network/confirm` | "Keep new settings" in the trial banner | none | none | none | 200: "New settings kept."; else the shared error text |

The last three are shared page machinery (`DeviceKit`). The new SPA already has `shell/trial_banner.tsx`,
`state/poller.ts` and `shell/status_logic.ts`; whether they cover the Thread notice was not checked.

Any request that fails at the network level, or is aborted by its timeout, rejects with the message
`No answer from the device (the connection was closed or it is rebooting).` (`dc:395`). The body is parsed as JSON;
a body that is not JSON gives `body = null`.

### 1.2 State object of `/device/topology` (`render.c:617-651`)

- `{"state": "idle"}`
- `{"state": "running", "progress": {"routers", "queried", "children": {"total", "queried"}, "info": {"total", "answered", "sleepy_waiting", "wait_s", "awake_left", "done"}}}`.
  Older firmware has no `children`, no `info`, or an `info` without `awake_left` and `done`; the page handles all.
- `{"state": "done", "age_s": <seconds since the scan ended>, "result": {...}}`
- `{"state": "failed", "error": "busy" | "no_memory" | "stopped", "age_s"}`

`result` (every field the page reads; ignored fields in brackets):

- `partial` (bool)
- `network`: `name`, `channel`, `partition_id`, `leader_router_id`, `mesh_local_prefix` (`"fd..::/64"`), `this_rloc16`,
  `omr_prefixes` (array of `"prefix/len"`)
- `routers[]`, a router that answered: `rloc16`, `router_id`, `ext_address` (16 hex), `version` (optional), `leader`,
  `this_device`, `border_router`, `links[]` = `{router_id, lq_in, transport?}` (the firmware lists only `lq_in > 0`;
  `transport` = `{ieee802154: 0..255|null, trel: 0..255|null}`, only on this board's links), `addresses[]`,
  `responded: true`, `children_detail` (bool), `children[]`, `info?`
- `routers[]`, a router that did not answer (a "stub"): `{router_id, rloc16, responded: false, info?}`
- `children[]`: `rloc16`, `mode.rx_on_when_idle` [`mode.full_thread_device`, `mode.full_network_data`], `lq_in`,
  `addresses[]`, `addresses_reported: false` (only present when false), `info?`; and only when the parent's child table
  listed it ("detail"): `ext_address`, `timeout_s`, `connected_s`, `rssi_avg`, `rssi_last`, `link_margin_db`,
  `frame_error_pct` and `message_error_pct` (both optional even with detail), `version` [`age_s`, `csl`]
- `info` (routers and children): `state` (`answered` | `no_answer` | `cut_short` | `not_asked`), `eui64`, `vendor_name`,
  `vendor_model`, `vendor_sw_version`, `thread_stack_version`, `vendor_app_url` [`vendor_oui`]
- `srp_hosts[]`: `name`, `addresses[]`, `source` (rloc16 of the server), `lease_s` (only from this board's server),
  `ttl_s` (only from other servers) [`key_lease_s`], `services[]` = `{instance, type, port, source, txt (base64 of raw
  TXT RDATA, "" when none), txt_truncated}` [`subtypes`]
- `srp_servers[]`: `rloc16`, `this_board`, `state` (`answered` | `no_answer` | `cut_short`), `hosts` [`address`, `port`]

A result saved by older firmware may lack `srp_servers`, `info`, and the `txt`/`port`/`source` fields of services
(test fixture `R`: services are just `{instance, type}`). Everything must render without them (`t:2759`).

### 1.3 Scan lifecycle

State kept by the page: `scanning` (bool), `pollTimer`, `pollFailures`, `scanStarted` (ms), `last` (`{savedAt, result}`
or null).

**Page open** (`init`, `js:2606-2631`)

1. Probe localStorage, read nicknames and the saved result (see 3.4).
2. `GET /device/names` in the background. On 200 with a name: remember it; if a result is on screen, re-render
   everything (names, map layout). Failure: silent, the board keeps the label "This border router".
3. One `GET /device/topology`. It never starts mesh traffic.
   - 200: `last = pickLast(saved, body, now)` (4.9). If `state == "running"`: **join** the scan (`scanning = true`,
     `pollFailures = 0`, `scanStarted = now`, then the "follow" step below, not as a POST reply). Otherwise the start
     view with an empty note. A `failed` state at open is silent.
   - not 200, or a network error: `last = saved`, start view, empty note.
   - Until this answer (or its 5 s timeout) none of the three views is visible: only the page title shows.
4. The page never POSTs by itself (`t:1638`: 0 POSTs and 11 GETs in 10 s while a scan runs).

**Load** (`load`, `js:1615-1641`): ignored while `scanning`. Sets `scanning`, `scanStarted = now`, shows the loading
view with "Finding routers…" at once, then POSTs.

- 202 or 200 with a JSON body: follow it **as a POST reply**.
- 503: `scanning = false`, start view with an empty note, then `GET /device/status`. If that yields a Thread notice
  (no radio in OTBR mode), the banner explains and the note stays empty. Otherwise the note becomes
  `conflictText(503, body)`.
- any other status: `scanning = false`, start view with `conflictText(status, body)` (4.10).
- network error or timeout: `scanning = false`, start view with the error message of 1.1.

**Follow a state** (`follow(state, fromPost)`, `js:1557-1578`)

- `running`: render progress (2.3), schedule one GET after 1000 ms (a second timer is never armed).
- otherwise `scanning = false`, and:
  - `done` with a `result`: `age = Number(age_s) || 0`; `at = now - age*1000`; `last = {savedAt: at, result}`; save
    to localStorage (a failed save is silent); show the result. **Live or saved:** when the state is the POST's own
    reply, live only if `age <= 5` (`FRESH_AGE_S`, `js:1354`; `t:1683`, `t:1694`); a `done` that arrives by polling,
    or after joining at open, is always live whatever its age (`t:1711`, age 20).
  - `idle` while the page was scanning: start view with
    `The scan was interrupted (the board restarted). Load again.` (Also what a POST answered with `idle` shows.)
  - `failed`: start view with `failedText(error)`:
    - `busy`: `Another mesh scan is running, try again in a few seconds`
    - `stopped`: `The scan stopped: the Thread network went down`
    - `no_memory`: `The board ran out of memory for the scan`
    - anything else: `The scan failed (<error>)`, `The scan failed (unknown)` without an error
  - anything else: start view, empty note.

**Poll** (`poll`, `retry`, `js:1585-1606`): GET with a 5 s timeout. 200 with a body: `pollFailures = 0`, follow it.
Any other outcome: `pollFailures++`; at 5 (`POLL_GIVE_UP`) `scanning = false` and the start view says
`The board stopped answering. Load again when it's back.`; below 5 the next GET comes after
`1000 * 2^pollFailures` ms. Pinned timings: with every GET dropped the page gives up 31 s after the POST, after 5 polls
(`t:1741`); four drops then an answer carry on (`t:1779`).

Polling does not pause while the tab is hidden (unlike the shared poller).

**After the scan**: a failed scan, a conflict and a give-up keep `last` and the saved result untouched (`t:1722`);
"Show last result" stays available.

**Result age texts**: `clockText` (local `HH:MM`) and `agoText` (4.10) of `savedAt`. They are computed when the view
is rendered and never tick.

---

## 2. Page structure and texts

Document title: `Thread Border Router - Topology`. Body class `device-page`; container `max-width: 1240px`.

### 2.1 Head (always visible)

- `h1`: `Network topology`
- description: `Every Thread device this border router can see, how they connect, and their addresses.`
- right side, only in the loaded view (`#t-status`): the pill (`role="status"`, `aria-live="polite"`) and a primary
  button.
  - live: pill `Loaded at HH:MM`, green (`t-pill-live`: background `#e8f5ec`, text the LQI-3 green, a dot before the
    text); button `Load again`
  - saved: pill `Saved result from HH:MM, <ago>`, amber (`t-pill-saved`); button `Load fresh`
  - when `result.partial`: the pill text gets `, some routers didn't answer` appended
- `#threadNotice` banner (shared): `No radio is in Thread border router mode, so there is no Thread network.` or
  `No radio in OTBR mode: the radio that runs Thread is unavailable (<fault_reason>).` (the bracket only with a
  reason), each followed by the link `Open Radios` to `/radios.html`.
- Trial banner (shared): countdown `m:ss` + `left`, **`New network settings are on trial`**,
  `The board goes back to the previous settings unless you keep them from the management interface.`, button
  `Keep new settings`, a progress track; message line `New settings kept.` or an error.

### 2.2 Start view (`#t-start`, a centred "hero" card)

- a decorative 72x56 icon (a small mesh drawing)
- `h2`: `Map the Thread network`
- text: `Loading asks every router about its neighbors, children and addresses. It takes a few seconds and adds a little delay to Thread traffic while it runs.`
- last-result line: `Last result: HH:MM (<ago>), <N router(s)> and <M end device(s)>` (plural by count: `1 router`,
  `6 routers`, `1 end device`, `7 end devices`; routers include stubs), or `No saved result in this browser yet.`
- buttons: `Show last result` (outline, only when there is a last result), `Load topology` (primary)
- note (`role="status"`): the error texts of 1.3, always in the danger colour; empty otherwise

### 2.3 Loading view (`#t-loading`)

A spinner, a headline (`role="status"`), an optional progress bar, `Elapsed: N s` (whole seconds since `scanStarted`,
never negative; refreshed only when a poll answers). Headline and bar, first match wins (`js:1518-1549`):

1. `progress.info.total > 0`:
   - "newer" = `awake_left` and `done` are both numbers. `done = newer ? info.done : info.answered`.
   - waiting = newer ? (`awake_left == 0` and `sleepy_waiting > 0`) : (`sleepy_waiting > 0` and
     `sleepy_waiting >= total - answered`).
   - waiting: `Waiting for <N sleepy device(s)> (they answer when they next wake, up to M min)` with
     `M = ceil(wait_s / 60)`; with `wait_s <= 0` just `Waiting for <N sleepy device(s)> (they answer when they next wake)`
   - else: `Asking devices for details: <done> of <total>`
   - bar: `min(100, round(100 * done / total))%`
2. `progress.children.total > 0`: `Asking devices for their addresses: <queried> of <total>`, bar likewise
3. `progress.routers > 0`: `Asking each router about its children: <queried> of <routers>`, bar likewise
4. else `Finding routers…`, bar track hidden

Pinned examples: `t:2200-2266` (2 of 6 = `33%`; 4 of 6 = `67%`; 5 of 6 = `83%`; 1 of 4 = `25%`).

### 2.4 Loaded view (`#t-loaded`), in order

**Four tiles** (`js:1693-1725`), each a label, a value and sub lines:

| Label | Value | Sub line |
| --- | --- | --- |
| `Network` | `network.name` or `–` | `Channel <channel or –> · partition 0x<8 hex digits, unsigned>` (`partition –` when not a number) |
| `Devices` | total count | `<N router(s)> · <M end device(s)>, <K> of them sleepy` |
| `Leader` | display name of the first router with `leader`, or `–` | its `0xNNNN` (monospace); none without a leader |
| `Routable prefixes` | `None` when there are none; otherwise no value | one monospace line per OMR prefix, followed by the tag `global` or `ULA` when the prefix classifies so (4.1); no tag otherwise |

Pinned (`t:1815`): `Network MyThread Channel 15 · partition 0x4a1f2c07`,
`Devices 13 6 routers · 7 end devices, 5 of them sleepy`, `Leader Unknown 0x2400 0x2400`,
`Routable prefixes 2001:db8:4a2:1::/64 global fd7a:91c3:22e0:1::/64 ULA`.

**Map card**: title `Map`, hint `Click a device to open its details.`, the SVG (`role="group"`,
`aria-label="Network map"`) in a wrapper that scrolls horizontally, then the legend (static HTML, in this order):

`This border router` (orange rounded square) · `Router` (blue disc) · `Leader` (blue disc with a blue ring) ·
`Other border router` (blue disc with an orange ring) · `Didn't answer` (grey disc) · `End device` (white disc, solid
blue edge) · `Sleepy` (white disc, dashed blue edge) · `Link quality (LQI)` · line samples `3` (3 px solid green),
`2` (2 px solid amber), `1` (2 px dashed red) · **`3/2`** ` = in / out differ` · `Parent` (1.5 px grey line) ·
`TREL (tunnel over Ethernet)` (3 px dashed purple `#7b3fb5`; shown only while the map draws at least one TREL link).

Texts drawn inside the map: `BR` on the board's square; node labels (4.7 `mapLabel`); `didn't answer` (italic, second
label line of a stub); LQI badges (`3`, `2/3`); TREL badges `TREL NN%`; `Home network · Ethernet` in the home box.
Each node has an SVG `<title>` with the full name (the browser tooltip) and `aria-label="<name>, <type>"`.

**Devices card**: title `Devices`; filter chips (group `aria-label="Show"`): `All`, `Routers`, `End devices`, `Sleepy`,
each followed by its count; a search box (label `Search devices`, off screen; placeholder
`Search name, RLOC16 or address`); the table with headers `Device`, `Type`, `Connected via`, `LQI`,
`Routable addresses`.

Table row (`rowFor`, `js:2078-2103`):

- Device: a button with the display name, prefixed `↳ ` for a child; grey ("unnamed") style when the name is generic.
  Then a badge chip `This board` (this board) or `Leader` (a router that leads and is not this board). Then the kind
  line (4.6 `kindLine`) when not empty. Then a monospace sub line `0xNNNN · <ext address or –>`.
- Type: `Border router` (this board, also when it is a child; and any other border router), `Router` (router and
  leader), `Router (no answer)` (stub), `End device`, `Sleepy end device`.
- Connected via: a child shows its parent's display name. A router shows `<N router neighbor(s)>` (count of its
  links); a router other than the board whose link to the board carries `transport` gets a sub line with the transport
  text (4.3), e.g. `15.4 90% · TREL 22%, sends over 15.4`, the TREL figure red (`pref-low`) when TREL is below 15.4.
- LQI: the child's `lq_in` in its LQI colour, `–` for routers and when missing.
- Routable addresses: one line per global or ULA address: tag `Global` or `ULA`, the address (monospace), a `Copy`
  button (`Copied` / `Copy failed` for 2 s, then `Copy` again). With none: `Not reported` (grey) when the device did
  not report its addresses, else `None yet` (amber).

Below the table:

- empty state (`role="status"`): `No device matches '<query>'` when a search is active, else `No devices of this kind.`
- SRP hint (only with `srp_servers`): `Service records from <N SRP server(s)>: <list>.` where each item is
  `<server name> (<N device(s)>)` and the list is joined `a`, `a and b`, `a, b and c`. Server name: `this board`; else
  the router's display name when it has a real one; else `router 0xNNNN`.
- SRP warning (amber, `role="status"`), sentences joined by one space:
  - `no_answer`: `<Server name>'s SRP server didn't answer, so the devices registered there show without names.`
  - `cut_short`: `<Server name>'s SRP server's answer was cut short, so some devices registered there may be missing.`
  - the server name starts with a capital here (`This board`, `Router 0x7400`).

### 2.5 Device dialog (native `<dialog>`, modal, `aria-labelledby` the name; `max-width: 780px`)

Top to bottom:

1. close button, `aria-label="Close"` (an X icon)
2. `h2` name (grey when generic) and a link-style button `Rename` (only when the device has an ext address and the
   rename form is closed)
3. rename form (when open): label `Name for this device (kept in this browser only)`, a text input (`maxlength="64"`,
   `autocomplete="off"`), button `Save`, and the note
   `This browser can't save names. They last until the page is reloaded.` when localStorage does not work
4. chips: the type (as in the table); `This board` or `Leader`; the service kind `ESPHome`, `Matter`, `HomeKit` or
   `Border router` when the device's records describe it
5. two columns: the facts list; for routers a second column with `Router neighbors` and `Children`
6. raw records block (2.5.3)
7. the note `Vendor, product and device type are not in these records: Matter publishes them only while the device is in pairing mode.`
   (only for a Matter device without a commissionable record)
8. `Addresses` (2.5.4)
9. foot: link-style `Show on map`, button `Close`

#### 2.5.1 Facts, in this order (label: value)

1. `RLOC16`: `0xNNNN` (monospace)
2. `Ext. address`: the address or `–` (monospace)
3. service facts (`renderServiceFacts`, `js:2239-2289`); "summary" = the first matched SRP host that has a kind and
   carries TXT data:
   - `Device`: 4.6 `deviceText` (only when not empty)
   - ESPHome only: `Project`: `<project_name>` + ` <project_version>`; `Node name`: the `_esphomelib._tcp` instance
     (monospace)
   - Matter only: `Fabrics`: one line per fabric `<fabric id> node <node id>` (ids monospace); `Retry timing`: 4.6
     `timingText`
   - `SRP server` (only when `srp_servers` has this device's rloc16): `Yes, <N device(s)> registered · <state>` with
     state `answered`, `didn't answer`, `answer cut short` (an unknown state is shown raw)
   - `TREL`: `Advertised on its LAN` (when any of its services is `_trel._udp`)
   - `SRP host` (always present): `<host name>.default.service.arpa` (monospace) for the first matched host that is
     not a mere LAN advertisement; else `– (advertised on the LAN as <host name>)` when only such hosts match; else
     `Not registered`
   - `Registered with` (only with a registered host that names where it came from):
     - host has `lease_s`: `This board · lease ends in <duration>`
     - else, with a `source`: valid part = ` · record valid <duration>` when `ttl_s` is a number, else nothing;
       source is this board: `This board<valid>`; source is no device of the scan: `Router 0xNNNN<valid>`; otherwise
       a link button with the server's display name (opens that device) followed by `(0xNNNN)<valid>`
     - no `lease_s` and no `source` (older firmware): the fact is left out
   - `Services` (when it has any): one line per service type in first-seen order: the label (`ESPHome API`,
     `Web server`, `Matter`, `Matter commissioning`, `HomeKit`, `Thread border agent`, `Thread radio link (TREL)`; an
     unknown type shows the first instance name, else the type), the type (monospace), then, joined by ` · `:
     `port N` or `ports a, b` (distinct, in order), `N instances` (when more than one), `encrypted` (ESPHome API with
     `api_encryption`). The `_http._tcp` line of an ESPHome host with a port and an address under an OMR prefix gets
     a link `Open` to `http://[<address>]:<port>/` (`target="_blank"`, `rel="noopener"`).
4. device-info facts (`renderInfoFacts`, `js:2300-2344`), by `info.state`:
   - none, or `not_asked`, or any other state: nothing
   - `no_answer`: `Device info`: `no answer (sleepy device)` for a sleepy device, else `no answer`
   - `cut_short`: `Device info`: `not asked (scan time limit)`
   - `answered`:
     - `Hardware`: `<vendor> <model>` when both exist (vendor without the `RD:` prefix). With only one of them: that
       one, plus ` · <stack summary>` when the stack string is known. With neither: the stack summary. Omitted when
       nothing is known. Stack summary: `<vendor> <chip>` plus ` · <sdk> <version>` when the string has a version
       (`Silicon Labs EFR32 · SL-OpenThread 2.4.2.0`, `Espressif esp32c6`).
     - `Stack`: the raw `thread_stack_version` (when not blank)
     - `Software`: `vendor_sw_version` (when not blank)
     - `EUI-64`: `eui64` (monospace, when not blank)
     - `App URL`: a link (text and href the URL, `target="_blank"`, `rel="noopener"`) only when it matches
       `^https?://\S+$` case-insensitively; anything else as plain text, never a link
5. `Radio`: router `Full Thread device, always on`; child without `mode`: `–`; awake child
   `Always on, child of a router`; sleepy child `Off between polls, child timeout <timeout_s> s`, or just
   `Off between polls` without a timeout
6. `Thread version`: 2 = `1.1`, 3 = `1.2`, 4 = `1.3`, 5 = `1.4`, another number as is, none `–`
7. children only: `Parent`: link button with the parent's name; `LQI`: `lq_in` in its colour, or `–`
8. children with detail: `RSSI`: `avg <n> dBm, last <n> dBm` (`–` without the unit for a missing one);
   `Link margin`: `<n> dB` or `–`; `Frame errors` and `Message errors`: one decimal and `%` (`0.4%`, `0.0%`) or `–`;
   `Attached for`: a duration or `–`
9. children without detail: instead of 8, an amber paragraph under the list:
   `Details unavailable: its parent didn't report it` when the parent did give child detail, else
   `Details unavailable: its parent didn't answer`

Duration format (`dc:92`, already in the SPA as `lib/format.ts` `durationText`): `2 d 3 h`, `7 h 35 min`, `12 min`,
`40 s`. Pinned: 7012 s = `1 h 56 min`, 2940 s = `49 min`, 86400 s = `1 d 0 h`, 60 s = `1 min`.

#### 2.5.2 Router column (routers only; hidden for children)

- `Router neighbors`: one line per link of this router, in link order: a link button with the neighbour's name; then
  `LQI <n>` when both directions are equal, else `LQI <in> in / <out> out` in this router's own view, an unknown side
  as `–`; coloured by the link's quality. When the link carries `transport`: the transport text (4.3), and when it
  has a TREL preference the grey remark `link quality includes TREL frames`. The transport shows in the board's dialog
  and in the neighbour's.
- `Children`: one line per child: link button and `Sleepy` or `Always on`.
- An empty list reads `None`.

#### 2.5.3 Raw records

Shown only when a matched service carries a TXT string. A link-style button `Show raw records (<N>)`; when open it
reads `Hide raw records` and one table per service follows:

- caption: `<instance>.<type>` (monospace), then `· port <n> · from <server name> · cut short` (each part only when
  known; `cut short` for `txt_truncated`; the server name as in 2.4 but always lower-case form: `this board`,
  a display name, `router 0xNNNN`)
- one row per TXT entry: key, value. A key-only entry reads `no value` (grey); binary values as lower-case hex; an
  empty value as an empty cell
- a service without entries: one row `No TXT entries` (grey, spans both columns)

#### 2.5.4 Addresses

- Heading `Addresses`.
- Note when the device has no routable address: amber
  `No routable address yet. Hosts on your home network can't reach this device.`; or, grey, when it did not report
  its addresses: `This device didn't report its addresses.`
- One line per address: a tag (`Global`, `ULA`; internal ones greyed: `Mesh-local`, `RLOC`, `Link-local`, `Other`),
  the address (monospace), `Copy`, `Ping`. Routable ones always; internal ones only after the toggle. ALOC and
  multicast addresses are never listed.
- Toggle (only when there are internal addresses): `Show internal addresses (mesh-local, RLOC, link-local)` /
  `Hide internal addresses`.
- Ping output (`role="status"`): a line `ping <address>` (monospace), then `Pinging…`, replaced by the result lines
  (4.10 `pingSummary`), or `<message>` of the reply, or `Ping failed (<status>)`, or the network error text.

Footer of the page: `Free software under the GNU AGPL v3 or later.` and a link `Source code`.

---

## 3. Code map of `topology.js`

Two top-level parts: `TopologyLogic` (`js:13-1337`, an IIFE, 80 functions, no DOM, runs under node) and
`TopologyPage(env)` (`js:1343-2634`, 83 functions, one closure with all state). `js:2636-2650` exports and boots.

### 3.1 `TopologyLogic` (all pure)

| Lines | Part | Functions | Depends on |
| --- | --- | --- | --- |
| 16-18 | constants | `LAST_KEY`, `NAMES_KEY`, `SLEEPY_NOTE` | |
| 20-108 | IPv6 | `parseV6`, `parsePrefix`, `underPrefix`, `addressClass` | |
| 110-228 | data model | `sortedBy`, `hex4`, `devices`, `routerLinks` | |
| 230-265 | transport | `TREL_HIGH_PREFERENCE`, `sendsOver`, `transportParts`, `transportText` | `DeviceCommon.radioPref`, `preferenceParts` |
| 267-290 | TREL badge | `TREL_BADGE_SPOTS`, `trelBadgeSpot` | `overlaps` (layout) |
| 292-309 | link quality | `linkText`, `linkQuality`, `lqColor` | |
| 311-381 | TXT decoding | `b64Bytes`, `hexText`, `utf8Text`, `txtEntries` | |
| 383-520 | service summaries | `HAP_CATEGORY`, `BR_TYPES`, `txtText`, `txtInt`, `hostServices`, `ofType`, `xaOf`, `describeEsphome`, `describeMatter`, `describeHomekit`, `describeBorderRouter`, `describe` | TXT decoding |
| 522-658 | texts from summaries and info | `countOf`, `msText`, `stackInfo`, `deviceStack`, `infoText`, `vendorOf`, `infoName`, `appUrl`, `kindLine`, `deviceText`, `timingText`, `omrAddress` | IPv6, summaries |
| 660-787 | names | `has`, `sameExt`, `srpIndex`, `hostMatches`, `srpEntriesFor`, `lanAdvertised`, `srpHostsFor`, `serviceValue`, `friendlyName`, `nickname`, `nameInfo`, `displayName`, `isUnnamed`, `boardName` | summaries, layout constants `BOARD_LABEL`, `UNKNOWN_PREFIX`, `MATTER_PREFIX` |
| 789-828 | table rows | `matches`, `rows` | names |
| 830-1159 | map layout | 24 constants, `nodeHalf`, `mapLabel`, `footprint`, `boxAt`, `overlaps`, `crosses`, `badgeBox`, `crowding`, `placeFan`, `resolve`, `placeHome`, `layout` | `linkText`, `hex4`, `sortedBy` |
| 1161-1238 | browser storage | `isResult`, `savedResult`, `saveResult`, `loadNames`, `saveName`, `pickLast` | a storage object passed in |
| 1240-1286 | texts | `conflictText`, `pingSummary`, `pad2`, `clockText`, `agoText` | |
| 1288-1336 | exports | 46 functions (one is `DeviceCommon.trelLow`) and `BOARD_LABEL` | |

Used from `DeviceCommon` (pure): `radioPref`, `preferencePercent`, `trelLow`, `preferenceParts` (`dc:28-56`),
`nextDelay` (`dc:125`), `durationText` (`dc:92`), `threadNotice` (`dc:227`).

### 3.2 `TopologyPage` (DOM, events, requests)

| Lines | Part | Kind | Notes |
| --- | --- | --- | --- |
| 1350-1394 | constants and text tables | data | every user text not in the HTML; colours `ACCENT #b35c00`, `TREL_COLOR #7b3fb5` |
| 1396-1415 | state | state | `storage`, `storageOk`, `names`, `hostName`, `last`, `model`, `filter`, `selected`, `dialogOpen`, `showInternal`, `renaming`, `pingSeq`, `scanning`, `pollTimer`, `pollFailures`, `scanStarted`, `dimmables`, `rings`, `rowEls`, `rawOpen` |
| 1417-1470 | small helpers | mostly pure, but read `model`/`names` | `rlocText`, `plural`, `orDash`, `pctText`, `typeText`, `badgeText`, `counts`, `addresses`, `isRoutable`, `nameOf`, `mapName`, `unnamed`; DOM: `button`, `svg` |
| 1472-1494 | storage probe, clipboard | DOM/env | `probeStorage`, `copyText`, `copyButton` |
| 1496-1549 | views | rendering | `view`, `renderStart`, `renderProgress` (the progress rules are pure logic buried in rendering) |
| 1551-1641 | scan | requests, timers | `failedText`, `follow`, `schedulePoll`, `poll`, `retry`, `joinScan`, `load` |
| 1643-1725 | loaded view | rendering | `showResult` (builds `model`), `renderPill`, `renderAll`, `tile`, `renderTiles` |
| 1727-1924 | map | SVG rendering, events | `neighbourhood` (pure), `drawShape`, `drawNode`, `drawLink`, `drawTrelLink`, `drawUplink`, `renderMap`, `applyFocus` |
| 1926-2007 | service-record helpers | pure over `model` | `deviceByRloc`, `upper`, `routerName`, `serverName`, `serverOf`, `joinList`, `hasRecords`, `summaryOf`, `serviceItems`; rendering: `renderSrpNotes` |
| 2009-2115 | table | rendering, events | `renderChips`, `transportSpan`, `boardLinkOf`, `viaCell`, `viaText`, `addressCell`, `rowFor`, `renderRows` |
| 2117-2531 | dialog | rendering, events | `openDevice`, `onDialogClosed`, `linkButton`, `radioText`, `versionText`, `fact`, `mono`, `registeredWith`, `servicesFact`, `renderServiceFacts`, `stackSummary`, `renderInfoFacts`, `renderFacts`, `lqSide`, `renderRouterColumn`, `renderAddresses`, `txtTable`, `renderRaw`, `renderDialog`, `startRename`, `saveRename` |
| 2533-2567 | ping | requests | `clearPing`, `ping` |
| 2569-2634 | start | events, requests | `wire`, `init` |

Roughly 25 of the page's functions are pure text or selection rules that are only tested through the DOM today
(`typeText`, `badgeText`, `counts`, `failedText`, the progress rules, the pill text, `neighbourhood`, `routerName`,
`joinList`, `radioText`, `versionText`, `stackSummary`, `viaText`, `registeredWith`, the grouping in `servicesFact`,
the Hardware rule, `summaryOf`, `serviceItems`). The port should lift them into pure modules.

### 3.3 How the map is drawn

- **Inline SVG**, built with `createElementNS`. No canvas, no HTML overlay. `width`, `height` and
  `viewBox="0 0 W H"` come from the layout, so it draws at 1:1 pixels; the wrapper has `overflow-x: auto` and the SVG
  is centred (`margin: 0 auto`).
- **No pan, no zoom, no drag, no stored positions.** The only interactions are click / Enter / Space on a node, the
  `<title>` tooltip, and the dimming and ring described in section 5.
- Structure: `<svg>` holds two `<g>`: edges, then nodes. Draw order inside edges, bottom to top (`js:1884-1907`,
  pinned by `t:2885`, `t:2893`):
  1. parent lines (child to its parent): `#9a9a9a`, 1.5 px
  2. TREL curves with their badges
  3. the uplink: a dashed line from the board to the home box, the box and its text
  4. straight radio links with their LQI badges
  Then every node in device order.
- **Node shapes** (`drawShape`, `js:1751-1776`):
  - this board as a router: a 40x40 square, corner radius 10, fill `#b35c00`, stroke `#8a4700` 2 px, white bold `BR`
  - this board as a child: an 18x18 square, radius 4, same colours, no text
  - child: circle r 9, fill `#fff`, stroke `#1f5f99` 2.5 px; sleepy adds `stroke-dasharray="3 2"`
  - router: circle r 16, fill `#1f5f99`, stroke `#174a77` 2 px; a stub: fill `#9a9a9a`, stroke `#7a7a7a`
  - leader: an extra ring r 21, no fill, stroke `#1f5f99` (or `#9a9a9a` on a stub) 2 px
  - another border router: an extra ring at r = `nodeHalf` (21, or 26 outside a leader ring), stroke `#b35c00` 2.5 px
    (pinned `t:2169`: radii 16, 21, 26)
- **Node group** (`drawNode`): `<g class="t-node" tabindex="0" role="button" data-id=… transform="translate(x,y)">`,
  `aria-label="<map name>, <type>"`; the selection ring (hidden until selected): a 52x52 rounded square (radius 14)
  for the board as a router, else a circle of r = half height + 6, stroke the primary colour 3 px; a `<title>` with the
  full name; the label centred at `y = half + 15` (12 px for routers, 11 px for children); a stub gets a second line
  `didn't answer` at `y = half + 29`.
- **Radio link** (`drawLink`): a straight line in the LQI colour of the link's quality; 3 px when quality >= 3, else
  2 px; dashed `6 4` when quality <= 1. The badge at the rounded midpoint: a white pill `10 + 7 * characters` wide,
  16 high, radius 8, stroke `#e0e0e0`, the text bold 11 px in the same colour.
- **TREL link** (`drawTrelLink`, `js:1832-1852`): drawn for every shown link whose `transport.trel` is a number, when
  there is a board and a home box. A path `M board Q c1 home T neighbour` with `c1 = (board.x, home.y)`: it passes
  through the centre of the home box. Stroke `#7b3fb5`, 2.5 px, dashed `7 4`. Badge text
  `TREL <round(trel * 100 / 255)>%`, placed on the second half of the curve by `trelBadgeSpot` (4.5) with the mirrored
  control point `c2 = 2 * home - c1`; white pill with a purple stroke; the text purple, or the LQI-1 red `#c62828`
  when TREL's preference is below 15.4's.
- A link with `transport.ieee802154 === null` and a numeric `trel` gets **no** straight line (`t:2915`). A link over
  both radios gets both (`t:2866`).
- **Home box** (`drawUplink`): a dashed `6 4` line `#b35c00` 2 px from the board to the box centre; the box 170x26,
  radius 6, fill `#fff8f0`, stroke `#b35c00` dashed `4 3`; the text `Home network · Ethernet`. Drawn whenever the scan
  has this board (as a router or a child).

### 3.4 What is stored

localStorage only (the page also works when it throws or is null):

- `topology:last`: `{"saved_at": <ms>, "result": <the scan result>}`. Written on every `done` the page follows. Read
  at page open.
- `topology:names`: `{"<ext address>": "<nickname>"}`. The key is removed when the last nickname goes.
- `topology:probe`: written and removed once at open to learn whether storage works.

Nothing else persists: filter, search text, selection and view are page-life state.

---

## 4. Pure logic

### 4.1 Addresses (`js:20-108`)

- `parseV6(text)`: eight 16-bit groups or null. Accepts one `::`; each group 1-4 hex digits; without `::` exactly
  eight groups; with `::` it must stand for at least one group. No IPv4 tail, no zone id.
- `parsePrefix("addr/len")`: `{g, len}` or null; `len` 0..128 (`parseInt`, so `"64x"` passes as 64).
- `underPrefix(g, prefix)`: bitwise compare of the first `len` bits.
- `addressClass(addr, network)` returns, first match wins:
  1. not an address: `other`
  2. under any `network.omr_prefixes` entry: `global` when that prefix is in `2000::/3`, `ula` when in `fc00::/7`;
     an OMR prefix of another range does not classify, the search continues
  3. under `network.mesh_local_prefix`: interface id `0000:00ff:fe00:xxxx` gives `aloc` when `xxxx >= 0xfc00`, else
     `rloc`; any other gives `mleid`
  4. `fe80::/10`: `linklocal`
  5. `ff00::/8`: `multicast`
  6. else `other`
- `omrAddress(addresses, network)` (`js:648`): the first address (text as given) under any valid OMR prefix, or null.
  No global/ULA condition here.

### 4.2 Data model (`js:110-228`)

`devices(result)` returns one entry per router, stub and child. Routers in ascending `router_id`; after each router
its children in ascending `rloc16` (the fixture lists `0x5c02` before `0x5c01` on purpose).

| Field | Router | Child |
| --- | --- | --- |
| `id` | `"r" + router_id` | `"c" + rloc16` (decimal, e.g. `c9217`) |
| `kind` | `br` if `this_device`; else `stub` if `responded === false`; else `leader` if leader; else `router` | `br` if it is this board; else `sed` if sleepy; else `med` |
| `rloc16`, `ext` | as given; `ext` null when missing | same |
| `routerId` | its id | the parent's id |
| `parentId` | null | the parent's device id |
| `thisBoard` | `this_device === true` | no router has `this_device` **and** `rloc16 === network.this_rloc16` |
| `leader` | `leader === true` or `router_id === network.leader_router_id` | false |
| `borderRouter` | `border_router === true` | same as `thisBoard` |
| `otherBr` | `border_router` and not `this_device` (kind stays `router`/`leader`) | false |
| `sleepy` | false | `mode` present and `mode.rx_on_when_idle === false` |
| `responded` | `responded !== false` | true |
| `detail` | responded and `children_detail !== false` | `timeout_s !== undefined` |
| `child` | null | the raw child object |
| `addrs` | `addresses` or `[]` | same |
| `addrsReported` | true | `addresses_reported !== false` |
| `version` | the number, null when absent | same |
| `mode` | null | `mode` or null |
| `info` | `info` or null | same |

A stub that is the leader by `leader_router_id` keeps kind `stub` with `leader` true (grey disc, grey leader ring,
`Leader` badge).

`routerLinks(result)` returns `[{a, b, lqAB, lqBA, transport?}]`, sorted by the lower id then the higher:

- one link per unordered pair of **known** routers that at least one side lists; `a` is the lower router id. A link
  to an id with no router entry is dropped; a self link is dropped.
- `lqBA` = a's `lq_in` for b ("into a"); `lqAB` = b's `lq_in` for a ("out of a").
- a side its owner did not list is `0` when that owner answered, `null` when the owner is a stub (`t:420`, `t:425`).
- `transport` is copied only from the entry of the router with `this_device`, when present.

### 4.3 Link quality, colours, transport

- `linkText(link)`: one side null: the other as text. Equal sides: that number. Else `"<lqBA>/<lqAB>"`: in / out in
  a's view (`{lqAB: 3, lqBA: 2}` gives `2/3`).
- `linkQuality(link)`: the lower side; with one side null, the known side (never 0 for a stub link).
- `lqColor(q)`: `>= 3` `#1e7e34` (green), `2` `#a35f00` (amber), `1` `#c62828` (red), anything else `#5f5f5f` (grey).
- `radioPref(t, radio)` (`dc:28`): the number, or null.
- `preferencePercent(p)` (`dc:33`): `round(p * 100 / 255) + "%"` (255 = 100%, 230 = 90%, 220 = 86%, 55 = 22%).
- `trelLow(t)` (`dc:38`): both radios used and `trel < ieee802154` (raw values).
- `sendsOver(t)` (`js:239`): mirrors OpenThread's radio selector. Try TREL, then 15.4; a radio with null preference is
  no candidate; the first with preference >= 220 wins; if none reaches 220 the higher wins, a tie goes to TREL. Null
  when neither is used. Pinned (`t:2792`): (255, 255) TREL; (15.4 255, TREL 230) TREL; (210, 200) 15.4; (200, 200)
  TREL; (200, null) 15.4.
- `transportParts(t)`: `[{text, low}]`: `15.4 NN%` when 15.4 is used; ` · ` when both; `TREL ` and `NN%` (the figure
  alone carries `low` = `trelLow`) when TREL is used; and `, sends over TREL` or `, sends over 15.4` when both are
  used. `transportText` joins them: `15.4 100%`, `TREL 100%`, `15.4 100% · TREL 22%, sends over 15.4`,
  `15.4 100% · TREL 100%, sends over TREL`.

### 4.4 Service records (`js:311-658`)

**TXT decoding**

- `b64Bytes(text)`: bytes, or null unless a string whose length is a multiple of 4 and matches
  `^[A-Za-z0-9+/]*={0,2}$`.
- `hexText(bytes)`: lower-case hex, two digits per byte.
- `utf8Text(bytes)`: the string, or null when the bytes are not valid UTF-8 or the text has a control character
  (U+0000..U+001F, U+007F).
- `txtEntries(base64)`: entries in order from length-prefixed strings. Per string: split at the first `=`; the key
  must be non-empty printable UTF-8, else the string is skipped. No `=`: `{key, value: null, bytes: null}`. Else
  `bytes` = the raw value bytes and `value` = the text when printable UTF-8, else the same byte array. A length that
  runs past the end ends the list. Empty, missing or invalid base64: `[]`. (`"empty="` keeps `""`; `"=nokey"` is
  dropped.)

**Summaries**: `describe(host)` returns `{kind, ...fields, services}`; `services` always lists every service as
`{instance, type, port (number or null), source (number or null), txtTruncated, entries}`. The kind is the first that
applies:

1. `ESPHome` (a `_esphomelib._tcp` service; the first one is used): `name` (`friendly_name`), `version`, `board`,
   `platform`, `project` (`project_name`), `projectVersion` (`project_version`), `encrypted` (an `api_encryption`
   text exists), `apiPort`, `webPort` (port of the first `_http._tcp`, or null)
2. `Matter` (`_matter._tcp` or `_matterc._udp`): `fabrics` = one `{fabric, node}` per `_matter._tcp` instance named
   `<16 hex>-<16 hex>`; `sii`, `sai`, `sat`, `icd`, `tcp` = the first whole-number value of TXT keys `SII`, `SAI`,
   `SAT`, `ICD`, `T` over the operational then the commissionable services; `commissionable` = null without a
   `_matterc._udp` service, else from the first one `{vendorId, productId}` (from `VP` = `"<vid>"` or `"<vid>+<pid>"`),
   `deviceType` (`DT`), `deviceName` (`DN`)
3. `HomeKit` (`_hap._udp`, the first): `name` = the instance; `model` (`md`); `category` = `HAP_CATEGORY[ci]` for
   `ci` 1..36, else null; `paired` = null without `sf`, else `(sf & 1) === 0`
4. `Border router` (`_meshcop._udp` or `_trel._udp`): taken from the first `_meshcop._udp` service, else the first
   matching one; `name` = the instance only when it is a meshcop service; `vendor` (`vn`), `model` (`mn`),
   `threadVersion` (`tv`), `ext` = the 8-byte `xa` entry as hex
5. otherwise `kind: null`

`HAP_CATEGORY` (index = `ci`; copy verbatim from `js:384-390`): 1 Other, 2 Bridge, 3 Fan, 4 Garage Door Opener,
5 Lightbulb, 6 Door Lock, 7 Outlet, 8 Switch, 9 Thermostat, 10 Sensor, 11 Security System, 12 Door, 13 Window,
14 Window Covering, 15 Programmable Switch, 16 Range Extender, 17 IP Camera, 18 Video Doorbell, 19 Air Purifier,
20 Heater, 21 Air Conditioner, 22 Humidifier, 23 Dehumidifier, 24 Apple TV, 25 HomePod, 26 Speaker, 27 AirPort,
28 Sprinkler, 29 Faucet, 30 Shower Head, 31 Television, 32 Target Controller, 33 Wi-Fi Router, 34 Audio Receiver,
35 TV Set Top Box, 36 TV Streaming Stick.

`txtText(entries, key)` returns the first entry with that key only when its value is a string; `txtInt` accepts
`^\d+$` only.

**Device info**

- `stackInfo(string)`: `{vendor, chip, sdk, version}` or null. Three known shapes:
  - `SL-OPENTHREAD/<version>[_...]; <chip>; ...` gives `Silicon Labs`, chip, `SL-OpenThread`, version (the text
    between `/` and the first `_`, `;` or space; null when empty)
  - `openthread-esp32/...; <chip>; ...` gives `Espressif`, chip, `OpenThread`, version null
  - `OPENTHREAD/...; <chip>; ...` gives `OpenThread`, chip, `OpenThread`, version null
  - the chip must be non-empty; the patterns are case-sensitive and need the second `;`
- `infoText(v)`: trimmed string, `""` for a non-string.
- `vendorOf(info)`: `vendor_name` trimmed, a leading `RD:` removed, trimmed again.
- `infoName(info)`: `"<vendor> <model>"` only when both are non-empty after that; else null.
- `appUrl(url)`: the URL when it matches `^https?://\S+$` (case-insensitive), else null. A leading space fails.

### 4.5 TREL badge spot (`js:267-290`)

`trelBadgeSpot(home, c, q, w, avoid)`: points on the quadratic curve from `home` through control `c` to `q` at
`t = 0.5, 0.35, 0.65, 0.2, 0.8`, each rounded to whole pixels; the badge box is `w` wide and 16 high around the point.
Returns the first whose box overlaps none of `avoid` (overlap includes the 6 px gap of `overlaps`); when none is
clear, the `t = 0.5` one. Result `{x, y, box}`. The caller appends the box to `avoid`, so later TREL badges avoid
earlier ones. `avoid` starts as the LQI badge boxes of the straight links plus the home box.

Pinned (`t:2836-2855`): curve (0,0) (100,0) (100,100), `w = 60`: free gives (75, 25); a box at x 55..95, y 17..33
pushes it to (96, 64) with box x 66..126, y 56..72; a box covering everything gives (75, 25).

### 4.6 Labels and formatting

- `countOf(n, word)`: `1 fabric`, `2 fabrics`. (`plural` in the page is the same rule.)
- `msText(ms)`: below 1000 `"<ms> ms"`, else seconds rounded to one decimal without a trailing zero (`2 s`, `2.5 s`).
- `kindLine(summary, device)` (the grey line under a table name), parts joined by ` · `:
  - no kind: `"<vendor> <chip>"` of the device's known stack (`Silicon Labs EFR32`), else `""`
  - ESPHome: `ESPHome <version>` (or `ESPHome`), then the board
  - Matter: `Matter`, then `<N fabric(s)>` when it has fabrics, else `pairing mode` when commissionable
  - HomeKit: `HomeKit`, the category, then `paired` or `not paired` (nothing when unknown)
  - Border router: `Border router`, the vendor, `Thread <version>`
  - Pinned (`t:1278`): `ESPHome 2026.7.4 · esp32-c6-devkitc-1`, `Matter · 2 fabrics`, `HomeKit · Outlet · paired`,
    `Border router · Home Assistant · Thread 1.4.0`.
- `deviceText(summary)` (the dialog's `Device` fact):
  - ESPHome: `ESPHome <version> on <board> (<platform>)`; each part only when known; the platform only with a board
  - Matter: `Matter, paired with <N controller(s)>`; else `Matter, in pairing mode`; else `Matter`
  - HomeKit: `HomeKit <category>`, the model, `paired` / `not paired`, joined by `, `
  - Border router: vendor, model, `Thread <version>`, joined by ` · `
- `timingText(summary)`: `<SII> idle`, `<SAI> active`, `active for <SAT> after traffic`, each through `msText`,
  joined by `, `; `""` when none is known. Pinned: `800 ms idle, 2 s active, active for 4 s after traffic`.
- `mapLabel(text)`: longer than 18 characters: the first 17 and `…`.
- `rlocText(n)` / `hex4(n)`: four lower-case hex digits, `0x` prefix.
- `clockText(ms)`: local `HH:MM`, zero padded.
- `agoText(ms, now)`: whole minutes elapsed (never negative): 0 `just now`; under 60 `N min ago`; under 1440
  `N h ago`; else `N d ago`.

### 4.7 Names (`js:660-787`)

- `srpIndex(hosts)`: decodes every host once: `{isSrpIndex: true, list: [{host, sum, xa}]}` (`sum` = `describe`,
  `xa` = the `xa` of each meshcop/TREL service). Passing an index returns it unchanged. Every function below takes a
  raw list or an index. Pinned: after the index is built, no lookup reads a host's `services` again (`t:1256`).
- `srpEntriesFor(device, hosts)`: the index entries that belong to the device, those with a numeric `lease_s` (this
  board's server) first, order otherwise kept. A host belongs when:
  - one of its addresses equals one of the device's (compared as lower-cased text, not as parsed addresses), or
  - its name equals the device's ext address, case-insensitively, or
  - one of its meshcop/TREL `xa` values equals the ext address
- `srpHostsFor`: the same, as hosts.
- `lanAdvertised(host)`: no numeric `lease_s`, at least one service, and every service is `_meshcop._udp` or
  `_trel._udp`.
- `nameInfo(device, names, hosts, boardName)` returns `{text, generic}`; first that applies:
  1. the nickname: `names[device.ext]` (own property, non-empty; needs an ext address; the key is case-sensitive)
  2. this board: `boardName`, else `This border router`
  3. ESPHome `friendly_name` (looked up over every service of every matched host)
  4. the first `_hap._udp` instance name
  5. the first `_meshcop._udp` instance name
  6. the first matched host name that is not the ext address
  7. `infoName(device.info)`
  8. `Matter device 0xNNNN` when a matched host is a Matter device: **generic**
  9. `Unknown 0xNNNN`: **generic**
- `displayName` = `.text`; `isUnnamed` = `.generic` (never for this board or a nicknamed device).
- `boardName(body)`: `hostname_live`, else `hostname`, trimmed; null when blank or not a string.

### 4.8 Table rows (`js:789-828`)

- `rows(devices, filter, query, names, hosts, boardName)`: order: this board when it is a router, with its children;
  then the other routers in id order, each with its children. A board that is a child stays under its parent.
- filter: `all`; `routers` (no parent: routers, the leader, stubs, the board); `end` (has a parent); `sleepy`.
- query: trimmed; empty matches all. Otherwise a case-insensitive substring match against: the display name;
  `0xNNNN`; the ext address; every matched host name; the ESPHome friendly name (also when a nickname hides it);
  every address of the device; and from `info`: the vendor without `RD:`, the model, the stack string. Markup in a
  name is plain text (`<b>` matches the host named `<b>"x"</b>`, `t:582`).

### 4.9 Storage (`js:1161-1238`); none of these throws

- `savedResult(storage)`: `{savedAt, result}` from `topology:last`, or null when missing, not JSON, `saved_at` not a
  number, `result.routers` not an array, or `result.network` not an object, or when storage throws or is null.
- `saveResult(storage, result, nowMs)`: true, or false when storage throws.
- `loadNames(storage)`: `{ext: nickname}` keeping only non-empty string values; `{}` for anything unreadable or a
  JSON array.
- `saveName(storage, ext, name)`: trims; an empty name removes the nickname; removes the whole key when no nickname
  is left; false without an ext address or when storage throws.
- `pickLast(saved, boardState, nowMs)`: when the board's state is `done` with a valid result, its time is
  `nowMs - age_s * 1000`; it wins when there is no saved result or it is strictly newer. Otherwise the saved one, or
  null. The winner is kept in memory only; it is not written to localStorage at this point.

### 4.10 Request and result texts (`js:1240-1286`)

- `conflictText(status, body)`: 409 with a detail starting `mode `: `The Thread network isn't running (<detail>)`;
  409 with detail `mesh diagnostics are in use`: `Another mesh scan is running, try again in a few seconds`;
  otherwise the detail, else `body.error`, else `Request failed (<status>)`.
- `pingSummary(result, sleepy)`: lines: `<received> of <sent> replies` (from `statistics`, else the reply count for
  both); `Loss <percent>%` (rounded to one decimal, when a number); `min/avg/max <a>/<b>/<c> ms` (when at least one
  reply and `rtt_min` exists); and for a sleepy device `Sleepy devices answer when they next wake up.`

### 4.11 Map layout (`js:830-1159`)

`layout(devices, links, labels)` returns `{width, height, pos: {id: {x, y}}, home: {x, y, w, h} | null, ring}`.
`labels` maps a device id to its full map name; a missing one is estimated as `This border router` or
`Unknown 0xNNNN`. **Deterministic: no randomness, no time, no DOM measuring.** Text widths are estimates.

Constants (`js:832-845`):

| Name | Value | Meaning |
| --- | --- | --- |
| `LABEL_CHARS` | 18 | label cut |
| `CHAR_W_ROUTER`, `CHAR_W_CHILD` | 7, 6.5 | estimated px per character (12 px and 11 px text) |
| `LABEL_GAP`, `LABEL_H`, `BOX_GAP` | 4, 14, 6 | label offset and height; the gap every overlap test adds |
| `RING_MIN`, `RING_PER_ROUTER` | 150, 30 | router ring radius = max(150, 30 x other routers) |
| `STEPS`, `STEP_MAX`, `REPEL`, `ATTRACT` | 60, 20, 2000000, 250 | force relaxation |
| `FAN_R_MIN`, `FAN_R_STEP`, `FAN_R_MAX` | 60, 15, 240 | child fan radius |
| `FAN_ARC_MAX`, `FAN_STEP` | 270 degrees, 3 degrees | fan arc limit and angle step |
| `RESOLVE_ROUNDS` | 40 | overlap removal rounds |
| `HOME_W`, `HOME_H` | 170, 26 | home box |
| `HOME_R_STEP`, `HOME_ARC_STEP` | 12, 8 | home box search: ring spacing, spot spacing on a ring |
| `BR_RING_GAP` | 5 | the orange ring outside the disc or the leader ring |
| `MARGIN`, `MIN_WIDTH`, `MIN_HEIGHT` | 16, 320, 200 | canvas |

Helpers:

- `nodeHalf(d)`: board as a router 20; board as a child 9; child 9; router 16, leader 21, plus 5 for another border
  router (16, 21, 21, 26; `t:683`).
- `footprint(d, label)`: a box around the node centre: width = max(2 x half, cut label length x char width); from
  `-half` down to `half + 4 + 14` (`+ 28` for a stub, which has two label lines).
- `overlaps(a, b)`: axis-aligned overlap with both boxes grown by 6 px in total (strict `<`).
- `crosses(a, b, box)`: whether segment a-b passes through the box grown by 6 px (Liang-Barsky). Pinned `t:708`.
- `badgeBox(link, a, b)`: `10 + 7 x characters of linkText` wide, 16 high, at the unrounded midpoint.

Algorithm:

```
routers = devices without a parent, by router id
if none: return {320, 200, {}, home null, ring 0}

centre = the board if it is a router, else the first leader, else the first router   -> (0, 0)
others = the rest, in id order; ring = max(150, 30 * count)
other i starts at angle -90deg + 360deg * i / count on the ring (first one straight up, clockwise on screen)

usable = links with both ends placed;  movers = others that have a usable link
repeat 60 times (step = 0..59):
    every pair of routers pushes each other apart by REPEL / max(1, distance^2), along the line between them
        (two routers on the same spot push along +x / -x)
    every usable link pulls its ends together by distance^2 / ATTRACT
    each mover moves by its force, capped at 20 * (1 - step/60) px, then is pulled back onto the ring disc
        if it left it (distance from the centre > ring)
    (the centre and routers without links never move)

for each router with children (children by rloc16):
    direction = for the centre: the least crowded of 8 directions (down first, then in 45deg steps; crowding =
                sum over other routers of max(0, cos(angle difference)); a later direction wins only when
                smaller by more than 1e-9)
                for others: straight away from the centre
    fan: for radius 60, 75, ... 240:
        sweep: the first child at the start angle; each next child starts at the previous angle and steps on by
               3deg (at most 120 steps) until its footprint clears every sibling already placed
        pass 1 from `direction` measures the span; pass 2 starts at direction - span/2 (the fan is centred)
        accept when no child footprint overlaps the parent's and the span <= 270deg, or at radius 240

resolve overlaps: up to 40 rounds over all pairs in device order; stop after a round without a move
    mover = the later one; but a child moves rather than a router, and of two routers the centre never moves
    move along the axis with the smaller separation, away from the other box; a router takes its children along

home box (only when the scan has this board, router or child):
    obstacles = every footprint + the LQI badge box of every usable link
    lines     = every usable link + every parent line
    search rings of radius 12, 24, ... around the board; on a ring max(8, ceil(2*pi*r / 8)) spots, starting straight
    below and alternating to either side; take the first spot where the 170x26 box overlaps no obstacle and no line
    crosses it. The search ends at the farthest obstacle + 170 + 6 at the latest.

bounds = all footprints and the home box; width = max(320, ceil(extent + 32)), height = max(200, ceil(extent + 32))
shift everything so the content is centred, then round every position to whole pixels
```

Note: the home-box search treats a TREL-only link as a straight line with a badge although the page does not draw
it straight. The TREL curves themselves are not part of the layout.

### 4.12 Pure rules inside the page (to lift out)

- `counts(devices)`: `{total, routers (no parent), end, sleepy}`.
- `typeText`, `badgeText`: see 2.4.
- `addresses(d)`: `[{addr, cls}]` without `multicast` and `aloc`; routable = `global` or `ula`.
- `neighbourhood(id)`: the device, every router linked to it, its children and its parent.
- `routerName(rloc16, thisBoard)`: `this board`; the display name when the device exists and is not generic;
  else `router 0xNNNN`.
- `summaryOf(d)`: the summary of the first matched host that has a kind **and** carries a TXT string in some
  service. So a result from older firmware has names from host names and types but no kind line, chip or `Device`
  fact.
- `serviceItems(d)`: the services of all matched hosts (this board's records first), de-duplicated by
  `instance|type`, each with its host, its host summary and `raw` (its TXT is a string).
- `boardLinkOf(d)`: the link between router `d` and this board when it carries `transport`.

---

## 5. Interactions

| Action | Effect |
| --- | --- |
| Open the page | 1.3 "Page open". Start view, or the loading view when a scan is running. |
| `Load topology`, `Load again`, `Load fresh` | 1.3 "Load". Ignored while a scan is followed. |
| `Show last result` | Shows `last` as a saved result (amber pill, `Load fresh`). No request (`t:1796`). |
| Click a map node, or Enter / Space on a focused node | Opens the dialog for it. The key's default action is prevented; other keys do nothing (`t:1848`). |
| Hover a map node | Pointer cursor and the browser tooltip with the full name. Nothing else. |
| Keyboard focus on a node | The selection ring shows in the router colour (CSS `:focus-visible`). |
| Click a name in the table | Opens the dialog for it. |
| Open a device (`openDevice`, `js:2119`) | Unknown id: nothing. For a different device, or when the dialog was closed: `selected` = it, internal addresses hidden, raw records closed, rename form closed, ping output cleared. Then render the dialog, `showModal()` if not open, apply focus. |
| While the dialog is open | Everything outside the device's neighbourhood is dimmed to 18% opacity: a node is lit when in the neighbourhood; a radio or TREL link only when the device is one of its ends; a parent line when the device is its child or parent; the home box and its line only for the board. The selected node shows its ring and its table row is tinted. (`t:1865`, `t:1873`) |
| Link buttons in the dialog (neighbour, child, `Parent`, the server in `Registered with`) | Switch the dialog to that device (same reset as opening); the map focus follows (`t:1921`). |
| Close: the X, `Close`, Esc, a click on the backdrop | The dialog closes; nothing is dimmed; the rename form closes; the ping output clears. The ring and the row tint **stay** on the last device (`t:2023`, four cases). |
| `Show on map` | Closes the dialog and scrolls the map card into view (`behavior: smooth`, `block: start`). |
| `Rename` | Opens the form with the current nickname (empty when none) and focuses the input. |
| `Save`, or Enter in the name input | Trims the text; stores it under the ext address (empty removes it); also keeps it in memory so it works for the page's life when storage fails; closes the form; re-renders tiles, map (the layout is redone, label widths changed), chips, rows, SRP notes and the dialog (`t:1997`: dialog title, table name, map label, and the `Connected via` cell of its children all change). |
| Filter chip | Sets the filter, re-renders chips (`aria-pressed`) and rows. Chip counts ignore the search text. The filter survives a reload of the result. |
| Typing in the search box | Re-renders the rows on every input event; the empty state text follows. |
| `Copy` (table or dialog) | Writes the address through `navigator.clipboard.writeText`; without it (plain http) a hidden read-only textarea and `execCommand('copy')`, placed inside the dialog while it is open. The button reads `Copied` or `Copy failed`, and `Copy` again after 2000 ms. |
| `Ping` | 2.5.4. A new ping, a device switch or a close makes an older answer be ignored (sequence counter). The request itself is not aborted. |
| Internal-addresses toggle | Re-renders only the address list. |
| `Show raw records (N)` / `Hide raw records` | Re-renders only the raw block. |
| `Keep new settings` (trial banner) | Shared: POST confirm, message, refresh. |
| A new result arrives | The selection is kept when the device still exists, else cleared. |
| `/device/names` answers late | Everything is re-rendered with the board's hostname. |

There is no pan, zoom, drag, node pinning, auto refresh, sorting or column toggling.

---

## 6. Old tests

File: `tools/tests/test_topology_page.py`. Pure tests run a JS expression under node with `L = TopologyLogic`
(`logic()`); page tests run `TopologyPage` against the fake DOM, fetch, clock, localStorage and clipboard of
`device_pages_harness.js` (`scenario()`).

Totals: **5 classes, 249 test functions, 259 cases** (three parametrised tests add 3 + 4 + 3).

| Class | Functions (cases) | Needs |
| --- | --- | --- |
| `TestTopologyLogic` | 130 | pure, except 3 page tests and 1 source check (marked below) |
| `TestTopologyPage` | 100 (103) | DOM |
| `TestTrelTransport` | 6 (13) | pure |
| `TestTrelBadgeSpot` | 3 | pure |
| `TestTrelMap` | 10 | DOM (the class has no `needs_node` mark, unlike the others) |

Pure: 135 functions (142 cases). DOM: 113 functions (116 cases). Source check: 1.

### 6.1 Fixtures (to port)

- `R`: 6 routers, 7 children, `partial: true`. Leader `0x2400` (id 9, one sleepy child); `0x5c00` (id 23,
  `children_detail: false`, two children without detail, `0x5c01` awake with `addresses_reported: false`, listed
  after `0x5c02`; it also lists a link to the unknown router 99); this board `0x8800` (id 34, three children: awake
  with a global address, sleepy with a ULA, sleepy with only mesh-local and link-local); `0xa000` (id 40, one sleepy
  child whose address matches the SRP host `kitchen-plug`); `0xd400` (id 53, another border router, no links, no
  version); the stub `0xdc00` (id 55). SRP hosts in the old shape: `kitchen-plug` and a host named `<b>"x"</b>`.
  5 links; LQI badges in order `2`, `3`, `1/3`, `3/0`, `2`.
- `B`: `R` with the board demoted; this board is the child `0xa002` of router 40.
- `M`: the real mesh of 2026-11-03: board between another border router and the leader, a router on a weak link.
- `SH`: the "screenshot" mesh: the board linked to three routers that all have children.
- `TR`: `R` with `transport` on the board's links: to the leader `{ieee802154: 230, trel: 55}`, to router 40
  `{ieee802154: null, trel: 255}`.
- `SRP_FIXTURE` (`HOSTS`, `DEVS`): nine hosts with real TXT data: a meshcop host of the HA border router (LAN
  address), an ESPHome device, a Matter device on two fabrics (host named after its ext address), the HA border
  router's own SRP host, a HomeKit outlet, a commissionable Matter device, a Matter ICD, a printer (`_ipp._tcp`),
  and this board's own host.
- `SV`: a four-router result with those hosts and two `srp_servers`; `IR`: `SV` with `info` on every device.
- TXT blobs: `ESPHOME_TXT`, `MATTER_TXT`, `MATTER_T_TXT`, `MESHCOP_TXT`, `HOMEKIT_TXT`, `MATTERC_TXT`, `ICD_TXT`,
  `ODD_TXT`, `BOLD_TXT`; stack strings `STACK_SL`, `STACK_ESP`, `STACK_POSIX` (`t:185-268`).

### 6.2 `TestTopologyLogic` (130)

**addressClass (8)**
- global OMR prefix: `global`
- ULA OMR prefix: `ula`
- mesh-local with IID `0:ff:fe00:5c00`: `rloc`
- mesh-local with IID `0:ff:fe00:fc00`: `aloc`
- other mesh-local: `mleid`
- `fe80::`: `linklocal`
- `ff03::1`: `multicast`
- an address under no known prefix, and text that is no address: `other`

**devices (5)**
- the exact list of 13 `[id, kind, parentId, rloc16]` for `R`, in order
- only the board router is flagged; a stub has no ext, no addresses, `responded` false; a missing version is null;
  `detail` follows `children_detail` / `timeout_s`; `child` keeps the raw figures; `sleepy` from the mode
- with no `this_device` router, the child with `this_rloc16` is the board, kind `br`, exactly one
- `addrsReported` false only for a child with `addresses_reported: false`
- another border router keeps kind `router` / `leader` and has `otherBr`; board, plain routers, stubs, children do not

**routerLinks (4)**
- two sides paired, lower id first, `lqAB` / `lqBA` assigned as in 4.2
- a side nobody listed is 0
- a stub's side is null, not 0
- a link to an unknown router id is dropped (5 links in `R`)

**linkText (3)**: equal sides one number; different sides `in/out` in a's view; only the known side of a stub link

**linkQuality (2)**: the lower side; the known side of a stub link

**displayName (7)**
- the nickname for the ext address wins
- the SRP host sharing an address names the device
- fallback `Unknown 0x5c01`
- this board without nickname or host: `This border router` (as a router and as a child)
- this board with a board name: that name; a nickname still wins
- `boardName`: `hostname_live`, else `hostname`; blank, missing, non-string: null
- this board with a nickname: the nickname

**rows (7)**
- `all`: the board, its children, then routers by id with their children
- `routers`: six rows in that order
- `end`: seven children in that order
- `sleepy`: five sleepy children
- a board that is a child sits under its parent in RLOC16 order; no leading board row
- a query matches name, `0x5C01`, `5c01`, the ext address, an address, a nickname; case-insensitive; no match: empty
- a query `<b>` matches the host named with markup, as plain text

**layout (21)**
- the same input twice gives identical output
- the board is the centre: every other router more than 60 px away
- with the board a child, the leader is the centre and the board child has a position
- every child lies 40 to 160 px from its parent (7 children)
- one router gives 320x200; all positions lie inside the map; 16 routers give a larger map than the fixture
- no devices: `{width: 320, height: 200, pos: {}, home: null, ring: 0}`
- the fixture fits 800x600, board as a router or a child
- the home box centre is within 120 px of the board (router and child)
- the linkless stub stays within the ring radius (+1) of the centre
- no two label boxes overlap (both fixtures)
- `nodeHalf` of router, other BR, leader, leader + other BR: 16, 21, 21, 26
- the home box overlaps no footprint on mesh `M` and lies inside the map
- on `SH`, `M`, `R`, `B`: no drawn line passes through the home box and no LQI badge overlaps it
- `crosses`: across the box true, ending inside true, 20 px above false, parallel 10 px beside false
- on the four fixtures no free spot is more than 12 px nearer the board than the one taken
- a board ringed by 8 fully linked routers with 14 children: the box overlaps nothing, lies inside, and the map grew
  for it
- `mapLabel`: 23 characters cut to 17 + `…`; `This border router` (18) unchanged
- **page test**: the board's map label is `BOARD_LABEL` = `This border router`
- **page test**: with `/device/names` answering `otbr-attic`, the map `aria-label` (`otbr-attic, Border router`), the
  table row and the dialog title use it
- **page test**: with `/device/names` failing (500): `This border router, Border router`
- **source check**: `topology.js` does not contain `Math.random`

**savedResult / saveResult (3)**
- a saved result round-trips with its time; the stored key is `saved_at`
- null for: empty storage, not JSON, `{}`, `[]`, `null`, `42`, a non-object result, a non-number `saved_at`, the
  key spelled `savedAt`, a bare result, a throwing storage
- `saveResult` returns false on a throwing storage, true otherwise

**names (4)**
- `saveName` trims and stores; `loadNames` reads it
- an empty name removes that nickname only
- `loadNames` is `{}` for empty, garbage, an array, a throwing storage
- `saveName` returns false on a throwing storage

**pickLast (2)**
- a newer board result wins, timed `now - age_s * 1000`
- otherwise the saved one: board result older; board running; board failed; nothing saved and board idle: null;
  nothing saved and board done: the board's

**conflictText (3)**: `mode DISABLED`; `mesh diagnostics are in use`; another detail passes through

**pingSummary (2)**: `3 of 4 replies`, `Loss 25%`, `min/avg/max 5/7/9 ms`; a sleepy device with no replies gets the
loss line and the sleepy note last, no min/avg/max

**clockText / agoText (2)**: `09:05`, `23:41`; ages 0, 59 s, 60 s, 38 min, 59 min, 60 min, 5 h, 24 h, 50 h, -5 s give
`just now`, `just now`, `1 min ago`, `38 min ago`, `59 min ago`, `1 h ago`, `5 h ago`, `1 d ago`, `2 d ago`,
`just now`

**lqColor (1)**: 3, 2, 1, 0 give `#1e7e34`, `#a35f00`, `#c62828`, `#5f5f5f`

**txtEntries (7)**
- the recorded ESPHome TXT: ten keys in order, the first and last values
- a key-only entry: `{key: "at", value: null, bytes: null}`
- `empty=` keeps `""`; `=nokey` is dropped; markup stays text
- a binary value (`xa`) is a byte array; `hexText` gives `7e287c8b8b140ee6`
- a text value keeps its raw bytes too
- `""`, undefined, null, `AA=A`, `@@@@`, `AA==`, `Zm9v!` all give `[]`
- a length past the end ends the list after the entries before it

**describe (12)**
- the ESPHome host: every field
- ESPHome without `api_encryption`: not encrypted; no web port; no board
- Matter on two fabrics: two `{fabric, node}`, SII 800, SAI 2000, SAT 4000, ICD null, T 0 from the record that has it
- Matter with `ICD=1`
- commissionable Matter: vendor 4447, product 40961, device type 266, name `Smart Plug`, no fabrics
- HomeKit: name, model, category `Outlet`, paired
- HomeKit categories 1, 2, 36 named, 37 null; `sf=1` means not paired
- HomeKit without `sf`: paired null
- meshcop: name, vendor, model, Thread version, ext from `xa`
- an unknown type: kind null, the service with port, source and entries
- every service is listed, `_http._tcp` with no entries
- a host from older firmware (no `txt`, no port): kind from the type alone, nothing decoded, no error

**srpHostsFor (5)**
- match by a shared address
- match by a host named after the ext address, in either case
- match by `xa` of a `_meshcop._udp` or `_trel._udp` service; not by `xa` in another type
- every match is returned, this board's record (with a lease) first
- no match, or no hosts: `[]`

**displayName with service records (10)**
- the nickname wins over the records
- the ESPHome `friendly_name`
- the HomeKit instance name
- the meshcop instance name, before the router's own SRP host name
- only a host named after the ext address: `Matter device 0x3000`
- such a host without Matter records (none, or `_http._tcp`): `Unknown 0x3000`
- a host with no naming record: the host name (`printer`)
- no match: `Unknown 0x5c00`; this board stays `This border router` even with its own SRP host
- name sources are read on any service of the host (`_matter._tcp` first, `_hap._udp` second: the HomeKit name)
- across two matched hosts, ESPHome beats HomeKit whatever their order

**isUnnamed (3)**: generic Matter and Unknown names are unnamed; friendly, meshcop and host names are named; a
nickname and this board are named

**srpIndex (2)**: hosts are decoded once for many lookups; an index passed in is returned as is

**kindLine (2)**: the line per kind (4.6) and `""` for no kind; HomeKit without `sf` says nothing about pairing

**device info (11)**
- `stackInfo` of the three recorded strings
- `stackInfo` of an unknown string, `""`, null, undefined, a number: null
- `infoName`: vendor + model; `RD:Acme` + `Lamp` = `Acme Lamp`; null for vendor only, `RD:` only, model only, null,
  an info without strings
- the info name names a device (`Home Assistant OTBR`, not generic); none without info; the board keeps its hostname
- an SRP name beats the info name
- the info name beats the `Matter device` fallback and is not generic
- `kindLine` without an SRP kind falls back to `Silicon Labs EFR32` / `Espressif esp32c6`; an SRP kind wins; unknown
  stack, no info, no device: `""`
- search matches the vendor name, the model and the stack string
- search ignores the `RD:` prefix: `rd` and `rd:` find nothing; `acme` finds `RD:Acme`
- `appUrl`: `https://...` and `HTTP://...` pass; `javascript:`, `data:`, no scheme, `""`, null, a leading space: null
- `devices` carries `info` through for routers and children, null by default

**omrAddress (2)**: the first address under an OMR prefix, skipping mesh-local and link-local; null without a match,
without prefixes, without addresses

**rows search with service records (2)**: the ESPHome friendly name matches, also behind a nickname; the name of a
second matched host matches

### 6.3 `TestTopologyPage` (100 functions, 103 cases; all DOM)

**init (4)**
- no saved result, board idle: start view, only `Load topology`, `No saved result in this browser yet.`, 1 GET, 0 POST
- a saved result: both buttons and `Last result: HH:MM (38 min ago), 6 routers and 7 end devices`
- board running: loading view, `Finding routers…`, then `Asking each router about its children: 2 of 5` after 1 s,
  one GET per second
- board running: no POST ever; 11 GETs in 10 s

**Load topology (10)**
- click: 1 POST, loading view, no GET for 999 ms, a GET at 1000 ms and each second after; the progress text follows
- `done`: the result is stored with its time, loaded view, green `Loaded at HH:MM`, `Load again`, polling stops
- a POST answered `done` with `age_s` 5: green pill at the board's end time
- a POST answered `done` with `age_s` 600: amber `Saved result from HH:MM, 10 min ago`, `Load fresh`; `age_s` 6 too
- a followed scan whose `done` arrives by polling with `age_s` 20: green
- `failed` / `stopped`: its text in the start view; the saved result is untouched and still offered
- 409 `mode SNIFFER`: `The Thread network isn't running (mode SNIFFER)`, start view, no polling
- every GET dropped: after 40 s the give-up text, 6 GETs in total, none in the next 60 s; `Load topology` POSTs again
- a GET answering `idle` mid-scan: the interrupted text, polling stops (3 GETs), `Load topology` works again
- four dropped GETs then answers: still loading at 31 s with the progress text; loaded 1 s later; 7 GETs

**Show last result (1)**: amber pill `Saved result from HH:MM, 38 min ago`, `Load fresh`, no request

**loaded view (12)**
- a partial result: the pill ends `, some routers didn't answer`
- the four tile texts (2.4)
- map nodes: `tabindex="0"`, `role="button"`, `aria-label` `Unknown 0x2400, Router` and
  `This border router, Border router`; 13 of them
- a click on a map node opens the dialog for it
- Enter and Space open it with the default prevented; another key does not
- a click on a table name opens the dialog
- with `0x5c00` open: it, its two link neighbours and its two children are lit; routers 40 and 53 and another
  router's child are dimmed
- only the picked device's row is tinted
- the `Sleepy` chip: five rows, `aria-pressed="true"`, chip texts `All 13`, `Routers 6`, `End devices 7`, `Sleepy 5`
- search `kitchen`: one row, no empty text; `zzz`: no rows and `No device matches 'zzz'`
- `Copy`: the address reaches the clipboard, the button reads `Copied`
- a refusing clipboard: `Copy failed`

**dialog (15 functions, 18 cases)**
- neighbour, child and parent links switch the device; the map dimming follows; the dialog stays open
- neighbours of the leader: `Unknown 0x5c00 LQI 2`, `This border router LQI 3`, `Unknown 0xa000 LQI 1 in / 3 out`
- map badges `2`, `3`, `1/3`, `3/0`, `2` agree with the dialog of the lower router (`1/3` = `LQI 1 in / 3 out`)
- a link to a stub: the badge shows only the known number, green solid line; the dialog shows
  `LQI 3 in / – out` on the answering side and `LQI – in / 3 out` on the stub's
- `Ping`: one POST `/ping` with `{address, count: 4, size: 32}` and the JSON content type; then
  `ping <addr>`, `3 of 4 replies`, `Loss 25%`, `min/avg/max 5/7/9 ms`, and the sleepy note
- `Rename` + `Save` with ` Hall light `: stored trimmed under the ext address; dialog, table, map and the
  `Connected via` cell of its child show it
- `Save` with an empty name: the key leaves storage, the name falls back to `Unknown 0xa000`; the form opened with
  the old nickname
- close by X, `Close`, Esc, backdrop (**4 cases**): closed, nothing dimmed, the ring and the row tint stay, no other
  ring
- `Show on map`: closed, the map card scrolled into view once
- a child under a router without child detail: `Details unavailable: its parent didn't answer`, no `RSSI`
- a child without detail under a router with child detail: `Details unavailable: its parent didn't report it`
- a child with detail: `Parent Unknown 0xa000`, `LQI 3`, `RSSI avg -61 dBm, last -63 dBm`, `Link margin 39 dB`,
  `Frame errors 0.4%`, `Message errors 0.0%`, `Attached for 1 d 0 h`,
  `Radio Off between polls, child timeout 240 s`, `SRP host kitchen-plug.default.service.arpa`
- missing values: `Thread version –` (router without a version), `Ext. address –` (stub)
- no routable address: the amber note; hidden for a device with one
- the toggle: none listed at first for the leader; then `RLOC … Copy Ping` and `Link-local … Copy Ping`; the ALOC
  never; the button text flips

**unreported addresses and other border routers (7)**
- table: `Not reported` in the grey style for a child that did not report; `None yet` for another
- dialog: `This device didn't report its addresses.` without the amber style; the amber note for another
- table type: `Border router` for another border router, `Router` for the leader and a plain router
- dialog chips: `Border router` for another border router, `Router` for a plain one
- map: one orange ring (`#b35c00`) on another border router, none on a plain router or the board; its `aria-label`
  ends `, Border router`; the legend HTML has `Other border router`
- a leader that is another border router keeps three circles: r 16, r 21 blue, r 26 orange
- loading view: the router step text, then `Asking devices for their addresses: 1 of 4` with the bar at `25%`

**device info (18)**
- loading with `info` (older counters): `Asking devices for details: 2 of 6` at `33%`; then the waiting texts with
  `up to 4 min`, `1 sleepy device … up to 1 min`, without `up to` at `wait_s` 0; `info.total` 0 falls back to the
  address step
- loading with `awake_left` / `done`: `3 of 6` at `50%`; waiting once `awake_left` is 0 (bar `67%` on `done`); back to
  `Asking devices for details: 5 of 6` at `83%` when an awake device is left again
- loading without `awake_left`: the older rule, bar on `answered`
- loading without `info`: the two earlier texts
- dialog: `Hardware`, `Stack`, `Software`, `EUI-64` of an answered border router
- only a stack string: `Hardware` = `Silicon Labs EFR32 · SL-OpenThread 2.4.2.0`, `Stack` raw, the others absent
- a lone vendor name: `Eve Systems · Silicon Labs EFR32 · SL-OpenThread 2.4.2.0`
- a lone model: `Eve Model · Silicon Labs EFR32 · SL-OpenThread 2.4.2.0`
- vendor `RD:` and an Espressif stack: `Espressif esp32c6`
- an `https` app URL is a link with `rel="noopener"`
- a `javascript:` app URL is plain text, no link
- markup in vendor strings is text (`<b>x</b> <i>y</i>`), no elements made
- a sleepy child that did not answer: `Device info` = `no answer (sleepy device)`
- an awake child that did not answer: `no answer`
- a device cut short: `not asked (scan time limit)`
- a device `not_asked`: none of the six info facts
- a result without `info`: none of the six info facts
- table: a device is named by its info; a child with only a stack shows the kind line `Silicon Labs EFR32`; an SRP
  kind wins over the stack (`Matter · 2 fabrics`)

**storage unavailable (1)**: with a throwing localStorage: no saved result, a load still works, the dialog shows the
names note, a rename still takes effect for the page's life

**review focus (1)**: the host name `<b>"x"</b>` appears as text in the table (`↳ <b>"x"</b>`), the dialog and the
map; no `<b>` element in any of them

**service records: device table (7)**
- kind lines for the ESPHome device, the Matter device and the border router
- no kind line for this board (its host has no services)
- names from records: `C6 Thread Test`, `Home Assistant OpenThread Border Router #0EE6`, `Matter device 0x3000`
- the hint: `Service records from 2 SRP servers: this board (4 devices) and Home Assistant OpenThread Border Router #0EE6 (2 devices).`
- singular: `Service records from 1 SRP server: this board (1 device).`
- a server in `no_answer`: the amber warning naming it by display name
- a server in `cut_short` that matches no device: `Router 0x7400's SRP server's answer was cut short, so some devices registered there may be missing.`

**service records: device dialog (13)**
- ESPHome: `Device` = `ESPHome 2026.7.4 on esp32-c6-devkitc-1 (ESP32)`, `Project` = `esp32otbr.srp-probe 0.1`,
  `Node name` = `c6-thread-test`
- `Registered with` = `This board · lease ends in 1 h 56 min`
- `Services` lists `_esphomelib._tcp port 6053` and `_http._tcp port 80`
- one link `Open` to `http://[fd87:9b49:8264:1:c158:979b:6560:a15f]:80/`, `_blank`, `noopener`
- no `Open` link without OMR prefixes
- Matter: `Device` = `Matter, paired with 2 controllers`; both fabric and node ids; the retry timing text
- a proxied record: `Home Assistant OpenThread Border Router #0EE6 (0x1000) · record valid 49 min`
- a click on that server name opens the server's dialog
- the pairing note shows for the Matter device, not for the ESPHome device
- the other border router: `Device` = `Home Assistant · OpenThread Border Router · Thread 1.4.0`
- `SRP server`: `Yes, 2 devices registered · answered`; `Yes, 0 devices registered · didn't answer`; absent for a
  router that is no server
- a border router matching its meshcop host first and its own SRP host (from another server) second: `SRP host` and
  `Registered with` come from the SRP host (`… · record valid 1 min`)
- with only its meshcop host: `– (advertised on the LAN as homeassistant)` and no `Registered with`

**service records: raw records (6)**
- closed at first: `Show raw records (2)`, no tables
- two clicks: `Hide raw records` with two tables, then closed again
- the ESPHome API table has ten rows, first `friendly_name` / `C6 Thread Test`; the web service says `No TXT entries`
- binary values in hex: `xp`, `xa`, `sb` of the meshcop record
- the caption: `c6-thread-test._esphomelib._tcp`, `port 6053`, `from this board`; and for a proxied record
  `from Home Assistant OpenThread Border Router #0EE6`
- raw records start closed for the next device

**service records: markup and odd values (2)**
- `friendly_name=<b>Hi</b>` is text in the table, the dialog, the raw records and the map; no `<b>` made
- raw rows for odd entries: `friendly_name` / `<b>Hi</b>`, `at` / `no value`, `bin` / `00ff`, `empty` / empty

**service records: nicknames and generic names (2)**
- `Matter device 0x3000` has the unnamed style in the table and the dialog title; a named device does not
- a nickname on it removes the unnamed style

**service records: results from older firmware (1)**: no kind line, no SRP hint or warning, no `Device` or
`Registered with` fact, no raw block, no pairing note; `SRP host kitchen-plug.default.service.arpa` and the service
type still show

### 6.4 `TestTrelTransport` (6 functions, 13 cases; pure)

- the board's links carry their transport (`r9-r34`, `r34-r40`)
- links between other routers have no `transport` key
- `sendsOver`, **5 cases** (4.3)
- TREL below the radio is low
- TREL alone is never low
- `transportText`, **4 cases** (4.3)

### 6.5 `TestTrelBadgeSpot` (3; pure)

The three cases of 4.5.

### 6.6 `TestTrelMap` (10; DOM)

- two TREL edges with badges `TREL 22%` and `TREL 100%`; both paths dashed `7 4`, `#7b3fb5`, passing through the
  centre of the home box (`… <cx> <cy> T …`); the straight 15.4 line to the leader stays
- the home box is drawn after (over) every TREL edge; exactly one home box
- every radio link is drawn after (over) the home box
- no TREL badge overlaps an LQI badge
- the TREL-only link has no straight line: straight badges are `2`, `3`, `1/3`, `3/0`
- badge text fill: red `#c62828` when TREL is below the radio, else purple
- the legend's TREL entry shows only when a TREL link is on the map
- dialog of the leader: `This border router LQI 3 15.4 90% · TREL 22%, sends over 15.4 link quality includes TREL frames`
- the low TREL figure alone (`22%`) carries the red class
- `Connected via` of the leader's row: `3 router neighbors 15.4 90% · TREL 22%, sends over 15.4`; a router without
  transport shows no TREL

---

## 7. Proposed split of the port

Six tasks in dependency order. Test counts are old test functions; they sum to 249.

| # | Module (suggested) | Content | Old lines | Old tests |
| --- | --- | --- | --- | --- |
| 1 | `topology/model.ts` (pure) | result types; IPv6 and `addressClass`; `devices`; `routerLinks`; `linkText`, `linkQuality`, `lqColor`; transport (`sendsOver`, `transportParts`, plus `radioPref`, `preferencePercent`, `trelLow`, `preferenceParts` from `device_common.js`); storage (`savedResult`, `saveResult`, `loadNames`, `saveName`, `pickLast`); texts (`conflictText`, `pingSummary`, `clockText`, `agoText`, `boardName`); lifted from the page: `counts`, the progress rule, `failedText`, the pill and last-result lines | `js:16-265`, `292-309`, `1161-1286`; pure parts of `1453-1470`, `1505-1553`, `1669-1679`; `dc:28-56` | 47: addressClass 8, devices 5, routerLinks 4, linkText 3, linkQuality 2, lqColor 1, saved 3, names 4, pickLast 2, conflictText 3, pingSummary 2, clock/ago 2, `boardName` 1, `devices` carrying `info` 1, `TestTrelTransport` 6 |
| 2 | `topology/records.ts` (pure) | TXT decoding; `describe` and its four kinds; `stackInfo`, `infoName`, `appUrl`; `kindLine`, `deviceText`, `timingText`, `omrAddress`; `srpIndex`, `srpEntriesFor`, `lanAdvertised`; `nameInfo`, `displayName`, `isUnnamed`; `matches`, `rows`; lifted from the page: `summaryOf`, `serviceItems`, `routerName`, the SRP hint and warning texts, `registeredWith` as data, the service grouping, the Hardware rule | `js:311-828`; pure parts of `1926-2007`, `2175-2237`, `2291-2330` | 68: displayName 6, rows 7, txtEntries 7, describe 12, srpHostsFor 5, displayName with records 10, isUnnamed 3, srpIndex 2, kindLine 2, device info 10, omrAddress 2, rows search 2 |
| 3 | `topology/layout.ts` (pure) | all layout constants and helpers, `layout`, `trelBadgeSpot`; lifted: `neighbourhood`, the TREL curve geometry, the split into straight and TREL links | `js:267-290`, `830-1159`; pure parts of `1729-1748`, `1832-1843`, `1894-1903` | 21: layout section 17 pure + the no-randomness check 1, `TestTrelBadgeSpot` 3 |
| 4 | page state and scan lifecycle | the store or hook for `last`, `model`, names, hostname; open, load, join, poll, backoff, give up; start view, loading view, the pill and reload button, the four tiles | `js:1396-1416`, `1472-1482`, `1496-1725`, `2606-2631` | 23: init 4, Load 10, Show last 1, partial pill 1, tiles 1, loading texts 5, storage unavailable 1 |
| 5 | map and device table | the SVG map (shapes, links, TREL, home box, legend, focus, selection ring, dimming); chips, search, rows, copy buttons, SRP hint and warning | `js:1484-1494`, `1727-1924`, `1962-1976`, `2009-2115`; `topology.html:79-124` | 35: map 18 (nodes are buttons, click, keys, dimming, other-BR rings 2, board label 3, badges agree, markup, `TestTrelMap` 7) + table 17 (name opens, row tint, chip, search, copy 2, not reported, BR type, service table 7, named by info, `Connected via` transport) |
| 6 | device dialog | header, rename, chips, facts (service, info, radio, child link figures), router column, raw records, addresses, ping, close paths, `Show on map` | `js:2117-2567`; `topology.html:128-172` | 55: dialog 14, unreported 1, BR chip 1, info facts 13, service dialog 13, raw 6, markup 2, nicknames 2, older firmware 1, TREL dialog 2 |

Notes on the split:

- Task 2 is the largest by tests. If it must shrink, cut it at `js:658`: "records" (TXT, `describe`, info, texts; 43
  tests) and "names and rows" (25 tests).
- Task 3 has the fewest tests but the hardest code; its tests assert properties (no overlap, inside the map,
  nearest free spot), not coordinates. Port the property helpers of `t:105-161` with it.
- Tasks 1 to 3 need no DOM and can run in parallel after task 1's types exist (task 3 needs only `linkText` and the
  device type from task 1).
- Tasks 5 and 6 share selection state (`selected`, `dialogOpen`) owned by task 4.
- A few tests span two tasks (the stub-link test checks the map badge and the dialog; the rename test checks dialog,
  table and map; the storage test touches rename). They are counted once above.
- Already in the SPA by name (semantics not compared): `durationText` (`lib/format.ts`), a copy helper
  (`lib/copy.ts`), `ui/modal.tsx`, `state/poller.ts`, `shell/trial_banner.tsx`.

---

## 8. Hazards

### 8.1 Hostile text from the mesh

Everything below comes from other devices on the mesh or the LAN and must stay text: SRP host names, service
instance names and types, TXT keys and values (ESPHome `friendly_name`, `project_name`, HomeKit `md`, meshcop `vn`,
`mn`, `nn`), the vendor TLV strings (`vendor_name`, `vendor_model`, `vendor_sw_version`, `thread_stack_version`,
`vendor_app_url`), the network name, addresses, and the text of error bodies (`detail`, `message`).

- The old page sets `textContent` and attributes only; tests pin that no element is made from `<b>"x"</b>`,
  `<b>Hi</b>` and `<b>x</b> <i>y</i>` in the table, dialog, raw records and map (including SVG `<text>` and
  `<title>`). In Preact: never `dangerouslySetInnerHTML`; these names also go into `aria-label`.
- Links: only two are built. `App URL` only for `^https?://\S+$` (a `javascript:` URL must render as text, pinned).
  `Open` uses an address that parsed as IPv6 and a numeric port; keep that order of checks.
- The same strings feed layout widths (label length) and search. `mapLabel` cuts by UTF-16 units, so a cut can split
  a surrogate pair (an emoji in a friendly name).
- TXT values with control characters or invalid UTF-8 are shown as hex, never as text. The firmware replaces invalid
  UTF-8 in vendor strings with U+FFFD.
- The saved result and nicknames in localStorage are untrusted input too. `savedResult` only checks that `routers`
  is an array and `network` an object; a damaged entry deeper down would throw in `devices` or the renderers (the old
  page has no guard). Nicknames are looked up with an own-property check; keep that (a host named `__proto__`).
- Nothing limits name length in the table or dialog (the input has `maxlength="64"`, storage content does not).

### 8.2 Performance with many nodes

- Layout: relaxation is 60 x R^2 for R routers (at most 32); overlap removal is up to 40 x N^2 over all N devices
  with a footprint build per pair; the home search tests each spot against every box and line. Fine for hundreds of
  devices, but it must not run on every render. The old page runs it only on a new result and after a rename (label
  widths changed). Memoise on (result, names, hostname).
- `srpIndex` exists because decoding TXT on every name lookup was slow; a test pins "decode once". Build it once per
  result.
- Each keystroke in the search box re-runs `rows` (a host match per device per call) and rebuilds the table; the
  chips call `rows` four more times on each chip render. The device and host caps (64 hosts) keep it small.
- Dimming toggles a class on existing elements; a Preact port that re-renders the whole SVG on every selection change
  will be slower with large maps and will restart the 0.15 s opacity transition.
- A full result can be large (64 hosts x 8 services x 512 TXT bytes in base64, plus every device). Saving it may hit
  the localStorage quota; the old page ignores that silently (the scan still shows, "Show last result" later offers
  nothing or the older one).

### 8.3 Determinism of the layout in tests

- The layout has no randomness (a test greps the source for `Math.random`; the port needs an equivalent guard on the
  layout module) and no DOM measurement: text widths are 7 and 6.5 px per character by estimate. Do not replace the
  estimate with `getBBox` or canvas measuring, or tests under a fake DOM and real browsers diverge.
- Determinism also rests on iteration order: devices sorted by router id then RLOC16, links sorted by id pair, a
  stable sort, and `Object.keys` insertion order for positions.
- `Math.cos`, `sin`, `atan2`, `sqrt` may differ in the last bit between engines. Final positions are rounded, but an
  overlap decision near a threshold could flip. The old tests assert properties only, which is robust; do not add
  exact-coordinate snapshots for `layout`. The only exact coordinates pinned are in `trelBadgeSpot`.
- `clockText` uses the local time zone; the tests compute the expectation the same way.

### 8.4 Pinned behaviour that looks accidental

- A POST answered with 200 is accepted like 202.
- A POST (or poll) answered `idle` shows "The scan was interrupted (the board restarted)".
- The fresh/saved boundary: `age_s <= 5` is fresh, 6 is saved; applies to the POST reply only.
- Exact poll timing: 1 s, then 2, 4, 8, 16 s after failures; give up on the fifth failure; GET counts are asserted.
- A one-sided link shows `3/0`, grey and dashed (quality 0), because the missing side defaults to 0.
- `layout` returns `ring`, used only by a test.
- The home-box search avoids the straight line and LQI badge of a TREL-only link that is not drawn.
- Chip counts ignore the search text.
- The leader's type is `Router`; leadership shows only as the `Leader` badge; a board that leads shows only
  `This board`.
- Start-view notes are always red, including the neutral "interrupted" one.
- `Elapsed` counts from the click or from page open when joining, not from the real scan start, and only moves when
  a poll answers.
- The pill's "N min ago" and the start view's last-result line never tick.
- Matching an SRP host by address compares lower-cased text, not parsed addresses; nicknames are keyed by the ext
  address exactly as the board spells it.
- Tests locate things by old class names and child positions (`t-dim`, `t-ring`, `t-row-sel`, `t-trel-edge`,
  `t-uplink`, `t-badge-text`, `pref-low`, `row.children[0].children[0]`). Those are test plumbing; the colours, radii,
  dash patterns, draw order and texts they read are the behaviour.
- The TREL dialog tests squeeze whitespace because the transport text is several spans; the visible text has no
  space before `, sends over`.

### 8.5 Surprises

- **Latent bug:** `load()` does not reset `pollFailures` (`joinScan` does). After one give-up the counter stays at 5,
  so in the next scan a single failed poll before the first success gives up at once. Not covered by a test.
- The page shows nothing but its title until the first `GET /device/topology` answers or times out (5 s).
- A scan that `failed` before the page opened is not mentioned at open.
- At open, a newer result on the board becomes "the last result" in memory but is not saved; "Show last result"
  presents it as a saved result.
- The scan poll keeps running in a hidden tab.
- After a 503 the note stays empty when a Thread notice explains the cause; the notice itself refreshes every 10 s.
- `docs/api.md` documents the SRP and info parts but not the base result (routers, children, network); the shape in
  1.2 is from `p4/components/mesh_scan/render.c`.
- `tools/topology_preview.py` builds its canned result by running the test file's `FIXTURE` under node with
  `topology.js` (documented in `docs/development.md:71`). It breaks when either moves. The docs preview
  (`tools/docs_preview.py`) replays GETs recorded in `tools/docs_preview/recording.json` instead; whether that
  recording holds a `/device/topology` answer was not checked.
- `TestTrelMap` has no `needs_node` mark: without node it fails instead of skipping.
- Map colours are hard-coded in JS (`#fff` badges, `#1f5f99`, `#b35c00`, `#7b3fb5`, label `#2b2b2b` in CSS) and the
  old stylesheet has no `prefers-color-scheme` rule. The SPA has `lib/theme.ts`; the map needs a decision (colour
  tokens or a fixed light canvas).
- The dialog is a native `<dialog>`; Esc and the backdrop both go through its `close` event, and the clipboard
  fallback must put its textarea inside the open dialog to be selectable.
- The rename form has no cancel button; closing the dialog or opening another device discards it. Devices without
  an ext address (stubs, children without detail) cannot be renamed.
- `Home network · Ethernet` is drawn for every scan that contains this board, whatever the uplink.
- The transport of a board link shows in three places: the map, both ends' dialogs, and the neighbour's
  `Connected via` cell (not the board's own row).
- A device's kind chip, kind line and `Device` fact need TXT data, while its name and the `Matter device` fallback
  work from service types alone: a result from older firmware gets names but no kinds.
