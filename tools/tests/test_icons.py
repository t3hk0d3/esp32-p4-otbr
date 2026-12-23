"""tools/icons.py: the project icon and the favicons made from it."""

import base64
import json
import re
import shutil
import struct
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "tools"))
import icons

ICON = REPO / "docs" / "images" / "icon.svg"
FAVICONS = [
    REPO / "p4" / "components" / "esp_ot_br_server" / "favicon.ico",
    REPO / "docs" / "images" / "favicon.ico",
]
SVG_NS = "{http://www.w3.org/2000/svg}"
# board, Thread field, Zigbee field, trace, node, wave
PALETTE = {"#0e3b43", "#1f78c8", "#d63c46", "#d39a52", "#e9e4d4", "#ffffff"}


class TestTheIconSource:
    """docs/images/icon.svg, as committed"""

    def test_parses_as_xml_with_a_64_unit_view_box(self):
        assert ET.parse(ICON).getroot().get("viewBox") == "0 0 64 64"

    def test_has_no_style_script_image_or_external_reference(self):
        elements = list(ET.parse(ICON).getroot().iter())
        assert not {el.tag.removeprefix(SVG_NS) for el in elements} & {
            "style",
            "script",
            "image",
        }
        attributes = [
            (name, value) for el in elements for name, value in el.attrib.items()
        ]
        assert not [name for name, _ in attributes if name.endswith("href")]
        assert all(
            value.startswith("url(#") for _, value in attributes if "url(" in value
        )

    def test_overlaps_the_fields_at_their_seams_only_so_no_seam_shows_the_page(self):
        # Four units under the next field at each seam: a whole pixel down to 16 px. Not a full
        # layer under all: at the tile's rounded corners two layers are blended twice and darken
        # the edge.
        tile = ET.parse(ICON).getroot().find(f"{SVG_NS}g")
        thread, zigbee, board = list(tile)[:3]
        assert thread.attrib == {"width": "36", "height": "36", "fill": "#1f78c8"}
        assert zigbee.attrib == {
            "y": "32",
            "width": "36",
            "height": "32",
            "fill": "#d63c46",
        }
        assert board.attrib == {
            "x": "32",
            "width": "32",
            "height": "64",
            "fill": "#0e3b43",
        }

    def test_uses_only_the_colours_of_the_palette(self):
        paints = {
            el.get(name)
            for el in ET.parse(ICON).getroot().iter()
            for name in ("fill", "stroke")
        }
        colours = {
            paint
            for paint in paints
            if paint and paint != "none" and not paint.startswith("url(")
        }
        assert colours and colours <= PALETTE


def png(width, height=None):
    """The start of a PNG of that size: all that pack_ico reads, and different for every width."""
    header = struct.pack(
        ">I4sII", 13, b"IHDR", width, width if height is None else height
    )
    return b"\x89PNG\r\n\x1a\n" + header + b"pixels of %d" % width


class TestPackIcoWithFourSquarePngs:
    """icons.pack_ico: square PNGs of 16, 32, 48 and 64 px"""

    PNGS = (png(16), png(32), png(48), png(64))

    def test_returns_an_ico_whose_header_counts_four_images(self):
        assert struct.unpack_from("<HHH", icons.pack_ico(self.PNGS)) == (0, 1, 4)

    def test_lists_every_image_with_its_size_depth_length_and_offset_in_the_given_order(
        self,
    ):
        ico = icons.pack_ico(self.PNGS)
        offset = 6 + 4 * 16
        for index, image in enumerate(self.PNGS):
            size = (16, 32, 48, 64)[index]
            entry = struct.unpack_from("<BBBBHHII", ico, 6 + index * 16)
            assert entry == (size, size, 0, 0, 1, 32, len(image), offset)
            offset += len(image)

    def test_stores_every_png_unchanged_at_its_listed_offset(self):
        ico = icons.pack_ico(self.PNGS)
        for index, image in enumerate(self.PNGS):
            length, offset = struct.unpack_from("<II", ico, 6 + index * 16 + 8)
            assert ico[offset : offset + length] == image
        assert len(ico) == 6 + 4 * 16 + sum(map(len, self.PNGS))


class TestPackIcoWithImagesItCannotHold:
    """icons.pack_ico: what an ICO cannot hold"""

    def test_a_png_that_is_not_square_raises_value_error(self):
        with pytest.raises(ValueError):
            icons.pack_ico([png(32, 16)])

    def test_a_png_wider_than_256_px_raises_value_error(self):
        with pytest.raises(ValueError):
            icons.pack_ico([png(257)])

    def test_bytes_that_are_not_a_png_raise_value_error(self):
        with pytest.raises(ValueError):
            icons.pack_ico([b"GIF89a" + bytes(32)])

    def test_no_images_raise_value_error(self):
        with pytest.raises(ValueError):
            icons.pack_ico([])


class TestIcoSizes:
    """icons.ico_sizes: the widths of the images in an ICO"""

    def test_an_ico_from_pack_ico_gives_the_widths_in_directory_order(self):
        assert icons.ico_sizes(icons.pack_ico([png(48), png(16), png(256)])) == [
            48,
            16,
            256,
        ]

    def test_bytes_that_are_not_an_ico_raise_value_error(self):
        with pytest.raises(ValueError):
            icons.ico_sizes(png(46))


class TestRender:
    """icons.render: one PNG of the icon"""

    @pytest.mark.skipif(
        shutil.which("rsvg-convert") is None, reason="needs rsvg-convert"
    )
    def test_with_rsvg_convert_returns_a_png_whose_header_says_the_size(self):
        rendered = icons.render(ICON, 48)
        assert rendered[:8] == b"\x89PNG\r\n\x1a\n"
        assert struct.unpack_from(">4sII", rendered, 12) == (b"IHDR", 48, 48)

    def test_without_rsvg_convert_exits_with_a_message_that_names_it(
        self, monkeypatch, tmp_path
    ):
        monkeypatch.setenv("PATH", str(tmp_path))
        with pytest.raises(SystemExit) as exit_info:
            icons.render(ICON, 48)
        assert "rsvg-convert" in str(exit_info.value.code)


RECORDED = {
    "/device/status": {"body": "e30=", "status": 200, "type": "application/json"},
    "/favicon.ico": {"body": "b2xk", "status": 200, "type": "image/x-icon"},
}


def fake_outputs(monkeypatch, tmp_path):
    """Points the tool at two favicon paths and a recording of its own; returns the favicon paths."""
    outputs = (tmp_path / "firmware" / "favicon.ico", tmp_path / "docs" / "favicon.ico")
    for output in outputs:
        output.parent.mkdir()
    recording = tmp_path / "recording.json"
    recording.write_text(json.dumps(RECORDED))
    monkeypatch.setattr(icons, "OUTPUTS", outputs)
    monkeypatch.setattr(icons, "RECORDING", recording, raising=False)
    return outputs


class TestMain:
    """icons.main: on success"""

    @pytest.fixture
    def run(self, monkeypatch, tmp_path):
        rendered = []

        def render(svg, size):
            rendered.append((svg, size))
            return png(size)

        outputs = fake_outputs(monkeypatch, tmp_path)
        monkeypatch.setattr(icons, "render", render)
        icons.main()
        return rendered, outputs

    def test_writes_a_favicon_with_16_32_48_and_64_px_images_each_rendered_from_the_icon(
        self, run
    ):
        rendered, outputs = run
        assert rendered == [(ICON, 16), (ICON, 32), (ICON, 48), (ICON, 64)]
        assert outputs[0].read_bytes() == icons.pack_ico(
            [png(16), png(32), png(48), png(64)]
        )

    def test_writes_the_same_bytes_to_both_output_paths(self, run):
        _, outputs = run
        assert outputs[0].read_bytes() == outputs[1].read_bytes()

    def test_puts_the_same_bytes_into_the_recording_as_the_body_of_favicon_ico(
        self, run
    ):
        _, outputs = run
        favicon = json.loads(icons.RECORDING.read_text())["/favicon.ico"]
        assert base64.b64decode(favicon["body"]) == outputs[0].read_bytes()

    def test_leaves_the_rest_of_the_recording_as_it_was(self, run):
        after = json.loads(icons.RECORDING.read_text())
        after["/favicon.ico"]["body"] = RECORDED["/favicon.ico"]["body"]
        assert after == RECORDED

    def test_writes_the_recording_in_the_format_of_the_preview(self, run):
        text = icons.RECORDING.read_text()
        assert text == json.dumps(json.loads(text), indent=1, sort_keys=True) + "\n"


class TestMainWhenRenderingFails:
    """icons.main: one image cannot be rendered"""

    @pytest.fixture
    def run(self, monkeypatch, tmp_path):
        def render(svg, size):
            if size == 64:
                sys.exit("icons.py: rsvg-convert (librsvg) is not installed")
            return png(size)

        outputs = fake_outputs(monkeypatch, tmp_path)
        monkeypatch.setattr(icons, "render", render)
        with pytest.raises(SystemExit):
            icons.main()
        return outputs

    def test_writes_no_favicon(self, run):
        assert not [output for output in run if output.exists()]

    def test_leaves_the_recording_as_it_was(self, run):
        assert json.loads(icons.RECORDING.read_text()) == RECORDED


class TestTheFavicons:
    """The web UI's and the documentation site's favicon.ico, as committed"""

    def test_are_the_outputs_of_the_tool(self):
        assert list(icons.OUTPUTS) == FAVICONS

    def test_are_byte_identical(self):
        assert FAVICONS[0].read_bytes() == FAVICONS[1].read_bytes()

    def test_hold_16_32_48_and_64_px_images_in_that_order(self):
        assert icons.ico_sizes(FAVICONS[0].read_bytes()) == [16, 32, 48, 64]

    def test_are_at_most_8_kb(self):
        assert FAVICONS[0].stat().st_size <= 8 * 1024


class TestTheDocumentationSite:
    """mkdocs.yml, as committed"""

    @pytest.mark.parametrize("key", ["favicon", "logo"])
    def test_the_theme_names_an_icon_file_that_exists_under_docs(self, key):
        named = re.search(
            rf"^  {key}: (\S+)$", (REPO / "mkdocs.yml").read_text(), re.MULTILINE
        )
        assert named and (REPO / "docs" / named[1]).is_file()


class TestThePreviewRecording:
    """tools/docs_preview/recording.json, as committed"""

    def test_the_body_of_favicon_ico_decodes_to_the_firmware_favicon(self):
        recording = json.loads(
            (REPO / "tools" / "docs_preview" / "recording.json").read_text()
        )
        body = base64.b64decode(recording["/favicon.ico"]["body"])
        assert body == FAVICONS[0].read_bytes()
