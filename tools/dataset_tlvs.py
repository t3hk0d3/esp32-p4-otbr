"""Thread dataset TLVs: OpenThread can return the TLVs of a dataset in another order than it was given them."""


def _tlvs(dataset: bytes) -> list[bytes]:
    """Each TLV (type, length, value) of `dataset`. A dataset's lengths are one byte."""
    tlvs = []
    at = 0
    while at < len(dataset):
        end = at + 2 + (dataset[at + 1] if at + 1 < len(dataset) else 0)
        if at + 1 >= len(dataset) or end > len(dataset):
            raise ValueError(f"dataset TLV at byte {at} is cut off")
        tlvs.append(dataset[at:end])
        at = end
    return tlvs


def same_tlvs(first: bytes, second: bytes) -> bool:
    """True when both datasets hold the same TLVs, in any order."""
    return sorted(_tlvs(first)) == sorted(_tlvs(second))
