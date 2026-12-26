# Your Thread network

The board never forms or joins a Thread network by itself: it waits until you give it one. A Thread network is defined
by its **dataset** (name, Thread channel, network key and a few IDs; see the [Glossary](glossary.md)); every border router and device on the network shares it.
The board stores the dataset and uses it again after every reboot.

Three ways to give the board a network:

- **Home Assistant** (recommended with Home Assistant): add the board to the OpenThread Border Router integration. A
  board without a network gets Home Assistant's preferred network. A board that already has one keeps it; use **Add to
  preferred network** to move it. See [Home Assistant](home-assistant.md).
- **The Network page** (**Thread › Network**): form a new network, join one nearby, or paste a dataset.
- **The REST API**, for scripts.

## On the Network page

The page has the sections Home Assistant, Thread network, Leader, Identifiers, Thread addresses, Join another network
and Form a new network; the links at the top jump to each.

<img src="images/network.png" width="640" alt="Thread › Network page: Home Assistant with the URL to enter, Copy and the button Connect Home Assistant; Thread network with name ha-thread-7c42, role router, channel 15 and PAN ID 0x7c42; Leader with this board 65 against the current leader 65 and the weight adjustment slider; Identifiers with PSKc hidden; Thread addresses; Join another network with Discover Thread networks, Scan and Join with dataset; Form a new network with name, key, PAN ID and channel">

Under **Join another network** and **Form a new network**:

- **Discover Thread networks:** press **Scan** to list nearby networks, then **Join** on one. Joining this way asks
  for the network key; with another border router's network, the dataset is easier.
- **Join with dataset:** paste the network's active dataset as hex into **Active dataset TLVs (hex)** and press
  **Join**. Copy it from another of these boards (below), from Home Assistant or from `ot-ctl dataset active -x`. A
  dataset already on the board is replaced.
- **Form a new network:** create a new network. The key and IDs are random; keep them unless you need specific values
  (**New random values** draws new ones), pick a name and a Thread channel (11 to 26), and press **Form Network**.

Within about half a minute the **Thread network** section shows the network, with this board as **leader** when it
is alone on it. The status strip's Thread light says the same.

## More border routers on one network

Several boards (or other border routers) on the same network each add coverage, and the others keep the network up when
one goes down. Give every board the same dataset:

- With Home Assistant: add each board as its own integration entry and use **Add to preferred network** on each one
  ([Home Assistant](home-assistant.md#several-boards)).
- By hand: on the first board's Network page open **This board's dataset, to add another border router**, press
  **Show** and **Copy**; on the new board paste it into **Join with dataset**. The dataset holds the network key: anyone with it can join the network.

Boards of one network on the same Ethernet link also connect over Ethernet with TREL, so separate radio areas become
one mesh ([Networking](networking.md#trel-thread-over-ethernet)).

## Choosing the leader

Every Thread network has one **leader**, a router that keeps the network's shared data. Any router can do it; if the
leader goes away another takes over within about two minutes. You only need this section if you want a particular board
to be the leader, for example the one with the best position or power supply.

Two boards that join the same network don't trade the leader role by themselves: the board that formed the network
stays leader. To make another board the leader:

1. On that board's Network page, find the **Leader** section. Move the **Weight adjustment** slider until **This
   board** shows a higher weight than **Current leader** (with equal base weights, +1 is enough), and press **Save**. The
   adjustment is stored and changes no role yet.
2. Press **Become leader** and confirm. The board takes over; mesh traffic can pause for a few seconds; nothing needs to
   be paired again.

<img src="images/leader.png" width="640" alt="Leader section of the Network page: role router; this board 66 (65 base, +1 adjustment) against the current leader 65 (router 0x1000) on a 48 to 96 scale; the verdict Higher than the leader: this board wins the next merge; the weight adjustment slider at +1 with Save; Become leader enabled, and the steps of What Become leader does">

<img src="images/leader-confirm.png" width="540" alt="Become leader? dialog: this board starts a new partition with itself as leader (weight 66) and the other routers, including router 0x1000 (weight 65), move over; dataset, addresses and pairings don't change, mesh traffic can drop for a few seconds, router 0x1000 keeps working as a border router; Cancel and Become leader buttons">

Only the weight is stored, not the role. If the board is offline for more than about two minutes, another router
becomes leader and keeps the role; press **Become leader** again when the board is back.

## Keeping a device from routing

As the leader, the board can refuse chosen devices a router ID, so they stay end devices and do not forward traffic
for others. Use it for a device that makes a bad router. The list is a *router ban list* of up to 16 devices; the board
keeps it in flash. It is in force only while this board leads the network (see [Choosing the leader](#choosing-the-leader)).

**On the Mesh tools page.** **Thread › Mesh tools** has a **Router bans** section. It shows only while the board is on
a Thread network.

<img src="images/router-bans.png" width="640" alt="Router bans section of Thread › Mesh tools: 2 of 16, In force: this board leads the network; two unnamed devices with their extended addresses, refusals 7 and 0, last refusal 42 s ago and never, each with Remove; below, the Extended address field, Demote it now and Add">

- The head shows how many devices are listed ("2 of 16") and whether the list is in force: "In force: this board leads
  the network", or "Stored, but not in force" with the reason.
- Each row has the device's name, its extended address (click it to copy), how often the board refused it a router ID,
  when it last did, and **Router now** if it still holds one. The names are the nicknames you gave devices on the
  Topology page; a device without one shows as "Unknown".
- To ban a device, type its extended address (16 hex digits; colons, dashes and spaces are fine) and press **Add**.
  Tick **Demote it now** to also take its router ID away at once. Without it, a device that is a router now stays one
  until it next attaches again.
- **Remove** takes a device off the list. It asks nothing; add the address again to undo it.

**On the Topology page.** Open a device's details:

- **Ban as router** asks first. It names the device and warns that devices with no other router in reach lose the
  network. For a router it offers **Demote it now**: its children move to other routers within about
  two minutes, and traffic to them can drop meanwhile. The page then says "Banned.", "Banned and demoted." or
  "Banned. Not demoted: ..." with the reason.
- A banned device shows **Remove router ban** instead, and a link **Router bans** to the list on the Mesh tools page.
- A banned device carries a **Banned** chip in the Devices table and in its details.

Demoting after a scan works best: with a result from a scan made in this visit and not older than 5 minutes, the page
also tells the board the router's ID. **Ban as router** is not offered for this board or for sleepy end devices (they
never route); neither button is offered on a board whose firmware has no router ban list.

The same list through the REST API, with `curl` examples, the answers and all the warnings:
[Keeping a device from routing](api.md#keeping-a-device-from-routing).

## With the REST API

Copy the dataset from one board to another:

```
curl -H 'Accept: text/plain' http://<first-board>/node/dataset/active > dataset.tlv
curl -X PUT -H 'Content-Type: text/plain' --data-binary @dataset.tlv http://<new-board>/node/dataset/active
curl -X PUT -H 'Content-Type: application/json' -d '"enable"' http://<new-board>/node/state
```

The last call is only needed when the new board had no network before (`GET /node/state` says `disabled`).

A board whose [login](security.md) is on needs a [token](security.md#use-a-token) for Thread or with full control in
each of its calls. `python-otbr-api` takes it inside the address: `http://ha:<token>@<board>`.

Form a network from Python with `python-otbr-api` (`pip install python-otbr-api aiohttp`), as Home Assistant does. It
works on a board without a network; a board that already runs one refuses this partial dataset (409) until Thread is
disabled (`otbr.set_enabled(False)`), which takes it off its current network:

```
import asyncio, aiohttp, python_otbr_api as api

async def main():
    async with aiohttp.ClientSession() as session:
        otbr = api.OTBR("http://<board>", session)
        await otbr.create_active_dataset(api.models.ActiveDataSet(network_name="MyThread", channel=15))
        await otbr.set_enabled(True)

asyncio.run(main())
```

`GET /node/state` answers `leader`, `router`, `child`, `detached` or `disabled`. The leader weight is set with
`PUT /device/thread` ([HTTP API](api.md#device-api)).
