# Styleguide

Applies to all code in this repository. Enforced by `make lint` (`uvx pre-commit run --all-files`,
see `.pre-commit-config.yaml`).

## Formatting

- **C:** ESP-IDF's astyle rules (`tools/astyle-rules.yml`, copied from ESP-IDF v6.1.1
  `tools/ci/astyle-rules.yml`), run through `pre-commit` (`astyle_py`).
- **Python (tools, pytest):** `ruff` lint and `ruff format`.
- **Vendored code** (`p4/components/esp_ot_br_server/`, `p4/components/esp_br_http_ota/`,
  `p4/components/usb_host_cdc_acm/`) keeps
  upstream formatting and is excluded from formatting. Every change to it is listed in
  `p4/components/PATCHES.md`.

## Naming

- `snake_case` everywhere.
- Public symbols are prefixed with their component name: `br_core_`, `rcp_sync_`, `sniffer_`,
  `device_api_`, `self_update_`, `diag_`, `netcfg_`, `netnames_`, `metrics_`, `rcp_sync_proto_`, `radio_mux_`, `rcp_proxy_`,
  `zigbee_`, `builtin_rcp_`, `timesync_`, `logging_`, `usbip_`, `radio_console_`, `board_desc_`, `usb_port_`, `board_header_`;
  `radio_hosted` uses `radio_hosted_`; `auth` uses `auth_`.
- One `static const char *TAG` per file, named after the component.

## Errors

- Functions return `esp_err_t`.
- Propagate with `ESP_RETURN_ON_ERROR` / `ESP_GOTO_ON_ERROR`.
- `ESP_ERROR_CHECK` only for unrecoverable init in `app_main`.

## Tasks and locks

- Code that runs on the OpenThread task (callbacks, CLI output) or the esp_timer task never calls lwIP, directly or
  through `httpd_queue_work`: lwIP's thread waits for the OpenThread lock to send to Thread. Notify a task instead.

## Config

- Fixed hardware facts (pins, clock rates, flash layout) are constants in headers, not Kconfig.

## Tests

- Host tests live in `<component>/test_host/`, use Unity on the ESP-IDF `linux` target, and are
  named `TEST_CASE("<scenario>: <effect>", "[<component>]")`.
- A host test project defines the radio chip it is built for (`OTBR_RADIO_CHIP_ESP32C6=1` in its top-level
  `CMakeLists.txt`). Code whose behaviour depends on the chip also has `<component>/test_host_c5/`, a project whose
  `main` lists the `test_host/main` sources by path and defines `OTBR_RADIO_CHIP_ESP32C5=1`; `make test-host` runs both.
- Target tests live in `p4/pytest/test_<feature>.py` and use `pytest-embedded`.
- Test seams (ops structs) are allowed only where a host test needs them.

## Build mechanisms

- Every project's top-level `CMakeLists.txt` includes, in this order: ESP-IDF's `project.cmake`,
  `tools/version.cmake`, `tools/test_build.cmake`, then calls `project()`. `p4` also includes `tools/target.cmake`
  after `tools/test_build.cmake`, `tools/ot_radio_port.cmake` (the generated openthread component: real directories
  down to every patched copy, symlinks into IDF for the rest, never a file written through a symlink) after that, and
  `tools/cache_arbitration_patch.cmake` (the generated hal component) after that.
- `tools/version.cmake` sets `PROJECT_VER`. The stamp is taken at CMake configure time, not at
  every build, or is the `OTBR_BUILD_STAMP` passed to CMake when set (so that all targets of a release share one); the
  git HEAD files are configure dependencies, so a new commit reconfigures by itself. `-dirty` is as of
  the last configure (`make reconfigure` refreshes it).
- `radio_updater` includes `tools/base_version.cmake` instead of `tools/version.cmake`: its version is content-addressed
  (`base-<8 hex>`, a hash of the sources that define the base image), so it does not change with the build time or git.
- **Firmware targets:** a target is a `board_id` and a `chip_id` (ids never contain `_`), listed in
  `p4/targets/targets.json` with the chip's revision range (ESP-IDF numbers: major * 100 + minor). `tools/targets.py`
  resolves a target to its build dir, sdkconfig and defaults files; nothing else spells those paths. The default target
  builds into `p4/build` and `p4/sdkconfig`, any other into `p4/build_<board_id>_<chip_id>` and
  `p4/sdkconfig_<board_id>_<chip_id>` (a `--test` build adds `.test` to the sdkconfig name). Options come from
  `p4/sdkconfig.defaults`, then the board overlay `p4/targets/boards/<board_id>.defaults`, then the chip overlay
  `p4/targets/chips/<chip_id>.defaults`. A revision option lives in the chip overlay and must agree with the
  registry's range. `tools/build_all.sh` and the Makefile (`BOARD_ID`, `CHIP_ID`; `BOARD` stays the network address)
  pass the ids as `-DOTBR_BOARD_ID` and `-DOTBR_CHIP_ID`; `tools/target.cmake` makes them C string macros of the same
  names and fails the configure step without them. `make build-release` builds every target with one
  `OTBR_BUILD_STAMP` (see `tools/version.cmake`).
- **Radio builds:** the radio projects (`radio_updater`, `radio_rcp`, `radio_installer`) name no target in their
  `sdkconfig.defaults`; what differs per radio chip goes into `sdkconfig.defaults.<radio_chip>`, which ESP-IDF adds by
  itself. Every build of a radio project passes `-DIDF_TARGET=<radio_chip>` and the build dir and sdkconfig from
  `tools/targets.py radio-build <project> <radio_chip>` (`esp32c6`: `<project>/build`, `<project>/sdkconfig`; any other
  chip: `<project>/build_<radio_chip>`, `<project>/sdkconfig_<radio_chip>`); without it ESP-IDF builds for the esp32.
  Each radio chip of a listed target (`tools/targets.py radio-chips`) is built once. The app name is the chip's short
  name plus the role (`c6_rcp`, `c5_updater`), from `tools/radio_chip.cmake`.
- `tools/test_build.cmake` turns the CMake variable `OTBR_TEST_BUILD` into the C macro
  `OTBR_TEST_BUILD=1` for all components. `tools/build_all.sh` passes `-DOTBR_TEST_BUILD=0|1` on
  every run, so the cached value never sticks. Test-only code is guarded by `#ifdef OTBR_TEST_BUILD`.

## Rust (`p4/components/rust_core/`)

- **Place:** one component and one cargo workspace, linked as one static library. `core/` holds the logic, one module per C
  component (`netcfg::dns`), and forbids `unsafe`. `ffi/` holds the C entry points, one file per C header, and is the only
  crate with `unsafe`; every block has a `SAFETY:` comment.
- **Compiler:** pinned in `p4/rust-toolchain.toml` for this component and for Ziggurat.
- **Format and lint:** `rustfmt` with default settings; `clippy` with warnings as errors and the lints of the workspace's
  `Cargo.toml`, which reject what could panic. Both run in `make lint` and `make rust-lint`.
- **Naming:** Rust's own (`snake_case` functions and files, `PascalCase` types). An exported function keeps its C name and
  component prefix.
- **Errors:** `core` returns `Option` or `Result` with a small error type per module. Only `ffi` turns them into what the C
  header promises.
- **The C header is the contract** and is written by hand. Size, field offsets and enum values of every type that crosses
  are asserted at compile time in both languages.
- **At the boundary:** an enum or number from C is converted with a check, all-zero memory is a valid value of every struct
  C allocates, input and output do not overlap, and no mutable borrow is held across a callback that can call back in.
- **No panics, allocation, logging or third-party crates.** `tools/check_archive.sh` fails the build on the first two.
- **Tests:** the Unity tests of the C component stay the contract and call Rust through the C header. A Rust unit test is
  added only for what a C test cannot reach, nested module > function > scenario, one test per effect.

## Web UI (`p4/web/`)

- **Location:** `p4/web/`, Node 22. `package-lock.json` is committed and installs use `npm ci` (`make web-install`).
- **Layout of `p4/web/src/`:**
    - `api/`: typed client and endpoint types mirroring `docs/api.md`.
    - `state/`: signal stores and pollers.
    - `shell/`: layout, navigation, strip, top bar, banners, search.
    - `pages/<page>/`: the page component plus a `logic.ts` of pure functions.
    - `ui/`: shared primitives such as Panel, Row, Led, CopyField, Button and the icons.
    - `lib/`: formatting, theme, time.
    - `styles/`: `tokens.css` and `base.css`.
- **Naming:** file names are `snake_case` (repo rule). Components and types are `PascalCase`, functions and
  variables `camelCase`, constants `UPPER_SNAKE`. API field names stay `snake_case` as the board sends them.
- **Logic and views:** every decision (texts, states, which row shows) is a pure function in a `logic.ts` or `lib/`
  module and unit tested; components only render and wire events.
- **Shared words:** mode, stack and radio names come from `lib/words.ts`; links to pages from `hrefFor()` in
  `shell/nav.ts`; percentages, byte sizes and grouped numbers from `lib/format.ts`. Intervals and waits use
  `monotonicMs()` from `lib/clock.ts`; the wall clock only for what shows a date or time.
- **Server text:** rendered as text only; `dangerouslySetInnerHTML` is a lint error.
- **Lazy pages:** the Thread and Zigbee pages and Security (with the token dialog they open, `ui/token_dialog.tsx`)
  are imported only through `pages/thread_pages.ts`, Topology only through `pages/topology_chunk.ts`, and Packet capture
  only through `pages/capture_chunk.ts`: the three lazy chunks, each with its own stylesheet (loaded by page id by
  `shell/lazy_pages.ts`). Nothing in the entry chunk (`shell/`, `state/`, `ui/`, `lib/`, the other pages) imports them.
  What lazy chunks share lives in the entry chunk; `make web-size` fails when a lazy page needs more than one script of
  its own. The router ban list's state (`pages/router_bans/`), `CopyAddress` and the nickname reader are shared this way: they are in
  `SHARED_WITH_LAZY_CHUNKS` (`shell/lazy_pages.ts`) and stay in the entry chunk.
- **Thread calls:** Thread web GUI calls go through `api/thread.ts` (`guiRequest`, `threadErrorMessage`); Thread REST
  calls (`/node/...`) through `request()`.
- **Errors:** the API client never throws for HTTP or network failures and returns `ApiResult<T>`. Messages for people
  come from `errorMessage()`.
- **CSS:**
    - CSS Modules (`*.module.css`) per component.
    - Colours, spacing and type only through custom properties defined in `styles/tokens.css`; no raw hex elsewhere.
    - Themes via `:root[data-theme="light|dark"]`.
- **Dependencies:** only MIT, ISC, BSD, Apache-2.0 or OFL licences; each runtime dependency is added to `NOTICE`. No
  runtime dependency is added without a task that needs it. One exception: the packet analyzer Wiregasm
  (GPL-2.0-or-later, compatible with this project's AGPL-3.0-or-later). The browser loads it at run time, the tests use
  it from a package of their own (`p4/web/tests/analyzer`), and it never goes into the firmware or the UI's bundle.
- **Tests:**
    - Vitest files are `p4/web/tests/<mirror of src path>/<name>.test.ts(x)`.
    - Nesting is `describe('<module>')` > `describe('<function>')` > `describe('<scenario>')` > one `it('<effect>')`
      per effect, mirroring the BDD skeletons of the plans.
    - End-to-end tests are `p4/web/e2e/<area>.spec.ts`.
- **Lint and format:** Biome (`p4/web/biome.json`), run by `make lint` (pre-commit) and `make web-lint`; both need `make web-install` first.

## Case model (`case/`)

- **Layout:** the model is the Python package `case/p4_case/`; its tests are `case/tests/test_<module>.py`.
  `case/sketches/` holds throwaway sketch scripts and is never imported by the model.
- **Coordinates:** everything is in the *board frame* of the vendor STEP: X 0–55 (button edge at 0), Y 0–68 (cable edge
  at 0), Z 0 at the PCB's top face. Case heights come from `params.case_z(board_z)`, never from a second offset.
- **Constants:** every case dimension is a named upper-case constant in `p4_case/params.py`, with the spec section in a
  comment; board facts are constants in `p4_case/board.py`, checked against the STEP at test time. Geometry code has
  no magic numbers.
- **Functions:** geometry builders are pure (`build_*() -> Part`); only `build.py` and `board.load_board` touch files.
  Checks return `CheckResult(name, ok, detail)` and do not raise for a failed check, only for bad input.
- **Tests:** a pytest class per scenario with the docstring `"<module>.<function>: <scenario>"`, one `test_<effect>`
  method per effect (as in `tools/tests/`).
- **Committed outputs:** the print STLs in `docs/models/` are the only generated files in git. `make case` refreshes
  them, and `case/tests/test_build.py` fails while they differ from a fresh build.
- **Dependencies:** pinned once, in the Makefile's `CASE_PY` (`uv run`); nothing is installed globally.

## Commands and docs

- The `Makefile` is the entry point for every routine task (build, flash, updates, packaging, tests, lint); its targets
  call the scripts in `tools/`. Documentation and CI use the make targets, not the scripts or `idf.py` directly. A new
  routine task gets a target with a `## ` help comment.
- `README.md` is a short overview; the documentation lives in `docs/`, one file per topic, indexed in `docs/README.md`.
- Every page in `docs/` is either a **guide** or **reference**:
    - A guide is for someone who runs the board from a release download. It says what the feature is for, then how
      to use it in the web UI, then the `curl` call, and links to the reference for fields and error codes. It has
      no source paths, test names, test-build commands, dated bench results or internals. A sentence on a limit
      the reader can hit stays; the reason behind it goes to the reference.
    - Reference pages (`docs/api.md`, `docs/metrics.md`, `docs/reference/`) list endpoints, fields, states and
      internals. On-board check lists and measurements go to `docs/development.md`.
- Release users never need `make`: a guide gives the release-file way first and the checkout way (`make ...`) as a
  short note after it.
- Words: **radio** is a radio on the board (the C6 or a USB dongle, `builtin-c6` / `usb-...` in the API); **Thread
  channel** or **Zigbee channel** is the 802.15.4 channel 11 to 26. Jargon is defined in `docs/glossary.md` and linked
  at its first use on a page.
- Images live in `docs/images/`. Diagrams come from `tools/docs_diagrams.py docs/images`. The Flash page's board
  drawings come from `tools/flash_outlines.py` (`make flash-outlines`), never edited by hand. The project icon is
  `docs/images/icon.svg`; the two `favicon.ico` files (the web UI's in `p4/components/esp_ot_br_server/`, the site's in
  `docs/images/`) come from it through `tools/icons.py` (`make icons`), never edited by hand; the same run puts the
  favicon into the preview's recording. The new web UI draws the same shapes inline in its top bar
  (`p4/web/src/ui/brand_mark.tsx`, changed by hand with the icon; its test fails when the two differ). Screenshots are
  PNG, taken from the preview server (`tools/docs_preview.py`) where it can show the page, and carry an `alt` text that
  says what the reader should notice. Diagrams are standalone SVG in the style of `docs/images/hero.svg`: their own
  `<style>` with a light and a dark scheme, teal for radio, copper for wire.
