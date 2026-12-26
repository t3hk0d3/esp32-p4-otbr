"""tools/pack_web.py: the web UI staged gzipped for the SPIFFS image."""

import gzip
import importlib.util
from pathlib import Path

import pytest

TOOLS = Path(__file__).resolve().parent.parent


@pytest.fixture(scope="module")
def pack_web():
    spec = importlib.util.spec_from_file_location("pack_web", TOOLS / "pack_web.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def tree(root, files):
    for name, data in files.items():
        (root / name).parent.mkdir(parents=True, exist_ok=True)
        (root / name).write_bytes(data)
    return root


@pytest.fixture
def web_tree(tmp_path):
    return tree(
        tmp_path / "web",
        {
            "index.html": b"<p>page</p>" * 20,
            "ui/a/style.css": b"body{margin:0}" * 20,
            "ui/a/app.js": b"var a=1;" * 20,
            "ui/a/sub/more.js": b"var b=2;" * 20,
        },
    )


def test_pages_styles_and_scripts_are_stored_gzipped_and_decode_to_the_source(
    pack_web, web_tree, tmp_path
):
    out = tmp_path / "out"
    pack_web.pack(web_tree, out)
    sources = [p for p in web_tree.rglob("*") if p.suffix in {".html", ".css", ".js"}]
    assert len(sources) == 4
    for src in sources:
        rel = src.relative_to(web_tree)
        assert not (out / rel).exists()
        assert (
            gzip.decompress((out / rel.parent / (rel.name + ".gz")).read_bytes())
            == src.read_bytes()
        )


def test_other_files_are_copied_as_they_are(pack_web, tmp_path):
    (tmp_path / "src").mkdir()
    (tmp_path / "src" / "slot.bin").write_bytes(b"web_0")
    pack_web.pack(tmp_path / "src", tmp_path / "out")
    assert (tmp_path / "out" / "slot.bin").read_bytes() == b"web_0"


def test_output_is_the_same_on_every_run(pack_web, web_tree, tmp_path):
    first = pack_web.pack(web_tree, tmp_path / "a")
    pack_web.pack(web_tree, tmp_path / "b")
    assert all(
        (tmp_path / "a" / n).read_bytes() == (tmp_path / "b" / n).read_bytes()
        for n in first
    )


def test_stale_files_of_an_earlier_run_are_removed(pack_web, web_tree, tmp_path):
    (tmp_path / "out").mkdir()
    (tmp_path / "out" / "gone.js.gz").write_bytes(b"old")
    pack_web.pack(web_tree, tmp_path / "out")
    assert not (tmp_path / "out" / "gone.js.gz").exists()


def test_a_name_too_long_for_spiffs_is_refused(pack_web, tmp_path):
    (tmp_path / "src").mkdir()
    (tmp_path / "src" / ("x" * 30 + ".js")).write_text("1")
    with pytest.raises(SystemExit):
        pack_web.pack(tmp_path / "src", tmp_path / "out")


class TestAddSecondTree:
    @pytest.fixture
    def packed(self, pack_web, tmp_path):
        old = tree(tmp_path / "old", {"index.html": b"<p>old</p>", "app.js": b"1"})
        new = tree(
            tmp_path / "new", {"ui/index.html": b"<p>new</p>", "ui/a/app.js": b"2"}
        )
        return tmp_path / "out", pack_web.pack(old, tmp_path / "out", [new])

    def test_the_output_holds_the_files_of_both_trees(self, packed):
        out, sizes = packed
        assert set(sizes) == {
            "index.html.gz",
            "app.js.gz",
            "ui/index.html.gz",
            "ui/a/app.js.gz",
        }
        assert all((out / name).is_file() for name in sizes)

    def test_each_added_file_keeps_its_path_relative_to_its_own_tree(self, packed):
        out, _ = packed
        assert (
            gzip.decompress((out / "ui" / "index.html.gz").read_bytes())
            == b"<p>new</p>"
        )
        assert gzip.decompress((out / "index.html.gz").read_bytes()) == b"<p>old</p>"


class TestPathInBothTrees:
    def test_it_exits_with_an_error_that_names_the_path(self, pack_web, tmp_path):
        old = tree(tmp_path / "old", {"ui/index.html": b"1"})
        new = tree(tmp_path / "new", {"ui/index.html": b"2"})
        with pytest.raises(SystemExit, match="ui/index.html.gz"):
            pack_web.pack(old, tmp_path / "out", [new])


class TestSvgFile:
    def test_it_is_stored_gzipped_and_decodes_to_the_source(self, pack_web, tmp_path):
        src = tree(tmp_path / "src", {"ui/logo.svg": b"<svg/>"})
        pack_web.pack(src, tmp_path / "out")
        assert not (tmp_path / "out" / "ui" / "logo.svg").exists()
        assert (
            gzip.decompress((tmp_path / "out" / "ui" / "logo.svg.gz").read_bytes())
            == b"<svg/>"
        )


class TestTxtFile:
    def test_it_is_stored_gzipped_and_decodes_to_the_source(self, pack_web, tmp_path):
        src = tree(tmp_path / "src", {"ui/licenses.txt": b"MIT License"})
        pack_web.pack(src, tmp_path / "out")
        assert not (tmp_path / "out" / "ui" / "licenses.txt").exists()
        assert (
            gzip.decompress((tmp_path / "out" / "ui" / "licenses.txt.gz").read_bytes())
            == b"MIT License"
        )


class TestWoff2File:
    def test_it_is_copied_unchanged(self, pack_web, tmp_path):
        src = tree(tmp_path / "src", {"ui/a/f.woff2": b"wOF2\x00\x01"})
        pack_web.pack(src, tmp_path / "out")
        assert (
            tmp_path / "out" / "ui" / "a" / "f.woff2"
        ).read_bytes() == b"wOF2\x00\x01"


class TestAddedNameTooLong:
    def test_it_exits_with_the_name_length_error(self, pack_web, tmp_path):
        old = tree(tmp_path / "old", {"a.js": b"1"})
        new = tree(tmp_path / "new", {"ui/a/" + "x" * 30 + ".js": b"1"})
        with pytest.raises(SystemExit, match="longer than SPIFFS allows"):
            pack_web.pack(old, tmp_path / "out", [new])


class TestNoAdd:
    def test_output_is_byte_identical_to_a_call_without_extra_trees(
        self, pack_web, web_tree, tmp_path
    ):
        a = pack_web.pack(web_tree, tmp_path / "a")
        b = pack_web.pack(web_tree, tmp_path / "b", ())
        assert a == b
        assert all(
            (tmp_path / "a" / n).read_bytes() == (tmp_path / "b" / n).read_bytes()
            for n in a
        )
