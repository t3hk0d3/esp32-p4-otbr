import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('main', () => {
  describe('on import without an #app element', () => {
    it('exports the shared theme', async () => {
      const { theme } = await import('../src/main');
      expect(['system', 'light', 'dark']).toContain(theme.choice.value);
      expect(typeof theme.cycle).toBe('function');
    });

    it('starts no polling and renders nothing', async () => {
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);
      await import('../src/main');
      expect(fetchMock).not.toHaveBeenCalled();
      expect(document.body.textContent).toBe('');
    });
  });
});
