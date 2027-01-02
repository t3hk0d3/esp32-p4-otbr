# Development

Building and flashing: [building.md](building.md). Conventions (naming, formatting, errors, tests): `STYLEGUIDE.md`. Design:
`docs/superpowers/specs/2026-10-30-esp32-p4-otbr-design.md` (the whole firmware), plus the later feature specs in
`docs/superpowers/specs/` (device pages, Prometheus metrics, network names, TREL) and the plans in `docs/superpowers/plans/` (among them the
no-wires first install through ESP-Hosted).

## Repository layout

- `p4/`: the ESP32-P4 firmware. Components: `br_core`, `builtin_rcp`, `radio_mux`, `rcp_proxy`, `rcp_sync`,
  `radio_hosted` (just enough of the ESP-Hosted protocol to send `c6_installer.bin` or `c5_installer.bin` to a factory
  radio), `radio_console`, `zigbee`, `usbip`, `usb_port`, `netcfg`, `netnames` (mDNS and DHCP names), `routing`,
  `timesync`, `auth`, `device_api`, `self_update`, `logging`, `diag`, `metrics`, `supervisor`, `reboot_gate`, `sniffer`,
  `mesh_scan`, `netdiag_mux`, `ot_console`, `board_desc`, `board_header`, `rust_core` (the firmware's own Rust code, see
  [Rust code](#rust-code)), and the vendored `esp_ot_br_server`,
  `esp_br_http_ota` and `usb_host_cdc_acm`. `p4/ot_port/` connects OpenThread to the radio mux, `p4/targets/` holds the
  boards and chips, `p4/pytest/` the on-board tests.
- `p4/web/`: the web UI, a Preact single-page app built with Vite into `p4/web/dist/ui` and packed into the web image
  (see [Web UI](#web-ui)).
- `radio_updater/`: the small, frozen radio program (one build per radio chip, C6 and C5) that receives the RCP firmware from the P4 and writes it to flash.
- `radio_installer/`: the one-time app sent through ESP-Hosted on a factory radio; it writes the updater's bootloader,
  partition table and updater, then restarts into the updater (`c6_installer.bin`, `c5_installer.bin`).
- `radio_rcp/`: the radio firmware (`c6_rcp.bin`, `c5_rcp.bin`), an OpenThread RCP with SPI spinel.
- `common/`: code shared by the projects (`radio_board` per-chip radio facts and the radio flash layout, `rcp_sync_proto`, `board_cores`).
- `tools/`: the scripts behind the Makefile (`build_all.sh`, `run_host_tests.sh`, `run_vendored_rest_tests.sh`,
  `package_release.sh`, `make_bundle.py`), `version.cmake`, `base_version.cmake`, `test_build.cmake`,
  `radio_updater_images.cmake`, `otbr_compat.py` (python-otbr-api driver), `dataset_tlvs.py` (compares Thread datasets for
  it) and `tools/tests/` (tool tests).
- `tools/zigbee_test_device/`: the rig's Zigbee test device, an on/off light router for the aux C6 devkit
  (`make zigbee-test-device`; driven by `p4/pytest/zigbee_device.py`). Its esp-zigbee-lib is held at 2.1.0
  ([esp-zigbee-sdk#960](https://github.com/espressif/esp-zigbee-sdk/issues/960)).
- `case/`: the parametric 3D-printable case (`p4_case/` package, `tests/`, throwaway `sketches/`); see
  [case.md](case.md).
- `docs/`: this documentation, the design spec and plan, Phase 0 results (hardware facts).
- `IDF_VERSION`: the pinned ESP-IDF version.

## Vendored code

`esp_ot_br_server` and `esp_br_http_ota` come from esp-thread-br commit `6a8c55f6d345902d8b00a80a0d1b9c7855c3419d`. Every
change to them and the link-time mDNS filter for `espressif/mdns` is listed in
[`p4/components/PATCHES.md`](../p4/components/PATCHES.md) (patches 1 to 65; 4 and 6 were not applied; 13 and 63 are
link-time filters for `espressif/mdns`; 30 to 33, 46 and 53 are for `usb_host_cdc_acm`; 65 is for Ziggurat), together
with the REST guard table (which endpoint answers 409 or 503 in which mode). They stay under Apache-2.0.

`usb_host_cdc_acm` is `espressif/usb_host_cdc_acm` 2.5.0 from the component registry, vendored so the radio mux can
patch it; `override_path` in `p4/components/radio_mux/idf_component.yml` makes every user of the component (the CH34x
and CP210x drivers, esp-serial-flasher) build this copy. Its changes are in the same `PATCHES.md`.

Two ESP-IDF components are patched without a copy in the repository: CMake scripts generate them in the build directory
at configure time (symlinks to IDF's files plus patched copies), listed under "Generated ESP-IDF copies" in
`PATCHES.md`. `tools/ot_radio_port.cmake` makes `openthread` reach its radio through the radio mux;
`tools/cache_arbitration_patch.cmake` makes `hal` set round-robin L1 D-cache arbitration (the P4 v3.x first-boot
panic, [known issues](known-issues.md)).

A build directory (such as `p4/build`) that a commit with the router ban list or later has built cannot build an older
commit until `p4/build/ot_port_components` is deleted: the older script cannot replace the now-real `openthread`
directory by its symlink.

## sdkconfig

`p4/sdkconfig` (like the C6 projects' `sdkconfig`) is generated from `sdkconfig.defaults` and not tracked.
`make build-test` configures the P4 into its own `p4/sdkconfig.test`, from `sdkconfig.defaults` plus
`sdkconfig.defaults.test` (Debug and Verbose logging compiled in); switching between the two rebuilds everything. ESP-IDF
applies the defaults only to options the existing file does not set, so `make build` and `make build-test` delete
that file when one of the defaults files it is made from is newer and let ESP-IDF generate it again.
Local `menuconfig` changes are lost then; keep them in the defaults. A plain `idf.py build` does not do this: after
pulling a change to the defaults, delete `sdkconfig` yourself. `routing/task.c` stops the build with an `#error` when
the socket limit (`CONFIG_LWIP_MAX_SOCKETS`) is below what the image needs, and `logging/logging_capture.c` does the
same for a stale `sdkconfig` that still has the secondary console on USB-Serial-JTAG, log version 2 or fewer than 32
UDP PCBs, and for a log ceiling that doesn't match the build (`CONFIG_LOG_MAXIMUM_LEVEL` above Info in a release
build, below Verbose in a test build). `netcfg/dns_glue.c` stops it when the file (`p4/sdkconfig` for a release build,
`p4/sdkconfig.test` for a test build) lacks `CONFIG_LWIP_DNS_SETSERVER_WITH_NETIF` or
`CONFIG_LWIP_IPV6_RDNSS_MAX_DNS_SERVERS`.

## Testing

```
make test            # all host-side tests: test-host, test-tools, test-vendored (no board)
make lint            # formatting and lint (pre-commit)
make rust-lint       # the Rust part of it alone
```

- `make test-host`: the component host tests on the ESP-IDF linux target. Projects build and run `HOST_TEST_JOBS` at
  a time (default 4); a failing project's output is printed at the end, after all projects have run.
  The IPv6 address vectors that netcfg's host tests and the web UI's tests share are in
  `p4/components/netcfg/test_host/ip6_vectors.json`; after editing it, `make ip6-vectors` regenerates the C header.
- `make test-tools`: tests of the tools, the browser flasher's script and the web GUI locking (needs `node`).
- `make test-vendored`: the upstream esp_ot_br_server REST tests (needs `clang++` and a `make build` for the managed
  components).
- `python3 tools/topology_preview.py --port 8765`: serves the built web UI (`make web-build` first) on localhost with
  the sample scan (`tools/topology_preview/sample.json`) as `/device/topology`, a canned `/ping` and the docs preview's
  recording for everything else; open `http://localhost:8765/ui/thread/topology`. `--running N` keeps the scan
  running for N polls, to see the loading view.
- `make case-test`: the case model's tests and fit checks (downloads the vendor board model once; not part of
  `make test` or CI).

### Rust code

`p4/components/rust_core` is a cargo workspace that becomes one static library: `core/` holds the logic and no unsafe
code, `ffi/` the functions C calls. The C headers stay as they are, so callers and host tests do not see the difference.
The rules are in `STYLEGUIDE.md`, section Rust. The firmware and host test builds run `tools/build.sh` of the component
by themselves. For the P4 it ends with `tools/check_archive.sh`, which fails the build when the library can panic,
allocates, or exports a function that no C header declares.

To move a C module to Rust:

1. Check that its host tests cover every sentence of the C header; add missing cases while the C version is in place.
2. Write the logic in `core/src/<component>/<module>.rs` and the entry points in `ffi/src/<header>.rs`, with size, offsets
   and enum values of shared types asserted in both languages. Add the header to `RUST_CORE_HEADERS` in the component's
   `CMakeLists.txt`.
3. Name `rust_core` in the C component's `PRIV_REQUIRES`, and add `rust_core` to `EXTRA_COMPONENT_DIRS` of every host test
   project that builds that component.
4. Add a module to `compare/` that runs the C and the Rust version on the same generated input (`compare/run.sh` says what
   it consists of), and run `make rust-compare MODULE=<name>`: 10 million inputs, no difference.
5. Delete the C file and the comparison module in the same pull request. The generator stays, for a host test with a fixed
   seed.

### Web UI

The web UI's tests run outside `make test`; they need Node 22 and `make web-install` once. That also downloads the
packet analyzer the tests decode captures with (Wiregasm 2.1.0, 44 MB, 100 MB on disk) into `p4/web/tests/analyzer`.
Firmware builds do not need it and do not download it.

The Thread and Zigbee captures those tests decode (`p4/web/tests/captures`) are made by scripts, with invented keys.
`make captures` writes them again; never replace them with traffic of a real network.

```
make web-lint web-test        # Biome and TypeScript checks, Vitest unit tests (p4/web/tests/)
make web-build web-size       # build into p4/web/dist/ui, check it against the size budget
make web-e2e                  # Playwright end-to-end tests (p4/web/e2e/) in Chromium, after web-build
```

- `make web-dev` starts Vite's dev server, which reloads on every change. It has no board behind it, so the API calls
  fail.
- For pages with data, `make web-build`, then `python3 tools/docs_preview.py`: it serves the built UI on
  `http://localhost:8766/ui/` with the board answers recorded in `tools/docs_preview/recording.json`, and the board's
  route rules (`/` and the old page addresses redirect, other unknown paths outside `/ui/` answer 404). Buttons that
  change something answer 409 `preview`. The end-to-end tests run against it.
- The styleguide's "Web UI" section has the layout and the rules of `p4/web/`.

On-board tests need the board with the Thread peer (an ESP32-C6 or H2 devkit running `ot_cli` on a second serial port) and
run against a test build, which the fixtures flash themselves:

```
make build-test
make test-target TEST=p4/pytest/test_br_boot.py
make test-target TEST=p4/pytest/test_jumper.py MARK=jumper
```

`make test-target` always passes `--port $(PORT)` (without it pytest-embedded scans every serial port, including the Thread
peer, and hangs) and wraps the run in `timeout` (`TIMEOUT=900` seconds). Check `fuser -v /dev/ttyACM0` for stale processes
first. The suites are slow (reboot-heavy; the whole of `p4/pytest` takes about 40 minutes), so run the files you need.
Tests that need a person or a special rig are deselected by marker and run with `MARK=<marker>`:

- `manual_cable`: unplug and replug Ethernet (add `-s` by running pytest directly).
- `no_jumper`: remove the jumper wires.
- `vlan_switch`: managed switch and Docker macvlan hosts, env `VLAN_MGMT`, `VLAN_THREAD`, `HOST_IF_MGMT`, `HOST_IF_THREAD`.
  The unknown-VLAN test in `test_vlan.py` also needs `HOST_TRUNK_IF` (the untagged parent interface) and `VLAN_UNKNOWN`,
  a VLAN that the switch carries to the board and that is neither of the two; it sends from a container and needs no root.
- `pd_router`: delegating server in Docker, env `PD_HOST_IF`.
- `routing_rig`: FRR and BIRD routers in Docker for the mesh routing tests, env `ROUTING_HOST_IF` (and `TIMEOUT=1800`;
  `ROUTING_FEED_ROUTES` sets the size of the received-route feed, default 10k). `ROUTING_NETWORK` uses an existing docker
  network instead of creating a macvlan one (for a VLAN whose host interface already carries ipvlan), and
  `ROUTING_BOARD_URL` (for example `http://192.168.10.104`) points the tests at the board's management address in split
  mode. Flash once (`make build-test && make flash`) and pass
  `TARGET_PYTEST=".venv/bin/pytest --skip-autoflash y"`: without it every test would flash the board again, so
  `test_routing.py` refuses to run. The PUT validation tests (`test_routing_api.py`) need no rig and run unmarked.
- `usb_dongle`: the OllyZig on the USB-A port and a person for the unplug steps (run pytest with `-s -m usb_dongle`).
- `manual_unplug`: a person unplugs and replugs the USB dongle (run pytest with `-s -m manual_unplug`).
- `zigbee_device`: the C6 devkit with `tools/zigbee_test_device`, env `ZIGBEE_DEVICE_PORT`.
- `lan_ra`: router advertisements from a Docker container, env `RA_HOST_IF`, optional `RA_SPLIT_HOST_IF`,
  `RA_SPLIT_VLAN`.
- `lan_client`: an HTTP client in a Docker container that vanishes, env `LAN_HOST_IF`.

**Latency tests (`test_latency.py`)** ping the Thread peer's OMR address through the board, so the pings must come from a
host that has a route to the Thread network. Don't change the host's own networking. Use a disposable container on a
Docker macvlan network on the board's Ethernet segment instead. It accepts the board's router advertisements, and their
route information option gives it the OMR prefix via the board:

```
make lan-ping-up
tools/lan_ping.sh status
PING_PREFIX="docker exec otbr-lan-ping" make test-target TIMEOUT=3000 TEST=p4/pytest/test_latency.py
make lan-ping-down
```

- **Status check:** `tools/lan_ping.sh status` must list the OMR prefix `via fe80::… proto ra`. Every test forms a fresh
  network with a new prefix, and the container follows the board's next RA.
- **Interface:** `LAN_IF` (default `mgmt0`) is the host interface on the board's segment, untagged in single mode.
- **Network:** the script reuses the macvlan network `LAN_NET` (default `otbr-p0`) or creates it.
- **IPv4:** the container has no IPv4, so the `pcap_stream` load, which pings the board's IPv4 address, needs the host.
  Select the loads with `-k`, e.g. `TARGET_PYTEST=".venv/bin/pytest -k 'topology_requests or node_requests'"`.
- **Settings are erased:** the fixtures erase the board's NVS and form a new network, so the board leaves any network it
  was on.

The Zigbee pairing tests (`test_zigbee.py`) open permit-join on channel 20, so another factory-new Zigbee device nearby on
that channel can join the test network.

`test_hosted_install.py` (the no-wires first install) skips unless `OTBR_C6_STOCK_URL`, `OTBR_C6_INSTALLER` and
`OTBR_RCP_IMAGE` are set. `OTBR_C6_STOCK_URL` is an HTTP server on the build directory of an ESP-Hosted C6 slave (e.g.
esp-hosted-mcu 0.0.27 `slave/`, `idf.py set-target esp32c6 build` with IDF v5.4); the test writes it to the C6 over the
jumper (console `c6_stock_restore`, with the C6 held in reset) and hides the jumper from the probe (`c6_jumper_ignore`).
The board ends up in `BR_RUNNING` with the given RCP.

`test_trel.py` links the board with a second TREL border router when the TREL test peer runs (`tools/trel_peer`):
ot-br-posix from the official `openthread/border-router` image (TREL built in) on the board's backbone link through Docker
macvlan, with the Thread peer devkit as its radio. Its tests skip otherwise.

```
tools/trel_peer/flash_c6.sh rcp                  # the C6 devkit on $PEER_PORT (/dev/ttyACM1) becomes a UART RCP
LAN_IF=enp3s0 LAN_SUBNET=192.168.1.0/24 LAN_GATEWAY=192.168.1.1 PEER_IP=192.168.1.240 tools/trel_peer/up.sh
make test-target TEST=p4/pytest/test_trel.py     # the tests join the peer to the board's network themselves
tools/trel_peer/join.sh <board>; tools/trel_peer/status.sh   # by hand: join, then TREL peers, counters, radios
tools/trel_peer/down.sh; tools/trel_peer/flash_c6.sh cli     # back to the ot_cli Thread peer
```

`LAN_IF` is a wired interface on the backbone link (in split mode the host's VLAN interface of `thread_bb`); see
`up.sh` for the variables. While the devkit is the RCP, run no other on-board tests: the `peer` fixture would write CLI
commands into the RCP's UART.

`test_auth.py`, and the tests of `test_ha_compat.py` and `test_zigbee.py` that use a token, turn the board's login on
and off again after each test. Ctrl-C and the `timeout` wait until that is done and a radio is back in its old mode (a
line says so): do not kill the run meanwhile. Log with `tee -i`: Ctrl-C ends a plain `tee`, and with it the only place
that would say that the board could not be put back. The tests skip when the login is on already (`-rs` shows why), and
fail when API tokens named `pytest-…` say that a killed run left it on: then use the console `auth reset` and delete
those tokens on **System › Security**.

A test that kills the radio (`rcp_kill`, `c6_hold`) leaves a flag: after an aborted run use the console `c6_hold 0` and
reboot (and `c6_jumper_ignore 0` after an aborted `test_hosted_install.py`). A killed `test_routing.py` or
`test_routing_api.py` run (for example by the `timeout`) leaves the board's routing settings changed and the ones it found in
`p4/pytest/.routing-restore.json`; put them back and delete the file (the next run refuses to start while it exists):
`curl -X PUT http://<board>/device/routing -H 'Content-Type: application/json' -d @p4/pytest/.routing-restore.json && rm p4/pytest/.routing-restore.json`. A Thread peer that stops answering is fixed by an RTS reset. Test builds add console commands (`p4/main/test_cmds.c`)
that the on-board tests use; never ship them.

Test builds can log secrets: at the log level debug, ESP-IDF's web server writes the headers of requests to the log,
passwords and tokens included. Do not use one with a real password; release builds have no such messages in them. That a
downgrade to a release without the login opens the board, and that the login counts again after the next update, follows
from the code and was not tried on a board.

`auth kdf` compares the password check on the SHA engine with ESP-IDF's own and prints `PASS` or `FAIL` with both times.

## On-board checks

Checks beyond the automated tests, and what has not been run on hardware yet. The rules they check are in
[Internals](reference/internals.md).

### Not verified on hardware

- The USB-UART first install ([First install](first-install.md), way C, esptool over H7), and recovery of a truly
  blank C6 (bootloader, partition table and otadata erased).
- The case where the no-wires first install (way A) lands the installer in the slot it must overwrite (a factory C6
  updated before) and moves itself first. Way A itself ran on an untouched factory C6 (2026-11-13, v0.6.0).
- The factory C6 through **Install** on the Updates from GitHub card (`c6_installer.bin` from `release.installer_url`,
  then `POST /device/update`): page-tested only. To check: radio only and with an older board firmware; a release
  without `c6_installer.bin`; the installer refused; a lost connection while the installer runs (the page's
  wait-and-reload text); the reply texts.
- The `br_core` give-up path after repeated radio failures, and the fall-back to the default network config when the
  stored config cannot be applied (host-tested only).
- The USB port watcher's power cycles (High-Speed lock-in, stuck hub) and a USB/IP reset during a watcher cycle. The
  rest of the watcher and the CDC open fix ran on 2026-12-02 ([below](#the-dev-kits-and-the-nano)).
- The CH34x status-packet decoding (`uart_errors`) follows the ch34x driver's own defines
  (`CH34X_UART_STATE_TRANSIENT_MASK`, byte 0) and is not confirmed against a datasheet.

### v1.0.0 release pass (2026-12-30)

The on-board tests on test builds of master 4cddb995, on three boards at once. Four tests were corrected during the pass
and their suites repeated; the numbers are those of the last run. No panic in any log.

- **p4-otbr-a (P4 rev v1.3, C6 radio, jumper wired; Thread peer c6-6403):**
  - Border router: `test_br_boot` 19, `test_rest_guard` 5, `test_ha_compat` 5 (2 skipped), `test_topology` 9 (1 skipped),
    `test_router_ban` 20, `test_leader` 1, `test_console` 13, `test_logging` 36, `test_multicast_ra` 2.
  - Radio: `test_jumper` 11, `test_radio_firmware_e2e` 8, `test_c6_maintenance` 5, `test_channels` 30, `test_sniffer` 8
    and 2 with a vanishing client.
  - Networks: `test_pd` 4, `test_routing` 10 (2 skipped), `test_trel` with a second border router 9, `test_usbip` 5,
    `test_vlan` 67 (8 skipped). The unknown-VLAN test failed in the full run, because it needed root on the PC; it
    now sends from a container and passed twice on its own on 2026-12-31.
  - Zigbee: 10 without pairing (1 skipped), 2 with the test device (4 skipped).
  - `test_latency`: the first run failed four tests. Two were a mistake in the setup (the packet capture load pings IPv4,
    which the ping container does not have). One lost 11 of 1000 pings during an OTA upload, when the built-in C6 did
    not answer one request and the radio was recovered (the lost requests described under
    [Zigbee stack update](#zigbee-stack-update-2026-12-28)). In one the peer's replies never reached the container, see
    below. The six tests passed when repeated, without a lost ping. The added delay of the two topology loads is over
    the budget, as [measured before](#topology-scan-latency).
- **moddevkit-a (P4 rev v3.2, C6 radio):** `test_boot` 6, `test_auth` 23 (1 skipped), `test_device_api` 43,
  `test_device_page` 35, `test_metrics` 3, `test_ota` 6, `test_names` 8, `test_network_page` 5, `test_routing_api` 4,
  `test_wired_radios` 59 (4 skipped), `test_self_update` 12.
- **nano-db-a (P4 rev v3.2, C5 radio):** `test_diag` 4, `test_rcp_push` 4, `test_sniffer` 7 (1 skipped),
  `test_scheduling` 2, `test_validity` 4.

**USB dongle suite** (`test_dongle`, nRF52840 radio on nano-db-a): 9 passed, in two runs in a row on 2027-01-01. In the
first run on 2026-12-30 4 passed and 5 failed: the dongle sent nothing after every restart of the board. An older build
(1b74572) got no answer from it either, and unplugging the dongle and plugging it back in cured it. What made it hang is
not known.

**Open: replies lost with four other IPv6 routers on the LAN.** lwIP keeps three routers
(`CONFIG_LWIP_IPV6_ND6_NUM_ROUTERS`) and drops the whole router advertisement of a fourth, its prefix included. In the
failed latency test the board took the prefix of the ping container 95 s after its start (14 s in a passing run); the
first ping came at 25 s, so the destination cache sent the replies to the default router, and steady pings kept that
entry. v0.8.0 has the same table sizes.

Not run: tests that need a person at the board (Ethernet cable, dongle unplugged, jumper removed), a wired radio module,
an OllyZig dongle, the first install without wires (`test_hosted_install`), `test_hybrid`, the split-network checks of
`test_ha_compat`.

### Dependency update (2026-12-26 to 2026-12-28)

ESP-IDF v6.1.1, mdns 1.16.1, usb 1.7.0, usb_host_cdc_acm 2.5.0 and smaller components. The board pass ran on aa3b8f62
(from 2026-12-26) and, after merging master, on 9bdf1048 and 98096b64 (2026-12-28). No panic in any log. About 1.2 KB
less internal heap is free than on master (3f4cefd6, same settings, about 146 s after a restart: 193267 bytes against
194427).

- **p4-otbr-a (P4 with C6 radio), aa3b8f62:**
  - Passed: mDNS on two VLANs 6/6, multicast router advertisements 2/2, `test_br_boot` 19/19, `test_diag` 4/4,
    `test_boot` 6/6 (all but the cable test), `test_rcp_push` 4/4, radio firmware through the device API 17/17, sniffer
    8/8, `test_ota` 6/6, `test_trel` with a second border router 9/9, 40 OpenThread restarts in a row 40/40, a downgrade
    to v0.8.0 and the update back, 43 hours without a restart.
  - Radio firmware end to end: 6 passed, 2 not run (they need the jumper).
  - `test_channels`: 26 passed, 3 failed, 1 skipped. The failures were outdated field lists in the tests; the three pass
    on the merged build.
  - The rest of `test_vlan.py` ran in two parts, with no full recorded pass. 2026-12-26: the tests before the IPv6
    class, cut off by a restart of the PC, the log lost; three failures were seen up to then. 2026-12-28: 36 of the 75
    tests (the IPv6 class, the `is_ignored` tests and those three again): 30 passed, 3 failed, 3 skipped.
  - The three failures were in the tests. The split-roles Zigbee test is fixed and passed on the merged build. The Home
    Assistant test (`test_home_assistant_rest_works_on_thread_bb_and_is_refused_on_mgmt`) is fixed but was not run again
    on a board; its comparison has a host test. The unknown-VLAN test needs root for its raw socket.
- **p4-otbr-a, merged build:**
  - Update over OTA with the C6 radio update OK, self-update 12/12, `test_ha_compat` 5 passed and 2 skipped,
    `test_device_api` 42 passed and 1 failed (the test read an address before its line was complete; fixed with this
    update).
  - Zigbee without pairing 10 passed and 1 skipped. Zigbee pairing (`test_device_joins_and_toggles`,
    `test_latency_p50`) 2/2 with the test device on esp-zigbee-lib 2.1.0. The two Zigbee role tests of `test_vlan.py`
    (`TestRolesIssue83Zigbee`, radio in `ziggurat` mode) 2/2.
  - `test_boot` 6/6, `test_rcp_push` 4/4 and `test_ota` 6/6 again with the final tests.
  - In the first Zigbee run `test_reconnect_gets_hello_within_5s` failed once: the radio did not answer the configure
    request in 2 s right after a reset (`radio_configure failed`), the board reset the radio and the radio was ready
    again. It passed when repeated. Not explained; it may be one of the lost requests described under
    [Zigbee stack update](#zigbee-stack-update-2026-12-28).
- **nano-db-a (P4 rev 3.2, C5 radio):** 6/6 first starts after an update without the rev 3 cache crash, C5 radio update
  OK; with an nRF52840 radio on USB (CDC-ACM), dongle tests 9/9.
- **moddevkit-a (P4 rev 3.2):** the SONOFF MG24 dongle (CP2102N) was detected; 60 reopens under traffic without an
  error.

Not run: a CH340 dongle (none connected), unplugging a dongle, recovery with the jumper (run
[later](#radio-recovery-with-esp-serial-flasher-220-2026-12-29)), USB hub and port recovery, the
RCP proxy to a `.local` target, USB/IP with a HID device, a long soak of the web UI and the Logs page, mDNS after an
Ethernet link drop, the installation from the Flash page, the USB/IP static-prefix test (USB/IP was off), the lookup of
a name that the only IPv4 DNS server denies (the lease has two servers), the unknown-VLAN test (needs root; the board's
own counter did count such frames).

### esp-thread-br update (2026-12-28)

The web GUI and REST server on esp-thread-br `6a8c55f6`, on p4-otbr-a (P4 with C6 radio), test build
20261228T122808Z-d994885, with c6-6403 (`ot_cli`) as the peer.

- **First REST request after a restart:** `GET /api/node` answered 200, in two restarts out of two.
- **Tests:** `test_topology` 10/10, `test_ha_compat` 5 passed and 2 skipped (they need a split network),
  `test_rest_guard` 5/5 on a board with cleared settings. In a first run two tests of `test_rest_guard` failed with 403:
  the board still had its split-network settings, where writes on the management address are refused. These tests need a
  board in single network mode.
- **Form with a passphrase** (`POST /form_network`, channel 26): the request took 1.35 s, and the PSKc equals an
  independent calculation. Pings meanwhile: 97 of 97 answered, 11.9 ms at most. The longest OpenThread lock hold in the
  60 s around it was 340 ms, by the OpenThread task (106 ms before the form, by `br_bringup`). The httpd task's lowest
  free stack was 1604 bytes before and after. A passphrase of 5 characters is refused.
- **40 clients in a row that drop `GET /topology` half way** (every second one right after its request, the others after
  the first bytes): free internal heap 181443 bytes before and 184235 after, no restart; a full `GET /topology` answers
  200 afterwards.
- **C6 radio update while two clients poll `/topology`:** installed in 9.7 s. The polls got 12 answers with 200 and 35
  with 503, the slowest after 9.9 s. No restart; the board was leader again.
- **Join by network key:** the request was answered in 0.1 s, the board became a child in the peer's network, and
  leaving it worked. An unknown credential type and an empty PSKd are refused.

Not tested: a successful join by password (`pskdType`), because the peer's firmware has no commissioner: the board
answered error 23 after 5.6 s, as nobody accepted it. The clicks in the web UI: the same requests were sent by script.

### Zigbee stack update (2026-12-28)

Ziggurat `86662bd` with zigpy-ziggurat 1.3.0, on p4-otbr-a (P4 with C6 radio), test build 20261228T140110Z-4665ab8, and
nano-db-a (P4 rev 3.2, C5 radio), 20261228T140003Z-4665ab8, both with the radio firmware of the same commit.

- **Tests on p4-otbr-a:** `test_zigbee.py` without a device 9 passed, 1 skipped, 1 failed:
  `test_internal_heap_not_lower_than_idle` got `radio_error` from a lost request (below). Repeated alone, with the
  C6 on the v0.8.0 radio firmware, it passed. With `-m zigbee_device` 2 passed, 4 skipped: the board has no dongle, and
  the test device has no toggle command.
- **Sleepy end device:** a variant of the test device (not in the repository) with its receiver off when idle and a poll
  every 3 s got on/off commands while it slept. All arrived, so the radio's frame-pending flag reaches the stack on all
  three radios:

  | Radio | Delivered | Median | Longest |
  |-------|-----------|--------|---------|
  | C6 (p4-otbr-a) | 30 of 30 | 1.04 s | 2.95 s |
  | C5 (nano-db-a) | 30 of 30 | 1.64 s | 3.04 s |
  | nRF52840 dongle on USB (nano-db-a) | 30 of 30 | 1.57 s | 3.08 s |

- **Transmit power after a radio reset** (`rcp_glitch`), as the median RSSI at the test device: C5 -60 at 8 dBm and -78
  at -10 dBm, C6 -68 at -10 dBm, each the same before and after the reset. 8 dBm was not measured on the C6.
- **Memory on the C6 board** after the sleepy device test: the stack's heap peaked at 13.4 KB, and the zigbee task's
  lowest free stack was 6632 bytes.
- **Lost requests to the built-in C6 radio:** now and then a request gets no answer. After 2 s the board resets the radio
  and the client gets `radio_error` or `network_start_failed`; then the radio works again. Measured by repeating the
  client's Configure for 7 minutes:

  | Board firmware | Radio | Failed |
  |----------------|-------|--------|
  | This build | C6, this build | 4 of 960 |
  | This build | C6, firmware of v0.8.0 | 4 of 978 |
  | Before the update (7f6a942) | C6, firmware of v0.8.0 | 5 of 1061 |
  | This build (nano-db-a) | nRF52840 dongle on USB | 0 of 953 |

  That is one lost request in about 2,400 to 3,500 frames sent to the radio. It is older than this update. The cause is
  not known. The C5 was not measured.

Not tested: ZHA in Home Assistant, and CC2652P and Silicon Labs dongles as the Zigbee radio. The Rust library in these
test builds came from the Docker build; CI builds it with rustup.

### Radio recovery with esp-serial-flasher 2.2.0 (2026-12-29)

The ROM recovery over the maintenance jumper, on p4-otbr-a (P4 with C6 radio) and nano-db-a (P4 rev 3.2, C5 radio), both
with ordinary Dupont wires. The builds are named by their commits from before a rebase. No panic in any log.

- **Repair at boot** (p4-otbr-a, 825bf09): the board replaced `base-d0c56989` with `base-c697b63d` by itself. It had to go
  down to 115200 baud: the last reconnect was 9.0 s after the start, the updater then took about 22 s, and the repair was
  done 31.6 s after the start. The console log begins shortly before that reconnect.
- **Recover radio**, by hand and in loops, on the C6 before and after a fix. esp-serial-flasher 2.2.0 sends a damaged
  block again with a sequence number that the ROM refuses, so each damaged block cost a reconnect at a lower speed. The
  board now sends the block again itself. Every repair succeeded:

  | Radio | Build | Repairs | With a reconnect |
  |-------|-------|---------|------------------|
  | C6 | esp-serial-flasher 1.11.0 (7f6a942) | 8 | 4 |
  | C6 | 2.2.0 before the fix (825bf09) | 48 | 35 |
  | C6 | 2.2.0 with the fix (e636e6b), first run | 8 | 1 |
  | C6 | 2.2.0 with the fix (e636e6b), second run | 7 | 3 |
  | C5 | 2.2.0 before the fix (825bf09) | 16 | 0 |

- **Times:** a C6 repair took about 6 to 7 s at 1.5 Mbaud and 10 to 13 s with a reconnect; a C5 repair, always at 115200
  baud, about 27 s.
- **Damaged blocks:** in each of the 7 repairs of the first run that stayed at 1.5 Mbaud, the C6 refused a block 2 to 9
  times and took it when it was sent again. The reconnects with the fix came after three damaged tries in a row. No
  resend was refused for its sequence number (`INVALID_COMMAND`).
- **RXD wire out** (both boards, 825bf09): `POST /device/radio/recover` answers 502 `recovery_failed` after about 3 s.
  Nothing was erased, and the radio ran again 1 s later.
- **Tests** (p4-otbr-a, e636e6b): `test_jumper.py` 11 passed, without its 4 `no_jumper` tests. With both radio slots
  erased, the board shows `RADIO_FAULT` with "no rcp firmware" (1 passed).

Not tested: the fix on the C5. After its wire was put back, the C5 no longer entered ROM download mode, with either build,
so the wiring is the likely cause; nothing was erased. Also not tested: a wire pulled during a write (no pull hit a
repair; the reconnect in the middle of a write did run on the C6, after damaged blocks, but never on the C5), and
`test_hosted_install.py`.

### The DEV-KITs and the NANO

The check list comes first; what has been run is below it (2026-12-02 and 2026-12-03, on moddevkit-a, devkit-a and
p4-otbr-a). No run on the NANO is recorded. To check on both kits, the NANO and the ESP32-P4-WIFI6-POE-ETH (lease each
board, read `app.version` before every action). Record results here when done.

- First install from the Flash page on each kit and the NANO, without erase, over the Waveshare factory firmware (v3
  chip and, where a board has one, a v1.3 chip); then a second board with erase. The page asks which board when
  several fit, and names the radio of each.
- Ethernet comes up; form a Thread network; Home Assistant sees it; the Thread network diagnostics vendor name is the
  board id.
- C6: the factory ESP-Hosted firmware is detected; the installer, then the RCP; `radio-fw status`.
- Kits at the default Full-Speed: a dongle behind the hub and on the direct port (jumper H3), in `otbr`, `ziggurat` and
  `rcp-proxy`; two dongles behind the hub keep their channels across a reboot; USB/IP of a flash drive (note the
  rate). Set `high` and restart: the dongle behind the hub is missing and the Radios page says why.
- Several USB radios: two dongles behind a kit's hub give one open and one standby. Switching to the standby one with
  `rcp-proxy` takes no reboot; with `otbr` the board reboots and the first dongle is stored `off`. Unplugging the open
  one opens the standby one. A hub plugged in while a dongle is listed drops nothing. Two identical dongles (two
  `10c4:ea60` CP210x) switch both ways and each opens, detects its firmware and attaches (PATCHES.md patch 46).
- After unplugging and replugging the hub, and after a USB/IP session ends, the port is still at Full-Speed (the root
  port recovery resets the DWC core and may clear the bit).
- NANO: a dongle on its port in each mode; USB/IP.
- Self-update from GitHub to the board's own bundle. Uploading a POE-ETH bundle is refused with 409 `wrong_board`, or
  400 `invalid_bundle` (the "another board" detail) when its web image is too large; the running slot is unchanged.
- Maintenance jumper on the WIFI6-DEV-KIT (solder a header into P2; 40-pin pins 12, 16, 18 from Waveshare's pinout,
  checked on the Module-DEV-KIT only; keep pins 15 and 32 free) and on the NANO (three wires: P1-12 to P2-22, P1-11 to P2-20, P1-16 to P2-24): repair at boot, the radio log. The NANO without
  wires shows the recovery card's "fit the jumper" text. Confirm the wiring above works on the NANO.
- POE-ETH regression: self-update and an upload still work; a dongle on the root port and behind a High-Speed hub
  (dropped, explained) and, after setting `full`, behind it (works); USB/IP at both speeds.
- Chip revision of each DEV-KIT against its board revision (Rev1.1 v1.3, Rev1.2 v3.1); the bench kits read v3.2.

**USB Full-Speed PoC (Task 1, 2026-12-02)** on moddevkit-a (Module-DEV-KIT, build 20261130T003651Z-d2116a9), with a
nice!nano nRF52840 running an OpenThread RCP over USB CDC (1915:cafe) and a JetFlash 16 GB drive (8564:1000):

- **Jumper H3:** its middle pin is SEL of the FSUSB42 switch (U15; low = CH334F hub, high = the direct socket;
  47 kΩ pull-up to VBUS). On moddevkit-a the cap on **DEVICE** selects the hub, on HOST or with no cap the direct
  socket: the silkscreen reads the other way round from the port names. A wire from the middle pin to GND also selects
  the hub. **The direct socket is the bottom one of the USB-A stack next to the RJ45**; the other three sockets are
  hub ports (checked 2026-12-02 with a cold boot, cap off: only the device in that socket enumerated). Which schematic
  designator (J2 or J8) is which stack was not settled; name the sockets by position.
- **H1 pass.** At High-Speed the hub enumerates (`EXT_HUB: Transaction Translator has not been implemented yet`) and
  the nano behind it never reaches the radio mux (no `NEW_DEV`; the channel stays `not detected`). The hub itself never
  reaches the radio mux either: no `NEW_DEV` for it, so `hub` in `GET /device/usb` stays `false` with a hub attached
  (Task 6's detection does not work as built).
- **H2 pass.** At Full-Speed the nano behind the hub opens (address 2, the hub is 1) and `otbr` runs on it: leader of
  the test network on channel 26, frames both ways, no errors. Twice the first spinel exchange after a plug or a boot
  got no answer (`probe_failed`; once `RADIO_FAULT waiting for ...`); a retry or a replug worked. Once, a nano plugged
  in at boot was not seen until replugged; the next reboot found it.
- **H3 pass.** On the direct port the nano is probed and answers at Full-Speed. USB/IP of the drive works at Full-Speed:
  0.97 MB/s read (16 MB with `dd iflag=direct`, twice), against 4.0 MB/s at High-Speed (2026-11-10).
- **H4 pass with one dongle** (only one on the bench): after a reboot the nano behind the hub keeps `otbr` and Thread
  comes back. Two dongles not checked.
- **H5 fail, both halves.** Disconnecting the hub from the root port (the SEL wire pulled and put back) is never seen
  again until a reboot; replugging the dongle behind it does not help. When a USB/IP session ends, the board powers
  the root port off and on and the drive comes back at **High-Speed**: the recovery clears HCFG.FSLSSupp and nothing
  sets it again. `usb_port` must set the bit again after every root port recovery.
- **Hot-plug follow-up (same day):** on the direct port an unplug and replug of the nano is found at both speeds
  (about 8 s at High-Speed, 12 s at Full-Speed), so Full-Speed mode does not break hot-plug. Flipping H3 at
  Full-Speed swaps one Full-Speed device for another through the switch with no disconnect on the root port: the hub
  logs `EXT_HUB: [1] Device is not working properly, wait device removal` and the port stays stuck until a reboot
  (the H5 hub case looks the same; its log was not captured). A root port power cycle (what USB/IP does at a session
  end, back in 0.5 s) clears it. At High-Speed the same flip was found at once.
- **Crash:** when a dongle vanished while the radio mux reopened it after a transfer error, the board aborted in the
  vendored CDC driver (`cdc_acm_host.c:265`, `ESP_ERROR_CHECK(cdc_acm_submit_in_polls(...))` on
  `ESP_ERR_INVALID_STATE`).
- **Radio replug:** after a USB radio running `otbr` is unplugged and replugged, Thread stays in `RADIO_FAULT radio
  unplugged` until the mode is applied again (`PUT /device/channels/<id> {"mode":"otbr"}`).

**Part A checks on moddevkit-a (2026-12-03, test build 20261202T230319Z-9098dd2):** a POE-ETH bundle uploaded to the
kit is refused with 400 `invalid_bundle` ("the web image does not fit; is the bundle for another board?"), the running
build and slot unchanged, no reboot. The Network Diagnostic vendor name from a topology scan is the board id
(`ESP32-P4-Module-DEV-KIT`, model "OpenThread Border Router", software `20261202-9098dd2`). `radio-fw status`:
`state=updater installed=20261130T003557Z-d2116a9 base=base-c697b63d jumper=0`.

**WIFI6-DEV-KIT first install (2026-12-03, devkit-a: P4 v3.x, Waveshare factory firmware, factory ESP-Hosted C6):**
installed from the Flash page served locally (`make docs`, then `tools/flash_manifest.py` over this branch's packaged
`full_*.zip`, release build `20261202T232653Z-89345a5`), without erase, over the factory firmware; the page's radio
step put this branch's C6 RCP (`20261202T232002Z-873a924`) on the factory C6. After it: Ethernet up (DHCP),
`GET /device/update` names `ESP32-P4-WIFI6-DEV-KIT` / `ESP32-P4-rev3.0` and its bundle, the C6 runs `otbr`
(compatible), the USB port defaults to Full-Speed. A Thread network formed through the REST API on channel 26 (the
upstream API takes camelCase `networkName` and `channel`: PascalCase keys are ignored and a random channel is picked);
leader. The Network Diagnostic vendor name is `ESP32-P4-WIFI6-DEV-KIT`. A Module-DEV-KIT bundle (same flash size, so
its web image fits) is refused with 409 `wrong_board`, slot and build unchanged. Not seen on the board: the factory
ESP-Hosted state (the Flash page's radio step replaced it before the first boot of our firmware).

**WIFI6-DEV-KIT with USB radios (2026-12-03, devkit-a, its H3 on the direct port):** the passive hub with the nano and
both Sonoffs in the direct socket: all enumerate at Full-Speed, the CC2674P10 opens (firmware `znp` named), the others
`standby`. `otbr` on the never-detected standby nano is refused with 409 `undetected` ("detect it first: set rcp-proxy,
then otbr"); `rcp-proxy` on it takes the slot and detects spinel `d1f8c0a`; `otbr` while `rcp-proxy` runs is refused
("rcp-proxy runs on it: set it off first", code `probe_failed`, which does not fit the text). **Then the board hung once:**
off the network, console silent (no prompt echo), no core dump; an EN reset recovered it. Not reproduced in two replays
(the refused `otbr` alone, and off → `rcp-proxy` → 8 s → `otbr` with the nano already holding the slot); in the hung run
the nano had just taken the slot from the CC2674P10. devkit-a and nano-db-a then "hung" again on their own. **Most
likely not a firmware hang:** the browser Flash page held or reopened those boards' serial ports at the time (user,
2026-12-03), and its DTR/RTS sequence can restart the P4 into ROM download mode, which looks exactly like this (no
network, silent console, no core dump, an EN reset recovers it). Not proven (no console capture of the moment). It did
show that the supervisor would not have caught a real lwIP hang (its HTTP probe blocks with lwIP): fixed in 37a9c472.

**POE-ETH field upgrade, no jumper (2026-12-03, p4-otbr-a: chip v1.3, leader of the Home Assistant network
`ha-thread-bbc1`):** release v0.6.0 → this branch (release build `20261202T232043Z-873a924`, target
`ESP32-P4-WIFI6-POE-ETH/ESP32-P4-rev1.3`) by upload: boots, `BR_RUNNING`, leader again; `GET /device/update` names the
target and its bundle `ESP32-P4-WIFI6-POE-ETH_ESP32-P4-rev1.3.ota`; the v0.6.0 RCP stays installed and compatible
(`radio-fw status`: `jumper=0`; its `base=base-c697b63d` is the base this build expects, not the C6's: the C6's own
base was not read). This branch's `c6_rcp.bin` installs (`POST /device/radio/firmware`, 271 KB); through which updater
is not known. **So the old-base paths (expected-base mismatch without the jumper, the RCP through an old updater) were
not checked** (final review C, 2026-12-03; the user ruled the POE-ETH upgrade variants out of the pass). Back to the latest release
(v0.7.0) by self-update with `force=1`: app and radio in one reboot, leader again. Finding (cosmetic): at boot with the
v0.6.0 C6 base, `rcp_sync` logs the C6's console lines garbled (likely a baud mismatch). Not done: the jumper variant,
self-update to this branch (it is not a release), the USB checks on the POE-ETH's port.

**USB port recovery pass (2026-12-02, moddevkit-a, test build 20261202T190146Z-89c793a; plan
`docs/superpowers/plans/2026-12-02-usb-port-recovery.md` Task 5, with the USB checks of Task 10).** Radios: the
nice!nano RCP, a SONOFF Dongle Plus CC2674P10 (ZNP) and a SONOFF Dongle Plus MG24 (EZSP), both CP2102N `10c4:ea60`,
on a bus-powered passive hub in a CH334F port (two hub levels), plus two C6 DevKitCs (CH343) in the other ports.

- **Passes:**
  - The port watcher: 0.1 % CPU, 2.5 KB of its 3.5 KB stack left at worst, no cycle on a healthy port; it probes the
    direct device and both hubs every second without side effects (no `EXT_HUB` errors).
  - Two hub levels at Full-Speed: every radio enumerates at boot; one is open, the others `standby`
    (`usb_open_max` 1). Unplugging the open one opens a standby one. The two identical CP210x bridges are listed apart
    by serial, and switching `rcp-proxy` from one to the other takes no reboot and opens the right one (patch 46).
  - `rcp-proxy` over TCP on the CC2674P10 at 115200: a ZNP `SYS_VERSION` from the PC came back byte for byte as on
    the PC (Z-Stack 2.7.1, 20250321); the board's detection names the firmware ("znp Z-Stack 3.0.x 2.7.1").
  - Thread on the nano behind both hubs (leader, channel 26). `otbr` on a standby dongle reboots the board and stores
    the open one `off` (spec 3.11). After a replug of the nano Thread comes back on its own: attempt 1 gets no answer,
    attempt 2 starts it (the start retry, Task 3).
  - High-Speed with the hubs: every dongle behind them is dropped (`EXT_HUB: Transaction Translator has not been
    implemented yet`), `GET /device/usb` gives `hub: true`, `active: high` (the Radios page's note).
  - A device vanishing during an open is handled (`open failed: ESP_ERR_INVALID_STATE`, no abort; patch 53).
- **Fails and findings:**
  - **Moving H3 while the board runs crashes it at Full-Speed**, before the watcher can act: esp-usb's
    `device_status_change_handle` asserts (`ext_hub.c:368`, `length <= EXT_HUB_MAX_STATUS_BYTES_SIZE`) on an
    interrupt answer longer than 4 bytes from where the hub was (likely the device switched in, which kept an old
    address: VBUS stays on through the switch). Upstream code; move H3 only with the board off. The watcher's H3 checks
    could not run.
  - After that crash the direct path seemed dead (the nano and the flash drive, both speeds, power cycles) while the
    hub path worked: **a wrong socket map, not damage**. Those devices sat in a hub socket. With the drive in the real
    direct socket (bottom, next to the RJ45) and a cold boot with the cap off, it enumerates. USB/IP was not rerun.
  - The nano misses the first spinel reset after its port opens and answers the second: a move onto it needs a
    second PUT (a move does not retry), a bind retries on its own.
  - The MG24 was "firmware unknown" and missed the first ASH RST through the proxy. Not DTR/RTS (it runs with both
    asserted; DTR alone enters its Gecko bootloader v2.04.02, RTS alone holds it in reset): EmberZNet answers an ASH RST
    only after it rebooted, 0.8-1.6 s later, past detection's 800 ms, and the 460800 ASH probe hit the rebooting chip.
    **Fixed** (9098dd21, plan `2026-12-03-ezsp-detect-budget.md`: EZSP step 2000 ms, cap 4500 ms); on board
    20261202T230319Z-9098dd2: detected `ezsp ash v2` at 115200, the first ASH RST through `rcp-proxy` gets RSTACK.
  - Radios already plugged into a hub when it enumerates were missed once (the passive hub after a jumper move); a
    replug of the hub found them. At boot all were found.
- **USB/IP on the direct socket (same build, later that night): pass.** The JetFlash exported at Full-Speed, 0.96 MB/s
  read (16 MB twice). Ending the session powers the root port off and on (100 ms) and the drive comes back at
  **Full-Speed** (it came back at High-Speed in the PoC): `usb_port_root_port_power` sets the bit before the power-on.
  No watcher cycle during the session.
- **Hub replug on the root port (PoC H5's first half): pass.** The passive hub (nano and both Sonoffs) in the direct
  socket, unplugged and plugged back, slowly (~12 s) and quickly (under 1 s): esp-usb's recovery clears HCFG.FSLSSupp,
  the watcher sets it again with nothing connected within a second ("Full-Speed-only bit set again"), and the hub and
  all three dongles come back at Full-Speed; no reboot. Even the quick replug reconnected after the recovery (freeing
  the gone devices takes ~0.9 s), so the watcher's "Full-Speed lost after a recovery" power cycle never ran on the
  board.
- Not checked here: the watcher's power cycles (High-Speed lock-in, stuck hub), a USB/IP reset during a watcher cycle, `ziggurat` on a
  dongle, the watcher's stuck-hub cycle (needs an H3 flip, which crashes esp-usb).

### The NANO-WIFI6-DB (ESP32-C5)

**PoC results (Task 11, 2026-11-30):** H0 to H4 pass on nano-db-a (details in the spec's section 6). H2, the first
install through ESP-Hosted, needed two fixes (`OTAActivate` after `OTAEnd`; the C5 installer's partition table at
0xC000); with them a factory C5 takes `c5_installer.bin` from the device page in 43 s, then `c5_rcp.bin`, and forms
Thread. A factory C6 on ESP-Hosted-MCU 0.0.6 (moddevkit-a) takes `c6_installer.bin` the same way: it does not answer
`OTAActivate` and switches on `OTAEnd` itself. The factory C5 runs
ESP-Hosted-MCU 2.12.9 with its partition table at 0xC000 and slots 0x20000 / 0x200000, 0x1E0000; its bootloader at
0x2000 is 0x5D90 bytes. The ROM recovery over the jumper takes 26 s. A full backup of the factory C5 is in
`~/esp/phase0/backup/nano-db-a-c5-factory-20261130.bin`.

The check list. Parts of it have been run since: updates and dongles ([dependency
update](#dependency-update-2026-12-26-to-2026-12-28)), the jumper repair ([radio
recovery](#radio-recovery-with-esp-serial-flasher-220-2026-12-29)), a POE-ETH upgrade without the jumper
([above](#the-dev-kits-and-the-nano)) and the [soak test](#soak-test). The other points have no recorded result. Check
on the NANO-WIFI6-DB, the POE-ETH and a C6 kit (lease each board, read `app.version` before every action). Record
results here, and commit them as `docs: part B on-board results`.

- First install from the Flash page without erase over the factory firmware: the radio step loads the C5 files; the
  Updates card hands the factory C5 over to `c5_installer.bin`, then `c5_rcp.bin` installs.
- Ethernet, a Thread network on `builtin-c5`, Home Assistant, a Thread device joins. Zigbee on the C5 with a dongle
  beside it in `otbr`, `rcp-proxy` and USB/IP.
- Uploading `c6_rcp.bin` answers 400 `wrong_radio_chip`.
- Maintenance jumper (three wires P1-12 to P2-22, P1-11 to P2-20, P1-16 to P2-24): repair at boot (bootloader at
  0x2000, 115200 baud, about 27 s) and the radio log.
- Self-update to its own bundle; a kit's bundle is refused with `wrong_board` (or the "another board" web detail).
- Wrong pick: flash a NANO image on the NANO-DB from the Flash page. The radio step and the Overview give the "other
  radio chip" advice; reflash the right image. **Known limit to confirm:** with the wrong chip's firmware, a C5 that runs
  no ESP-Hosted and no jumper fitted shows only "updater not responding".
- Field upgrade on a POE-ETH: install the latest release from before this branch, then update to this build, once with
  the jumper (the C6 base is rewritten once at boot, then stable across a reboot) and once without (the About page
  shows the expected base; `c6_rcp.bin` of this build installs through the old updater).
- A C6 kit on the same build: `builtin-c6`, ROM recovery, the factory handover as before.

### Router ban list

Run in one pass, with the peer (ot_cli on the C6 DevKit) on Thread channel 26 (`p4/pytest/test_router_ban.py`). The
host tests cover the list, the JSON bodies and the release decision; these need a board.

1. The board forms the network and leads; the peer joins and becomes a router. `GET /device/thread/router_bans`:
   `active` true, empty list.
2. `POST` the peer's address with `release`: `released` true. The peer is a child within about a minute; within about 3
   more minutes `refused` is above 0 without any command on the peer, and the peer is still a child. `state router`
   on the peer leaves it a child.
3. Reboot the board: the list is still there, and the peer is still a child once the board leads again. On this
   two-device rig the peer is a direct neighbour, so the far-router case of `router_id` is not covered here.
4. `DELETE`: 204; `state router` on the peer succeeds.
5. With the peer as leader and the board as router: `GET` says `active` false, `not_leader`; a `POST` with `release`
   stores the entry and answers `released` false, `not leader`.
6. The error replies of [the API](api.md#keeping-a-device-from-routing): bad address, own address, `release` not a
   boolean, bad or own `router_id` (with `release`), a body that is not an object, an address with an escaped zero character, a body over 128 bytes, a
   seventeenth entry (`list_full`), `DELETE` of an unlisted address (`unknown_ban`); a mixed-case address is accepted
   and listed in lower case.
7. With an empty list the existing Thread tests pass unchanged.

### Soak test

**Soak run 2026-12-03 (plan Task 24), thresholds fixed before the start.** Build `20261203T012417Z-d2b85b6` (radio
firmware of the same build) on p4-otbr-a (POE-ETH rev1.3, leader of the Home Assistant network `ha-thread-bbc1`,
channel 15, real devices) and on moddevkit-a, devkit-a and nano-db-a (C5), which share one test network `devkit-poc`
on channel 26 with four C6 DevKitCs running the ESP-IDF `ot_cli` FTD as test devices (two routers, two children). One
USB dongle per test board in `rcp-proxy` (MG24 on moddevkit-a, CC2674P10 on devkit-a, nice!nano RCP on nano-db-a).
Load: `/metrics` and `/node` every 15 s, `/device/status` and `/device/channels` every 60 s on every board; one ping
every 10 s to each test device and to two HA devices from a LAN container (`tools/lan_ping.sh`). 24 h: the same
bundle uploaded again on every board (the branch is no release, so no self-update) and a reboot; 48 h: a USB dongle
unplugged and replugged on one kit. Harness: `soak.py` (kept with the data in `~/esp/soak-2026-12-03/`).
Pass, per board over 72 h: no reboot or core dump outside the 24 h update; no radio fault left unrecovered; USB channel
`resets` 0 and `rx_errors` + `uart_errors` at most 10 per day; ping loss at most 1 % outside the update window
(10 min after it); `br_heap_free_bytes` at 72 h within 2 % of 24 h (no downward trend); nano-db-a's test-device ping
loss no more than 0.5 percentage points above moddevkit-a's (one network: compared through the devices nearest each,
by the per-device loss).

Thresholds are fixed before the start; a miss is a bug to debug, not a retry.

**Result (2026-12-03): cut short at 19.3 h by decision, then failure checks; not a pass of the 72 h criteria.**

- **Stability:** no reboot, core dump or radio fault on any board for 18 h before the checks; one failed scrape per
  board at most (all during the checks). Internal heap flat (first hour vs last hour within 1.5 %, PSRAM unchanged);
  partition changes stayed at their start values.
- **Ping loss, test network:** 0.13-0.22 % per C6 from the start to 09:00. At about 09:04 the favored OMR prefix moved
  from devkit-a's to moddevkit-a's (no reboot; why it moved is not known: moddevkit-a's prefix sorts lower and should
  have won from the start), and the harness pinged stale addresses until it was restarted with the new ones (the
  56 % "loss" in the raw data before 17:00 is that). After the fix 1.4-1.7 % per C6.
- **Missed thresholds, from 14:00:** both DEV-KITs' built-in C6 channels counted `rx_errors` (devkit-a 232, moddevkit-a
  459 in 6 h; limit 10 a day), and all three test border routers counted MAC tx `abort` errors; every one of these was 0
  for the 11 h before. In the same hours the Home Assistant devices on p4-otbr-a (another channel) went from 0.02-0.67 %
  to 3.6-10.4 % ping loss. All boards changed together with no known change on the bench, so a change in the
  2.4 GHz environment is the first suspect; not debugged.
- **Failure checks:**
  - Same-bundle OTA and reboot of every board in turn: each took 42-46 s to upload and install, and the board was back
    in its Thread role 2-9 s after it booted, with its USB radio back in `rcp-proxy`. devkit-a (the leader) took
    the leader role back on the same partition. While moddevkit-a or nano-db-a was down, the C6s lost about 20 s of
    pings from the LAN (the host kept the dead border router as next hop); each HA device lost one ping while p4-otbr-a
    rebooted.
  - A C6 router stopped for 60 s: a router again 2 s after its Thread start, pings back within 8 s, no loss on the other
    devices.
  - devkit-a's Ethernet unplugged: unreachable from the LAN for one sample, stayed leader, no reboot; C6 pings
    unaffected.
  - nano-db-a's power cut: reset reason `power-on`, router again about 15 s after boot, C5 and USB radio back.
  - A SONOFF MG24 unplugged and replugged on moddevkit-a: absent, then `ezsp` in `rcp-proxy` again without a reboot.

- **Setup:** all five boards on this build, each running a Thread network with at least one real device; Zigbee on a USB
  radio where a board has one. Thread key rotation time 1 hour on every network. The NANO-DB and the C6 baseline board
  (a kit) run on different Thread channels, never 11, 15 or 25. Load: the REST poller and a `/metrics` scrape every
  15 s on every board.
- **Run:** 72 hours; at 24 h one self-update and reboot on every board; at 48 h a hot-plug of the hub dongle on one
  kit. The NANO-DB and the baseline kit continue to 7 days.
- **Record per board:** RCP resets, spinel errors, SPI transport retries and CRC errors, radio channel faults, Thread
  partition changes, ping loss to a Thread device (one ping every 10 s), heap and PSRAM free over time (slope from hourly
  samples), radio temperature, reboots and core dumps.
- **Pass:** no reboot or core dump outside the planned one; no unrecovered radio fault; RCP resets 0; spinel errors at
  most 10 per day; ping loss at most 1 % outside the update window; free heap at 72 h within 2 % of 24 h with no
  downward trend; the NANO-DB within these limits and its ping loss no more than 0.5 percentage points above the
  baseline kit.

### Networks and roles

Spec `docs/superpowers/specs/2026-12-18-vlan-roles-design.md`, stage 1. The on-board tests are in
`p4/pytest/test_vlan.py` (`-m vlan_switch`). They have run on p4-otbr-a; the last result is under
[Dependency update](#dependency-update-2026-12-26-to-2026-12-28). They cover parts of the list below; the Zigbee part of
item 4 is covered by `test_zigbee_on_b_is_upgraded_there_and_refused_on_a`, which passed. Item 6 is still to check by
hand. To check on one board with the VLAN rig:

1. Today's single and split configs as stored by v0.8.0: after the update the same answers on every interface, the
   same names, and the same log lines plus one new line per network by design (`netcfg: <name> vlan <tag> roles
   <roles>`); the web UI shows them as one network and as two.
2. Issue 83's setup (one network with Admin and Thread management, one with the Thread backbone only): Home Assistant
   adds the board by the first network's address; the Thread REST API answers 403 on the backbone network; mDNS
   as in [mDNS per network](#mdns-per-network).
3. A trial kept from a network with Admin works; from a network without it, and from a mesh address, 403
   `wrong_interface`.
4. USB/IP `interface` for each placement of the role (`single`, `mgmt`, `thread_bb`, `both`, `none`), and the Zigbee
   WebSocket refused on a network without the Zigbee role (needs a radio in `ziggurat` mode).
5. Downgrade: with today's split config stored by this build, update to v0.8.0 and the split is still in use.
6. A real Home Assistant on the Thread management network: not covered by the rig.

### mDNS per network

Spec `docs/superpowers/specs/2026-12-18-vlan-roles-design.md`, section 6.3 (stage 2). For item 1, the mDNS tests on two
VLANs passed 6/6 on p4-otbr-a on 2026-12-26; items 2 to 6 have no recorded result here and are still to check. To check
on one board with the VLAN rig and the Thread test peer, with Admin and Thread management on one network and the
Thread backbone only on the other:

1. `test_vlan.py -m vlan_switch`, with the class `TestRolesIssue83Mdns` for what each network announces. It skips the
   reflector effect, with a warning, when the gateway does not reflect mDNS between the two VLANs.
2. By hand: Home Assistant's Thread panel, from the Thread management network, lists the board.
3. By hand: a phone commissioner on the Thread management network does not reach the border agent.
4. On the test build, read the counters in `net show`: `mdns_tx.rewritten` is above 0, and `malformed` is 0 in both
   `mdns_tx` and `mdns_rx`.
5. Read the stack high-water marks of the mDNS task (`mdns`) and of lwIP's thread (`tcpip`): `stack_free_min_bytes` in
   `/device/diag`.
6. With 20 or more SRP services, browse `_matter._tcp` and the service list (`_services._dns-sd._udp`) on the network
   with the Thread backbone only, and watch `mdns_tx.malformed`.

### IPv6 per network

Spec section 6.5 and plan `docs/superpowers/plans/2026-12-23-vlan-roles-stage3-ipv6.md`. Run on p4-otbr-a on
2026-12-24, all of the class (the leased-server lookup is skipped on that LAN), `test_multicast_ra.py`, `test_names.py`,
`test_routing.py` and the checks by hand except the keyboard. The on-board tests are `TestIpv6Modes` in `p4/pytest/test_vlan.py`
(`make test-target TEST=p4/pytest/test_vlan.py MARK=vlan_switch`, the VLAN rig; test advertisements go to the board's
own address, never to all nodes). They cover:

- OpenThread's infrastructure interface is the backbone's and running with the new build options.
- `slaac`: link-local and one address per advertised prefix; the lease's DNS server first and the advertised one last;
  the board's lookups use the advertised server when the IPv4 one is silent or there is none (link-local and global),
  never after one server's "no such name" (the same with a leased server is skipped where the lease has two); a Thread
  device's lookups use it only without an IPv4 server; lifetime 0 and a link drop empty the last slot only; prefix
  delegation next to RDNSS; advertisements and removals on the other network are ignored.
- `static`: link-local and the configured address only; RDNSS ignored; a host in the /64 gets an answer without a
  router, over HTTP and USB/IP; the address is back after a link drop, but not when another host took it meanwhile.
- `off`: no address, no answer to ping or HTTP over IPv6, RDNSS ignored, IPv4 unchanged, no IPv6 frame from the moment
  the switch port forwards, still off after a link drop. `net show` of a test build counts what `off` dropped and blocked
  (`ip6_off`). The output block has no test of its own: without an address nothing on the board tries to send there.
- `eth_link down` and `eth_link up` (test builds) post the Ethernet driver's link events while the port keeps running, so
  the switch port forwards all along; a pulled cable is not the same.
- A PUT that changes only `ipv6` is a trial and reverts; a link-local static address is refused.

Rig facts the tests allow for: after a board reset the switch port forwards nothing for some 14 s, and a real router
that advertises its own DNS server takes the last slot from the test's whenever it is asked to advertise (by the board
at boot, by OpenThread, by a new Linux host).

By hand, on one board (read `app.version` before every action):

1. With the stored config, before any test: the border router runs as before (infrastructure interface, prefix
   delegation) and `dns_servers` starts with the server the board had before.
2. The editor in a browser: the three modes, the unavailable choices by keyboard, the review, the trial, Keep, the DNS
   row.
3. Also `test_multicast_ra.py`, `test_names.py` and `test_routing.py`. Restore the network config afterwards.
4. Downgrade: today's split config with both networks `slaac`, stored by the test build, is still in use after v0.8.0;
   with the other network `off`, v0.8.0 starts with its defaults.

Not covered: the duplicate address check right after a boot (the board asks once, at link-up; behind a switch port that
does not forward yet the holder never hears it, and both use the address); the refusal of a static address whose /64
another interface already has; a lease with two IPv4 servers that both deny a name; a connection the board starts to a
host in the static /64; lookups over more than 30 minutes; a router that stops advertising its DNS server. With mDNS on
two networks (stage 2), also: a `thread-mgmt` network with IPv6 `off` has IPv4-only mDNS, and a tentative static address
does not start mDNS over IPv6 early. Nor the RCP proxy over IPv6 with two networks: a UDP source with an address in the
other network's /64 must get the backbone's roles (`netcfg_client_allowed` is for TCP clients only).

**How it works** (ESP-IDF v6.1.1 facts the code rests on):

- **DNS slots** (3, lwIP's global list): 0 and 1 are the IPv4 servers, 2 the advertised one. lwIP's one DNS callback
  (`netcfg/dns_glue.c`) applies `netcfg_dns_target_slot`: an IPv4 server goes into its slot; the first server of an
  advertisement on the backbone's interface goes into slot 2 unless that holds an IPv4 server; a removal (lifetime 0)
  from the backbone empties slot 2 unless that holds an IPv4 server; everything else is dropped. Slot 2 is also emptied
  on the backbone's link-down and when the interfaces are destroyed. The DNS log line is limited to one in 60 s for
  additions and removals together, so `dns_servers` is the reliable view.
- **A mode on an interface:** `static` and `off` are made without esp_netif's autoconfig flag. `static` gets
  link-local and then its address on every link-up (esp_netif clears all IPv6 addresses on link-down), added on the
  lwIP thread with `netif_add_ip6_address` so that duplicate address detection runs (`esp_netif_add_ip6_address` would
  skip it). `off` gets no link-local address (so lwIP sends no router solicitation and joins no group there), its
  input is dropped in the IPv6 input hook, and its `output_ip6` is replaced; `netif_add` sets that function again on
  every start, so it is replaced after each `ETHERNET_EVENT_START` (after the stock glue's handler, by registration
  order) and again on connect.
- **The static /64:** lwIP treats it as on-link, but `netcfg`'s route hook runs first and sends every packet whose
  source is not an address of the other network out by the backbone. So replies reach the /64 directly and
  connections the board starts do not.
- **Same /64 elsewhere:** checked when the address is added, against the addresses the other interfaces have at that
  moment. At link-up the backbone interface has no advertised address yet (one link for both), so its prefix is not
  caught.
- **lwIP's RDNSS:** advertised lifetimes are ignored except 0; an advertisement is accepted from any on-link host
  (link-local source, hop limit 255); a removal finds the slot by the server's address alone; the callback gets the
  interface the advertisement came in on.
- **lwIP's resolver:** it goes to the next filled slot after a timeout, and after an error reply only when the very
  next slot is filled. With `[IPv4, IPv4, advertised]` a denied name is asked of the advertised server, with
  `[IPv4, empty, advertised]` not. Its socket is unbound: a query to a global or unique-local server leaves by the
  backbone, to a link-local one by the interface of its zone.
- **OpenThread's upstream resolver** (prebuilt `libopenthread_br.a`) reads the slots with `esp_netif_get_dns_info` and
  sends a Thread device's lookup to all of them at once. `netcfg` wraps that function (`--wrap`, `dns_glue.c`) and shows
  the advertised server as an empty slot while there is an IPv4 one.
- lwIP's DHCPv4 client never writes the last DNS slot, and esp_netif keeps it across DHCP client starts and stops.

### Radio firmware from the browser flasher

Built and tested on the host (`radio_console` host tests, `tools/tests/test_flash_page.py` against a scripted board). Run
once end to end on a factory C6 (WIFI6-DEV-KIT, 2026-12-03, [above](#the-dev-kits-and-the-nano)). To check on the rev3
board with a factory C6 (from the docs preview with a published release, or the `radio-fw` commands by hand in a serial
terminal):

- Factory C6 end to end from the flasher: installer, the updater answering, then the RCP; `/device/status` afterwards.
- C6 with the updater: RCP only; the release's RCP already installed (**Install it anyway**).
- The cable tests need the board on PoE (or another supply): over USB-C alone, unplugging the cable is a power cut,
  and during the installer that leaves a C6 for the maintenance jumper or a USB-UART adapter.
- Unplug the cable while sending: `radio-fw load` ends with `error timeout` after 10 s, the C6 unchanged, the console
  usable again.
- Unplug the cable right after the last frame and while the installer runs: the push finishes; **Reconnect** shows
  the result.
- The console after each load: the frames are read from the REPL's own UART driver (256-byte RX ring); count CRC naks
  (overruns) in a transfer; log lines during the transfer don't break it; typing still works after.
- Transfer time at 115200 baud (about 35 s for `c6_installer.bin`, 25 s for `c6_rcp.bin` expected).

### Time sync

Spec `docs/superpowers/specs/2026-11-10-time-sync-design.md` section 8. Run on 2026-11-10 with `20261110T025922Z-06f7cb5`
in split mode (management untagged, Thread backbone on VLAN 49):

1. Power-up on the home network: the clock is set within seconds; `source` matches what the router hands out. **Passed**:
   synced about 20 s after the web server came up, to the second; `pool.ntp.org` with no server in the lease, then
   `source: dhcp`, `dhcp_iface: mgmt` once the management DHCP named one. No "unreachable" right after a sync.
2. Zigbee `started` shows a real date although the stack started before the first sync. **Not run** (needs Zigbee
   mode).
3. Soft restart: the clock stays valid; Last synced reads "Before the last restart" until the next answer. **Passed**
   (with sync off).
4. A custom server that does not exist: **Server not answering** after a minute, the clock keeps running. Two quick
   saves in a row: the last one wins. **Passed**; a bad server gets a 400.
5. Off: no NTP packets on the wire (capture on the switch). **Passed at API level only**: a capture on another VLAN saw
   nothing either way, so the wire proof is still open.
6. Split mode with servers on both leases: which lease wins, and whether `dhcp_iface` names it. A DHCP renewal does not
   restart the sync (`synced` stays). **Not run.**

The timesync task's stack peaked at 1260 of 3072 bytes. Known: the reply to a `PUT` shows the old `servers` and
`source` until the task applies the change (the page reads the status again half a second after a save).

### Radios

The on-board tests are in `p4/pytest/test_channels.py` (the C6 alone) and `p4/pytest/test_dongle.py` (marker
`usb_dongle`, needs the OllyZig and a person at the board: run pytest with `-s -m usb_dongle`). Beyond the tests, the checks that need a logic analyser, a test build or long observation:

- **Gap under load** (C6): an RCP-heavy session for 10 minutes (proxy peer streaming, an energy scan) leaves `rx_errors`
  at or near 0; with a logic analyser on CS and INT, no CS fall comes less than 100 µs after the previous rise (if
  errors appear, raise `C6_GAP_US`).
- **Refused connects** (`test_proxy_connect_refused_soak`, 10 minutes by default): afterwards the board still serves three waves
  of 7 concurrent HTTP requests (every web slot) and the proxy still accepts a client. `/device/diag` has no socket count, so this sees
  exhaustion, not a slow leak below the socket budget; compare the log's back-off schedule (1 to 30 s) by eye.
- **Pool exhaustion**: a proxy peer that does not read: drops are counted and the RCP keeps answering.
- **Reset timing**: from a new peer's connect to the first valid header from the C6 takes 300-500 ms.
- **Quick replug** (under 1 s): one close, then a normal detection; Thread starts once.
- **Start failure after a probe** (wrong baud forced through the test build): Thread back on the C6, the dongle in `fault`;
  with a stuck init, a reboot onto the old radio.
- **Drain timeout**: hold a REST session for more than 45 s during a move: the target shows `fault` `drain_timeout`, Thread
  stays on the source.
- **Silent dongle**: the recovery ladder (reopen, spinel reset), and after three recoveries `RADIO_FAULT` without abort.
- **Dead dongle after a reset** (the CH340 OllyZig that stops answering after a reopen), OpenThread on it: one reopen,
  then `RADIO_FAULT` "RCP did not answer its reset", no more reopens in the log; a PUT of `otbr` on the channel starts it
  again, and an unplug and replug detects it again. The "no answer after 3 resets" give-up is checked only with a
  consumer that resets on its own timeouts (Zigbee mode, on the merged branch). `uart_errors` counts, and at most one
  CH34x warning per 10 s, with no "Unsupported notification type" lines.
- **USB reopen under traffic** (`test_usb_reopen_under_traffic_survives`, test build: the `usb_reopen` console command):
  120 reopens while the dongle streams answers: no abort (PATCHES.md patch 33) and the radio answers again (the first
  request after the last reopen may be lost, a cut outgoing frame). Checked 2026-11-07. The CH340 never stayed silent
  after a reopen on the bench, also after forced overruns (`usb_stall <ms>` masks a core's interrupts) and with spinel
  resets in between (about 400 reopens); `ch34x diag|init|clear` (test build) read the chip's registers and send the
  open-time init that ESP-IDF's ch34x driver skips, if it ever does. `usb_reopen` runs the reset path of a consumer's
  reset (only on an attached or leased dongle; a failed reopen detaches it, and three in a row with nothing received
  give up with "no answer after 3 resets"), so the test sends a burst the dongle answers between two reopens.
- **C6 maintenance**: a firmware push with OpenThread on the dongle leaves OpenThread alone, also while the dongle
  captures or starts (the board mode is the dongle's); unplugging the dongle during it gives `NO_RADIO` at once; with a
  proxy peer on the C6 it gives 409 `c6_busy`.
- **Boot**: a stored dongle that is unplugged gives `NO_RADIO` without a fault; plugging it in gives `BR_RUNNING`.
- **Heap**: about 21 KB of internal DMA RAM is taken at the first C6 open, about 39 KB (pool, buffers, 16 KB ring) at
  the first dongle open (never on a board without a dongle); a proxy session takes an 8 KB ring (TCP) plus codec
  buffers. Compare the free and the minimum free internal heap (`GET /device/diag`) after boot with no dongle against
  v0.4.0 on the same board: at most 72 KB less (the seven new tasks, below, the queues, the C6 buffers and the
  proxy's resolver). Measured 2026-11-07 (build 2f3b159, 60 s after boot): 284 KB free with no dongle against 350 KB
  on the v0.4.0-era master test build, 65 KB less; 238 KB with a dongle plugged in. The budget was 40 KB before the
  first measurement and was raised to the measured figure plus headroom.
- **Task stacks** (not shrunk: no high-water marks measured yet): `radio_mux` 6144, `usb_lib` 4096, `USB-CDC` 4096,
  `c6` transport 4096, `rcp_proxy` 6144, `rcp_resolve` 4096, `br_radio` 6144 bytes. Read their high-water marks after
  the checks below (a C6 move, a dongle detection, a proxy with a `.local` connect host) before shrinking any.
- **C6 drops under REST load**: with Thread on the C6 and the REST load of `test_unplug_during_rest_load` (without the
  unplug) for 5 minutes, the C6 channel's `drops` and `rx_errors` stay at or near 0 and pings to a Thread device do not
  get lost more than without the load (compare v0.4.0's open ping-loss note).
- **C6 otbr → rcp-proxy → otbr with an otbr-agent peer** (handles of earlier attaches): `RADIO_MUX_AGENT_TEST=1
  pytest -s -m usb_dongle -k otbr_agent` (on the host network by default: it creates `wpan0` and routes on the host;
  with `RADIO_MUX_AGENT_NET=otbr-p0 RADIO_MUX_AGENT_BOARD=<the board's fdaa:1:: address>` the container runs on that
  macvlan network instead and keeps them to itself; either way it advertises a Border Agent on the LAN while it runs.
  Passed that way 2026-11-07). While the old OpenThread drains, the agent gets its RCP's answers and resets, never the board's,
  and the board's OpenThread does not log frames it did not ask for; afterwards Thread is back on the C6 with the same
  network.
- **Two channels in `rcp-proxy` on the same port**: refused with 409 `port_taken` (`test_proxy_port_taken`); a
  listener held by another service shows `backoff` with `last_error` "Address already in use" on the page.
- **Unplug with the console open** running `channel supported` (and `state`) in a loop while the OTBR dongle is
  unplugged: `NO_RADIO`, never `RADIO_FAULT`, no reboot (uptime keeps growing); the open console's commands get
  answers or errors, never a hang, until the session closes with the teardown.
- **Sustained radio -> host stream** (one-MPS IN transfers, PATCHES.md patches 31 and 32: eight transfers in flight;
  checked 2026-11-07: 44808 of 44808 pipelined spinel replies over the proxy, 0 errors; with one, the CH340 at 460800 under Zigbee load counted `uart_errors` 9 and `rx_errors` 5 in
  6 minutes): `rcp-proxy` raw, or `otbr`, on the CH340 at 460800 baud with a sustained radio -> host stream (a spinel
  `PROP_VALUE_GET` flood, or the dongle's own TX burst test) while the REST load of `test_unplug_during_rest_load`
  (without the unplug) runs for 5 minutes: the channel's `uart_errors`, `drops` and `rx_errors` stay 0. Repeat the
  Zigbee load that showed the overrun. Repeat on the CP2102N if one is at hand.
- **HTTP refusal in TCP listen** (port 6638): `curl -X POST http://<board>:6638/ -d x` is refused (`refused` + 1, an RST
  or FIN for curl) with `to_radio` unchanged; `otbr-agent` through `socat` on the C6 still comes up (the reset replay
  once its first bytes pass); a kick during the hold (a client connected with `nc` that has not sent yet) drops it and
  the next client is served; the preconnect case: a client that connects and stays silent stays `listening` (no peer,
  no C6 reset), a second connection replaces it (the first is closed) and becomes the peer with its first spinel
  bytes, and a silent client that then sends `POST / HTTP/1.1` is dropped (`refused` + 1) with `to_radio` unchanged.
- **Stop with an open session**: hold a REST session longer than 45 s while setting the OTBR channel `off`: the PUT
  answers 202, the channel stays `otbr` running with `error` `drain_timeout`, Thread keeps running.
### Logging

The on-board tests are in `p4/pytest/test_logging.py` (the board alone, as a border router with a stored dataset; the
syslog test needs the test host reachable from the board over UDP, the `403` test the VLAN rig, `-m vlan_switch`). They
put the logging settings and the Thread console's setting back as they found them and never erase NVS. The host tests
are in `p4/components/logging/test_host/` and `p4/components/device_api/test_host/` (`test_logging_json.c`); the
Logs page's in `p4/web/tests/pages/logs/` and `p4/web/e2e/logs.spec.ts`. The rules they check are in
[Internals](reference/internals.md#logging). Run on a board while it was written (2026-11-10). Beyond the tests, check
on the board:

- `stack_free_min_bytes` of `log_out` (5120) and of the short-lived `log_dns` (4096) in `/device/diag` after a syslog
  name lookup and a debug-level session; trim both.
- A syslog name whose DNS server does not answer: USB-JTAG and the live log keep flowing while `log_dns` waits.
- `*` at `debug` with a debug live viewer open and syslog at `debug` to a closed port: the line rate settles (no
  `esp.emac` or `httpd*` debug lines on the viewer or in syslog), and the UART still shows them.
- With a USB breakout: lines on USB-JTAG with a host, none counted as dropped without one, `jtag.host` following the
  cable.
- `log tag OPENTHREAD debug` takes effect at once, and again after the OpenThread lock was busy (the retry timer).
- Ziggurat logging under load does not stall (its ring is in PSRAM), and `log tag ziggurat <level>` is followed.

### Topology scan latency

Mesh topology requests slow down pings through the border router while they run, because of the Diagnostic Get
traffic. Measured with `p4/pytest/test_latency.py` (one Thread peer, a ping every 100 ms, the requests repeated back to
back; 2026-11-03):

- **The page's scan** (`POST /device/topology`) adds about 105–117 ms to the 99th-percentile round trip, and no ping
  is lost. A scan is one discover, then two unicast mesh-diagnostics queries per router (its child table and its
  children's addresses), then one query per full-device child that reported no address.
- **The old `/topology`** (a multicast diagnostic get, no longer used by the page) adds about 77 ms, and 13 of 1000
  pings were lost.
- **For comparison,** `/node` requests add about 2 ms.

### Test-build commands

- `update_source <base>` points the update check and install at another releases base:
  `<base>/latest/download/versions.txt` and `<base>/download/<tag>/<file>`, for example a local HTTP server
  (`p4/pytest/test_self_update.py` does this). An empty argument restores GitHub. The release link on the Firmware
  page then points to the same base, and the page shows it only for an `https://` base.
- `ot <command>` runs an OpenThread CLI line through the same CLI as the Thread console WebSocket (`ot trel` prints
  TREL state and peers). It answers `console in use from <address>` while a WebSocket session is attached, refuses lines
  outside `BR_RUNNING`, and gives up waiting for the prompt after 10 s.
- `net_lookup <name>` looks a name up through lwIP's resolver, so through the board's DNS servers in slot order, and
  prints `net_lookup <name>: <address>` or `net_lookup <name>: failed (<lwIP error>)`. It gives up after 20 s.
- `tools/make_bundle.py --help` shows how to inspect an `otbr.bundle`.

### Known upstream behaviour

- `GET /api/node` and `/api/devices` show `state` `disabled` (name `OpenThread`, rloc16 `0xfffe`) although `GET /node`
  says `leader`: upstream esp-thread-br builds that collection entry once and never refreshes it (see
  `p4/components/PATCHES.md`, "Known upstream behaviour"). `/node`, `/node/state` and `/node/dataset/active` (what Home
  Assistant uses) are live.

### Core dumps

After a supervisor reboot (`supervisor: ... is stuck` or `supervisor: stuck in <step> for <s> s`), read the core dump over USB with `idf.py -C p4 coredump-info`.

## CI and releases

`.github/workflows/build.yml` runs on every push to `master` and every pull request, in the `espressif/idf` container of
`IDF_VERSION`: `make rust-lint`, `make test-host`, `make test-tools`, `make build-release`,
`tools/tests/test_target_images.py` and `test_rust_link.py` on the built images, `make test-vendored` and `make package`. A `web` job runs `make web-install web-lint web-test web-build web-size`, then `make web-e2e` in Chromium. The workflow keeps
the packaged files as the `firmware` artifact of the run. No board is involved; the on-board tests stay on the bench.
A pull request that changes only documentation (Markdown files, `docs/` except `docs/assets/flasher.js` and
`docs/overrides/flash.html`, `mkdocs.yml`, `tools/docs_hooks.py`, `tools/docs_diagrams.py`, the screenshots spec
`p4/web/e2e/docs_shots.spec.ts`, the docs workflow) skips the tests and the build; the skipped jobs still pass as status
checks. If it changes the screenshots spec, a `screenshots-lint` job still runs `make web-lint`. Pushes always build.

`make sizes` (also run by the workflow, into the job summary) lists each image's size, its flash region and the space left
there. The run keeps the numbers as the `sizes` artifact; on a pull request a follow-up job compares them with the
`sizes` artifact of the master build of the PR's base commit (or the latest successful master build) and posts the table
with the deltas as a PR comment, updated on every push. Pull requests from forks only get the job summary.

Pushing a `v*` tag also publishes a GitHub release with those files. Its notes start with the tag's section of
`CHANGELOG.md`, so move the "Unreleased" entries under the new version first:

```
git tag v0.2.0
git push origin v0.2.0
```

| File | What |
| --- | --- |
| `<board_id>_<chip_id>.ota` | P4 app and web UI of a firmware target, for an OTA update |
| `otbr.bundle` | copy of the default target's `.ota`; released firmware downloads it by this name |
| `c6_rcp.bin`, `c5_rcp.bin` | radio firmware of each radio chip from the same build (the C6's name never changed) |
| `full_<board_id>_<chip_id>.zip` | full P4 flash of a firmware target over USB: `esptool --chip esp32p4 write-flash @flash_args` in the unpacked directory |
| `p4-flash.zip` | copy of the default target's `full_*.zip` |
| `c6_installer.bin`, `c5_installer.bin` | one-time installer for the no-wires first install on a factory radio (ESP-Hosted) |
| `c6-updater-flash.zip`, `c5-updater-flash.zip` | base images of each radio chip for the USB-UART first install (the C5's with its bootloader at 0x2000) |
| `third-party-licenses.zip` | license texts of the code linked into the images |
| `versions.txt`, `SHA256SUMS` | build versions and checksums; `versions.txt` has a `<short>_rcp:` and a `<short> base:` line per radio chip, the C6's first, within 1024 bytes |

The firmware versions stay `<build timestamp>-<git hash>`; the tag only names the release.

## Documentation site

`mkdocs.yml` builds `docs/` with Material for MkDocs into a GitHub Pages site. Its home page is the landing page
`docs/overrides/home.html` (styles in `docs/assets/home.css`, web UI screenshots in `docs/images/home/`), `README.md`
becomes the Overview page, and `docs/superpowers/` and `docs/phase0/` stay out. `tools/docs_hooks.py` keeps the links written for GitHub working: links
to pages and images stay relative, links to anything else in the repository become GitHub URLs. A new page goes into the
`nav` of `mkdocs.yml` as well as `docs/README.md`. `make docs` builds it with `--strict` (a broken link fails), `make
docs-serve` previews it.

Diagrams and screenshots are made by scripts, so they can be retaken after a UI change:

- `python3 tools/docs_diagrams.py docs/images` writes the SVG diagrams.
- `make icons` writes the two `favicon.ico` files (the web UI's in `p4/components/esp_ot_br_server/` and the site's in
  `docs/images/`) from the project icon, `docs/images/icon.svg`, and puts the same file into the preview's recording
  (`/favicon.ico` in `tools/docs_preview/recording.json`). It needs `rsvg-convert` (librsvg); run it only after the
  icon changed.
- `make docs-screenshots` (after `make web-build`) takes every web UI screenshot into `docs/images/`, and
  `make docs-screenshots IMAGE=leader.png` only that one. It runs the Playwright spec `p4/web/e2e/docs_shots.spec.ts`
  against the docs preview (`tools/docs_preview.py`, the recording in `tools/docs_preview/recording.json`; its
  `--record http://<board>` records new answers: only GETs reach the board, and network keys and global IPv6 addresses
  are scrubbed). The board is shown as `esp-otbr-a1b2c3.local`. States the recording doesn't have (a radio fault, a
  network trial) come from stubs in the spec; the table at the top of the spec says which state each image shows.
  Home Assistant's own dialogs are taken by hand.

`.github/workflows/docs.yml` builds the site on pull requests that touch the docs and publishes it from `master` and
after every successful `v*` build. Before publishing, `make docs-firmware` unpacks the P4 images of each target of the
latest release into `site/firmware/<board_id>/<chip_id>/`, each with a `manifest.json` of parts and offsets from its
own `flash_args`, and lists what it published with the revision ranges in `site/firmware/targets.json`
(`tools/flash_manifest.py`). A release from before targets has only `p4-flash.zip`, published as the default target.
The release's `c6_rcp.bin` and `c6_installer.bin` go to `site/firmware/c6/`, the C5's `c5_rcp.bin` and
`c5_installer.bin` to `site/firmware/c5/`, with their versions (from their app descriptions) in
`site/firmware/radio.json` (a `radios` object keyed by radio chip); the flasher sends them through the `radio-fw` console command
([Radio firmware over the console](reference/radio-console.md)).
[Flash in the browser](flash.md) (`docs/overrides/flash.html`, `docs/assets/flasher.js`, on
[esptool-js](https://github.com/espressif/esptool-js)) reads that index, matches the chip revision against it and
writes the images itself. Repository settings: Pages, source "GitHub
Actions".
