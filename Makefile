# Entry point for building, flashing, updating and testing. `make help` lists the targets.
# The ESP-IDF environment is activated per command when idf.py is not on PATH already (IDF_EXPORT).

SHELL := bash
.SHELLFLAGS := -euo pipefail -c
.DEFAULT_GOAL := help

IDF_VERSION := $(shell cat IDF_VERSION)
IDF_EXPORT ?= $(HOME)/esp/esp-idf-$(IDF_VERSION)/export.sh
PORT ?= /dev/ttyACM0
C6_PORT ?= /dev/ttyUSB0
BOARD ?=
BOARD_ID ?=
CHIP_ID ?=
RADIO_CHIP ?=
DIST ?= dist
PYTEST ?= uvx --with requests --with prometheus_client --with cryptography pytest
TARGET_PYTEST ?= .venv/bin/pytest
TEST ?=
MARK ?=
TIMEOUT ?= 900
SIZES ?= build/sizes.json
SIZES_BASE ?=
SIZES_BASE_LABEL ?=
MKDOCS ?= uvx --with mkdocs-material mkdocs
SITE ?= site
CASE_PY ?= PYTHONPATH=case uv run --quiet --python 3.12 --no-project --with build123d==0.15.0 --with trimesh==5.2.6 \
	--with numpy==2.5.5 --with matplotlib==3.11.2 --with rtree==1.4.1 --with scipy==1.18.1 --with shapely==2.2.0 --with networkx==3.7 --with pytest==9.2.0 python
BOARD_STEP := .artifacts/board/board.stp

IDF := $(if $(shell command -v idf.py),,. "$(IDF_EXPORT)" >/dev/null &&)
# The firmware target (BOARD_ID and CHIP_ID, both or neither for the default one) as key=value words from tools/targets.py.
# Resolved at its first use and kept, so goals that need no target (help, clean, docs) don't depend on the registry.
target_info = $(eval target_info := $(shell tools/targets.py resolve $(BOARD_ID) $(CHIP_ID) 2>&1))$(if $(filter 0,$(.SHELLSTATUS)),,$(error $(target_info)))$(target_info)
target_var = $(patsubst $(1)=%,%,$(filter $(1)=%,$(target_info)))
target_build_dir = $(CURDIR)/$(call target_var,build_dir)
target_bundle = $(DIST)/$(if $(filter $(call target_var,build_dir),p4/build),otbr.bundle,$(call target_var,board_id)_$(call target_var,chip_id).ota)
# Every P4 idf.py call names the target's build dir; its sdkconfig is in that build dir's cache.
IDF_P4 = idf.py -C p4 -B $(target_build_dir)
target_option = $(if $(BOARD_ID),--target $(BOARD_ID)/$(CHIP_ID))
# The radio chip of the radio goals: RADIO_CHIP, else the target's (BOARD_ID, CHIP_ID; esp32c6 for the default one).
radio_chip = $(or $(RADIO_CHIP),$(call target_var,radio_chip))
# Shell words that set build_dir, sdkconfig, short and bootloader_offset of radio project $(1) for radio_chip; every
# radio goal takes its paths from tools/targets.py radio-build.
radio_build = info="$$(tools/targets.py radio-build $(1) $(radio_chip))" && eval "$$info"
# Sends TOKEN, an API token of a board with the login on, from the command line or the environment. No recipe names it,
# so that make never prints it.
BOARD_CURL := tools/board_curl.sh
board_url = $(if $(BOARD),http://$(BOARD),$(error set BOARD=<board address>, e.g. make $@ BOARD=192.168.1.50))

.PHONY: help build build-test build-release reconfigure clean flash monitor erase radio-flash-base bundle package sizes sizes-report ota radio recover \
	status zigbee-test-device docs flash-outlines icons docs-serve docs-firmware test test-host test-vendored test-tools test-target lan-ping-up lan-ping-down lint rust-lint rust-compare routing-vectors ip6-vectors captures \
	case-board case case-test web-install web-dev web-lint web-test web-build web-size web-e2e docs-screenshots

help: ## List the targets
	@awk -F':.*## ' '/^[a-z0-9-]+:.*## / {printf "  %-20s %s\n", $$1, $$2}' $(MAKEFILE_LIST)
	@echo
	@echo "Variables: PORT=$(PORT) C6_PORT=$(C6_PORT) BOARD=<address> BOARD_ID=<board_id> CHIP_ID=<chip_id> RADIO_CHIP=<radio_chip>"
	@echo "           DIST=$(DIST) TEST=<test file> MARK=<marker>"
	@echo "           TOKEN=<API token> for ota, radio, recover and status on a board with the login on (docs/security.md)"

# --- build ---

build: ## Release build of radio_updater, radio_rcp, radio_installer (the target's radio chip) and p4
	$(IDF) tools/build_all.sh $(target_option)

build-release: ## Release build of the radio projects for every radio chip and p4 for every firmware target, one stamp
	$(IDF) tools/build_all.sh --all-targets

build-test: ## Test build (test-only console commands, Debug/Verbose logging compiled in; never ship it)
	$(IDF) tools/build_all.sh --test $(target_option)

reconfigure: ## Refresh the P4 version stamp (the -dirty flag is as of the last configure)
	$(IDF) $(IDF_P4) -DOTBR_BUILD_STAMP= reconfigure

clean: ## Remove all build directories and dist/
	rm -rf radio_*/build radio_*/build_*
	rm -rf p4/build p4/build_* tools/zigbee_test_device/build $(DIST) $(SIZES)
	find . -path ./.venv -prune -o -type d -name build \( -path '*/test_host/build' -o -path '*/test_host_c5/build' \) -print0 | xargs -0 rm -rf

zigbee-test-device: ## Build the rig's Zigbee test device (on/off light router for the aux C6, tools/zigbee_test_device)
	$(IDF) idf.py -C tools/zigbee_test_device build

# --- flash over USB ---

flash: ## Flash the P4 over USB (bootloader, partition table, app, web UI); the C6 is not touched
	$(IDF) $(IDF_P4) -p $(PORT) flash

monitor: ## Open the P4 console (115200 baud)
	$(IDF) $(IDF_P4) -p $(PORT) monitor

erase: ## Erase the whole P4 flash, including the Thread dataset and network config
	$(IDF) esptool --chip esp32p4 -p $(PORT) erase-flash

radio-flash-base: ## USB-UART install: erase the radio and write its base images over a USB-UART (C6_PORT, RADIO_CHIP)
	$(call radio_build,radio_updater) && \
	test_offset="$$(awk -F', *' '$$1 == "test" {print $$4}' common/radio_board/partitions_radio.csv)" && \
	cd "$$build_dir" && $(IDF) esptool --chip $(radio_chip) -p $(C6_PORT) --before no-reset --after no-reset erase-flash && \
	esptool --chip $(radio_chip) -p $(C6_PORT) --before no-reset --after no-reset write-flash \
		$$(head -n 1 flash_args) $$bootloader_offset bootloader/bootloader.bin 0x8000 partition_table/partition-table.bin \
		$$test_offset $${short}_updater.bin

# --- release files and updates over the network ---

bundle: ## Build the P4 OTA bundle from the target's build: dist/otbr.bundle, or dist/<board_id>_<chip_id>.ota (BOARD_ID, CHIP_ID)
	mkdir -p $(DIST)
	tools/make_bundle.py --web $(target_build_dir)/web_0.bin --app $(target_build_dir)/p4.bin --out $(target_bundle)

package: ## Collect all release files into dist/ (what CI publishes; RELEASE_TAG=<tag> adds the release line to versions.txt)
	$(IDF) tools/package_release.sh $(DIST)

sizes: ## Image sizes and flash headroom of the current build into SIZES (default build/sizes.json), then sizes-report
	tools/image_sizes.py collect --out $(SIZES)
	@$(MAKE) -s --no-print-directory sizes-report

sizes-report: ## Markdown table of SIZES; SIZES_BASE=<sizes.json of another build> adds the deltas (no ESP-IDF needed)
	tools/image_sizes.py report $(SIZES) $(if $(SIZES_BASE),--base $(SIZES_BASE)) \
		$(if $(SIZES_BASE_LABEL),--base-label "$(SIZES_BASE_LABEL)")

ota: bundle ## Update the P4 app and web UI over the network (BOARD, BOARD_ID, CHIP_ID, TOKEN)
	$(BOARD_CURL) --fail-with-body --data-binary @$(target_bundle) $(board_url)/device/ota
	@echo

radio: ## Upload the radio firmware <short>_rcp.bin of the build (BOARD, TOKEN; RADIO_CHIP or BOARD_ID, CHIP_ID)
	$(call radio_build,radio_rcp) && \
	$(BOARD_CURL) --fail-with-body --data-binary @"$$build_dir/$${short}_rcp.bin" $(board_url)/device/radio/firmware
	@echo

recover: ## Maintenance jumper: rewrite the C6 base image (BOARD, TOKEN)
	$(BOARD_CURL) --fail-with-body -X POST $(board_url)/device/radio/recover
	@echo

status: ## Show /device/status (BOARD, TOKEN)
	$(BOARD_CURL) --fail-with-body -s $(board_url)/device/status
	@echo

# --- tests ---

# --- documentation site ---

docs: ## Build the documentation site into SITE (default site/); MKDOCS=<mkdocs command>
	$(MKDOCS) build --strict --site-dir $(SITE)

flash-outlines: ## Rewrite the Flash page's board drawings (docs/overrides/flash.html) from tools/flash_outlines.py
	python3 tools/flash_outlines.py

icons: ## Rewrite the favicons of the web UI and the documentation site from docs/images/icon.svg (needs rsvg-convert)
	python3 tools/icons.py

docs-serve: ## Preview the documentation site at http://127.0.0.1:8000 (the browser flasher has no firmware there)
	$(MKDOCS) serve

docs-firmware: ## Put the latest release's P4 images of every target, its radio images (C6 and C5) and the browser flasher's index into SITE/firmware (needs gh)
	rm -rf $(SITE)/firmware $(SITE)/.firmware-zips
	mkdir -p $(SITE)/firmware
	gh release download --repo t3hk0d3/esp32-p4-otbr --pattern 'full_*.zip' --pattern p4-flash.zip --pattern c6_rcp.bin --pattern c6_installer.bin --pattern c5_rcp.bin --pattern c5_installer.bin --dir $(SITE)/.firmware-zips
	tools/flash_manifest.py $(SITE)/.firmware-zips $(SITE)/firmware "$$(gh release view --repo t3hk0d3/esp32-p4-otbr --json tagName --jq .tagName)"
	rm -rf $(SITE)/.firmware-zips

test: test-host test-tools test-vendored ## All host-side tests (no board)

test-host: ## Component host tests on the ESP-IDF linux target
	$(IDF) tools/run_host_tests.sh

test-tools: ## Tests of the tools, the flasher script and the web GUI locking (needs node)
	$(IDF) $(PYTEST) tools/tests -q

test-vendored: ## Upstream esp_ot_br_server REST tests (needs clang++ and a p4 build for its managed components)
	$(IDF) tools/run_vendored_rest_tests.sh

test-target: ## On-board tests against a build-test image: TEST=<file or node id>, MARK=<marker> (slow)
	$(if $(TEST),,$(error set TEST=<test file or node id>, e.g. make test-target TEST=p4/pytest/test_br_boot.py))
	$(IDF) timeout $(TIMEOUT) $(TARGET_PYTEST) $(TEST) --port $(PORT) -p no:cacheprovider $(if $(MARK),-m $(MARK))

lan-ping-up: ## Disposable LAN container that reaches Thread through the board, for test_latency (LAN_IF, default mgmt0)
	tools/lan_ping.sh up

lan-ping-down: ## Remove the latency tests' LAN container
	tools/lan_ping.sh down

# --- case (3D-printable enclosure, docs/case.md) ---

case-board: ## Download and verify the vendor 3D model of the board (.artifacts/board/board.stp)
	tools/fetch_board_model.sh

case: case-board ## Build the case STL/STEP files and previews into dist/case/, run the fit checks, refresh docs/models/
	$(CASE_PY) -m p4_case.build --board $(BOARD_STEP) --out $(DIST)/case --check
	mkdir -p docs/models && cp $(DIST)/case/p4_case_base.stl $(DIST)/case/p4_case_lid.stl docs/models/

case-test: case-board ## Tests of the case model and its fit checks (slow: loads the board model)
	$(CASE_PY) -m pytest $(or $(TEST),case/tests) -q -p no:cacheprovider

lint: ## Format and lint checks (pre-commit)
	uvx pre-commit run --all-files

rust-lint: ## Format and lint checks of the Rust code alone (rustfmt, clippy); part of make lint
	p4/components/rust_core/tools/lint.sh

rust-compare: ## Old C version against the Rust version on generated input: MODULE=<name> COUNT=<inputs> (needs clang)
	$(if $(MODULE),,$(error set MODULE=<a folder of p4/components/rust_core/compare>))
	p4/components/rust_core/compare/run.sh $(MODULE) $(COUNT)

web-install: ## Install the web UI's npm dependencies from the lockfiles (p4/web, needs node 22), and the packet analyzer its tests use
	cd p4/web && npm ci
	cd p4/web/tests/analyzer && npm ci --ignore-scripts

web-dev: ## Web UI dev server (p4/web)
	cd p4/web && npm run dev

web-lint: ## Biome and TypeScript checks of the web UI
	cd p4/web && npm run lint && npm run typecheck

web-test: ## Web UI unit tests (Vitest)
	cd p4/web && npm run test

web-build: ## Build the web UI into p4/web/dist/ui
	cd p4/web && npm run build

web-size: ## Check the built web UI against its size budget (after web-build)
	cd p4/web && npm run size

web-e2e: ## End-to-end tests of the built web UI in Chromium, against the docs preview's recording (after web-build)
	cd p4/web && npm run e2e

docs-screenshots: ## Retake the docs' web UI screenshots into docs/images/ from the recording (after web-build); IMAGE=<file> for one, e.g. IMAGE=leader.png
	cd p4/web && OTBR_DOCS_SHOTS=$(CURDIR)/docs/images OTBR_DOCS_IMAGE=$(IMAGE) npm run e2e -- docs_shots

routing-vectors: ## Regenerate the routing host-test vectors (vectors.h) with scapy
	uv run --no-project --with scapy==2.8.0 python tools/routing_vectors.py \
		p4/components/routing/test_host/main/vectors.h

captures: ## Regenerate the Thread and Zigbee captures of the web UI's tests (p4/web/tests/captures)
	uv run --no-project --with cryptography python tools/thread_capture.py p4/web/tests/captures
	uv run --no-project --with cryptography python tools/zigbee_capture.py p4/web/tests/captures

ip6-vectors: ## Regenerate netcfg's IPv6 address vectors (ip6_vectors.h) from ip6_vectors.json
	python3 tools/ip6_vectors.py p4/components/netcfg/test_host/ip6_vectors.json \
		p4/components/netcfg/test_host/main/ip6_vectors.h
