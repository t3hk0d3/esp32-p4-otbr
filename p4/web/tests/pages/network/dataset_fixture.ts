const hex = (bytes: number[]) => bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
const tlv = (type: number, bytes: number[]) => hex([type, bytes.length, ...bytes]);
const fill = (n: number, v: number) => Array.from({ length: n }, () => v);

/** A complete active dataset of the network "Other" on channel 20, PAN 0xbeef. */
export const OTHER_DATASET = [
  tlv(14, [0, 0, 0, 0, 0, 1, 0, 0]),
  tlv(0, [0, 0, 20]),
  tlv(53, [0, 4, 0x00, 0x1f, 0xff, 0xe0]),
  tlv(2, [0xde, 0xad, 0x00, 0xbe, 0xef, 0x00, 0xca, 0xfe]),
  tlv(7, [0xfd, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77]),
  tlv(5, fill(16, 0xaa)),
  tlv(3, [...new TextEncoder().encode('Other')]),
  tlv(1, [0xbe, 0xef]),
  tlv(4, fill(16, 0xcc)),
  tlv(12, [0x02, 0xa0, 0xf7]),
].join('');
