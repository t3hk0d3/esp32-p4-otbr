"""tools/icons.py: the project icon and the favicons made from it."""

import xml.etree.ElementTree as ET
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
ICON = REPO / "docs" / "images" / "icon.svg"
SVG_NS = "{http://www.w3.org/2000/svg}"
# board, Thread field, Zigbee field, trace, node, wave
PALETTE = {"#0e3b43", "#1f78c8", "#d63c46", "#d39a52", "#e9e4d4", "#ffffff"}


class TestTheIconSource:
    """docs/images/icon.svg, as committed"""

    def test_parses_as_xml_with_a_64_unit_view_box(self):
        assert ET.parse(ICON).getroot().get("viewBox") == "0 0 64 64"

    def test_has_no_style_script_image_or_external_reference(self):
        elements = list(ET.parse(ICON).getroot().iter())
        assert not {el.tag.removeprefix(SVG_NS) for el in elements} & {"style", "script", "image"}
        attributes = [(name, value) for el in elements for name, value in el.attrib.items()]
        assert not [name for name, _ in attributes if name.endswith("href")]
        assert all(value.startswith("url(#") for _, value in attributes if "url(" in value)

    def test_uses_only_the_colours_of_the_palette(self):
        paints = {el.get(name) for el in ET.parse(ICON).getroot().iter() for name in ("fill", "stroke")}
        colours = {paint for paint in paints if paint and paint != "none" and not paint.startswith("url(")}
        assert colours and colours <= PALETTE
