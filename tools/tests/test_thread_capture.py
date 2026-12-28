"""tools/thread_capture.py: the generated Thread captures the web UI's packet capture tests decode."""

import json
import struct
import subprocess
import sys

from repo_paths import REPO

SCRIPT = REPO / "tools" / "thread_capture.py"
CAPTURES = REPO / "p4" / "web" / "tests" / "captures"
FILES = ["thread.pcap", "crash.pcap"]
KINDS = {
    "mle-advertisement",
    "mle-data-response",
    "mle-child-id-response",
    "mle-other-key",
    "ping",
    "ping-reply",
    "ping-split",
    "ping-other-key",
    "ping-unknown-sender",
    "data-2015",
    "coap",
    "coap-management",
    "dns",
    "srp",
    "udp-unknown",
    "poll",
    "ack",
    "enhanced-ack",
    "enhanced-ack-secured",
    "beacon",
    "beacon-request",
}


def run(out_dir):
    return subprocess.run(
        [sys.executable, str(SCRIPT), str(out_dir)],
        capture_output=True,
        text=True,
        check=False,
    )


def records(path):
    """The frames of a pcap file, each with its TAP header, and the file's link type."""
    data = path.read_bytes()
    link_type = struct.unpack_from("<I", data, 20)[0]
    frames = []
    at = 24
    while at < len(data):
        length = struct.unpack_from("<I", data, at + 8)[0]
        frames.append(data[at + 16 : at + 16 + length])
        at += 16 + length
    return link_type, frames


class TestMainDefaultRun:
    """thread_capture.main: default run"""

    def test_writes_the_capture_with_every_kind(self, tmp_path):
        result = run(tmp_path)
        assert result.returncode == 0, result.stderr
        thread = json.loads((tmp_path / "captures.json").read_text())["thread"]
        assert {f["kind"] for f in thread["frames"]} == KINDS
        kinds = [f["kind"] for f in thread["frames"]]
        assert kinds.count("mle-child-id-response") == 2
        assert kinds.count("ping-split") == 5
        assert thread["channel"] == 26

    def test_lists_each_frame_of_both_files(self, tmp_path):
        run(tmp_path)
        captures = json.loads((tmp_path / "captures.json").read_text())
        for name in ("thread", "crash"):
            link_type, frames = records(tmp_path / captures[name]["file"])
            assert link_type == 283
            assert len(frames) == len(captures[name]["frames"])

    def test_the_second_half_has_every_device_and_no_announcement(self, tmp_path):
        run(tmp_path)
        thread = json.loads((tmp_path / "captures.json").read_text())["thread"]
        _, frames = records(tmp_path / "thread.pcap")
        second = range(thread["split"] - 1, len(frames))
        assert not [i for i in second if thread["frames"][i]["kind"].startswith("mle")]
        pings = [frames[i] for i in second if thread["frames"][i]["kind"] == "ping"]
        senders = {
            struct.unpack_from("<H", f, struct.unpack_from("<H", f, 2)[0] + 7)[0]
            for f in pings
        }
        assert senders == {0x0400, 0x0401, 0x0800}

    def test_the_crash_capture_is_a_ping_thirteen_pieces_and_a_ping(self, tmp_path):
        run(tmp_path)
        crash = json.loads((tmp_path / "captures.json").read_text())["crash"]
        assert [f["kind"] for f in crash["frames"]] == [
            "ping",
            *["nested-options"] * 13,
            "ping",
        ]


class TestMainSameRunTwice:
    """thread_capture.main: same run twice"""

    def test_writes_the_same_bytes(self, tmp_path):
        run(tmp_path)
        first = {
            name: (tmp_path / name).read_bytes() for name in [*FILES, "captures.json"]
        }
        run(tmp_path)
        assert first == {name: (tmp_path / name).read_bytes() for name in first}


class TestMainCommittedFiles:
    """thread_capture.main: committed files"""

    def test_they_are_what_the_script_writes(self, tmp_path):
        run(tmp_path)
        for name in FILES:
            assert (tmp_path / name).read_bytes() == (CAPTURES / name).read_bytes(), (
                "run make captures"
            )
        written = json.loads((tmp_path / "captures.json").read_text())
        committed = json.loads((CAPTURES / "captures.json").read_text())
        assert written == {name: committed[name] for name in ("thread", "crash")}


class TestMainOutDirMissing:
    """thread_capture.main: OUT_DIR missing"""

    def test_exits_2_and_names_it(self, tmp_path):
        result = run(tmp_path / "nowhere")
        assert result.returncode == 2
        assert "nowhere" in result.stderr
