"""Paths and markers shared by the tests of tools/."""

import shutil
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]

needs_node = pytest.mark.skipif(
    shutil.which("node") is None, reason="node is not installed"
)
