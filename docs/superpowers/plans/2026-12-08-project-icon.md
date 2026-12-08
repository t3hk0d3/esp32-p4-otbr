# Project Icon and Favicon Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The web UI and the documentation site show the project's own icon instead of the Espressif logo.

**Today:** `p4/components/esp_ot_br_server/favicon.ico` is the Espressif logo from esp-thread-br, a 46x46 PNG under an
`.ico` name. It is embedded in the P4 app and served at `/favicon.ico`; the web UI uses it for the tab, the nav brand
(22 px) and the About page (64 px). The documentation site sets no favicon or logo and shows MkDocs Material's defaults.

**The icon (chosen 2026-12-08, sketch "2a" with one wave):** a rounded tile split down the middle. The right half is
the board, with a copper trace running to the edge. The left half is the air: Thread on top, Zigbee below, with one
radio wave across both. A node sits on the line between the halves: the border router. The same drawing is used at
every size.

| Part | Colour |
|---|---|
| Board half | `#0e3b43` (the board of `docs/images/hero.svg`) |
| Thread field (top left) | `#1f78c8` |
| Zigbee field (bottom left) | `#d63c46` |
| Trace | `#d39a52` (the copper of `hero.svg`) |
| Node | `#e9e4d4` (the silk of `hero.svg`) |
| Wave | `#ffffff`, 70 % opaque |

Blue and red are used only in the icon. The diagrams keep teal for Thread and yellow for Zigbee: the yellow is too
close to the copper trace at 16 px.

**Architecture:** One hand-written SVG file is the source: `docs/images/icon.svg`. A new tool, `tools/icons.py`
(`make icons`), renders it with `rsvg-convert` and packs one `favicon.ico` that holds 16, 32, 48 and 64 px PNG images. It writes that file twice: into the vendored web server component (the firmware's icon) and into
`docs/images/` (the site's icon), and puts the same bytes into the preview's recording
(`tools/docs_preview/recording.json`, `/favicon.ico`; added after the review, see Task 3). The firmware serves it exactly as before: same file name, same handler, same
`image/x-icon` type, no C or CMake change. The site gets it through two `theme` keys in `mkdocs.yml`.

**Tech stack:** SVG, Python 3 standard library (`struct`, `subprocess`), `rsvg-convert` (librsvg) on the machine that
runs `make icons`. The tests need neither `rsvg-convert` nor Pillow, so they run in CI as it is.

**Styleguide:** `STYLEGUIDE.md`. "Formatting": Python through `ruff`; the vendored component keeps upstream formatting
and every change to it is listed in `p4/components/PATCHES.md`. "Commands and docs": a routine task gets a `make`
target with a `## ` help comment; images live in `docs/images/`; generated files are never edited by hand. Tests follow
`tools/tests/test_flash_outlines.py`: one pytest class per scenario, one test per effect.

**Spec:** none; the design is the two sections above.

## Global Constraints

- `icon.svg`: `viewBox="0 0 64 64"`, fixed colours from the table (no light or dark scheme), no `<style>`,
  `<script>`, `<image>`, font or external reference.
- `favicon.ico` holds PNG images of 16, 32, 48 and 64 px, in that order, and is at most 8 KB (today's file: 6.4 KB).
- The two `favicon.ico` files are byte-identical.
- No change to C sources, CMake files or the web UI's HTML, CSS and JS.

## Non-goals

- The redesigned UI (PRs #71, #74). It has no icon link, so it asks for `/favicon.ico` and gets the new icon by itself.
  Putting the SVG into its top bar belongs to that stack.
- Apple touch icons and a web manifest (each needs a new route in the vendored server).
- Retaking the documentation screenshots. They keep the old 22 px nav icon until the redesign replaces them.
- A logo in `README.md`.
- The Wi-Fi setup portal, which keeps answering icon requests with 204.

## Review Focus

- A browser draws `<img src="/favicon.ico">` (nav brand, About page) from the largest image in the file. The 64 px
  image must be there, or About shows a blown-up 48 px one.
- `rsvg-convert` missing on the machine: `make icons` must say so, not write a broken file.
- A different librsvg version renders different bytes. Nothing may compare rendered bytes against a fixed value.
- The site's header logo sits on Material's coloured bar. Check that the tile reads there in the light and the dark
  scheme.

## BDD skeleton

```
icons (tools/icons.py)
    pack_ico(pngs: list[bytes]) -> bytes
        With square PNGs of 16, 32, 48 and 64 px
            - returns an ICO (type 1) whose header counts four images
            - lists every image with its width, height, 32 bits per pixel, byte length and offset, in the given order
            - stores every PNG unchanged at its listed offset
        With a PNG that is not square
            - raises ValueError
        With a PNG wider than 256 px
            - raises ValueError
        With bytes that are not a PNG
            - raises ValueError
        With no images
            - raises ValueError
    ico_sizes(ico: bytes) -> list[int]
        With an ICO from pack_ico
            - returns the widths in directory order
        With bytes that are not an ICO
            - raises ValueError
    render(svg: Path, size: int) -> bytes
        When rsvg-convert is installed
            - returns a PNG whose header says size x size
        When rsvg-convert is not installed
            - exits with a message that names rsvg-convert
    main() -> None
        On success
            - writes a favicon with 16, 32, 48 and 64 px images, each rendered from icon.svg at that size
            - writes the same bytes to both output paths
            - puts the same bytes into the recording as the body of /favicon.ico
            - leaves the rest of the recording as it was
            - writes the recording in the format of the preview
        When an image cannot be rendered
            - writes no favicon
            - leaves the recording as it was

The committed files (tools/tests/test_icons.py)
    docs/images/icon.svg
        As committed
            - parses as XML with viewBox "0 0 64 64"
            - has no style, script or image element and no external reference
            - uses only the colours of the table
            - overlaps the fields at their seams only, so no seam shows the page
    The two favicon.ico files
        As committed
            - are byte-identical
            - hold 16, 32, 48 and 64 px images, in that order
            - are at most 8 KB
    mkdocs.yml
        As committed
            - theme.favicon and theme.logo name files that exist under docs/
    tools/docs_preview/recording.json
        As committed
            - the body of /favicon.ico decodes to the firmware's favicon.ico
```

`pack_ico` reads only the PNG signature and the width and height of the IHDR chunk, so the tests build their PNGs from
those two parts. The `render` scenario that needs `rsvg-convert` is skipped where it is not installed. The `main`
scenario replaces `render` and the output paths with pytest's `monkeypatch`.

## Tasks

### Task 1: the icon source

**Files:** create `docs/images/icon.svg`, `tools/tests/test_icons.py`

- [ ] Write the three "icon.svg" tests; run `make test-tools`; they fail (file missing).
- [ ] Write `icon.svg`: tile 64x64 with corner radius 14; left half split at y 32 into the Thread and Zigbee fields;
      one half-ring of radius 24 around the centre, 7 wide, 70 % opaque, on the left half only; trace 8 wide from the
      centre to the right edge; node of radius 11 at the centre.
- [ ] Run `make test-tools`; the three tests pass.
- [ ] Commit: `feat(icon): project icon source`.

### Task 2: the favicon tool and the two favicons

**Files:** create `tools/icons.py`; modify `Makefile`, `tools/tests/test_icons.py`,
`p4/components/esp_ot_br_server/favicon.ico`, `p4/components/PATCHES.md`; create `docs/images/favicon.ico`

**Interfaces:** `pack_ico`, `ico_sizes`, `render` and `main` as in the skeleton. Module constants: `SOURCE`
(`docs/images/icon.svg`), `SIZES` (16, 32, 48, 64) and `OUTPUTS` (the two favicon paths).

- [ ] Write the `pack_ico`, `ico_sizes`, `render` and `main` tests; run `make test-tools`; they fail.
- [ ] Write `tools/icons.py` with a docstring in the manner of `tools/flash_outlines.py` (what it writes, usage, that
      it needs `rsvg-convert`). Run `make test-tools`; they pass.
- [ ] Add the `icons` target to the `Makefile` next to `flash-outlines`, with its `## ` help comment.
- [ ] Run `make icons`. Write the three "two favicon.ico files" tests; run `make test-tools`; they pass.
- [ ] Add an entry to `p4/components/PATCHES.md`: `favicon.ico` is replaced by the project icon and comes from
      `make icons`.
- [ ] Commit: `feat(icon): favicon tool and the new favicon`.

### Task 3: site, preview and docs

**Files:** modify `mkdocs.yml`, `tools/docs_preview/recording.json`, `STYLEGUIDE.md`, `docs/development.md`,
`CHANGELOG.md`, `tools/tests/test_icons.py`

- [ ] Write the `mkdocs.yml` and `recording.json` tests; run `make test-tools`; they fail.
- [ ] `mkdocs.yml`, under `theme`: `favicon: images/favicon.ico` and `logo: images/icon.svg`.
- [ ] `recording.json`: replace the body of `/favicon.ico` with the new file, base64 as it is today; nothing else in
      the file changes. (After the review: `tools/icons.py` does this on every run, so `make icons` cannot leave
      the recording behind.)
- [ ] `STYLEGUIDE.md`, "Commands and docs", the images paragraph: the icon's source and that both `favicon.ico` files
      come from `make icons`, never edited by hand. `docs/development.md`: the same in the list of scripts that make
      the images.
- [ ] `CHANGELOG.md`, under Unreleased, "Changed": the web UI and the documentation site have the project's own icon.
- [ ] Run `make test-tools`; all pass.
- [ ] Commit: `feat(icon): icon on the docs site, in the preview and in the docs`.

### Task 4: verification

- [ ] `make test-tools 2>&1 | tee <log>`: all pass.
- [ ] `make lint 2>&1 | tee <log>`: no finding in the files this plan touched.
- [ ] `make docs 2>&1 | tee <log>`: builds with `--strict`.
- [ ] `make docs-serve`, in the browser: tab icon and header logo, light and dark scheme, on the home page, a guide
      page and the Flash page.
- [ ] `python3 tools/docs_preview.py`, in the browser: tab icon, nav brand and the About page's 64 px logo.
- [ ] Not run here: a firmware build (the file name and `CMakeLists.txt` are unchanged; CI builds it on the PR) and a
      board. For the next on-board pass: tab icon, nav brand, About logo.
