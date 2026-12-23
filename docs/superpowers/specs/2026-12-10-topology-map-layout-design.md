# Topology map: ring layout with the home network in the middle: design

Status: approved 2026-12-11.

Marks used below: *(my call)* is a choice made while writing this spec, not one the user made; everything else not so
marked was decided with the user.

Sketches of this design (throwaway code, real sample data): `2026-12-10-topology-map-sketch-home.svg` (6 routers),
`-big.svg` (12 routers), `-child.svg` (this board as an end device).

## 1. Purpose

The Topology page moves to the new web UI at `/ui/thread/topology`
(`2026-12-03-webui-redesign-design.md`). Its map is redesigned on the way, because the user finds that today's map does
not work:

- **Node positions:** the board is pinned in the centre and the other routers relax inside a disc around it. Links run
  under nodes and labels, end devices of inner routers land inside the mesh, and labels (always below the node) get
  crossed and overlap.
- **TREL links:** each is a curve bent through the home network box. The curves are not part of the layout, so they
  cross unrelated nodes and their badges can be cut off at the map's edge.

This spec covers the map only: where things go and how links are drawn. Everything else on the page (scan, tiles,
device table, device dialog, stored result, names) is ported as it behaves today.

The implementation plan covers the whole page, map included. What the page does today is listed in
`2026-12-10-topology-old-page-behaviour.md` (the inventory kept from Plan 3; it also proposes a six-task split).

## 2. Goals, non-goals, anti-goals

Goals:

- No node sits on another node or on a label, and no label on another label, by construction. This is a hard rule
  for every scan result Thread allows: up to 32 routers, any number of end devices per router, labels up to the
  18-character cut.
- End devices never land inside the mesh.
- TREL and the board's uplink are part of the layout, drawn as short straight lines.
- The same scan result always gives the same picture: no randomness, no time, no DOM measuring.
- The map follows the light and dark theme.
- No layout library.

Non-goals:

- Positions do not mean anything physical (distance, signal strength, rooms).
- No pan, zoom, drag or stored positions (as today).
- No change to `/device/topology` or to the scan.

Anti-goals:

- A picture where a link or a label cannot be told apart from its neighbours in a typical home (up to about 10
  routers).
- A map that needs a mouse: every node stays a focusable button, as today.

## 3. Approaches

1. **Ring of routers, home network as a bar on top.** Border routers sit at the top and drop straight lines onto the
   bar. Clean, but it pins the border routers to one side, the drops squeeze the board's own end devices, and TREL
   badges land on devices.
2. **Distance by link quality** (stress layout). Compact, strong links are short. But quality has only four levels, so
   the picture can flip when one link changes, and end devices of inner routers still land inside the mesh.
3. **Ring of routers, home network in the middle** (picked by the user, 2026-12-10). The ring order follows link
   quality alone, TREL and the uplink are spokes to the centre, and end devices fan outward. Cost: links that would
   cross the centre must bend around the box, and the spokes cross mesh links.

Libraries were ruled out: d3-force (5.8 KB) is the same kind of force scheme as today's; WebCoLa (21.8 KB) has had no
release since 2019; the rest are 100 KB and more, against a 400 KB budget for the whole UI. Every other Thread or
Zigbee map found (OpenThread's web GUI, Home Assistant, zigbee2mqtt, the Matter Server dashboard) uses a force layout,
and users complain about the same crowding.

## 4. The layout

All lengths are in map pixels. The numbers come from the sketches; the builder may tune them (section 8).

### 4.1 Ring

- **Who is on it:** every router, including one that did not answer.
- **Anchor:** this board when it is a router; else the board's parent; else the leader; else the router with the
  lowest id. The anchor sits at the top (12 o'clock).
- **Order**, clockwise from the anchor: strong links should join ring neighbours. The quality of a pair is the lower
  of its two directions, and 0 when there is no radio link (also for a TREL-only link).

  ```
  chain = []; previous = anchor
  while routers are left: take the one with the best quality to `previous` (ties: lowest router id); append; previous = it
  cost(order) = sum over all pairs of quality^2 * steps between them along the ring (the shorter way)
  repeat up to 20 passes: for every pair of positions in the chain, in order, swap them when that lowers the cost;
      stop after a pass without a swap
  ```

- **Room on the ring:** each router gets a share of the circle in proportion to `1 + 0.3 * its end devices`, so a
  router with many end devices gets more room.
- **Radius:** `max(185, 82 * sum of the shares / 2π)`. A scan with one router has no ring: that router sits 95 above
  the centre.

### 4.2 Home network box and spokes

- The box `Home network` / `Ethernet` (two lines, about 112 x 42) sits in the centre. It is drawn whenever the scan
  has this board, as today.
- **Uplink:** a dashed line from the board to the box.
- **TREL:** for every link of the board whose `transport.trel` is a number, a dashed line from that router to the box,
  with the badge `TREL NN%` on it. The figure turns red when TREL's preference is below 15.4's, as today.
- A TREL-only link gets no radio line, and a link over both radios gets both, as today.
- **The board as an end device** sits inside the ring, 74 from its parent towards the centre, with its label to the
  right. Its uplink runs on to the box. (It has no TREL links: the scan reports transport only for router links.)
- Without this board in the scan there is no box, and no link bends.

### 4.3 Radio links

- A link is a straight line unless it would pass close to the box.
- With `m` = the distance from the centre to the middle of the straight line: when `m < 115`, the link is a single
  curve whose middle is pushed out to `66 + m * 49 / 115` from the centre, in the direction of the straight line's
  middle. A line through the centre itself bends to the left of the direction from the lower router id to the higher.
- Colour, width and dashes by quality as today (3: thick, 2: thin, 1 and 0: dashed).
- **Link quality number** *(my call)*: shown only where the two directions differ (`2/3`). Where they are equal, the
  line style already says it. Today every link carries a number, and the numbers pile up in the middle.

### 4.4 End devices

- They fan out from their parent, away from the centre, in rloc16 order.
- Spots are tried in rows 58, 98, 138, … from the parent. In a row, spots alternate to either side of the
  outward direction, 26 apart along the arc, up to 80° to each side.
- A device takes the first spot where its node and its label clear everything already placed (routers, labels, end
  devices) by 5. Rows are added until a spot is free (the sketches stop at 12 rows; the design does not).

### 4.5 Labels

- A label sits beside its node on the outer side: right or left of it when the outward direction is mostly sideways
  (`|cos| > 0.45`), else above or below.
- Text, the cut at 18 characters, the estimated widths (7 and 6.5 per character) and the second line of a router that
  did not answer stay as today.
- Router labels are placed in ring order, before any end device. A router label that would touch a router or a label
  placed before it moves outward, one label height at a time, until it is clear *(my call; the sketches do not do
  this, and with 32 routers and long names neighbouring labels at the top and bottom would overlap)*.
- Each label has an outline in the panel colour, so a line that crosses it stays readable.

### 4.6 Badges

- TREL badges are placed first, then link quality numbers.
- A badge takes the first free spot along its line: for a spoke at 0.6, 0.5, 0.7, 0.42, 0.8 of the way from the box to
  the router; for a link at 0.5, 0.4, 0.6, 0.3, 0.7, 0.22, 0.78 of its length. Free means clear of the box, of every
  router and of the badges placed before. If none is free, it takes the first spot.

### 4.7 Drawing order and size

- Bottom to top: parent lines, radio links, spokes, the box, badges, nodes with their labels.
- Node shapes stay as today (square board, discs, leader ring, border router ring, grey disc for no answer, dashed
  ring for sleepy).
- The canvas is the bounds of everything drawn plus 16 on each side, at least 320 x 200, positions rounded to whole
  pixels.
- **Fit** *(my call)*: the map draws at its own size when the card is wide enough. A wider map scales down to the
  card's width, but not below 70 %; beyond that the card scrolls sideways. The same rule on phones. (Sizes from the
  sketches: 6 routers 886 x 572, 12 routers 941 x 772, 32 routers 1765 x 1543.)

### 4.8 Colours *(my call)*

- No fixed colours in the map. Link quality uses the UI's `--ok`, `--warn` and `--fault`; a router that did not answer
  uses `--muted`; label outlines and badge fills use `--panel`.
- New tokens in both themes for the three colours the UI does not have yet: router blue, the board and home network
  orange, TREL purple. In each theme they need a contrast of at least 3:1 against `--panel`.

### 4.9 Hover, focus and selection

A device's neighbourhood is the device, the routers linked to it, its end devices and its parent. Today the map dims
everything outside the neighbourhood only while the device's dialog is open; there is no hover. In the new UI the
dialog is a modal over the map, so that alone no longer helps to read the map.

- **Hover and keyboard focus** *(my call, new)*: while the pointer is over a node, or the node has keyboard focus, its
  neighbourhood stays lit and the rest dims.
- **After the dialog closes** *(my call, new; today nothing stays dimmed)*: the neighbourhood of the device it showed
  stays lit until Esc, or a click or tap on the empty map. This is what a touch user gets.
- While the dialog is open the map dims for its device, as today. The selection ring stays as today.
- A TREL spoke counts as part of the link between the board and that router. The uplink and the box follow the board.

## 5. How it is built

- The layout is a pure function from the page's device model to positions, label boxes, link paths, spokes, badges,
  the box and the canvas size. It has no DOM access and is tested on its own.
- Tests *(my call)*: fixture meshes for the cases in section 7, plus one test that builds many meshes from a seeded
  generator (1 to 32 routers, 0 to 16 end devices per router, labels of 1 to 18 characters, the board as a router, as
  an end device and missing) and checks the overlap rule of section 2 on each.
- The map is inline SVG, as today.
- Topology gets its own lazy chunk *(my call)*; the redesign spec allows it.
- `tools/topology_preview.py` serves the new build, as the redesign spec says. Its sample result gains a TREL link and
  enough routers to show a bent link *(my call)*.
- `docs/topology.md` and its screenshot are updated to the new map.

## 6. Known limits

- The ring order can change between two scans when link qualities change.
- With few routers, bent links gather around the box.
- With 20 routers and more, the middle of the ring is a web of crossing links. Hover and selection are the way to
  read one router's links there.
- When the board is an end device, a bent link can pass close to the board's square.
- The spokes cross radio links.

## 7. Not checked

- The sketches were drawn for 1, 2, 5, 6, 12, 20 and 32 routers. The dark theme and a real scan result from a board
  were not tried.
- A result with several routers that did not answer was not sketched.

## 8. Left to the builder

- Tuning the numbers in section 4 on the sample meshes, and adding a placement rule where the overlap rule of section 2
  needs one, as long as the rules written here stay.
- The exact values of the three new colour tokens.
- File and function names, the SVG structure, the test fixtures.
