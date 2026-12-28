"""tools/zigbee_capture.py: the generated Zigbee capture the web UI's packet capture tests decode."""

import json
import struct
import subprocess
import sys

from repo_paths import REPO

SCRIPT = REPO / "tools" / "zigbee_capture.py"
CAPTURES = REPO / "p4" / "web" / "tests" / "captures"
KINDS = {
    "transport-key",
    "on-off",
    "report",
    "aps-secured",
    "link-status",
    "ack",
    "beacon",
    "beacon-request",
    "on-off-other-key",
    "relayed-report",
}


def run(out_dir):
    return subprocess.run(
        [sys.executable, str(SCRIPT), str(out_dir)],
        capture_output=True,
        text=True,
        check=False,
    )


def frame_count(path):
    data = path.read_bytes()
    count = 0
    at = 24
    while at < len(data):
        at += 16 + struct.unpack_from("<I", data, at + 8)[0]
        count += 1
    return count


class TestMainDefaultRun:
    """zigbee_capture.main: default run"""

    def test_writes_the_capture_with_every_kind(self, tmp_path):
        result = run(tmp_path)
        assert result.returncode == 0, result.stderr
        zigbee = json.loads((tmp_path / "captures.json").read_text())["zigbee"]
        assert {f["kind"] for f in zigbee["frames"]} == KINDS
        assert zigbee["channel"] == 20

    def test_lists_each_frame(self, tmp_path):
        run(tmp_path)
        zigbee = json.loads((tmp_path / "captures.json").read_text())["zigbee"]
        assert frame_count(tmp_path / "zigbee.pcap") == len(zigbee["frames"])

    def test_the_keys_travel_only_in_the_first_half_and_only_the_network_key_is_given(
        self, tmp_path
    ):
        run(tmp_path)
        zigbee = json.loads((tmp_path / "captures.json").read_text())["zigbee"]
        assert zigbee["keys"] == ["0f1e2d3c4b5a69788796a5b4c3d2e1f0"]
        handed_over = [
            i for i, f in enumerate(zigbee["frames"], 1) if f["kind"] == "transport-key"
        ]
        assert len(handed_over) == 2
        assert max(handed_over) < zigbee["split"]

    def test_keeps_the_other_captures_in_the_list(self, tmp_path):
        (tmp_path / "captures.json").write_text(
            json.dumps({"thread": {"file": "thread.pcap"}})
        )
        run(tmp_path)
        assert set(json.loads((tmp_path / "captures.json").read_text())) == {
            "thread",
            "zigbee",
        }


class TestMainSameRunTwice:
    """zigbee_capture.main: same run twice"""

    def test_writes_the_same_bytes(self, tmp_path):
        run(tmp_path)
        first = {
            name: (tmp_path / name).read_bytes()
            for name in ("zigbee.pcap", "captures.json")
        }
        run(tmp_path)
        assert first == {name: (tmp_path / name).read_bytes() for name in first}


class TestMainCommittedFiles:
    """zigbee_capture.main: committed files"""

    def test_they_are_what_the_script_writes(self, tmp_path):
        run(tmp_path)
        assert (tmp_path / "zigbee.pcap").read_bytes() == (
            CAPTURES / "zigbee.pcap"
        ).read_bytes(), "run make captures"
        written = json.loads((tmp_path / "captures.json").read_text())
        committed = json.loads((CAPTURES / "captures.json").read_text())
        assert written == {"zigbee": committed["zigbee"]}


class TestMainOutDirMissing:
    """zigbee_capture.main: OUT_DIR missing"""

    def test_exits_2_and_names_it(self, tmp_path):
        result = run(tmp_path / "nowhere")
        assert result.returncode == 2
        assert "nowhere" in result.stderr
