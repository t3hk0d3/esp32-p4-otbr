import { describe, expect, it } from 'vitest';
import { byteLength } from '../../src/lib/utf8';

describe('utf8', () => {
  describe('byteLength', () => {
    it.each([
      ['', 0],
      ['abc', 3],
      ['ä', 2],
      ['€', 3],
      ['😀', 4],
    ])('of %j is %i', (text, bytes) => {
      expect(byteLength(text)).toBe(bytes);
    });
  });
});
