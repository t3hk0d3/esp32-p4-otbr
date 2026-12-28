// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const HTML = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

describe('index.html', () => {
  describe('content security policy', () => {
    it('lets no frame open an address, so the sealed packet analyzer cannot leave with a key', () => {
      const policy = /<meta http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(HTML)?.[1];
      expect(policy).toBe("frame-src 'none'");
    });

    it('comes before every script', () => {
      expect(HTML.indexOf('Content-Security-Policy')).toBeLessThan(HTML.indexOf('<script'));
    });
  });
});
