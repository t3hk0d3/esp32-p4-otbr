"""tools/ip6_vectors.py: the netcfg host tests' address header is the one ip6_vectors.json gives."""

import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
SCRIPT = ROOT / "tools" / "ip6_vectors.py"
TEST_HOST = ROOT / "p4" / "components" / "netcfg" / "test_host"
VECTORS = TEST_HOST / "ip6_vectors.json"
HEADER = TEST_HOST / "main" / "ip6_vectors.h"


def run(vectors, out):
    return subprocess.run(
        [sys.executable, str(SCRIPT), str(vectors), str(out)],
        capture_output=True,
        text=True,
        check=False,
    )


class TestCheckedInHeader:
    def test_it_is_what_the_tool_writes(self, tmp_path):
        out = tmp_path / "ip6_vectors.h"
        result = run(VECTORS, out)
        assert result.returncode == 0, result.stderr
        assert out.read_text() == HEADER.read_text(), "run make ip6-vectors"


class TestWrongAcceptedVector:
    def test_it_fails_and_writes_nothing(self, tmp_path):
        vectors = json.loads(VECTORS.read_text())
        vectors["parse"][0]["canonical"] = "fd00:20:0::5"
        source = tmp_path / "ip6_vectors.json"
        source.write_text(json.dumps(vectors))
        out = tmp_path / "ip6_vectors.h"
        assert run(source, out).returncode != 0
        assert not out.exists()
