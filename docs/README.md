# Documentation

Get started:

- [Flash in the browser](flash.md): write the board's firmware and the radio firmware of its C6 or C5 from the documentation
  site, no tools needed.
- [First install](first-install.md): flash the board, put the radio firmware on its C6 or C5, give it a Thread
  network.
- [Home Assistant](home-assistant.md): add the board, move it onto the preferred network, phones and Matter.
- [Your Thread network](thread-network.md): form or join a network, more border routers, choosing the leader.
- [3D-printed case](case.md): printing, parts, assembly and wall mounting of the board's case.

Using the board:

- [Web UI tour](web-ui.md): every page of the board's web UI and what it is for.
- [Radios and USB dongles](radios.md): Thread, Zigbee or RCP proxy on the C6 or a dongle; moving Thread between radios.
- [Wired radios](wired-radios.md): a radio module on the board's header pins: wiring, pins per board, settings.
- [Zigbee coordinator](zigbee.md) (experimental): the board as a Zigbee coordinator for ZHA, alone or beside Thread.
- [USB/IP server](usbip.md): export the device on the USB-A port to a PC over the network.
- [Networking](networking.md): networks and roles (VLANs), confirm-or-revert, names, Thread over Ethernet (TREL).
- [Routing to the mesh](routing.md): DHCPv6 prefix delegation, a custom OMR prefix, BGP and RIPng.
- [Login and API tokens](security.md): the optional login, tokens for Home Assistant, Prometheus and scripts, a
  forgotten password.
- [Updates](updates.md): from GitHub in one click, or from files; each board takes the file built for its chip.
- [Packet capture](sniffer.md): 802.15.4 frames decoded in the browser, or captured for Wireshark.
- [Topology and console](topology.md): the mesh map and the OpenThread command line in the browser.
- [Monitoring](diagnostics.md): the Board page; [Prometheus metrics](metrics.md) for history and alerts.
- [Logging](logging.md): log levels per component, syslog, the live log in the browser, the `log` console command.
- [Maintenance jumper](maintenance-jumper.md): radio repair and its console.
- [Troubleshooting](troubleshooting.md): what the Overview's faults mean, common problems, limitations.
- [Known issues](known-issues.md): problems caused outside this project, which versions they affect, what to do.
- [Glossary](glossary.md).

Reference:

- [HTTP API](api.md): every endpoint, its fields and errors.
- [Prometheus metrics](metrics.md): the metric list, scrape config and example alerts.
- [Internals](reference/internals.md): how radios, the C6's maintenance, updates, diagnostics and logging work.
- [Radio firmware over the console](reference/radio-console.md): the `radio-fw` command the browser flasher uses.

Working on it:

- [Building and flashing](building.md): prerequisites, `make` targets, build outputs, versions.
- [Development](development.md): repository layout, vendored code, tests, on-board checks, CI, releases and this site.
- `STYLEGUIDE.md`: conventions. `docs/superpowers/`: design specs and implementation plans. `docs/phase0/RESULTS.md`:
  hardware facts from the bring-up.
