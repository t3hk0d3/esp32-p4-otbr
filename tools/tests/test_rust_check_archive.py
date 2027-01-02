"""p4/components/rust_core/tools/check_archive.sh: what the built P4 library must not contain."""

import subprocess
from pathlib import Path

import pytest
from rust_objects import SOFT, archive, compile_object, needs_riscv

ROOT = Path(__file__).resolve().parent.parent.parent
SCRIPT = ROOT / "p4/components/rust_core/tools/check_archive.sh"
HEADER = """#pragma once
#include <no_such_file.h>
// not_declared() is only mentioned here
/* nor is also_not_declared() declared */
typedef struct {
    int a; /**< the first */
} foo_t;
int after_a_doc_comment(foo_t *foo);
/** Another comment. */
bool good_filter(const uint8_t *in);
"""

pytestmark = needs_riscv


@pytest.fixture
def check(tmp_path):
    header = tmp_path / "good.h"
    header.write_text(HEADER)

    def run(source, abi=None):
        good = compile_object(
            tmp_path / "good.o", "void abort(void); void good_filter(void) { abort(); }"
        )
        other = compile_object(tmp_path / "other.o", source, *([abi] if abi else []))
        lib = archive(tmp_path / "lib.a", good, other)
        return subprocess.run(
            [SCRIPT, lib, header], capture_output=True, text=True, check=False
        )

    return run


class TestCheckArchive:
    """check_archive.sh"""

    def test_on_a_clean_library_succeeds_and_prints_the_imports(self, check):
        result = check("static int a; int *__unused_one(void) { return &a; }")
        assert result.returncode == 0, result.stderr
        assert "abort" in result.stdout

    @pytest.mark.parametrize(
        "name",
        [
            "_RNvNtCs1234_4core9panicking5panic",
            "_ZN4core9panicking9panic_fmt17h0123456789abcdefE",
            "_RNvCs1234_7___rustc17rust_begin_unwind",
        ],
    )
    @pytest.mark.parametrize("use", ["void {}(void) {{}}", "void {}(void);"])
    def test_on_a_panic_function_fails_and_names_it(self, check, name, use):
        source = use.format(name) + f"void (*_keep)(void) = {name};"
        result = check(source)
        assert result.returncode != 0
        assert name in result.stderr

    @pytest.mark.parametrize("name", ["malloc", "heap_caps_malloc"])
    def test_on_an_allocator_import_fails_and_names_it(self, check, name):
        result = check(f"void {name}(void); void _f(void) {{ {name}(); }}")
        assert result.returncode != 0
        assert name in result.stderr

    def test_on_an_export_declared_behind_a_doc_comment_succeeds(self, check):
        result = check("void after_a_doc_comment(void) {}")
        assert result.returncode == 0, result.stderr

    @pytest.mark.parametrize("name", ["not_declared", "also_not_declared", "good"])
    def test_on_an_undeclared_export_fails_and_names_it(self, check, name):
        result = check(f"void {name}(void) {{}}")
        assert result.returncode != 0
        assert name in result.stderr

    def test_on_a_constant_with_a_name_c_cannot_write_succeeds(self, check):
        result = check('const int __a __asm__("anon.0f.1.llvm.2") = 1;')
        assert result.returncode == 0, result.stderr

    def test_on_weak_memory_functions_succeeds(self, check):
        result = check("__attribute__((weak)) void memcpy(void) {}")
        assert result.returncode == 0, result.stderr

    @pytest.mark.parametrize("name", ["memcpy", "memmove", "memset", "memcmp"])
    def test_on_a_strong_memory_function_fails_and_names_it(self, check, name):
        result = check(f"void {name}(void) {{}}")
        assert result.returncode != 0
        assert name in result.stderr

    def test_on_a_soft_float_member_fails_and_names_it(self, check):
        result = check("int __a;", SOFT)
        assert result.returncode != 0
        assert "other.o" in result.stderr

    @pytest.mark.parametrize("content", [None, "no library"])
    def test_on_no_library_fails_with_a_message(self, tmp_path, content):
        lib = tmp_path / "lib.a"
        if content:
            lib.write_text(content)
        result = subprocess.run(
            [SCRIPT, lib], capture_output=True, text=True, check=False
        )
        assert result.returncode != 0
        assert "lib.a" in result.stderr
