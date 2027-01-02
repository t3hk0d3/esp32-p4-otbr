"""p4/components/rust_core/compare/run.sh: the driver that runs an old C version and a new version on the same input. The
modules here are fakes with both versions in C."""

import re
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent.parent
SCRIPT = ROOT / "p4/components/rust_core/compare/run.sh"
CONF = 'OLD_SOURCES=("$MODULE_DIR/old.c")\nRENAMES=(answer)\nRUST=0\n'
MODULE = """
#include <stdlib.h>
#include "compare.h"
int old_answer(const unsigned char *in, size_t len);
static int answer(const unsigned char *in, size_t len) { return %(new)s; }
static size_t generate(compare_random_t *random, uint8_t *out, size_t cap)
{
    out[0] = (uint8_t)compare_random(random);
    return 1;
}
static compare_result_t run(const uint8_t *in, size_t len, uint32_t salt)
{
    if (old_answer(in, len) != answer(in, len)) {
        return COMPARE_DIFFERENT;
    }
    return %(valid)s ? COMPARE_VALID : COMPARE_MALFORMED;
}
const compare_module_t compare_module = {.name = "fake", .generate = generate, .run = run};
"""

pytestmark = pytest.mark.skipif(shutil.which("clang") is None, reason="needs clang")


@pytest.fixture
def compare(tmp_path):
    def run(old="in[0] * 2", new="in[0] * 2", valid="1"):
        module = tmp_path / "fake"
        module.mkdir()
        (module / "module.conf").write_text(CONF)
        (module / "old.c").write_text(
            f"int answer(const unsigned char *in, unsigned long len) {{ return {old}; }}"
        )
        (module / "module.c").write_text(MODULE % {"new": new, "valid": valid})
        return subprocess.run(
            [SCRIPT, module, "4000"], capture_output=True, text=True, check=False
        )

    return run


class TestDriver:
    """compare/run.sh"""

    def test_on_equal_results_prints_the_valid_and_malformed_numbers(self, compare):
        result = compare(valid="in[0] < 192")
        assert result.returncode == 0, result.stdout + result.stderr
        numbers = re.findall(r"(\d+) valid, (\d+) malformed", result.stdout)
        assert len(numbers) == 4
        assert sum(int(a) + int(b) for a, b in numbers) == 4000
        assert all(int(a) > int(b) > 0 for a, b in numbers)

    def test_on_a_difference_prints_the_seed_and_the_input(self, compare):
        result = compare(new="in[0] == 0x5a ? 0 : in[0] * 2")
        assert result.returncode != 0
        assert re.search(r"seed \d+", result.stdout)
        assert re.search(r"^input: 5a$", result.stdout, re.MULTILINE)

    def test_on_less_than_half_valid_inputs_fails(self, compare):
        result = compare(valid="in[0] < 64")
        assert result.returncode != 0
        assert "less than half" in result.stdout

    @pytest.mark.parametrize("fault", ["in[len] * 2", "0x7fffffff + in[0] + 1"])
    def test_on_a_sanitizer_report_in_the_old_version_fails(self, compare, fault):
        result = compare(old=fault, new=fault.replace("in[len]", "in[0]"))
        assert result.returncode != 0
        assert "anitizer" in result.stdout + result.stderr or "runtime error" in (
            result.stdout + result.stderr
        )


def test_on_an_unknown_module_fails_and_names_it():
    result = subprocess.run(
        [SCRIPT, "no_such_module"], capture_output=True, text=True, check=False
    )
    assert result.returncode != 0
    assert "no_such_module" in result.stderr
