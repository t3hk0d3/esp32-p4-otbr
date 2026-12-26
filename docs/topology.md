# Topology and console

Two pages under **Thread** help you see what is on your Thread network.

## Topology

**Thread › Topology** draws the mesh: every router, every device attached to a router, how they connect and their
addresses.

<img src="images/topology.png" width="640" alt="Map panel of the Topology page: the routers on a ring around the Home network box, this border router esp-otbr-a1b2c3 at the top with a dashed line to the box, end devices fanning out from their routers, purple dashed TREL lines with their percentages, numbers only on the links whose two directions differ, and the legend below">

- Press **Load topology** under **Map the Thread network**. The board asks every router about its neighbours, children and addresses; this takes a few
  seconds (up to a few minutes for battery devices that sleep) and adds a little delay to Thread traffic while it runs,
  so the page only does it when you ask. **Show last result** shows the previous scan, kept in this browser.
- **Map:** the routers sit on a ring, this border router at the top, and each router's end devices fan out from it,
  away from the middle. When this border router is an end device, its parent is at the top and it sits just inside
  the ring next to it. The **Home network** box in the middle is your Ethernet network; the dashed orange line from
  this border router to the box is its own connection to it.
  The legend under the map names the shapes: this border router, the leader, other border routers, routers that
  didn't answer, end devices and sleepy ones.
  - Radio links are coloured by link quality (LQI): green 3, amber 2, dashed red 1, dashed grey 0 (one side hears
    nothing of the other). A link to a router that didn't answer takes the colour of the quality the other side
    reported. A link that would cross the box bends around it.
  - A number such as `3/2` on a link means its two directions differ (quality as each side hears the other). A link
    without a number is the same both ways.
  - A dashed purple line to the box is a link of this border router that runs over Ethernet
    ([TREL](networking.md#trel-thread-over-ethernet)), with its TREL preference. The figure turns red when TREL is
    trusted less than the radio.
  - Point at a device, or reach it with Tab, to light it, its links and its end devices; the rest fades. Click it to
    open its details. After you close them, the device stays lit until you press Esc or click an empty part of the
    map. A large mesh scrolls sideways inside the map card.
- **Devices:** a table of every device, with the filters **All**, **Routers**, **End devices** and **Sleepy**, and a
  search box for a name, RLOC16 or address.
- **Device details:** its neighbours or children, its addresses, what the device says it is (vendor, model, firmware,
  when it answers), the services it registered (Matter, HomeKit, ESPHome and others) and a **Ping**. **Rename** gives
  it a name kept in this browser only. **Show on map** closes the details and scrolls to the map, with the device lit. **Ban as router** (or **Remove
  router ban** for a banned device) keeps a device from becoming a router; a banned device shows a **Banned** chip in
  the table, and a link to the list on **Thread › Mesh tools**
  ([how it works](thread-network.md#keeping-a-device-from-routing)).

<img src="images/topology-ban.png" width="640" alt="Details of the router Unknown 0xa000: Rename, the Router chip, RLOC16, extended address, SRP host not registered, full Thread device always on, Thread version 1.4; its router neighbors with link quality, one child, no routable address yet; Show on map, Ban as router and Close">

The scan's API is `POST /device/topology` / `GET /device/topology` ([HTTP API](api.md#device-api)).

## Thread console

**Thread › Console** runs OpenThread CLI commands on the board, in the browser: `state`, `router table`,
`ping <address>`, `dns browse ...`. It helps when you debug a mesh and have no second Thread device at hand. The board
stays a border router while you use it.

<img src="images/console.png" width="640" alt="Thread › Console page: Connected with Disconnect, Clear and Copy all; the output of state and router table; quick command buttons, the command field with Run, and Turn the console off">

- It is off by default: press **Turn the console on** on the page. One session at a time; a new one takes over.
- Type a command and press **Run**, or press one of the quick commands under the output (`state`, `router table`
  and others). **Copy all** copies the output.
- The page asks before commands that change or reset the network (`factoryreset`, `reset`, `thread stop`,
  `ifconfig down`, `dataset` changes).
- Commands run only while the border router runs.

While the board's [login](security.md) is off, which is the default, anyone on your network can turn the console on and
use it. Its WebSocket and messages are in [HTTP API](api.md#thread-console).
