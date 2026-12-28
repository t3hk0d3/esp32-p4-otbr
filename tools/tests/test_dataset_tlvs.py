"""tools/dataset_tlvs.py: Thread datasets compared by their TLVs, in any order (Home Assistant compatibility check)."""

import sys

import pytest
from repo_paths import REPO

sys.path.insert(0, str(REPO / "tools"))

from dataset_tlvs import same_tlvs

CHANNEL = bytes.fromhex("000300000f")
PAN_ID = bytes.fromhex("01021234")
NAME = bytes.fromhex("030474657374")
DATASET = CHANNEL + PAN_ID + NAME


def test_the_same_tlvs_in_another_order_are_the_same():
    assert same_tlvs(DATASET, NAME + CHANNEL + PAN_ID)


@pytest.mark.parametrize(
    "other",
    [
        CHANNEL + PAN_ID,
        DATASET + bytes.fromhex("040100"),
        DATASET + PAN_ID,
        CHANNEL + bytes.fromhex("01021235") + NAME,
        b"",
    ],
    ids=["missing", "extra", "twice", "changed", "empty"],
)
def test_a_missing_extra_or_changed_tlv_differs(other):
    assert not same_tlvs(DATASET, other)
    assert not same_tlvs(other, DATASET)


@pytest.mark.parametrize(
    "broken", [DATASET + b"\x05", DATASET[:-1]], ids=["no length", "short value"]
)
def test_a_cut_off_dataset_is_an_error(broken):
    with pytest.raises(ValueError, match="cut off"):
        same_tlvs(broken, DATASET)
