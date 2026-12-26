/** The size of a text as the board counts it: UTF-8 bytes, not characters. */
export function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}
