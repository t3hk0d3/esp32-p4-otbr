# Dependency update, December 2026: design

**Intent:** bring every upstream dependency to its latest stable version and drop the local workarounds that upstream has
made unnecessary. Asked for on 2026-12-25; the five-PR split was approved the same day.

**Goals**
- Each dependency below is at the listed version, with its lock file.
- Every local patch has a recorded verdict; the ones no longer needed are gone.
- A regression can be traced to one PR.

**Non-goals:** new features, ESP-IDF v6.2 (beta), rewriting vendored code to upstream style, removing patches upstream
does not cover, sending patches upstream.

**This would make it a failure:** a board that needs a cable after the update, or a radio base image rewritten on every
board for no functional reason (see "Radio base version").

## Versions

| PR | Dependency | From | To |
|---|---|---|---|
| 1 Tooling | `p4/web`: ibm-plex-sans, @preact/signals, preact | 5.3.0, 2.11.4, 11.2.0 | 5.3.1, 2.12.0, 11.3.0 |
| 1 | `p4/web` dev: biome, @playwright/test, typescript, vite | 2.6.9, 1.65.2, 7.0.2, 8.4.1 | 2.6.12, 1.66.1, 7.1.2, 8.4.6 |
| 1 | `p4/pytest`: esptool, pytest-embedded (3 packages), python-otbr-api, prometheus_client | 5.6.0, 2.9.3, 3.1.0, 0.25.0 | 5.7.0, 2.12.0, 3.3.0, 0.27.0 |
| 1 | Makefile: build123d, trimesh, numpy, pytest, scapy | 0.13.0, 5.1.1, 2.5.4, 9.1.1, 2.6.1 | 0.15.0, 5.2.6, 2.5.5, 9.2.0, 2.8.0 |
| 1 | pre-commit: astyle_py, ruff | v1.0.5, v0.17.3 | v1.1.0, v0.17.8 |
| 1 | Actions: checkout, setup-node, setup-python, upload-artifact, download-artifact, upload-pages-artifact, deploy-pages | v4, v4, v5, v4, v4, v3, v4 | v7, v7, v7, v7, v8, v5, v5 |
| 1 | esptool-js (browser flasher) | 0.7.0 | 0.8.0 |
| 2 Firmware base | ESP-IDF | v6.1 | v6.1.1 |
| 2 | mdns, usb, ethernet_init, esp_ot_cli_extension | 1.14.1, 1.6.0, 1.4.1, 2.0.3 | 1.16.1, 1.7.0, 1.5.0, 2.1.3 |
| 2 | usb_host_cdc_acm (vendored) | 2.4.1 | 2.5.0 |
| 2 | esp-zigbee-lib (`tools/zigbee_test_device`) | 2.1.0 | 2.1.1 |
| 3 esp-thread-br | vendored `esp_ot_br_server`, `esp_br_http_ota` | `1f5af46d` | `6a8c55f6` |
| 4 Ziggurat | submodule | `7dbd47e` | `86662bd` |
| 4 | Rust | 1.99 | 1.100 |
| 4 | zigpy-ziggurat (`p4/pytest`) | 1.2.1 | 1.3.0 |
| 5 Serial flasher | esp-serial-flasher | 1.11.0 | 2.2.0 |

Rust and zigpy-ziggurat were listed under Tooling in the conversation. They move to PR 4: the toolchain compiles the
Ziggurat library that ships in the firmware, and the client must match the stack, so both need the Zigbee board check
that PR 4 has anyway. Rust 1.101 is out, but `rust:1.101-slim`, which the build's Docker fallback needs, is not
published.

Everything else is already at its latest version: cjson, esp_serial_slave_link, ip101, the ch34x and cp210x drivers,
led_strip, spark-md5, the remaining npm and Python packages.

## Patch verdicts

From reading the upstream sources on 2026-12-24 and 25. Nothing has been built yet; each PR confirms its own rows.

| Patch | Verdict |
|---|---|
| esptool-js `runStub` wrapper (`docs/assets/flasher.js`) | **Remove** (PR 1): 0.8.0 runs `postConnect` in the recovery path (upstream PR #276). |
| All-nodes join (`netcfg_mcast_glue_join_all_nodes`, issue 88) | Keep (corrected 2026-12-26, first verdict was "remove"): v6.1.1's `esp_netif_lwip.c` adds `ff02::1` itself, but before it stores the netif's `esp_netif` pointer. With `CONFIG_LWIP_PPP_SUPPORT=y`, which our `struct netif` layout needs, the add is lost without a message. |
| Multicast group table and pass-all fallback (`mcast_table.c`) | Keep: the EMAC driver is unchanged, 8 slots and no deduplication, and two VLAN netifs share it. |
| `tools/cache_arbitration_patch.cmake` (esp-idf#19369) | Keep: open, no fix in v6.1.1 or on `release/v6.1`. |
| `tools/ot_radio_port.cmake` | Keep: radio mux and router ban list are ours. Every replaced text occurs once in v6.1.1. |
| `usb_port.c` full-speed stopgap | Keep: the HAL flag is on `release/v6.1`, not in v6.1.1. Remove with the next 6.1.x. |
| Patch 13 (mdns `--wrap`) | Keep: no upstream hook; same private symbols and packet size in 1.16.1. |
| Patches 30 to 33, 46, 53 (CDC-ACM) | Keep all six; rebase, two conflicts. |
| esp-thread-br patches | Keep, patch 55 included (upstream still calls `strlen` on non-strings); rebase, conflicts in five files. |
| `ziggurat-ot-log.patch` | Keep; regenerate its `Cargo.lock` hunk. |
| radium 0.7.0 edit | Keep: still locked at 0.7.0. |
| Soft-float removal (`build_staticlib.sh`) | Decided in PR 4 by building without it. |

## Radio base version (needs the owner's decision)

The radio's frozen base image (bootloader, partition table, updater) is named by a hash whose inputs include the file
`IDF_VERSION` (`tools/base_version.cmake`). Changing it to `v6.1.1` renames the base image of every board although no
source of it changed. On the first boot after the update:
- with the maintenance jumper, the board rewrites its radio's bootloader and updater once;
- without it, the board keeps the old base and refuses the new `c6_installer.bin`. `docs/development.md` records that
  these old-base paths were never checked on a board.

**Proposed:** hash the IDF major and minor version only (the text `v6.1` and a newline, byte for byte what the file holds
today). The base stays `base-c697b63d` for the C6, no board rewrites anything, and v6.2 will still change it. Cost: two
base images built with v6.1 and v6.1.1 carry the same name though their bytes differ.

**Alternative:** accept the new name. Honest about the bytes, but every jumper board rewrites its radio bootloader, and
PR 5 replaces the code that does it.

## Approaches considered

1. **One PR per risk area (picked by the owner, 2026-12-25).** A regression points at one change; five reviews and
   up to five board passes.
2. One big bump. One board pass, but IDF, USB, Zigbee and web server changes would be tested together.
3. Only the low-risk versions. Leaves IDF fixes and the growing Ziggurat gap for later.

## Order and overlap

1, 2, 3, 4, 5. PR 2 comes before 3 to 5 because they build on the new IDF. PR 1 is independent. The open PR #93 (auth)
changes `PATCHES.md`, `esp_br_web.c` neighbours and host test configs: whichever lands second rebases, and PR 3 should
wait for it if it is close to merging.

ESP-IDF v6.1.1 is installed next to v6.1 in `~/esp/esp-idf-v6.1.1` (approved 2026-12-25). Its Python requirements did not
change, so the shared Python environment is used as it is and other worktrees keep building with v6.1.

## Left to the builder

Conflict resolution inside the vendored code, as long as each patch's described behaviour and its tests survive;
comment wording; commit granularity within a task.
