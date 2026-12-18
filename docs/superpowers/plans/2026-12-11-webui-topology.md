# Web UI redesign, Plan 4: Topology — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the Topology page in the new UI at `/ui/thread/topology`: the mesh scan, the map with the new ring layout,
the device table and the device dialog.

**Architecture:**
- No firmware change. The page reads and writes only endpoints that exist on master.
- Everything but the map is a port of the old page (`topology.html`, `static/topology.js`). Its behaviour list is
  `docs/superpowers/specs/2026-12-10-topology-old-page-behaviour.md` (Task 0 puts it into the repository; cited below
  as "B" with its section, e.g. B 2.4). The map is new and follows the map spec.
- The page keeps the shape of the other pages: pure decisions in logic modules, module-level signals and actions in a
  state module, components that only render and wire events.
- Pure modules, in dependency order: `model.ts` (the result as devices and links), `scan_logic.ts` (storage, scan
  states, texts), `records.ts` (service records and device info), `names.ts` (names, search, the page's model),
  `layout.ts` (the map), `map_logic.ts`, `table_logic.ts`, `dialog_logic.ts`.
- Topology is a lazy chunk of its own. The shell learns to load one of two chunks by page id.
- The plan was reviewed on 2026-12-12; the fixes of that review are in it. Tasks 6 and 9 are split in two (6a, 6b,
  9a, 9b), so there are 13 tasks.

**Tech Stack:** as Plans 1 to 3b. Preact 11, `@preact/signals`, preact-iso, Vite 8 (its bundler is Rolldown, not
Rollup), TypeScript (strict), Biome, Vitest with `@testing-library/preact` and happy-dom, Playwright. No new runtime
dependency.

**Spec:**
- The map: `docs/superpowers/specs/2026-12-10-topology-map-layout-design.md` (cited as "M", e.g. M 4.3), approved by
  the user on 2026-12-11, with its three sketches.
- The page: `docs/superpowers/specs/2026-12-03-webui-redesign-design.md` (route, own chunk allowed, tests, preview).
- The behaviour to port: B (above).
- The API: `docs/api.md`, "Device API" and the two "… in the topology scan" sections.

**Styleguide:** `STYLEGUIDE.md`, section "Web UI (`p4/web/`)":
- source layout `api/ state/ shell/ pages/<page>/ ui/ lib/ styles/`;
- `snake_case` file names;
- pure logic in `logic.ts`-style modules, unit tested; components only render and wire events;
- `ApiResult` errors and `errorMessage()`; Thread web GUI calls through `api/thread.ts`;
- CSS Modules with tokens only, no raw hex;
- shared words from `lib/words.ts`, routes from `hrefFor()`, formatting from `lib/format.ts`, clocks from
  `lib/clock.ts`;
- tests mirror `src/`, nested `describe(module) > describe(function) > describe(scenario) > it(effect)`;
- Biome lint.

Every task follows it. Task 6a adds one line to its "Lazy pages" rule; nothing else changes it. `tools/` code and
its tests follow the styleguide's Python rules (a pytest class per scenario, one `test_<effect>` per effect).

Two notes on form:
- A component's tree has three levels (component, scenario, effect): a component has no methods. Pure modules and
  state modules have all four.
- Percent texts ported from the old page keep its form (`25%`, `0.4%`), as `preferenceParts` and the Mesh tools ping
  do today; `pct()` of `lib/format.ts` is not used for them.

## Roadmap

1. Foundation (PR #71).
2. Hardware and System pages (PR #74).
3. Thread and Zigbee pages (PR #79).
4. 3b: wired radios on the Radios page (PR #82).
5. **Topology (this plan).** Branch `feat/webui-topology`, cut from `feat/webui-wired-radios` (`11fcd9ce`); its PR
   targets that branch.
6. Switch-over.

## Decisions I made that the specs leave open

Each one is marked *(my call)* where it appears below. Say so if you want one changed.

1. **The behaviour list goes into the repository** (`docs/superpowers/specs/2026-12-10-topology-old-page-behaviour.md`,
   a copy of the Plan 3 inventory). The plan and the tests cite it, and it stays the record of the old page after the
   old tests are deleted at the switch-over.
2. **The browser storage keys stay** (`topology:last`, `topology:names`), so a saved result and the nicknames carry
   over from the old page.
3. **When Thread cannot scan**, the page shows the gate line of the other Thread pages above its content and disables
   the Load buttons. A saved result can still be shown. The old page let you press Load and then showed the refusal.
   `ThreadGate` replaces its children with the line, so the page renders it with no children above the views and
   reads `threadGate(status, 'network')` for the buttons.
4. **Leaving the page and coming back** keeps the shown result, the filter, the search text and the selection. The
   scan poll stops when the page is left; on return the page reads the scan state once and joins a running scan. A
   scan that ended while the page was away is taken as a polled result (saved, shown live); one that was interrupted
   or failed meanwhile shows its text on the start view.
5. **A fix:** Load resets the count of failed polls. On the old page one give-up made the next scan give up at its
   first failed poll (B 8.5).
6. **The device dialog uses the UI's `Modal`**: it closes with Close, Esc or a click outside. The old X button is
   gone. The title is plain text, so a generic name ("Unknown 0x5c01") is grey in the table but not in the title.
   `Modal` stops at 32rem and the old dialog is 780 px with two columns, so `Modal` gets a `wide` option (Task 9b);
   below 700 px the dialog has one column.
7. **Copy buttons use the UI's words**: "Copied", and "Select and copy" where the old page said "Copy failed".
   `copyText` learns to put its hidden field inside the open dialog, or the fallback for plain http cannot select it
   (Task 8, with the button that uses it).
8. **Ping** keeps 4 pings of 32 bytes. Its timeout follows the Mesh tools rule (10 s; the old page waited 20 s).
9. **On phones** (under 700 px) each table row becomes a small card (name, type, connection, addresses stacked).
   There is no sketch of it; it is judged from Task 10's phone screenshots.
10. **Which node is lit:** a mouse pointer over a node wins over keyboard focus, and keyboard focus over the device
    kept lit after the dialog closed. Two limits keep M 4.9 true:
    - Focus lights a node only when it arrives by Tab. The focus that `Modal` gives back to the opener when the
      dialog closes does not count, and neither does focus from a click.
    - Esc (with no dialog open) and a click or tap on the empty map clear the kept device and the focus lighting.
    A touch pointer never counts as hover, so a tap leaves nothing stuck.
11. **The preview's sample** is one committed JSON file. `tools/topology_preview.py` serves the new build with it,
    and the end-to-end tests stub the board with the same file. Today the tool builds its sample from the old page's
    test file, which the switch-over deletes.
12. **What both lazy chunks use lives in the entry chunk** (the gate line and the Thread web GUI client). `make
    web-size` gets a check that a lazy page needs only one script more than the first screen. Task 6a tries it in a
    short spike first. If the bundler cannot keep the shared code in the entry chunk, Topology joins the existing
    Thread chunk instead (no chunk of its own), and the builder reports it.
13. **No page is a placeholder any more.** `PlaceholderPage` stays until the switch-over (it carries the "old page"
    link), tested on its own; the shell test that used Topology as the placeholder is replaced.
14. **The radio preference helpers move** from `pages/ethernet/logic.ts` to `lib/radio_pref.ts`, because the
    Ethernet page and Topology both use them.
15. **Map labels are cut by characters, not UTF-16 units**, so the cut cannot split an emoji (B 8.1). A wide
    character (emoji, CJK) counts as two in a label's estimated width, so its box covers what is drawn.

## Changed on purpose against the old page

The redesign spec says every old test becomes a new test or is named in the PR as dropped. These go into the PR
description:

- **Map layout** (B 6.2 "layout", 17 of its pure tests): replaced by the tests of Task 5. `nodeHalf`, the label cut,
  "same input, same output" and "no label boxes overlap" stay; the tests of the board in the centre, the fan
  distances, the home-box search and `crosses` are dropped with the code.
- **TREL on the map** (B 6.5, B 6.6): the curve through the home box becomes a straight spoke; the badge spots follow
  M 4.6; the draw order follows M 4.7; the box text is two lines (`Home network`, `Ethernet`).
- **Link quality number on every link** becomes "only where the two directions differ" (M 4.3). The dialog still
  shows every link's numbers.
- **Colours** are tokens, so tests check a tone (`ok`, `warn`, `fault`, `muted`) or a class, never a hex value
  (B 6.2 "lqColor").
- **Dimming:** hover, keyboard focus and "stays lit after close" are new (M 4.9). "Nothing is dimmed after close"
  (B 6.3 dialog, close cases) becomes "the device stays lit until Esc or a click on the empty map".
- Decisions 5 to 8 above: the failed-poll count, the X button and the grey title, "Copy failed", the 20 s ping
  timeout.
- **Ping failures:** an error reply shows `threadErrorMessage()`'s text (the old page: the reply's message or
  `Ping failed (<status>)`); no answer shows the text `PING_NO_ANSWER`.
- **No answer to a request** reads as `errorMessage()` says it in the new UI ("No answer from the board"), not the
  old page's wording.
- **The start view's icon and the loading spinner** are not ported; the progress text, the bar and `Elapsed` stay.
- **A focused map node** shows the UI's `:focus-visible` outline, not the old page's ring.
- **The heading** is `Topology`, as the navigation calls the page (the old page said `Network topology`).
- **The source check for `Math.random`** (B 6.2) becomes a check of `layout.ts` for `Math.random`, `Date` and
  `performance`.

## Global Constraints

- **Branch:** all work lands on `feat/webui-topology`. The PR targets `feat/webui-wired-radios`. Nothing merges to
  master. Pushing and opening the PR need the user's word.
- **Old UI:** untouched, with its tests. `make test-tools` keeps passing.
- **API:** no firmware change. The page uses `GET` and `POST /device/topology`, `GET /device/names` and `POST /ping`
  (through `guiRequest`). The gate reads the board store's status. Nothing else.
- **No mesh traffic unasked:** the page never POSTs by itself. A scan starts only from a Load button.
- **Timeouts:** 5000 ms for `/device/topology` and `/device/names`; 10000 ms for `/ping`.
- **Scan poll:** one GET 1000 ms after each answer while the state is `running`. After a failed GET the wait is
  `nextDelay(1000, failures)` (2, 4, 8, 16 s); the fifth failure in a row gives up. It keeps running in a hidden
  tab (as today) and stops when the page is left. It takes no operation lock.
- **Fresh or saved:** a `done` that is the POST's own reply is live only when `age_s <= 5`; a `done` that arrives by
  polling or after joining is always live.
- **Storage:** `localStorage` keys `topology:last` (`{"saved_at", "result"}`), `topology:names` and
  `topology:probe`, read and written inside try/catch. The page works when storage throws or is missing.
- **Untrusted input:** everything from the mesh, the LAN, error bodies and `localStorage` is rendered as text
  (B 8.1). Two links only: `App URL` when it matches `^https?://\S+$` (case-insensitive), and `Open` for an address
  that parsed as IPv6 with a numeric port; both `target="_blank"` and `rel="noopener"`. Nicknames are looked up as
  own properties.
- **A damaged result** (from the board or from `localStorage`), one rule everywhere:
  - It cannot become a model (`buildModel` is null) only when `routers` holds an entry that is no object, a router
    has no numeric `router_id`, or two devices get the same id. A saved result like that is treated as no saved
    result.
  - Everything else is read as far as it goes: a router without `links`, `children` or `addresses` has none; a child
    that is no object or has no numeric `rloc16` is skipped; `srp_hosts` or `srp_servers` that is no array counts as
    none; a `network` that is no object counts as missing. Nothing throws.
- **Layout:** `layout.ts` is pure and deterministic: no `Math.random`, no `Date`, no `performance`, no DOM. Text
  widths are the estimates of M 4.5. It runs when the result, a nickname or the board's name changes, never on
  hover, selection, a filter or a keystroke. Its tests assert properties (no overlap, inside the canvas, order), not
  coordinates, except for the few fixed cases M states (one router, the box size).
- **Map numbers:** the lengths of M 4 are the starting values. The builder may tune them and add a placement rule
  where the no-overlap rule needs one (M 8); the rules of M 4 stay.
- **Colours:** no fixed colour in the map or anywhere on the page. Link quality uses `--ok`, `--warn`, `--fault`; no
  answer `--muted`; outlines and badge fills `--panel`. Three new tokens in both themes, each at least 3:1 against
  `--panel`: `--map-router`, `--map-board`, `--map-trel`. `--map-trel` also colours badge text, so it keeps 4.5:1.
- **Texts:** verbatim from B (sections 2 and 4), except where "Changed on purpose" or a decision says otherwise. The
  typography of B's header applies (`…`, `–`, `·`, `↳`).
- **Lazy chunks:** nothing in the entry chunk imports `pages/topology/`. Topology imports nothing from another
  page's folder. A first visit to `/ui/thread/topology` loads one script more than the first screen.
- **Size budget** (`make web-size`): packed UI at most 400 KB (178.3 KB today); first screen at most 90 KB gzipped
  (76.5 KB today). The gate line and the Thread web GUI client move into it (about 1 to 1.5 KB), and so does all of
  Topology's CSS, because `cssCodeSplit` is off: expect 79 to 81 KB. 6 requests under `/ui/` on the first load of an
  entry route, 7 for a lazy route.
- **Breakpoints:** phone below 700 px, tablet 700–1099 px, wide 1100 px and up.
- **On-board checks:** no flashing inside tasks. One batched on-board pass after review (see the end).
- **Command output:** every command runs as `<command> 2>&1 | tee <scratch>/<name>.log`.

## Review Focus

1. **Hostile and odd text from the mesh.**
   - A host named `<b>"x"</b>`, a friendly name with markup, a vendor string with markup, a host or a nickname key
     named `__proto__`, a name of 64 emoji, a `javascript:` app URL.
   - Expected: text everywhere (table, dialog, raw records, map label, `<title>`, `aria-label`); no element, link or
     class made from it; no crash; a cut label ends in `…` and holds no half character.
   - Pinned in Tasks 3, 4, 5, 7, 8, 9a and 9b.
2. **A damaged saved result.**
   - `topology:last` passes the top-level check but is broken deeper, or the browser refuses to save a large result.
   - Expected, by the rule in Global Constraints: a result that can still be read (a router without `links`, a child
     that is `null`, `srp_hosts` that is a string) shows what it holds; one that cannot become a model (a router that
     is `null`, a router without a numeric `router_id`, two routers with one id) gives the start view "No saved
     result in this browser yet."; nothing throws; a result that cannot be saved still shows.
   - Pinned in Tasks 1, 2, 4 and 6b.
3. **The largest mesh.**
   - 32 routers, 16 end devices each, 18-character names; one router with 64 end devices; several routers that did
     not answer; no board in the scan.
   - Expected: no node on a node or a label, no label on a label; the layout runs once per result; typing in the
     search box and hovering do not run it.
   - Known: by M 4.1 the 32 x 16 map is about 5800 px square. It scrolls in its card (M 4.7).
   - Pinned in Tasks 5, 7 and 8.
4. **A scan that does not end the plain way.**
   - The board restarts mid-scan (`idle`), stops answering, answers a POST with an old `done`; another tab started
     the scan; the page is left and opened again while it runs.
   - Expected: the texts of B 1.3, one poll timer at most, no request after the page is left, the saved result
     untouched by a failure.
   - Pinned in Tasks 2 and 6b.
5. **A phone.**
   - Expected at 375 px: the page does not scroll sideways, the map scrolls inside its card, table rows are cards, the
     dialog fits, a 64-character name wraps.
   - Pinned in Task 10's end-to-end tests.

## Old tests: where each group goes

B 6 lists the 249 old test functions. Each group is ported in the task named here, except what "Changed on purpose"
drops.

| B section | Group | Task |
| --- | --- | --- |
| 6.2 | addressClass, devices, routerLinks, linkText, linkQuality, lqColor | 1 |
| 6.4 | transport (`sendsOver`, `trelLow`, `transportText`) | 1 |
| 6.2 | savedResult, saveResult, names storage, pickLast, conflictText, clockText, agoText | 2 |
| 6.3 | the loading texts of "device info" and "unreported addresses" | 2 |
| 6.2 | txtEntries, describe, kindLine, device info (`stackInfo`, `infoName`, `appUrl`), omrAddress | 3 |
| 6.2 | displayName (both groups), isUnnamed, srpIndex, srpHostsFor, rows (both groups), boardName | 4 |
| 6.2, 6.5 | layout, TREL badge spot | 5 (replaced) |
| 6.3 | init, Load topology, Show last result, the pill, the tiles, storage unavailable | 6b |
| 6.3, 6.6 | map nodes, click and keys, dimming, rings, map labels, TREL on the map | 7 |
| 6.3, 6.6 | table, chips, search, copy, unreported addresses, service records in the table, `Connected via` | 8 |
| 6.3, 6.6 | dialog, device info facts, service records in the dialog, raw records, markup, nicknames, older firmware | 9a, 9b |
| 6.2 | pingSummary | 9a |

---

### Task 0: Branch, specs and the behaviour list

No BDD skeleton: this task changes no behaviour (documents only).

- [ ] **Step 1:** on `feat/webui-topology` (already cut from `11fcd9ce`), copy
  `/home/tehkode/dev/esp32-otbr/.superpowers/webui-old-page-behaviour/plan3-inv-topology.md` to
  `docs/superpowers/specs/2026-12-10-topology-old-page-behaviour.md` *(my call)*. Add two lines under its title: it
  describes the old page as of master `4d5e4a44`, and the map sections (3.3, 4.5, 4.11) are replaced by the map spec.
- [ ] **Step 2:** in the map spec, change the status line to "approved 2026-12-11" and point section 1 at the copied
  file instead of the path outside the repository.
- [ ] **Step 3: Commit** the map spec, its three sketches, the behaviour list and this plan —
  `docs: topology map design, behaviour list and plan`.

### Task 1: The result as devices and links

**Files:**
- Modify: `p4/web/src/api/types.ts`, `p4/web/src/pages/ethernet/logic.ts`, `p4/web/src/pages/ethernet/trel_card.tsx`
  (imports only)
- Create: `p4/web/src/lib/radio_pref.ts`, `p4/web/src/pages/topology/model.ts`
- Test: `p4/web/tests/lib/radio_pref.test.ts`, `p4/web/tests/pages/topology/model.test.ts`,
  `p4/web/tests/pages/topology/fixtures.ts`; the moved cases leave `tests/pages/ethernet/logic.test.ts`;
  `p4/web/tests/pages/overview/fixtures.ts` (its `topology()` types children as `unknown[]`, which the new types
  reject: give them the `TopologyChild` shape)

**Interfaces:**
- `api/types.ts` — the loose topology types become the shape of B 1.2. Every field the board may leave out is
  optional. The Overview keeps compiling (it reads `routers` and `children` only).
  - `TopologyInfo { state?: string; eui64?: string; vendor_name?: string; vendor_model?: string;
    vendor_sw_version?: string; thread_stack_version?: string; vendor_app_url?: string }`
  - `TopologyChild { rloc16: number; mode?: { rx_on_when_idle?: boolean } | null; lq_in?: number;
    addresses?: string[]; addresses_reported?: boolean; info?: TopologyInfo | null; ext_address?: string;
    timeout_s?: number; connected_s?: number; rssi_avg?: number; rssi_last?: number; link_margin_db?: number;
    frame_error_pct?: number; message_error_pct?: number; version?: number }`
  - `TopologyLink { router_id: number; lq_in: number; transport?: RadioPreference | null }`
  - `TopologyRouter { router_id: number; rloc16?: number; responded?: boolean; ext_address?: string;
    version?: number; leader?: boolean; this_device?: boolean; border_router?: boolean; links?: TopologyLink[];
    addresses?: string[]; children_detail?: boolean; children?: TopologyChild[]; info?: TopologyInfo | null }`
  - `TopologyNetwork { name?: string; channel?: number; partition_id?: number; leader_router_id?: number;
    mesh_local_prefix?: string; this_rloc16?: number; omr_prefixes?: string[] }`
  - `SrpService { instance: string; type: string; port?: number; source?: number; txt?: string;
    txt_truncated?: boolean }`
  - `SrpHost { name: string; addresses?: string[]; source?: number; lease_s?: number; ttl_s?: number;
    services?: SrpService[] }`
  - `SrpServer { rloc16: number; this_board?: boolean; state?: string; hosts?: number }`
  - `TopologyResult { partial?: boolean; network?: TopologyNetwork | null; routers: TopologyRouter[];
    srp_hosts?: SrpHost[]; srp_servers?: SrpServer[] }`
  - `TopologyProgress { routers?: number; queried?: number; children?: { total?: number; queried?: number };
    info?: { total?: number; answered?: number; sleepy_waiting?: number; wait_s?: number; awake_left?: number;
    done?: number } }`
  - `DeviceTopology { state?: string; age_s?: number; error?: string; progress?: TopologyProgress;
    result?: TopologyResult | null }` — the states are `idle`, `running`, `done`, `failed` (the comment says
    `scanning` today).
- `lib/radio_pref.ts`: `preferenceParts(p): { text: string; low: boolean }[]` moves here unchanged. Its two private
  helpers move with it and become exported: `radioPref(p, radio: 'ieee802154' | 'trel'): number | null`, and
  `percent` as `preferencePercent(pref: number): string`. `trelLow(p): boolean` is new.
- `model.ts` (all pure):
  - `type AddressClass = 'global' | 'ula' | 'mleid' | 'rloc' | 'aloc' | 'linklocal' | 'multicast' | 'other'`
  - `parseV6(text: string): number[] | null`, `parsePrefix(text: string): { g: number[]; len: number } | null`,
    `underPrefix(g: number[], prefix: { g: number[]; len: number }): boolean`
  - `addressClass(addr: string, network: TopologyNetwork | null | undefined): AddressClass`
  - `type DeviceKind = 'br' | 'leader' | 'router' | 'stub' | 'med' | 'sed'`
  - `interface Device` — the fields of B 4.2's table, with `child: TopologyChild | null`, `info: TopologyInfo | null`
  - `devices(result: TopologyResult): Device[]`
  - `interface RouterLink { a: string; b: string; lqAB: number | null; lqBA: number | null;
    transport?: RadioPreference }`
  - `routerLinks(result: TopologyResult): RouterLink[]`
  - `linkText(link: RouterLink): string`, `linkQuality(link: RouterLink): number`
  - `type Tone = 'ok' | 'warn' | 'fault' | 'muted'`; `lqTone(q: number | null | undefined): Tone`
  - `sendsOver(t: RadioPreference | null | undefined): 'TREL' | '15.4' | null`
  - `transportParts(t): { text: string; low: boolean }[]`, `transportText(t): string`
  - `counts(devices: Device[]): { total: number; routers: number; end: number; sleepy: number }`
  - `neighbourhood(id: string, devices: Device[], links: RouterLink[]): Set<string>`
  - `type ShownAddress = { addr: string; cls: AddressClass; routable: boolean }`;
    `deviceAddresses(d: Device, network): ShownAddress[]`
  - `typeText(d: Device): string`, `badgeText(d: Device): '' | 'This board' | 'Leader'`
- `fixtures.ts`: the results `R`, `B`, `M`, `SH`, `TR` of B 6.1 as typed constants (taken from the `FIXTURE` block
  of `tools/tests/test_topology_page.py`).

BDD skeleton:

```
radio_pref
    preferenceParts
        On the cases tests/pages/ethernet/logic.test.ts holds today
            - pass unchanged against the new module (the test bodies move; only the import changes)
    radioPref
        On a preference with a number for that radio
            - is the number
        On null, undefined, a missing key, and a value that is no number
            - is null
    preferencePercent
        On 255, 230, 56 and 0
            - is "100%", "90%", "22%" and "0%"
    trelLow
        On both radios used and TREL below 15.4
            - is true
        On TREL alone, 15.4 alone, equal values, or no transport
            - is false

model
    parseV6
        On eight groups, or one "::" that stands for at least one group
            - gives eight numbers
        On two "::", nine groups, a group of five digits, an IPv4 tail, a zone id, or ""
            - is null
    parsePrefix
        On "fd00:1::/64"
            - gives the groups and len 64
        On no "/", a length over 128, or no address
            - is null
    underPrefix
        On an address whose first len bits equal the prefix's (len 64, and len 7 for fc00::/7)
            - is true
        On one that differs inside those bits
            - is false
        On len 0
            - is true
    addressClass
        On an address under a global OMR prefix
            - is "global"
        On an address under a ULA OMR prefix
            - is "ula"
        On an OMR prefix outside 2000::/3 and fc00::/7
            - does not classify by it and goes on to the next rule
        On a mesh-local address with interface id 0:ff:fe00:5c00
            - is "rloc"
        On a mesh-local address with interface id 0:ff:fe00:fc00
            - is "aloc"
        On another mesh-local address
            - is "mleid"
        On fe80::1
            - is "linklocal"
        On ff03::1
            - is "multicast"
        On an address under no known prefix, on text that is no address, and on no network
            - is "other"
    devices
        On fixture R
            - gives the 13 entries [id, kind, parentId, rloc16] of B 6.2 in order (routers by id, children by rloc16)
            - flags only router 34 as this board
        On a router that did not answer
            - is kind "stub" with ext null, no addresses, responded false, detail false
        On a stub that leader_router_id names
            - keeps kind "stub" and has leader true
        On a router without a version
            - has version null
        On children_detail false, and on a child without timeout_s
            - has detail false
        On a child with mode.rx_on_when_idle false
            - is kind "sed" and sleepy
        On no router with this_device and a child whose rloc16 is this_rloc16 (fixture B)
            - makes that child kind "br", thisBoard and borderRouter, and no other device thisBoard
        On a child with addresses_reported false
            - has addrsReported false; every other device has it true
        On another border router
            - keeps kind "router" or "leader" and has otherBr true
        On info on a router and on a child
            - carries it through; null without it
        On a router without links, children or addresses, and on a child that is null or has no numeric rloc16
            - gives empty lists, skips the broken child and does not throw
        On a routers entry that is no object, and on a router without a numeric router_id
            - skips that entry and does not throw (buildModel of Task 4 turns such a result down)
    routerLinks
        On two routers that list each other
            - gives one link, lower id as a, lqBA = a's lq_in for b, lqAB = b's lq_in for a
        On a side its owner did not list
            - is 0 when that owner answered
            - is null when that owner is a stub
        On a link to an unknown router id, and on a self link
            - is dropped (5 links in R)
        On fixture TR
            - copies transport onto the links r9-r34 and r34-r40 only
            - gives links between other routers no transport key
    linkText
        On equal sides
            - is that number
        On different sides {lqAB: 3, lqBA: 2}
            - is "2/3"
        On one side null
            - is the known side
    linkQuality
        On two known sides
            - is the lower
        On one side null
            - is the known side
    lqTone
        On 3 and above, 2, 1
            - is "ok", "warn", "fault"
        On 0, null and undefined
            - is "muted"
    sendsOver
        On (15.4 255, TREL 255), (255, 230), (200, 200)
            - is "TREL"
        On (210, 200) and (200, none)
            - is "15.4"
        On neither radio used
            - is null
    transportText
        On 15.4 alone, TREL alone
            - is "15.4 100%", "TREL 100%"
        On both with TREL lower
            - is "15.4 100% · TREL 22%, sends over 15.4" and only the part "22%" is low
        On both at 255
            - is "15.4 100% · TREL 100%, sends over TREL"
    counts
        On fixture R
            - is {total 13, routers 6, end 7, sleepy 5}
    neighbourhood
        On router 23 of R
            - holds it, its two link neighbours and its two children, and no other device
        On a child
            - holds it and its parent
        On an unknown id
            - is empty
    deviceAddresses
        On a device with a global, a mesh-local, an RLOC, an ALOC and a multicast address
            - lists all but the ALOC and the multicast one, with only the global one routable
    typeText
        On this board (as a router or a child) and on another border router
            - is "Border router"
        On a router and on the leader
            - is "Router"
        On a stub, an awake child, a sleepy child
            - is "Router (no answer)", "End device", "Sleepy end device"
    badgeText
        On this board, also when it leads
            - is "This board"
        On a leader that is not this board
            - is "Leader"
        On any other device
            - is ""
```

- [ ] **Step 1: Write the fixtures and the failing tests** (move the `preferenceParts` cases to
  `radio_pref.test.ts`).
- [ ] **Step 2: Run them; expect a failure.** `make web-test 2>&1 | tee <scratch>/topo1-red.log`.
- [ ] **Step 3: Implement** the types, `lib/radio_pref.ts` (the Ethernet page imports it) and `model.ts`.
- [ ] **Step 4: Run; expect a pass.** `make web-test web-lint 2>&1 | tee <scratch>/topo1-green.log`.
- [ ] **Step 5: Commit** — `feat(web): topology result model`.

### Task 2: Storage, scan states and their texts

**Files:**
- Create: `p4/web/src/pages/topology/scan_logic.ts`
- Test: `p4/web/tests/pages/topology/scan_logic.test.ts`

**Interfaces:**
- Consumes: the types of Task 1; `nextDelay` from `state/poller.ts` is used by Task 6b, not here.
- Produces `scan_logic.ts` (all pure; the clock and the storage object are passed in):
  - `LAST_KEY = 'topology:last'`, `NAMES_KEY = 'topology:names'`, `PROBE_KEY = 'topology:probe'`
  - `FRESH_AGE_S = 5`, `POLL_MS = 1000`, `POLL_GIVE_UP = 5`, `REQUEST_MS = 5000`
  - `type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null`
  - `type Stored = { savedAt: number; result: TopologyResult }`
  - `probeStorage(store: Store): boolean`
  - `isResult(value: unknown): value is TopologyResult`
  - `savedResult(store: Store): Stored | null`, `saveResult(store: Store, result: TopologyResult, atMs: number): boolean`
  - `loadNames(store: Store): Record<string, string>`, `saveName(store: Store, ext: string | null, name: string): boolean`
  - `pickLast(saved: Stored | null, board: DeviceTopology | null, nowMs: number): Stored | null`
  - `type Followed = { kind: 'running' } | { kind: 'done'; stored: Stored; live: boolean } |
    { kind: 'start'; note: string }`
  - `follow(state: DeviceTopology, fromPost: boolean, wasScanning: boolean, nowMs: number): Followed`
  - `failedText(error: string | undefined): string`
  - `conflictText(status: number, detail: string | null, error: string): string` — `error` is `ApiResult`'s code;
    the client sets it to `http_<status>` when the body names none, and that form counts as no code
  - `INTERRUPTED_TEXT`, `GAVE_UP_TEXT` (B 1.3)
  - `progressView(p: TopologyProgress | undefined): { text: string; percent: number | null }`
  - `elapsedText(startedMs: number, nowMs: number): string`
  - `clockText(ms: number): string`, `agoText(ms: number, nowMs: number): string`
  - `countOf(n: number, word: string): string` — `1 router`, `6 routers`, `1 end device`
  - `pillView(stored: Stored, live: boolean, nowMs: number): { text: string; tone: 'ok' | 'warn';
    button: 'Load again' | 'Load fresh' }`
  - `lastLine(stored: Stored | null, nowMs: number): string`

BDD skeleton:

```
scan_logic
    probeStorage
        On a working storage
            - is true and leaves no probe key behind
        On a storage that throws, and on null
            - is false
    isResult
        On an object whose routers is an array (also an empty one)
            - is true
        On null, an array, a string, an object without routers, and routers that is no array
            - is false
    savedResult
        On a result saved by saveResult
            - gives it back with its time; the stored key is "saved_at"
        On an empty storage, text that is no JSON, {}, [], null, 42, a result that is no object, a saved_at that is
        no number, the key spelled savedAt, a bare result, a throwing storage, and null
            - is null
    saveResult
        On a working storage
            - is true
        On a storage that throws (quota), and on null
            - is false
    loadNames
        On a stored nickname
            - gives {ext: nickname}
        On empty values and values that are no strings
            - leaves them out
        On an empty storage, garbage, a JSON array, a throwing storage
            - is {}
    saveName
        On " Hall light "
            - stores "Hall light" under the ext address and is true
        On an empty name
            - removes that nickname only
        On the last nickname removed
            - removes the whole key
        On no ext address, and on a throwing storage
            - is false
    pickLast
        On a board state "done" with a result newer than the saved one
            - gives the board's, timed now - age_s * 1000
        On a board result older than the saved one, a board that is running, failed or idle
            - gives the saved one
        On nothing saved and the board idle
            - is null
        On nothing saved and the board done
            - gives the board's
    follow
        On "running"
            - is {kind: running}
        On "done" with a result, from the POST, age_s 5
            - is done and live, saved at now - 5 s
        On "done" from the POST with age_s 6, and with age_s 600
            - is done and not live
        On "done" that arrives by polling with age_s 20
            - is done and live
        On "done" without a result or with one that is no result
            - is start with an empty note
        On "idle" while the page was scanning, also as the POST's reply
            - is start with "The scan was interrupted (the board restarted). Load again."
        On "idle" while the page was not scanning
            - is start with an empty note
        On "failed" with busy, stopped, no_memory
            - is start with the three texts of B 1.3
        On "failed" with another error, and with none
            - is start with "The scan failed (<error>)" and "The scan failed (unknown)"
        On an unknown state
            - is start with an empty note
    failedText
        On "busy", "stopped" and "no_memory"
            - is the three texts of B 1.3
        On "weird", and on undefined
            - is "The scan failed (weird)" and "The scan failed (unknown)"
    countOf
        On (1, "router"), (6, "router"), (0, "end device")
            - is "1 router", "6 routers", "0 end devices"
    conflictText
        On 409 with a detail that starts "mode "
            - is "The Thread network isn't running (mode SNIFFER)"
        On 409 with "mesh diagnostics are in use"
            - is "Another mesh scan is running, try again in a few seconds"
        On another detail
            - is the detail
        On no detail and an error code of the board ("busy")
            - is the code
        On no detail and the client's own code "http_409"
            - is "Request failed (409)"
    progressView
        On no progress, and on routers 0
            - is "Finding routers…" with percent null
        On routers 5, queried 2
            - is "Asking each router about its children: 2 of 5" at 40
        On children total 4, queried 1
            - is "Asking devices for their addresses: 1 of 4" at 25
        On info total 6 with done 3 and awake_left 2
            - is "Asking devices for details: 3 of 6" at 50
        On info with awake_left 0, sleepy_waiting 2, wait_s 200, done 4 of 6
            - is "Waiting for 2 sleepy devices (they answer when they next wake, up to 4 min)" at 67
        On one sleepy device and wait_s 60, and on wait_s 0
            - says "1 sleepy device … up to 1 min", and leaves "up to" out
        On info without awake_left and done (older firmware), answered 2 of 6, sleepy_waiting 1
            - is "Asking devices for details: 2 of 6" at 33
        On that older shape with sleepy_waiting >= total - answered
            - is the waiting text, the percent from answered
        On info total 0
            - falls back to the address step
        On done over total
            - is at most 100
    elapsedText
        On 12.9 s since the start
            - is "Elapsed: 12 s"
        On a start in the future
            - is "Elapsed: 0 s"
    clockText
        On 09:05 and 23:41 local time
            - is "09:05" and "23:41"
    agoText
        On 0 s, 59 s, 60 s, 38 min, 59 min, 60 min, 5 h, 24 h, 50 h and -5 s
            - is "just now", "just now", "1 min ago", "38 min ago", "59 min ago", "1 h ago", "5 h ago", "1 d ago",
              "2 d ago", "just now"
    pillView
        On a live result
            - is "Loaded at HH:MM", tone ok, button "Load again"
        On a saved result
            - is "Saved result from HH:MM, 38 min ago", tone warn, button "Load fresh"
        On a partial result
            - ends ", some routers didn't answer"
    lastLine
        On a stored result of R
            - is "Last result: HH:MM (38 min ago), 6 routers and 7 end devices"
        On one router and one end device
            - says "1 router and 1 end device"
        On none
            - is "No saved result in this browser yet."
```

- [ ] **Step 1: Write the failing tests.**
- [ ] **Step 2: Run them; expect a failure.** `make web-test 2>&1 | tee <scratch>/topo2-red.log`.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; expect a pass.** `make web-test web-lint 2>&1 | tee <scratch>/topo2-green.log`.
- [ ] **Step 5: Commit** — `feat(web): topology scan states and storage`.

### Task 3: Service records and device info

**Files:**
- Create: `p4/web/src/pages/topology/records.ts`
- Test: `p4/web/tests/pages/topology/records.test.ts`, `p4/web/tests/pages/topology/srp_fixtures.ts`

**Interfaces:**
- Consumes: `SrpHost`, `SrpService`, `TopologyInfo`, `TopologyNetwork` (Task 1); `Device`, `parseV6`, `parsePrefix`,
  `underPrefix` from `model.ts`; `countOf` from `scan_logic.ts`.
- Produces `records.ts` (all pure; the rules are B 4.4 and B 4.6):
  - `type TxtEntry = { key: string; value: string | number[] | null; bytes: number[] | null }`
  - `b64Bytes(text: unknown): number[] | null`, `hexText(bytes: number[]): string`,
    `utf8Text(bytes: number[]): string | null`, `txtEntries(base64: unknown): TxtEntry[]`
  - `txtText(entries: TxtEntry[], key: string): string | null`, `txtInt(entries: TxtEntry[], key: string): number | null`
  - `type ServiceView = { instance: string; type: string; port: number | null; source: number | null;
    txtTruncated: boolean; entries: TxtEntry[] }`
  - `type Summary = { services: ServiceView[] } & (EsphomeSummary | MatterSummary | HomekitSummary |
    BorderRouterSummary | { kind: null })`, with:
    - `EsphomeSummary { kind: 'ESPHome'; name, version, board, platform, project, projectVersion: string | null;
      encrypted: boolean; apiPort, webPort: number | null }`
    - `MatterSummary { kind: 'Matter'; fabrics: { fabric: string; node: string }[]; sii, sai, sat, icd,
      tcp: number | null; commissionable: { vendorId, productId, deviceType: number | null;
      deviceName: string | null } | null }`
    - `HomekitSummary { kind: 'HomeKit'; name: string; model, category: string | null; paired: boolean | null }`
    - `BorderRouterSummary { kind: 'Border router'; name, vendor, model, threadVersion, ext: string | null }`
  - `HAP_CATEGORY: readonly string[]` — index = `ci`, the 36 names of B 4.4 verbatim
  - `describe(host: SrpHost): Summary`
  - `type StackInfo = { vendor: string; chip: string; sdk: string; version: string | null }`
  - `stackInfo(text: unknown): StackInfo | null`, `stackSummary(text: unknown): string`
  - `infoText(v: unknown): string`, `vendorOf(info): string`, `infoName(info): string | null`,
    `appUrl(url: unknown): string | null`, `hardwareText(info: TopologyInfo | null): string | null`
  - `msText(ms: number): string`
  - `kindLine(summary: Summary | null, d: Device | null): string`, `deviceText(summary: Summary | null): string`,
    `timingText(summary: Summary | null): string`
  - `omrAddress(addresses: string[], network): string | null`
- `srp_fixtures.ts`: `HOSTS` and `DEVS` of the old `SRP_FIXTURE`, the TXT blobs (`ESPHOME_TXT`, `MATTER_TXT`,
  `MATTER_T_TXT`, `MESHCOP_TXT`, `HOMEKIT_TXT`, `MATTERC_TXT`, `ICD_TXT`, `ODD_TXT`, `BOLD_TXT`) and the stack
  strings (`STACK_SL`, `STACK_ESP`, `STACK_POSIX`), copied from `tools/tests/test_topology_page.py` lines 185-268.

BDD skeleton:

```
records
    b64Bytes
        On valid base64
            - gives its bytes
        On "AA=A", "@@@@", "Zm9v!", a length that is no multiple of 4, and a value that is no string
            - is null
    utf8Text
        On valid UTF-8 without control characters
            - gives the text
        On invalid UTF-8, and on a control character (U+0000 to U+001F, U+007F)
            - is null
    txtEntries
        On the recorded ESPHome TXT
            - gives its ten keys in order with the first and the last value
        On a key-only entry
            - gives {key: "at", value: null, bytes: null}
        On "empty="
            - keeps the empty text
        On "=nokey", and on a key that is not printable
            - drops the entry
        On a binary value (xa)
            - gives a byte array; hexText of it is "7e287c8b8b140ee6"
        On a text value
            - keeps its raw bytes too
        On markup in a value
            - keeps it as text
        On a length that runs past the end
            - ends the list after the entries before it
        On "", undefined, null and invalid base64
            - is []
    txtText, txtInt
        On a key with a text value
            - gives the text; txtInt gives the number only for digits ("12" yes, "1.5", "-1", "" no)
        On a key with a binary value, and on a missing key
            - is null
    describe
        On the ESPHome host
            - is kind ESPHome with every field of B 4.4 (name, version, board, platform, project, both ports)
        On ESPHome without api_encryption, without _http._tcp, without a board
            - is not encrypted, webPort null, board null
        On a Matter host on two fabrics
            - gives two {fabric, node}, SII 800, SAI 2000, SAT 4000, ICD null, T from the record that has it
        On a Matter host with ICD=1
            - has icd 1
        On a commissionable Matter host
            - has vendor 4447, product 40961, device type 266, name "Smart Plug" and no fabrics
        On a HomeKit host
            - has its name, model, category "Outlet" and paired true
        On HomeKit ci 1, 2, 36 and 37, and sf=1
            - names the first three, gives null for 37, and paired false
        On HomeKit without sf
            - has paired null
        On a meshcop host
            - is kind "Border router" with name, vendor, model, Thread version and ext from xa
        On a host with only _trel._udp
            - is kind "Border router" with name null
        On an unknown service type
            - is kind null and lists the service with its port, source and entries
        On a host with several services
            - lists every one, _http._tcp with no entries
        On a host from older firmware (no txt, no port, no source)
            - gets its kind from the type alone, port and source null, and does not throw
        On a host without services
            - is kind null with an empty list
    stackInfo
        On the three recorded strings
            - gives Silicon Labs / EFR32 / SL-OpenThread / 2.4.2.0, Espressif / esp32c6 / OpenThread / null,
              OpenThread / <chip> / OpenThread / null
        On an unknown string, "", null, undefined, a number, a string without the second ";"
            - is null
    stackSummary
        On the Silicon Labs string, and on the Espressif string
            - is "Silicon Labs EFR32 · SL-OpenThread 2.4.2.0", and "Espressif esp32c6"
    infoText
        On " Eve " and on a value that is no string
            - is "Eve" and ""
    vendorOf
        On vendor_name "RD:Acme", " RD: Acme ", "Acme"
            - is "Acme" each time
        On "RD:", no vendor_name, and no info
            - is ""
    infoName
        On a vendor and a model
            - is "<vendor> <model>"; "RD:Acme" and "Lamp" give "Acme Lamp"
        On a vendor only, "RD:" only, a model only, null, an info without strings
            - is null
    appUrl
        On "https://…" and "HTTP://…"
            - is the URL
        On "javascript:…", "data:…", no scheme, "", null, a leading space, a space inside
            - is null
    hardwareText
        On a vendor and a model
            - is "<vendor> <model>"
        On a lone vendor, and on a lone model, with a known stack
            - is "Eve Systems · Silicon Labs EFR32 · SL-OpenThread 2.4.2.0", and "Eve Model · …"
        On only a known stack string
            - is the stack summary
        On vendor "RD:" and an Espressif stack
            - is "Espressif esp32c6"
        On nothing known
            - is null
    msText
        On 800, 2000, 2500
            - is "800 ms", "2 s", "2.5 s"
    kindLine
        On the four kinds
            - is "ESPHome 2026.7.4 · esp32-c6-devkitc-1", "Matter · 2 fabrics", "HomeKit · Outlet · paired",
              "Border router · Home Assistant · Thread 1.4.0"
        On a commissionable Matter device without fabrics
            - is "Matter · pairing mode"
        On HomeKit without sf
            - says nothing about pairing
        On no kind and a device with a known stack
            - is "Silicon Labs EFR32" or "Espressif esp32c6"
        On no kind and an unknown stack, no info, or no device
            - is ""
    deviceText
        On the ESPHome summary
            - is "ESPHome 2026.7.4 on esp32-c6-devkitc-1 (ESP32)"; the platform shows only with a board
        On Matter with two fabrics, commissionable only, neither
            - is "Matter, paired with 2 controllers", "Matter, in pairing mode", "Matter"
        On HomeKit
            - is "HomeKit Outlet", the model and "paired" joined by ", "
        On a border router
            - is "Home Assistant · OpenThread Border Router · Thread 1.4.0"
        On no kind
            - is ""
    timingText
        On SII 800, SAI 2000, SAT 4000
            - is "800 ms idle, 2 s active, active for 4 s after traffic"
        On none known
            - is ""
    omrAddress
        On addresses with one under an OMR prefix
            - gives the first such, skipping mesh-local and link-local ones
        On no match, no prefixes, no addresses
            - is null
```

- [ ] **Step 1: Write the fixtures and the failing tests.**
- [ ] **Step 2: Run them; expect a failure.** `make web-test 2>&1 | tee <scratch>/topo3-red.log`.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; expect a pass.** `make web-test web-lint 2>&1 | tee <scratch>/topo3-green.log`.
- [ ] **Step 5: Commit** — `feat(web): topology service records and device info`.

### Task 4: Names, search and the page's model

**Files:**
- Create: `p4/web/src/pages/topology/names.ts`
- Test: `p4/web/tests/pages/topology/names.test.ts`; `fixtures.ts` gains the results `SV` and `IR` of B 6.1 (in
  `tools/tests/test_topology_page.py` they are defined near lines 1557 and 2271, outside the `FIXTURE` block)

**Interfaces:**
- Consumes: Tasks 1 and 3; `hex16` from `lib/format.ts`; `countOf` from `scan_logic.ts`.
- Produces `names.ts` (all pure; the rules are B 4.7, B 4.8 and B 4.12):
  - `BOARD_LABEL = 'This border router'`
  - `type SrpEntry = { host: SrpHost; sum: Summary; xa: string[] }`,
    `type SrpIndex = { isSrpIndex: true; list: SrpEntry[] }`
  - `srpIndex(hosts: SrpHost[] | SrpIndex | undefined): SrpIndex`
  - `srpEntriesFor(d: Device, hosts: SrpHost[] | SrpIndex): SrpEntry[]`, `srpHostsFor(d, hosts): SrpHost[]`,
    `lanAdvertised(host: SrpHost): boolean`
  - `nameInfo(d: Device, names: Record<string, string>, hosts: SrpHost[] | SrpIndex, boardName: string | null):
    { text: string; generic: boolean }`
  - `boardName(body: unknown): string | null`
  - `interface Model { result: TopologyResult; devices: Device[]; links: RouterLink[]; index: SrpIndex;
    names: Record<string, string>; boardName: string | null; byId: Map<string, Device>;
    byRloc: Map<number, Device> }`
  - `buildModel(result: TopologyResult, names: Record<string, string>, boardName: string | null): Model | null`
  - `nameOf(model: Model, d: Device): string`, `unnamed(model: Model, d: Device): boolean`
  - `mapLabels(model: Model): Record<string, string>` — the full name of every device, by id
  - `type Filter = 'all' | 'routers' | 'end' | 'sleepy'`
  - `matches(model: Model, d: Device, query: string): boolean`,
    `rows(model: Model, filter: Filter, query: string): Device[]`
  - `summaryOf(model: Model, d: Device): Summary | null`
  - `type ServiceItem = { service: ServiceView; host: SrpHost; summary: Summary; raw: boolean }`
  - `serviceItems(model: Model, d: Device): ServiceItem[]`
  - `routerName(model: Model, rloc16: number, thisBoard: boolean): string`,
    `serverName(model: Model, server: SrpServer): string`, `joinList(items: string[]): string`
  - `type Tile = { label: string; value: string; sub: { text: string; mono: boolean; tag: string }[] }`
  - `tilesView(model: Model): Tile[]`

BDD skeleton:

```
names
    srpIndex
        On a host list
            - decodes every host once: later lookups do not read a host's services again
        On an index
            - returns it as it is
        On undefined
            - is an empty index
    srpEntriesFor
        On a host that shares an address with the device (in another letter case)
            - matches
        On a host named after the ext address, in either case
            - matches
        On an xa of a _meshcop._udp or _trel._udp service equal to the ext address
            - matches; an xa in another service type does not
        On several matches
            - returns all, the one with a lease (this board's record) first, the rest in order
        On no match, and on no hosts
            - is []
    srpHostsFor
        On a device with two matched hosts
            - is the hosts of srpEntriesFor, in its order
        On no match
            - is []
    lanAdvertised
        On no lease and only _meshcop._udp and _trel._udp services
            - is true
        On a lease, another service type, or no services
            - is false
    nameInfo
        On a nickname for the ext address
            - is it, not generic, also for this board and over every record
        On a nickname stored under "__proto__" or looked up for a device whose ext is "constructor"
            - is used only as an own property
        On this board without a nickname
            - is the board name, else "This border router"; never generic; also when the board is a child
        On an ESPHome friendly_name on any service of any matched host
            - is it, before a HomeKit name whatever the host order
        On a _hap._udp instance, then a _meshcop._udp instance
            - names the device in that order, the meshcop name before the router's own SRP host name
        On only a host name that is not the ext address
            - is the host name ("printer")
        On device info with a vendor and a model
            - is "<vendor> <model>", after every record name and before the Matter fallback
        On only a host named after the ext address with Matter records
            - is "Matter device 0x3000", generic
        On such a host without Matter records, and on no match
            - is "Unknown 0x3000" and "Unknown 0x5c00", generic
    boardName
        On hostname_live, and on hostname alone
            - is that, trimmed
        On blank, missing or non-string values, and on a body that is no object
            - is null
    buildModel
        On fixture R
            - holds 13 devices, 5 links, an index, and both lookups
        On a result that can still be read (a router without links, a child that is null, srp_hosts a string, a
        network that is a number)
            - gives a model of what it holds: that router without links, no such child, an empty index
        On a routers entry that is no object, a router without a numeric router_id, and two routers with one id
            - is null
        On any of the above
            - does not throw
    nameOf, unnamed
        On a device with a generic name, and on the same device with a nickname
            - nameOf is "Unknown 0x5c01" then the nickname; unnamed is true then false
        On this board
            - unnamed is false
    mapLabels
        On R
            - names every device id, the board "This border router"
        On a board name "otbr-attic"
            - names the board by it
    rows
        On "all"
            - is the board, its children, then the other routers by id with their children
        On "routers", "end", "sleepy"
            - is the six routers, the seven end devices, the five sleepy ones, in that order
        On a board that is a child (fixture B)
            - keeps it under its parent in rloc16 order, with no board row first
    matches
        On a part of the name, "0x5C01", "5c01", the ext address, an address, a nickname
            - is true, whatever the letter case
        On surrounding spaces, and on an empty query
            - trims them, and matches everything
        On "<b>" and a host named with markup
            - matches as plain text
        On the ESPHome friendly name of a device that has a nickname, and on the name of a second matched host
            - is true
        On the vendor name, the model and the stack string of the device info
            - is true
        On "rd" and "rd:" for vendor "RD:Acme"
            - is false; "acme" is true
        On no match
            - is false
    summaryOf
        On a device whose matched host has a kind and TXT data
            - is that host's summary
        On hosts from older firmware (no TXT)
            - is null
    serviceItems
        On a device with two matched hosts
            - lists the services of both, this board's records first, each instance and type once
            - marks raw only where the TXT is a string
    routerName
        On this board
            - is "this board"
        On a router with a real name
            - is its display name
        On a router with a generic name, and on an rloc16 no device has
            - is "router 0x7400"
    serverName
        On a server with this_board
            - is "this board"
        On a server whose rloc16 is a named device, and on one no device has
            - is routerName of that rloc16
    joinList
        On one, two and three items
            - is "a", "a and b", "a, b and c"
    tilesView
        On fixture R
            - is the four tiles of B 2.4: "Network" MyThread with "Channel 15 · partition 0x4a1f2c07"; "Devices" 13
              with "6 routers · 7 end devices, 5 of them sleepy"; "Leader" with its name and "0x2400" in monospace;
              "Routable prefixes" with one monospace line per prefix tagged "global" or "ULA"
        On no network name, no channel, a partition that is no number, no leader
            - shows "–", "Channel – · partition –", and a "Leader" tile with "–" and no sub line
        On no OMR prefix
            - the fourth tile's value is "None"
        On an OMR prefix that is neither global nor ULA
            - has no tag
```

- [ ] **Step 1: Write the failing tests.**
- [ ] **Step 2: Run them; expect a failure.** `make web-test 2>&1 | tee <scratch>/topo4-red.log`.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; expect a pass.** `make web-test web-lint 2>&1 | tee <scratch>/topo4-green.log`.
- [ ] **Step 5: Commit** — `feat(web): topology names, search and model`.

### Task 5: The map layout

**Files:**
- Create: `p4/web/src/pages/topology/layout.ts`
- Test: `p4/web/tests/pages/topology/layout.test.ts`, `p4/web/tests/pages/topology/mesh_generator.ts`

**Interfaces:**
- Consumes: `Device`, `RouterLink`, `linkText`, `linkQuality` (Task 1); `trelLow`, `radioPref`,
  `preferencePercent` (`lib/radio_pref.ts`). It does not import `names.ts`: the labels are passed in.
- Produces `layout.ts` (pure; the rules are M 4.1 to M 4.7, the algorithm of the ring order is M 4.1's pseudocode):
  - constants, exported for the tests and the map: `LABEL_CHARS = 18`, `CHAR_W_ROUTER = 7`, `CHAR_W_CHILD = 6.5`,
    `LABEL_H = 14`, `CLEAR = 5`, `HOME_W = 112`, `HOME_H = 42`, `MARGIN = 16`, `MIN_WIDTH = 320`, `MIN_HEIGHT = 200`
  - `type Point = { x: number; y: number }`, `type Box = { x0: number; y0: number; x1: number; y1: number }`
  - `nodeHalf(d: Device): number`, `nodeBox(d: Device, at: Point): Box`
  - `mapLabel(text: string): string`
  - `textUnits(text: string): number` — 1 per character, 2 for a wide one (an emoji, or East Asian wide or
    full-width), 0 for a combining mark, U+200D and U+FE0F; a label's width is its units times the character width
  - `overlaps(a: Box, b: Box, gap: number): boolean`
  - `ringOrder(devices: Device[], links: RouterLink[]): string[]` — the router ids clockwise from the anchor
  - `type PlacedLabel = { lines: string[]; x: number; y: number; anchor: 'start' | 'middle' | 'end'; box: Box }`
  - `type PlacedBadge = { text: string; x: number; y: number; w: number; h: number; box: Box }`
  - `type PlacedLink = { a: string; b: string; quality: number; path: string; bent: boolean;
    badge: PlacedBadge | null }` — `path` is SVG path data
  - `type PlacedSpoke = { router: string; from: Point; to: Point; low: boolean; badge: PlacedBadge }`
  - `interface MapLayout { width: number; height: number; centre: Point | null; nodes: Record<string, Point>;
    labels: Record<string, PlacedLabel>; parents: { child: string; parent: string }[]; links: PlacedLink[];
    spokes: PlacedSpoke[]; uplink: { from: Point; to: Point } | null;
    home: { x: number; y: number; w: number; h: number } | null }`
  - `layout(devices: Device[], links: RouterLink[], labels: Record<string, string>): MapLayout`
- What the numbers mean (Task 7 draws from them, so they are fixed here):
  - `nodes[id]`: the centre of the node. `centre`: the centre of the home box, null without one.
  - `PlacedLabel`: `x` is the left edge, the middle or the right edge of the text, as `anchor` says; `y` is the
    vertical middle of the first line; further lines follow `LABEL_H` below. `box` bounds all lines.
  - `PlacedBadge`: `x`, `y` is its centre, `w` and `h` its size, `box` the same rectangle.
  - `home`: `x`, `y` is the top-left corner.
  - A spoke and the uplink run from the centre of the node (`from`) to the centre of the home box (`to`); the node
    and the box are drawn over their ends.
  - Every coordinate is in canvas pixels: (0, 0) is the canvas's top-left corner.
- `mesh_generator.ts` (test code): `mesh(seed: number, opts: { routers: number; maxChildren: number;
  board: 'router' | 'child' | 'none'; stubs: number; trel: number; density: number; uneven: number;
  nameChars?: number; wide?: boolean }): { devices, links, labels }` with its own small seeded generator; it builds
  a result and runs it through `devices` and `routerLinks`. `density` is the share of router pairs that are linked,
  `uneven` the share of links whose two sides differ, `nameChars` a fixed name length (else 1 to 18), `wide` makes
  the names emoji and CJK.

What a link, a spoke and a badge are here:
- A radio link is drawn for every `RouterLink` that has no `transport` or whose `transport.ieee802154` is a number.
- A spoke is drawn for every link of the board whose `transport.trel` is a number, from the other router to the box.
- A link's badge exists only when both sides are known and differ; its text is `linkText`.
- A spoke's badge text is `TREL <percent>`; `low` is `trelLow`.

Rules added to M 4 by the review (M 8 allows them):
- **One router with the board as its end device:** the router sits far enough above the centre that the board's
  node box clears the home box by `CLEAR` (95 would put the board on the box's edge: 95 - 74 = 21, half the box).
- **A router on the side of the ring** has its label on the outward direction, so its first end device takes the
  first free spot of M 4.4 beside the label, not the spot straight outward.
- **End-device rows have no cap.** Rows are added until a spot is free (M 4.4); a label that moves outward (M 4.5)
  moves until it is clear. Both end, because far enough out nothing is placed yet.
- **Badges** may overlap on a dense mesh: a badge with no free spot takes its first spot (M 4.6). The no-overlap
  rule of M 2 is about nodes and labels.

BDD skeleton:

```
layout
    nodeHalf
        On the board as a router, the board as a child, a child, a router, a leader
            - is 20, 9, 9, 16, 21
        On another border router, and on a leader that is one
            - is 21, 26
    nodeBox
        On a router at (100, 100)
            - is the square of nodeHalf around that point
    mapLabel
        On "This border router" (18 characters)
            - is unchanged
        On 23 characters
            - is the first 17 and "…"
        On 30 emoji
            - is 17 whole emoji and "…"
    textUnits
        On "abc", on three emoji, on "日本語"
            - is 3, 6 and 6
        On an emoji followed by U+FE0F, and on two emoji joined by U+200D
            - is 2 and 4
        On ""
            - is 0
    overlaps
        On two boxes closer than the gap
            - is true
        On two boxes the gap apart, and farther
            - is false
    ringOrder
        On the board as a router
            - starts with the board
        On the board as an end device
            - starts with its parent
        On no board in the scan
            - starts with the leader, or with the lowest router id when there is no leader
        On strong links A-B, B-C, C-D among routers given in another id order
            - puts B between A and C, and C between B and D
        On equal qualities
            - takes the lower router id first
        On routers without links, and on stubs
            - lists every router once
        On a TREL-only link
            - counts it as quality 0
        On the same input twice
            - gives the same order
    layout
        On no devices
            - is 320 x 200 with no nodes, no links, no home box and centre null
        On one router that is the board
            - puts the home box (112 x 42) in the middle and the board 95 above its centre
            - has an uplink from the board's centre to the box's centre
        On one router with the board as its end device
            - puts the board between the router and the box, its node box at least 5 from the home box
            - puts the router more than 95 above the centre
        On two routers
            - puts the anchor above the box and the other on the ring, the box between them
        On fixture R
            - puts the board at the top: no router has a smaller y, and its x is the box's
            - puts every router at one distance from the centre (within 1), at least 185
            - places the routers clockwise in the order of ringOrder (each one's angle from the top is larger than
              the one before)
            - has an uplink from the board to the box and no spoke
        On a scan without this board, with a leader
            - puts the leader at the top
        On a router with many end devices next to routers with none
            - gives it a larger share of the circle than they have
        On the anchor (a router at the top of the ring) with one end device
            - puts it 58 (within 1) from its parent, straight away from the centre
        On the anchor with three end devices
            - puts the lowest rloc16 on the outward direction and the next two on either side of it
        On a router at the side of the ring with one end device
            - puts it in the first row (58 from its parent, within 1), clear of the router's label
        On a router with 64 end devices
            - places every one without an overlap, in more than 12 rows
        On 12 routers with end devices
            - has a radius above 185
        On fixture B (the board is an end device)
            - puts the board's parent at the top
            - puts the board 74 (within 1) from its parent towards the centre, its label to the right of it
            - has an uplink from the board to the box and no spoke
        On a scan without this board
            - has no home box, no uplink and no spoke, and every link is straight
        On fixture TR
            - has a spoke from router 9 and one from router 40, with the badges "TREL 22%" and "TREL 100%"
            - marks only the spoke of router 9 low
            - has a radio link between routers 9 and 34 and none between 34 and 40
            - puts each spoke's badge 0.6 of the way from the box to the router when nothing is there (M 4.6)
        On a spoke badge and a link badge that want the same place
            - gives it to the spoke's badge; the link's badge takes its next free spot
        On a badge with no free spot
            - takes its first spot
        On a link whose straight line passes closer than 115 to the centre
            - is bent: one curve that does not cross the home box
        On two routers opposite each other (the line goes through the centre)
            - bends to the left of the direction from the lower id to the higher, the same on every run
        On a link whose straight line stays 115 or more from the centre
            - is straight
        On a link with equal sides, and on a stub link with one known side
            - has no badge
        On a link with sides 1 and 3
            - has the badge "1/3" on its path
        On the labels
            - a router at the right of the ring has its label to its right, one at the left to its left, one at the
              top above and one at the bottom below
            - a stub has two lines, the second "didn't answer", and a box two lines high
            - a label's box is the units of its cut text (textUnits) times 7 (router) or 6.5 (end device) wide
        On every fixture (R, B, M, SH, TR)
            - no badge overlaps a router, another badge or the home box
        On every fixture and on the generated meshes (a fixed list of at least 60 seeds: 1 to 32 routers, 0 to 16
        end devices each, names of 1 to 18 characters, the board a router, an end device or missing, with stubs,
        TREL links, sparse and dense links, even and uneven links). The list names these cases: 32 routers with 16
        end devices each and every name 18 characters; the same with wide names; one router with 64 end devices;
        32 routers of which 8 did not answer; 32 routers without this board
            - no node box overlaps another node box
            - no label box overlaps a node box or another label box
            - no node or label overlaps the home box
            - every end device but the board is farther from the centre than its parent
            - everything lies inside the canvas, 16 from its edges, and the canvas is at least 320 x 200
            - every position is a whole number
        On the same input twice
            - gives deep-equal output
    the source file
        On the text of layout.ts
            - holds no "Math.random", no "Date" and no "performance"
```

- [ ] **Step 1: Write the generator and the failing tests.**
- [ ] **Step 2: Run them; expect a failure.** `make web-test 2>&1 | tee <scratch>/topo5-red.log`.
- [ ] **Step 3: Implement** `layout.ts` from M 4. Start from the numbers of M 4; tune them, or add a placement rule,
  where the generated meshes show an overlap (M 8), and note each such change in the commit message.
- [ ] **Step 4: Run; expect a pass.** `make web-test web-lint 2>&1 | tee <scratch>/topo5-green.log`.
- [ ] **Step 5: Commit** — `feat(web): topology map layout (ring with the home network in the middle)`.

### Task 6a: Topology's own lazy chunk

**Files:**
- Create: `p4/web/src/pages/topology_chunk.ts`, `p4/web/src/pages/topology/topology_page.tsx`,
  `topology_page.module.css`
- Modify: `p4/web/src/shell/lazy_pages.ts`, `p4/web/src/shell/shell.tsx`, `p4/web/scripts/check_size.mjs`,
  `STYLEGUIDE.md` (the "Lazy pages" rule), `p4/web/vite.config.ts` only if the chunk rule needs it
- Test: `p4/web/tests/shell/lazy_pages.test.ts`, `tests/shell/shell.test.tsx`,
  `tests/shell/placeholder_page.test.tsx` (new), `tests/scripts/check_size.test.ts`,
  `tests/pages/topology/topology_page.test.tsx`

**Interfaces:**
- Consumes: `ThreadGate` (`ui/thread_gate.tsx`), `threadGate` (`state/thread_gate.ts`), `guiRequest`
  (`api/thread.ts`), `afterStatus`, `Panel`.
- `TopologyPage` in this task: the heading `Topology`, the description of B 2.1 and the gate line (`ThreadGate` at
  level `network` with no children). It imports `guiRequest` too (Task 9b uses it), so the build of this task
  already shows where the bundler puts everything the two lazy chunks share. Task 6b adds the views.
- `shell/lazy_pages.ts`:
  - `type PageMap = Partial<Record<string, ComponentType>>`
  - `LAZY_CHUNKS: readonly { ids: readonly string[]; load: () => Promise<PageMap> }[]` — the Thread and Zigbee
    chunk (`pages/thread_pages.ts`) and the Topology chunk (`pages/topology_chunk.ts`)
  - `LAZY_PAGE_IDS` — every id of every chunk
  - `loadLazyPages(id: string): Promise<PageMap>` — loads the chunk that holds `id`; rejects for an id no chunk has
- `pages/topology_chunk.ts`: `pages: PageMap` with `topology`. The only entry of the Topology chunk.
- **Shared code** *(my call)*: the Topology chunk uses `ui/thread_gate.tsx`, `state/thread_gate.ts` and
  `api/thread.ts`, which only the Thread chunk uses today. They must end up in the entry chunk, not in a third file.
  The bundler is Rolldown (Vite 8): Rollup's `manualChunks` is deprecated there, and its replacement
  (`output.codeSplitting` groups) makes a separate named chunk, which is the thing to avoid. The size check decides
  what works. The styleguide's rule gets: "What two lazy chunks share lives in the entry chunk; `make web-size`
  fails when a lazy page needs more than one script of its own."
- `scripts/check_size.mjs`:
  - `checkSize` also follows the dynamic imports of the first-screen scripts to the lazy chunks and each lazy
    chunk's static imports. A lazy chunk that statically imports a script outside the first screen is a failure
    "lazy chunk <file> needs <n> more script(s)".
  - It reads dynamic imports in every form the bundler writes: `import("…")`, `import('…')` and import with a
    backtick string (today's build writes the last).
  - It takes the number of lazy chunks it must find (`LAZY_CHUNKS_EXPECTED = 2`) and fails with "expected 2 lazy
    chunks, found <n>" otherwise, so a check that finds none cannot pass.

BDD skeleton:

```
lazy_pages
    LAZY_PAGE_IDS
        On the list
            - holds the five ids of today and "topology"
    loadLazyPages
        On "topology"
            - gives a page map with "topology" and loads nothing of the Thread chunk
        On "routing"
            - gives the Thread and Zigbee pages
        On an id no chunk has
            - rejects

check_size
    checkSize
        On a build whose lazy chunk statically imports a script outside the first screen
            - fails with "lazy chunk <file> needs 1 more script(s)"
        On a build whose lazy chunks import only first-screen scripts
            - passes and reports the lazy figure as today
        On a build whose entry loads its chunks with a backtick import (the fixture copies the real build's form)
            - finds both lazy chunks
        On a build with one lazy chunk, and on one where no dynamic import is found
            - fails with "expected 2 lazy chunks, found 1", and "… found 0"

shell
    On /ui/thread/topology
        - shows the Topology page, not the placeholder
    On the Topology chunk failing to load
        - shows the load-error panel with Reload

placeholder_page
    On an item with an old page
        - shows its heading and the link "Open the old <label> page" to that page

TopologyPage
    On open
        - shows the heading "Topology" and the description of B 2.1
    On a board where Thread cannot scan (the gate at level "network")
        - shows the gate line with its link
```

- [ ] **Step 1: Spike (throwaway, nothing committed).** Add the chunk entry and a page that uses `ThreadGate` and
  `guiRequest`, run `make web-build`, and list the scripts under `dist/ui/a/` with what each imports. Try, in this
  order, and stop at the first that leaves two lazy chunks and no third script: (1) nothing extra; (2) a static
  import of the three shared modules from the entry chunk (`shell/lazy_pages.ts`); (3) a real use of them from the
  entry chunk. If none works, take the fallback of decision 12: Topology's page goes into `pages/thread_pages.ts`,
  `LAZY_CHUNKS` keeps one chunk, `LAZY_CHUNKS_EXPECTED` is 1, and the report says so first.
- [ ] **Step 2: Write the failing tests.**
- [ ] **Step 3: Run them; expect a failure.** `make web-test 2>&1 | tee <scratch>/topo6a-red.log`.
- [ ] **Step 4: Implement** the chunk loading, the size check, the styleguide line and the first `TopologyPage`.
- [ ] **Step 5: Run; expect a pass.**
  `make web-test web-lint web-build web-size 2>&1 | tee <scratch>/topo6a-green.log` (the build shows two lazy chunks
  and no third shared one; the first-screen figure is in the report).
- [ ] **Step 6: Commit** — `feat(web): topology gets its own lazy chunk`.

### Task 6b: The page's state, the scan and its three views

**Files:**
- Create: `p4/web/src/pages/topology/topology_state.ts`, `start_view.tsx`, `loading_view.tsx`, `result_head.tsx`
- Modify: `p4/web/src/pages/topology/topology_page.tsx`, `topology_page.module.css`
- Test: `p4/web/tests/pages/topology/topology_state.test.ts`, `topology_page.test.tsx`, `harness.tsx`

**Interfaces:**
- Consumes: Tasks 1, 2, 4, 5 and 6a; `request`, `errorMessage`, `nextDelay`, `status` and `refreshStatus` of the
  board store, `threadGate`, `ThreadGate`, `wallMs`, `monotonicMs`, `Button`, `MessageLine`, `Panel`.
- `topology_state.ts`:
  - `type View = 'none' | 'start' | 'loading' | 'loaded'`
  - `topologyState`: signals `view: View`, `note: string`, `last: Stored | null`,
    `shown: { stored: Stored; live: boolean } | null`, `progress: TopologyProgress | undefined`, `elapsed: string`,
    `names: Record<string, string>`, `storageOk: boolean`, `boardName: string | null`, `filter: Filter`,
    `query: string`, `selected: string | null`, `dialogOpen: boolean`, `kept: string | null`
  - `model: ReadonlySignal<Model | null>` — computed from `shown`, `names` and `boardName`
  - `mapLayout: ReadonlySignal<MapLayout | null>` — computed from `model`
  - `resetTopology(): void`, `openPage(): Promise<void>`, `leavePage(): void`, `load(): Promise<void>`,
    `showLast(): void`
  - `setFilter(f: Filter): void`, `setQuery(text: string): void`
  - `openDevice(id: string): void`, `closeDevice(): void`, `clearKept(): void`
- Components: `TopologyPage` (heading `Topology`, the description of B 2.1, the gate line, one of the three views),
  `StartView`, `LoadingView`, `ResultHead` (the pill, the reload button, the four tiles). The map, the table and the
  dialog come in Tasks 7 to 9b; until then the loaded view shows the head only.
- `harness.tsx`: a fake board for `/device/topology` (GET and POST, a queue of answers, dropped requests),
  `/device/names` and `/ping`; a fake `localStorage` that can throw; helpers to open the page and to advance time.

Not pure functions, so stated here:
- The scan follows B 1.3 with the constants of `scan_logic.ts` and decisions 3 to 5. After a 503 the page refreshes
  the board status; the note stays empty when the gate line then explains the refusal.
- The gate (decision 3): the page renders `ThreadGate` at level `network` with no children above the views, and the
  Load buttons are disabled while `threadGate(status.value, 'network')` is not null. `load()` sends nothing then.
- `elapsed` is worked out again on every poll answer and every poll failure, as today (B 2.3); it has no timer of
  its own.
- "A dropped request" in the tests is one that fails at once (no answer), not one that waits for its timeout.
- The poll does not use `createPoller` (that one pauses in a hidden tab); it runs its own timer with `nextDelay`.
- `resetTopology()` is for tests: it puts every signal back to its first value and stops the poll.

BDD skeleton:

```
topology_state
    openPage
        On no saved result and an idle board
            - shows the start view with an empty note
            - sends one GET /device/topology and one GET /device/names, and no POST
        On a saved result
            - keeps it as the last result
        On a board whose "done" result is newer than the saved one
            - takes the board's as the last result and does not write it to the storage
        On a board that is running
            - shows the loading view and polls once a second: 11 GETs in 10 s, never a POST
        On a GET that fails or is not 200
            - shows the start view with the saved result and an empty note
        On a board state "failed"
            - shows the start view with an empty note
        On /device/names answering with a hostname
            - names the board by it in the model
        On /device/names failing
            - keeps "This border router" and shows no error
        On a storage that throws
            - sets storageOk false and has no last result
            - a Load afterwards still shows its result
        On a saved result that cannot become a model (a router without a numeric router_id)
            - has no last result
        On a saved result that is damaged but readable (a router without links, a child that is null)
            - keeps it as the last result, and Show last result shows it
        On a second visit with a result on screen
            - keeps the view, the result, the filter, the search text and the selection
            - reads the scan state once
        On a second visit while the scan it left still runs
            - shows the loading view and polls again; no POST
        On a second visit after the scan it left has ended ("done")
            - saves the result and shows it live, as a polled result
        On a second visit after the scan it left was interrupted ("idle")
            - shows the start view with the interrupted text
        On a second visit after the scan it left failed
            - shows the start view with that failure's text
    load
        On a call
            - shows the loading view with "Finding routers…" at once and sends one POST
            - sends no GET for 999 ms, one at 1000 ms and one each second after
        On a call while a scan is followed
            - sends nothing
        On a call while the gate says Thread cannot scan
            - sends nothing
        On a hidden tab
            - keeps polling
        On a result arriving while a device is selected
            - keeps the selection when its device still exists, else clears it and the kept device
        On 202, and on 200, with a state
            - follows it as the POST's own reply
        On "done" arriving by polling
            - saves the result with its time, shows it as live, and stops polling
        On the POST answered "done" with age_s 5, and with age_s 600
            - shows it live, and as a saved result
        On "failed" with "stopped"
            - shows the start view with its text and leaves the last result and the storage untouched
        On 409 with "mode SNIFFER"
            - shows the start view with "The Thread network isn't running (mode SNIFFER)" and does not poll
        On 503
            - refreshes the board status
            - has an empty note when the gate line then explains it, else the refusal's text
        On no answer to the POST
            - shows the start view with the no-answer text of errorMessage()
        On every GET dropped
            - gives up at the fifth failure, 31 s after the POST, with "The board stopped answering. Load again when
              it's back."
            - has sent 6 GETs counting the one at page open (5 polls) and sends none in the next 60 s
        On four dropped GETs and then answers
            - still shows the loading view at 31 s and the result 1 s later
        On a GET answering "idle" mid-scan
            - shows the interrupted text and stops polling
        On a Load after a give-up, with its first poll failing
            - goes on polling (the failure count started at 0)
        On a result the storage refuses
            - still shows it
    leavePage
        On a followed scan
            - sends no GET afterwards; an answer that arrives later changes nothing
        On an open dialog
            - closes it; the selection stays
    setFilter, setQuery
        On a filter, and on a search text
            - sets it; the model is the same object
    resetTopology
        On a page with a result, a filter and a followed scan
            - puts every signal back to its first value and stops the poll
    openDevice
        On a known device id
            - selects it, marks the dialog open and keeps it as the lit device
        On an unknown id
            - changes nothing
    closeDevice
        On an open dialog
            - marks the dialog closed; the selection and the kept device stay
    clearKept
        On a kept device
            - forgets it; the selection stays
    showLast
        On a last result
            - shows it as a saved result without a request
    model
        On a new result
            - is built once
        On a nickname saved, and on the board name arriving
            - is rebuilt, and the layout with it
        On a change of the filter, the search text, the selection or the kept device
            - is the same object, and layout() is not called again

TopologyPage
    On open, before the first answer
        - shows the heading and the description only
    On the start view without a saved result
        - shows "Map the Thread network", the text of B 2.2, "No saved result in this browser yet." and only
          "Load topology"
    On the start view with a saved result
        - shows the last-result line, "Show last result" and "Load topology"
    On a note
        - shows it as an error line with role status
    On the loading view
        - shows the progress text with role status and "Elapsed: N s"
        - shows the bar at the percent, and no bar for "Finding routers…"
    On a live result
        - shows the pill "Loaded at HH:MM" with role status and the button "Load again"
    On a saved result
        - shows the pill "Saved result from HH:MM, 38 min ago" and the button "Load fresh"
    On the tiles of fixture R
        - shows the four texts pinned in B 2.4
    On a board where Thread cannot scan (the gate at level "network")
        - shows the gate line with its link above the content
        - disables "Load topology", "Load again" and "Load fresh"; "Show last result" still works
    On leaving the page
        - stops the poll
```

- [ ] **Step 1: Write the harness and the failing tests.**
- [ ] **Step 2: Run them; expect a failure.** `make web-test 2>&1 | tee <scratch>/topo6b-red.log`.
- [ ] **Step 3: Implement** the state and the three views.
- [ ] **Step 4: Run; expect a pass.**
  `make web-test web-lint web-build web-size 2>&1 | tee <scratch>/topo6b-green.log`.
- [ ] **Step 5: Commit** — `feat(web): topology page, scan states and views`.

### Task 7: The map

**Files:**
- Create: `p4/web/src/pages/topology/map_logic.ts`, `mesh_map.tsx`, `map_card.tsx`, `map.module.css`
- Modify: `p4/web/src/styles/tokens.css`, `topology_page.tsx`, `topology_state.ts`
- Test: `p4/web/tests/pages/topology/map_logic.test.ts`, `mesh_map.test.tsx`; `tests/styles/contrast.test.ts`

**Interfaces:**
- Consumes: Tasks 1, 4, 5 (with the meaning of its coordinates), 6a and 6b.
- `tokens.css`: `--map-router`, `--map-board`, `--map-trel` in the light and the dark theme (a blue, an orange and a
  purple that keep 3:1 against `--panel`, the purple 4.5:1 because it colours badge text; the values are the
  builder's).
- `map_logic.ts` (pure):
  - `litId(hover: string | null, focused: string | null, kept: string | null): string | null`
  - `type LitView = { all: boolean; nodes: Set<string>; device: string | null; board: string | null }`
  - `litView(id: string | null, model: Model): LitView`
  - `nodeLit(v: LitView, id: string): boolean`, `linkLit(v: LitView, a: string, b: string): boolean`,
    `parentLit(v, child: string, parent: string): boolean`, `spokeLit(v, router: string): boolean`,
    `homeLit(v): boolean`
  - `nodeAria(model: Model, d: Device): string` — `<name>, <type>`
  - `mapFit(width: number): { minWidth: number; maxWidth: number }` — 70 % of the width, and the width
  - `type LegendItem = { id: string; text: string }`; `legendItems(l: MapLayout): LegendItem[]` — the entries of
    B 2.4 in order; the TREL entry only when the map has a spoke
  - `MAP_HINT = 'Click a device to open its details.'`
- `topology_state.ts` gains:
  - the signals `hover: string | null` and `focused: string | null`, and the computed `lit: ReadonlySignal<LitView>`
    (`litView(litId(hover, focused, kept), model)`);
  - `setHover(id: string | null): void`, `setFocused(id: string | null): void`;
  - `closeDevice()` also clears `focused`; `clearKept()` also clears `focused`.
- `MeshMap`: the inline SVG (`role="group"`, `aria-label="Network map"`), drawn from `mapLayout` in the order of
  M 4.7, with the node shapes of B 3.3 (sizes only; colours by class). `MapCard`: the panel `Map`, the hint, the
  scrolling wrapper, the legend.

Rules that are not in a pure function:
- Dimmed things get one class (opacity 0.18, as today); lit things none. The selection ring shows on
  `selected`, also after the dialog closed.
- A node is a `<g tabindex="0" role="button">` with a `<title>` (the full name). Click, Enter and Space open its
  dialog. A focused node shows the UI's `:focus-visible` outline.
- **Hover** counts only for a mouse: `setHover` is called on `pointerenter` and `pointerleave` whose `pointerType`
  is `mouse`. A touch or pen pointer never sets it.
- **Focus** lights a node only when it arrives by Tab: the map calls `setFocused(id)` on a node's `focus` event only
  when the last key pressed in the document was Tab and no pointer was pressed since. Blur calls
  `setFocused(null)`. So the focus that `Modal` gives back to the opener after a close, and focus from a click, do
  not light anything (decision 10).
- Esc with no dialog open, and a click or tap on the map outside any node, call `clearKept()`: the kept device and
  the focus lighting go, the selection ring stays.
- A label is drawn from `PlacedLabel` as Task 5 defines it (`text-anchor` from `anchor`, vertically centred on `y`,
  lines `LABEL_H` apart) with an outline in `--panel` (M 4.5). A badge is drawn centred on its `x`, `y`.
- The uplink and the spokes are dashed.
- The SVG has `viewBox="0 0 W H"`, `width: 100%`, and the two widths of `mapFit` as its minimum and maximum, so it
  scales down to 70 % and then the wrapper scrolls sideways (M 4.7).

BDD skeleton:

```
map_logic
    litId
        On a hovered node
            - is it, whatever has focus or is kept
        On no hover and a focused node
            - is the focused one
        On neither
            - is the kept one, or null
    litView
        On null
            - lights everything
        On router 23 of R
            - lights it, its two link neighbours and its two children; no other node
            - lights a link only when 23 is one of its ends
            - lights the parent lines of its children
            - dims the home box and the uplink
        On the board
            - lights the home box, the uplink and every spoke
        On a router that has a spoke
            - lights its spoke; another router's spoke is dim
        On an end device
            - lights it, its parent and the line between them
    nodeAria
        On the leader of R, the board, the board named "otbr-attic", another border router
            - is "Unknown 0x2400, Router", "This border router, Border router", "otbr-attic, Border router", and a
              text that ends ", Border router"
    mapFit
        On 1000
            - is {minWidth: 700, maxWidth: 1000}
    legendItems
        On a layout without spokes
            - is the entries of B 2.4 in order without the TREL one
        On a layout with a spoke
            - adds "TREL (tunnel over Ethernet)" last

topology_state
    setHover, setFocused
        On an id, and on null
            - sets the signal; lit follows litId
    closeDevice (besides Task 6b)
        On a close while a node is focus-lit
            - clears the focus lighting; the kept device is lit
    clearKept (besides Task 6b)
        On a kept device and a focus-lit node
            - forgets both; nothing is dimmed; the selection stays

tokens
    On --map-router, --map-board and --map-trel
        - each keeps 3:1 against --panel in the light and in the dark theme
    On --map-trel
        - keeps 4.5:1 against --panel in both themes

MeshMap
    On fixture R
        - draws 13 nodes, each with tabindex 0, role button, its aria-label and a <title> with its full name
        - has the layout's size as viewBox and the widths of mapFit as limits
        - draws, bottom to top: parent lines, radio links, the uplink and spokes, the home box, badges, nodes
        - draws the board as a square with "BR", the leader with a second ring, another border router with a ring of
          the board's colour class, a stub in the muted class with the second label line "didn't answer", a sleepy
          end device with a dashed edge
        - writes "Home network" and "Ethernet" in the home box
        - draws the uplink dashed, and every label with the outline class
        - puts each label's text at its PlacedLabel x and y with the text-anchor of its anchor
    On a leader that is another border router
        - draws three shapes: r 16, a ring r 21, a ring r 26
    On the board as an end device (fixture B)
        - draws it as a small square without text
    On link qualities 3, 2, 1 and 0
        - draws a thick line with tone ok, a thin one with tone warn, dashed ones with tone fault and muted
    On the badges of R
        - shows only "1/3" and "3/0"
    On fixture TR
        - draws two dashed spokes with the badges "TREL 22%" and "TREL 100%"
        - gives only the figure of "TREL 22%" the fault tone
        - draws no radio line between routers 34 and 40, and keeps the one between 9 and 34
        - shows the TREL legend entry; fixture R does not
    On a click on a node, and on Enter or Space on a focused node
        - opens the dialog for it; the key's default action is prevented
    On another key on a focused node
        - does nothing
    On a mouse pointer over a node
        - dims everything outside its neighbourhood; leaving undims it
    On a touch pointer entering a node (a tap)
        - changes no lighting, and nothing stays lit by hover afterwards
    On focus that arrives on a node by Tab
        - dims everything outside its neighbourhood; blur undims it
    On focus that arrives without a Tab press before it (a click, or focus set by script)
        - changes no lighting
    On the dialog open for 0x5c00
        - lights it, its two link neighbours and its two children; dims routers 40 and 53 and another router's child
        - shows the selection ring on it only
    On the dialog switching to another device
        - moves the dimming and the ring to it
    On the dialog closing with Esc, focus going back to the node that opened it
        - keeps the device it showed lit and ringed
    On the dialog closing after a switch to another device, focus going back to the first node
        - lights the device the dialog showed last, not the node that has focus
    On Tab to a node, then Tab to another node
        - lights the second node's neighbourhood
    On Esc with no dialog open, and on a click on the empty map, while the node that opened the dialog still has
    focus
        - dims nothing; the ring stays
    On the pointer over a node while a device is kept
        - lights the hovered node's neighbourhood, and the kept one again after leaving
    On hover, focus and selection changes
        - layout() is not called again
    On a host named <b>"x"</b> and a friendly name <b>Hi</b>
        - shows them as text in the label, the <title> and the aria-label; the svg holds no <b> element
    On a new result while a device is selected
        - keeps the ring when the device still exists
```

- [ ] **Step 1: Write the failing tests.**
- [ ] **Step 2: Run them; expect a failure.** `make web-test 2>&1 | tee <scratch>/topo7-red.log`.
- [ ] **Step 3: Implement** the tokens, `map_logic.ts`, the map and its card.
- [ ] **Step 4: Run; expect a pass.** `make web-test web-lint 2>&1 | tee <scratch>/topo7-green.log`.
- [ ] **Step 5: Commit** — `feat(web): topology map`. (How the map looks is checked in Task 10, from screenshots.)

### Task 8: The device table

**Files:**
- Create: `p4/web/src/pages/topology/table_logic.ts`, `devices_card.tsx`, `copy_button.tsx`,
  `devices_card.module.css`
- Modify: `topology_page.tsx`, `p4/web/src/lib/copy.ts`
- Test: `p4/web/tests/pages/topology/table_logic.test.ts`, `devices_card.test.tsx`, `copy_button.test.tsx`;
  `tests/lib/copy.test.ts`

**Interfaces:**
- Consumes: Tasks 1, 3, 4, 6a and 6b; `copyText`, `copyMessage` from `lib/copy.ts`; `Chip`, `Panel`.
- `lib/copy.ts`: `copyText(text, doc, nav, host?: Element | null)` — the hidden field of the fallback goes into
  `host` when given (an open dialog: a field outside a modal dialog cannot be selected), else into the body as
  today.
- `table_logic.ts` (pure; the rules are B 2.4):
  - `FILTERS: { id: Filter; label: string }[]` — `All`, `Routers`, `End devices`, `Sleepy`
  - `chipCounts(model: Model): Record<Filter, number>`
  - `type RowView = { id: string; name: string; child: boolean; unnamed: boolean; badge: string; kind: string;
    sub: string; type: string; via: string; transport: { text: string; low: boolean }[];
    lqi: { text: string; tone: Tone | null }; addresses: { tag: 'Global' | 'ULA'; addr: string }[];
    addressNote: { text: 'Not reported' | 'None yet'; tone: 'muted' | 'warn' } | null }`
  - `rowView(model: Model, d: Device): RowView`
  - `emptyText(query: string): string`
  - `srpHint(model: Model): string`, `srpWarning(model: Model): string`
- `CopyButton({ text })`: a small button `Copy` that reads `Copied` or `Select and copy` for 2000 ms. On a click it
  calls `copyText` with the `<dialog>` it sits in as the host (`closest('dialog')`), or none.
- `DevicesCard`: the panel `Devices`, the chips (group `Show`), the search box, the table, the empty state, the SRP
  hint and warning. Below 700 px a row is a card *(my call)*: the same cells stacked, each with its column name.

BDD skeleton:

```
table_logic
    chipCounts
        On fixture R
            - is {all: 13, routers: 6, end: 7, sleepy: 5}
    rowView
        On this board as a router
            - has badge "This board", type "Border router", via "3 router neighbors" (the paired links, not its
              own list), lqi "–" and the sub line "0x8800 · <ext address>"
        On a router with one link, and on one with none
            - has via "1 router neighbor", and "0 router neighbors"
        On a leader that is not this board
            - has badge "Leader" and type "Router"
        On a stub
            - has type "Router (no answer)" and the sub line "0xdc00 · –"
        On an end device
            - is a child row; via is its parent's display name; lqi is its lq_in with that quality's tone
        On an end device without lq_in
            - has lqi "–" without a tone
        On a router whose link to the board carries transport
            - has the transport parts "15.4 90% · TREL 22%, sends over 15.4" with only "22%" low
        On the board's own row, and on a router without transport
            - has no transport parts
        On a generic name, and on the same device with a nickname
            - is unnamed, and is not
        On an ESPHome device, a Matter device, a border router
            - has the kind lines of B 4.6
        On this board (its own host has no services)
            - has no kind line
        On an end device with only a stack string, and on one with an SRP kind too
            - has "Silicon Labs EFR32", and the SRP kind ("Matter · 2 fabrics")
        On a device named by its device info
            - has that name
        On global and ULA addresses
            - lists one line each, tagged "Global" or "ULA"
        On no routable address
            - has the note "Not reported" (muted) when it did not report its addresses, else "None yet" (warn)
    emptyText
        On the search text "zzz"
            - is "No device matches 'zzz'"
        On no search text
            - is "No devices of this kind."
    srpHint
        On two servers (fixture SV)
            - is "Service records from 2 SRP servers: this board (4 devices) and Home Assistant OpenThread Border
              Router #0EE6 (2 devices)."
        On one server with one device
            - is "Service records from 1 SRP server: this board (1 device)."
        On a result without srp_servers
            - is ""
    srpWarning
        On a server in no_answer
            - is "<Server name>'s SRP server didn't answer, so the devices registered there show without names."
        On a server in cut_short that matches no device
            - is "Router 0x7400's SRP server's answer was cut short, so some devices registered there may be missing."
        On this board's server in no_answer
            - starts "This board's SRP server"
        On two such servers
            - joins the sentences with one space
        On every server answered, and on no srp_servers
            - is ""

copy
    copyText
        On no clipboard and a host element
            - puts the hidden field into the host, selects it, and removes it afterwards
        On no clipboard and no host
            - puts the hidden field into the body, selects it, and removes it afterwards (unchanged)

CopyButton
    On a click with a working clipboard
        - writes the text, reads "Copied", and "Copy" again after 2000 ms
    On a clipboard that refuses and no selection fallback
        - reads "Select and copy"
    On a click inside a <dialog> with no clipboard
        - the hidden field of the fallback goes into that dialog
    On a click outside any dialog with no clipboard
        - the hidden field goes into the body

DevicesCard
    On fixture R
        - shows the headers Device, Type, Connected via, LQI, Routable addresses and 13 rows in the order of rows()
        - prefixes an end device's name with "↳ "
        - shows the chips "All 13", "Routers 6", "End devices 7", "Sleepy 5", the first one pressed
    On a click on a name
        - opens the dialog for that device
    On a selected device
        - tints its row only
    On the chip "Sleepy"
        - shows five rows and marks the chip aria-pressed
    On the search text "kitchen"
        - shows one row and no empty text; the chip counts stay
    On the search text "zzz"
        - shows no rows and "No device matches 'zzz'" with role status
    On typing in the search box
        - does not rebuild the model and does not call layout()
    On the search box
        - has the label "Search devices" and the placeholder "Search name, RLOC16 or address"
    On "Copy" beside an address
        - puts that address on the clipboard
    On a low TREL figure in "Connected via"
        - gives only "22%" the fault tone
    On a host named <b>"x"</b>
        - shows "↳ <b>"x"</b>" as text; the table holds no <b> element
    On a result with srp_servers
        - shows the hint, and the warning with role status when a server did not answer
    On a result from older firmware (no srp_servers, services without TXT)
        - shows no kind line, no hint and no warning; names from host names still show
    On a new result
        - keeps the filter
```

- [ ] **Step 1: Write the failing tests.**
- [ ] **Step 2: Run them; expect a failure.** `make web-test 2>&1 | tee <scratch>/topo8-red.log`.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; expect a pass.** `make web-test web-lint 2>&1 | tee <scratch>/topo8-green.log`.
- [ ] **Step 5: Commit** — `feat(web): topology device table`.

### Task 9a: What the device dialog says

**Files:**
- Create: `p4/web/src/pages/topology/dialog_logic.ts`
- Test: `p4/web/tests/pages/topology/dialog_logic.test.ts`

**Interfaces:**
- Consumes: Tasks 1, 3 and 4; `durationText` from `lib/format.ts`; `PingResult`.
- `dialog_logic.ts` (pure; the rules are B 2.5):
  - `type Part = { text: string; mono?: boolean; tone?: Tone; device?: string; href?: string }` — `device` makes the
    part a button that opens that device; `href` makes it a link (`_blank`, `noopener`)
  - `type Fact = { label: string; lines: Part[][] }`
  - `chips(model: Model, d: Device): string[]`
  - `facts(model: Model, d: Device): Fact[]` — in the order of B 2.5.1
  - `detailNote(model: Model, d: Device): string | null`
  - `radioText(d: Device): string`, `versionText(v: number | null): string`
  - `routerColumn(model: Model, d: Device): { neighbours: Part[][]; children: Part[][] } | null`
  - `type RawTable = { caption: Part[]; rows: { key: string; value: string; noValue: boolean }[] }`
  - `rawTables(model: Model, d: Device): RawTable[]`, `rawButton(open: boolean, count: number): string`
  - `pairingNote(model: Model, d: Device): string | null`
  - `type AddressView = { note: { text: string; tone: 'warn' | 'muted' } | null;
    lines: { tag: string; addr: string; internal: boolean }[]; toggle: string | null }`
  - `addressView(model: Model, d: Device, showInternal: boolean): AddressView`
  - `canRename(d: Device): boolean`
  - `PING_COUNT = 4`, `PING_SIZE = 32`, `PING_TIMEOUT_MS = 10000`
  - `pingSummary(result: PingResult, sleepy: boolean): string[]`
  - `PING_NO_ANSWER = 'No answer from the board. Another ping may be running; try again in a few seconds.'`
  - `NO_TXT = 'No TXT entries'`, `NO_VALUE = 'no value'` (B 2.5, the raw records)

BDD skeleton:

```
dialog_logic
    chips
        On a router, another border router, this board, a leader
            - is ["Router"], ["Border router"], ["Border router", "This board"], ["Router", "Leader"]
        On an ESPHome, a Matter, a HomeKit device and a border router with records
            - adds "ESPHome", "Matter", "HomeKit", "Border router" (once)
    facts
        On any device
            - starts with "RLOC16" (0xNNNN, monospace) and "Ext. address" (the address, or "–" for a stub)
            - has "SRP host" always: "<host>.default.service.arpa", or "– (advertised on the LAN as <host>)", or
              "Not registered"
        On the ESPHome device
            - has "Device" "ESPHome 2026.7.4 on esp32-c6-devkitc-1 (ESP32)", "Project" "esp32otbr.srp-probe 0.1" and
              "Node name" "c6-thread-test"
            - has "Registered with" "This board · lease ends in 1 h 56 min"
            - has "Services" with the lines "ESPHome API _esphomelib._tcp port 6053" and "Web server _http._tcp
              port 80", the second with the link "Open" to http://[fd87:9b49:8264:1:c158:979b:6560:a15f]:80/
        On the same device in a result without OMR prefixes
            - has no "Open" link
        On an ESPHome API with api_encryption, and on a type with two instances and two ports
            - adds "encrypted", and "ports a, b · 2 instances"
        On the Matter device
            - has "Device" "Matter, paired with 2 controllers", "Fabrics" with one line per fabric and node id, and
              "Retry timing" "800 ms idle, 2 s active, active for 4 s after traffic"
        On a record proxied by another server
            - has "Registered with": a part that opens the server ("Home Assistant OpenThread Border Router #0EE6"),
              then "(0x1000) · record valid 49 min"
        On a record from a server that is no device of the scan, and on one without lease_s and source
            - has "Router 0x7400 · record valid …", and no "Registered with"
        On a border router matching its meshcop host first and its own SRP host second
            - takes "SRP host" and "Registered with" from the SRP host
        On a border router with only its meshcop host
            - has "– (advertised on the LAN as homeassistant)" and no "Registered with"
        On a device whose rloc16 is in srp_servers
            - has "SRP server" "Yes, 2 devices registered · answered"; "didn't answer" and "answer cut short" for the
              other states; an unknown state as it is
        On a device with a _trel._udp service
            - has "TREL" "Advertised on its LAN"
        On an unknown service type
            - labels the line with the first instance name, else the type
        On device info "answered" with everything
            - has "Hardware", "Stack", "Software", "EUI-64" and "App URL"
        On an https app URL, and on a javascript: one
            - makes it a link part, and a plain text part
        On device info "no_answer" for a sleepy device, and for an awake one
            - has "Device info" "no answer (sleepy device)", and "no answer"
        On device info "cut_short"
            - has "Device info" "not asked (scan time limit)"
        On device info "not_asked", an unknown state, and no info
            - has none of the six info facts
        On a router, a child without mode, an awake child, a sleepy child with and without a timeout
            - has "Radio" "Full Thread device, always on", "–", "Always on, child of a router", "Off between polls,
              child timeout 240 s", "Off between polls"
        On versions 2, 3, 4, 5, 7 and none
            - has "Thread version" "1.1", "1.2", "1.3", "1.4", "7", "–"
        On a child with detail
            - has "Parent" (a part that opens it), "LQI 3" in its tone, "RSSI avg -61 dBm, last -63 dBm", "Link
              margin 39 dB", "Frame errors 0.4%", "Message errors 0.0%", "Attached for 1 d 0 h"
        On missing figures of a child with detail
            - shows "–" for each
        On a result from older firmware
            - has no "Device" and no "Registered with"; "SRP host kitchen-plug.default.service.arpa" and the service
              type still show
        On markup in vendor strings, host names and TXT values
            - keeps it as text in the parts
    detailNote
        On a child without detail under a router with child detail
            - is "Details unavailable: its parent didn't report it"
        On a child under a router without child detail
            - is "Details unavailable: its parent didn't answer"
        On a child with detail, and on a router
            - is null
    routerColumn
        On the leader of R
            - has the neighbours "Unknown 0x5c00 LQI 2", "This border router LQI 3", "Unknown 0xa000 LQI 1 in / 3
              out", each name a part that opens it, each line in its quality's tone
            - lists its children with "Sleepy" or "Always on"
        On a link to a stub
            - is "LQI 3 in / – out" on the answering side and "LQI – in / 3 out" on the stub's
        On the leader of TR
            - adds "15.4 90% · TREL 22%, sends over 15.4" and the muted remark "link quality includes TREL frames"
              to the board's line; the board's dialog shows the same on the leader's line
        On a router without links or children
            - has ["None"] for that list
        On an end device
            - is null
    rawTables
        On the ESPHome device
            - has two tables; the first has ten rows starting "friendly_name" / "C6 Thread Test" and the caption
              "c6-thread-test._esphomelib._tcp · port 6053 · from this board"; the second has no rows
        On a proxied record
            - says "from Home Assistant OpenThread Border Router #0EE6"
        On a truncated TXT
            - adds "cut short"
        On the odd entries
            - has the rows "friendly_name" / "<b>Hi</b>", "at" / no value, "bin" / "00ff", "empty" / ""
        On the meshcop record
            - shows xp, xa and sb in hex
        On a device without TXT data
            - is []
    rawButton
        On closed with 2 tables, and on open
            - is "Show raw records (2)", and "Hide raw records"
    pairingNote
        On a Matter device without a commissionable record
            - is the note of B 2.5 item 7
        On an ESPHome device, and on a commissionable Matter device
            - is null
    addressView
        On a device with a routable address
            - lists it with its tag and has no note
        On a device without one
            - has the warn note "No routable address yet. Hosts on your home network can't reach this device."
        On a device that did not report its addresses
            - has the muted note "This device didn't report its addresses."
        On internal addresses and showInternal false
            - lists none of them and has the toggle "Show internal addresses (mesh-local, RLOC, link-local)"
        On showInternal true
            - lists them tagged "Mesh-local", "RLOC", "Link-local" or "Other", and the toggle "Hide internal
              addresses"; never an ALOC or a multicast address
        On no internal address
            - has no toggle
    canRename
        On a device with an ext address
            - is true
        On a stub, and on a child without one
            - is false
    pingSummary
        On 3 of 4 replies with statistics
            - is "3 of 4 replies", "Loss 25%", "min/avg/max 5/7/9 ms"
        On a sleepy device with no reply
            - has the loss line and "Sleepy devices answer when they next wake up." last, and no min/avg/max line
        On a result without statistics
            - counts the replies for both numbers
```

- [ ] **Step 1: Write the failing tests.**
- [ ] **Step 2: Run them; expect a failure.** `make web-test 2>&1 | tee <scratch>/topo9a-red.log`.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; expect a pass.** `make web-test web-lint 2>&1 | tee <scratch>/topo9a-green.log`.
- [ ] **Step 5: Commit** — `feat(web): topology device dialog texts`.

### Task 9b: The device dialog

**Files:**
- Create: `p4/web/src/pages/topology/device_dialog.tsx`, `device_facts.tsx`, `device_addresses.tsx`,
  `raw_records.tsx`, `device_dialog.module.css`
- Modify: `p4/web/src/ui/modal.tsx`, `p4/web/src/ui/modal.module.css`, `topology_state.ts`, `topology_page.tsx`
- Test: `p4/web/tests/pages/topology/device_dialog.test.tsx`, `topology_state.test.ts` (more cases);
  `p4/web/tests/ui/modal.test.tsx`

**Interfaces:**
- Consumes: Tasks 1, 3, 4, 6b, 7, 8 and 9a; `Modal`, `Chip`, `Button`, `Field`; `guiRequest`, `threadErrorMessage`;
  `CopyButton` (it finds the dialog by itself).
- `ui/modal.tsx`: `Modal` gains `wide?: boolean`. A wide modal is up to 49rem (the old dialog's 780 px) and never
  wider than the screen less its margins; every other modal stays at 32rem.
- `topology_state.ts` gains `dialog`: signals `showInternal: boolean`, `rawOpen: boolean`, `renaming: boolean`,
  `ping: { address: string; lines: string[]; busy: boolean; error: boolean } | null`; and
  `startRename(): void`, `saveRename(text: string): void`, `toggleInternal(): void`, `toggleRaw(): void`,
  `ping(address: string): Promise<void>`, `showOnMap(): void`.
- `DeviceDialog`: a wide `Modal` titled with the device's name. Its body, top to bottom: the `Rename` button or the
  rename form; the chips; the facts and, for a router, the column `Router neighbors` and `Children` (beside the
  facts from 700 px up, below them on a phone); the raw records; the pairing note; `Addresses`. Its footer: `Show on
  map`, `Close`.
- `showOnMap()` closes the dialog and then scrolls the map card into view. `Modal` gives focus back to the opener
  after the close, and the browser scrolls to it when it is a table button; the scroll to the map must come after
  that, so the map is what ends up in view.

BDD skeleton:

```
Modal
    On wide
        - has the wide class; without it the class is absent
    On a wide modal and on a plain one
        - close with Esc and a backdrop click as before

topology_state
    openDevice (besides Task 6b)
        On another device, or with the dialog closed
            - hides the internal addresses, closes the raw records and the rename form, clears the ping
        On the device the open dialog already shows
            - keeps them as they are
    closeDevice (besides Tasks 6b and 7)
        On an open dialog
            - closes the rename form and clears the ping
    startRename
        On a device that can be renamed
            - opens the rename form
        On a stub
            - does nothing
    toggleInternal, toggleRaw
        On a call, and on a second call
            - shows the internal addresses (opens the raw records), then hides (closes) them
    showOnMap
        On an open dialog
            - closes it; the device stays selected and kept
    saveRename
        On " Hall light "
            - stores "Hall light" under the ext address, closes the form, and the model names the device by it
        On an empty name
            - removes the nickname; the name falls back to "Unknown 0xa000"
        On a storage that throws
            - still renames for the page's life
    ping
        On an address
            - sends one POST /ping with {address, count: 4, size: 32} and a 10 s timeout, and shows "Pinging…"
        On an answer with error 0
            - shows the lines of pingSummary
        On an answer with an error
            - shows its message, through threadErrorMessage()
        On no answer
            - shows PING_NO_ANSWER
        On a new ping, a device switch or a close before the answer
            - ignores the older answer

DeviceDialog
    On a device
        - shows its name as the title, its chips, its facts and "Addresses"
    On a router, and on an end device
        - shows the columns "Router neighbors" and "Children", and neither
    On a part that opens a device (a neighbour, a child, "Parent", the server in "Registered with")
        - switches the dialog to that device; it stays open
    On "Close", Esc, and a click outside
        - closes; focus goes back to where it was
    On "Show on map"
        - closes and scrolls the map card into view once, after focus has gone back to the opener
    On a record without TXT entries, and on a key without a value
        - shows "No TXT entries" across the table, and "no value" in the muted tone
    On "Rename"
        - shows the form with the current nickname (empty without one) and focuses the input (maxlength 64)
    On "Save", and on Enter in the input
        - renames: the title, the table row, the map label and the "Connected via" cell of its children change
    On a browser that cannot save
        - shows "This browser can't save names. They last until the page is reloaded."
    On a stub
        - has no "Rename" button
    On "Show raw records (2)" twice
        - shows two tables and "Hide raw records", then closes them
    On the next device
        - starts with the raw records closed and the internal addresses hidden
    On "Copy" beside an address
        - copies it with the dialog as the host of the fallback
    On "Ping" beside an address
        - shows "ping <address>" in monospace and "Pinging…", then the result lines, with role status
    On a child without detail
        - shows the amber detail note and no "RSSI"
    On a name, a vendor string and a TXT value with markup
        - shows them as text; the dialog holds no <b> or <i> element made from them
    On a javascript: app URL
        - shows it as text, with no link
```

- [ ] **Step 1: Write the failing tests.**
- [ ] **Step 2: Run them; expect a failure.** `make web-test 2>&1 | tee <scratch>/topo9b-red.log`.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; expect a pass.** `make web-test web-lint 2>&1 | tee <scratch>/topo9b-green.log`.
- [ ] **Step 5: Commit** — `feat(web): topology device dialog`.

### Task 10: Preview, end-to-end, size and docs

**Files:**
- Create: `tools/topology_preview/sample.json`, `tools/tests/test_topology_preview.py`,
  `p4/web/e2e/topology.spec.ts`, `p4/web/tests/pages/topology/sample.test.ts`
- Modify: `tools/topology_preview.py`, `p4/web/e2e/board.ts`, `p4/web/e2e/routes.spec.ts`,
  `p4/web/e2e/screenshots.spec.ts`, `docs/topology.md`, `docs/networking.md` (the TREL line about the map),
  `docs/development.md` (the preview line), `docs/images/topology.png`

**Interfaces:**
- `tools/topology_preview/sample.json` *(my call)*: one scan result. It is fixture `TR` with the service records of
  `SV`, device info on some devices, and two more routers placed so that one link bends around the home box (M 5).
  Vitest and Playwright read it with `fs` (it sits outside `tsconfig`'s `include`, so it is not imported).
- `tools/topology_preview.py`: serves the built UI under `/ui/` with the route rules of `tools/docs_preview.py`
  (imported, not copied) and answers everything else as the docs preview does, except: `GET` and `POST
  /device/topology` (the sample; `--running N` as today), `POST /ping` (the canned reply of today) and
  `GET /device/names` (`{"hostname": "otbr-preview", "hostname_live": "otbr-preview"}`). It no longer reads the old
  page's test file or script. It prints `http://localhost:<port>/ui/thread/topology`.
- `e2e/routes.spec.ts`: Topology is checked like every other route (its heading is `Topology`); a special case for
  a placeholder page, if the file has one, goes.
- `e2e/board.ts` gains `stubTopology(page, opts?: { running?: number })`: answers `/device/topology` from the sample
  (`running` polls say `running` first), `/ping` with a canned reply, and records the POSTs.
- Docs: `docs/topology.md` describes the new map (the ring, the Home network box in the middle, TREL as a dashed
  line to the box, the number on a link only where its two directions differ, hover) and gets a new screenshot;
  `docs/networking.md` changes its sentence about the TREL curve; `docs/development.md` describes the preview as
  it is now. The docs BDD is skipped: docs edits only.

BDD skeleton (the preview tool, pytest):

```
topology_preview
    Scan.state
        On a GET with --running 0
            - is "done" with the sample as the result
        On a POST with --running 3
            - is "running", and the next three GETs are "running" with growing progress, then "done"
        On a second POST
            - starts over
    Handler
        On GET /ui/thread/topology
            - serves the built UI's index (the app-route fallback of the docs preview)
        On POST /ping
            - answers the canned ping result
        On another recorded GET
            - answers from the docs preview's recording
```

BDD skeleton (the sample, Vitest):

```
sample
    On tools/topology_preview/sample.json
        - is a scan result (isResult) that builds a model
        - has at least one link with a TREL preference and one link whose two sides differ
        - its layout has at least one bent link, one spoke and one link badge
```

BDD skeleton (end-to-end, Chromium, the stubbed board):

```
Topology
    On /ui/thread/topology with an idle board
        - shows the start view and sends no POST
    On a first visit
        - makes at most 7 requests under /ui/
    On "Load topology" with a scan that runs for two polls
        - shows a progress text, then the map, the tiles and the table
    On a click on a map node
        - opens the dialog with that device's name; Esc closes it and the device stays lit
    On the pointer over a router
        - dims another router's end devices
    On the keyboard alone
        - Tab reaches a map node, Enter opens the dialog, and focus returns to the node after Close
    On "Rename" and "Save"
        - shows the new name in the table and on the map, also after a reload
    On "Show on map" in a dialog opened from a table row far down the page
        - the map card is in view afterwards
    On a tap on a node (a touch screen), then Close
        - the device stays lit; a tap on the empty map undims everything
    On "Load topology" while the gate says Thread is stopped (a stubbed status)
        - the button is disabled and the gate line shows
    On the light and the dark theme
        - the map's router fill and label colour differ between the themes (they come from tokens)
    On a phone (375 px), light and dark
        - the page does not scroll sideways and the map scrolls inside its card
        - table rows are cards, and the dialog fits the screen
        - a 64-character nickname wraps in its row and in the dialog's title
    On every step above
        - the console shows no error, and no request goes to Thread REST
```

- [ ] **Step 1: Build the sample and rewrite the preview tool with its tests; `make test-tools`.**
- [ ] **Step 2: Write the end-to-end tests and the stub; run; expect failures only where a fix is needed.**
  `make web-build web-e2e 2>&1 | tee <scratch>/topo10-e2e.log`.
- [ ] **Step 3: Fix what they find.**
- [ ] **Step 4: `make web-build web-size`:** the budget and the lazy-chunk check hold.
- [ ] **Step 5: Screenshot and docs.** Add Topology (loaded, stubbed) to `e2e/screenshots.spec.ts`: the sample at
  1280 px light and dark, at 375 px with a table card and with the dialog open. Open the PNGs and compare the map
  with the three sketches (ring, box in the middle, labels outside, spokes, no overlap) and the phone cards and
  dialog for fit; fix what is wrong and say in the report what was looked at. Take `docs/images/topology.png` from
  the 1280 px light one; update the three docs; `make test-tools`.
- [ ] **Step 6: Full run:** `make web-lint web-test web-build web-size web-e2e`, `make test-tools`, `make test-host`;
  all pass.
- [ ] **Step 7: Commit** — `test(web): e2e, preview and size checks for topology` and `docs: the new topology map`.
- [ ] **Step 8: Ask the user** before pushing the branch and opening the draft PR against
  `feat/webui-wired-radios`. The PR description lists "Changed on purpose" and the decisions above.

## On-board pass (after review, once, batched; not a task)

Lease the board through the clerk and re-read `app.version` before every on-board action. Install a test build of
the branch tip (`make build-test`, then `make ota`), and do not restart it in its first 60 s. Thread tests use
`ha-thread-bbc1`; nothing forms on channels 11, 15 or 25. Leave the board's network mode as found.

1. **Against the old page:** load the topology in the new UI and open `/topology.html` beside it: the same devices,
   names, types, addresses and tile texts.
2. **The map on a real result:** no overlap by eye, light and dark; the board at the top; a TREL spoke to the Home
   Assistant border router with its badge; a link with a number where the two directions differ.
3. **Hover, focus and the kept device,** with a mouse and with the keyboard.
4. **Copy over plain http:** in the table and inside the dialog (the fallback path; the preview is a secure context
   and never takes it).
5. **Ping** an awake device and a sleepy one from the dialog.
6. **Rename,** reload, and open the old page: it shows the same nickname.
7. **A sleepy device in the scan:** the waiting text and its minutes.
8. **Two tabs:** start a scan in one and open the page in the other (it joins); leave the page mid-scan and return.
9. **A phone, or 375 px:** the map scrolls in its card, the rows are cards, the dialog fits.
10. **Left over:** the on-board pass of Plan 3b (PR #82) and the items still open from Plans 2 and 3.
