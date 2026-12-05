import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AboutPage } from '../../../src/pages/about/about_page';
import { status } from '../../../src/state/board';
import { STATUS } from '../overview/fixtures';

let fetchMock: ReturnType<typeof vi.fn>;
let licences: Response | 'down';
const json = (b: unknown, code = 200) => new Response(JSON.stringify(b), { status: code });
const paths = () => fetchMock.mock.calls.map((c) => String(c[0]));

async function settle(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  status.value = { ...STATUS, app: { version: '1.0', slot: 0 } };
  licences = new Response('MIT License\nCopyright (c) 2015-present Jason Miller', { status: 200 });
  fetchMock = vi.fn(async (path: string) => {
    if (path === '/get_properties') return json({ result: { 'App:ProjectName': 'esp_ot_br' } });
    if (path === '/device/names') return json({ hostname_live: 'kitchen' });
    if (path === '/ui/licenses.txt') {
      if (licences === 'down') throw new Error('down');
      return licences;
    }
    return json({ error: 'not_found' }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  act(() => cleanup());
  status.value = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('AboutPage', () => {
  describe('On load', () => {
    it('GETs /get_properties and /device/names once; no polling of its own', async () => {
      render(<AboutPage />);
      await settle();
      await settle(60000);
      expect(paths()).toEqual(['/get_properties', '/device/names']);
      expect(screen.getByText('esp_ot_br')).toBeTruthy();
      expect(screen.getByText('kitchen.local')).toBeTruthy();
      expect(screen.getByText('1.0')).toBeTruthy();
    });

    it('shows dashes when the properties fail', async () => {
      fetchMock.mockImplementation(async (path: string) =>
        path === '/get_properties'
          ? json({ error: 'busy' }, 503)
          : json({ hostname_live: 'kitchen' }),
      );
      render(<AboutPage />);
      await settle();
      expect(screen.getByRole('region', { name: 'OpenThread' }).textContent).toContain('-');
      expect(screen.getByText('1.0')).toBeTruthy();
    });
  });

  describe('On render', () => {
    it('lists the resources opening in a new tab', async () => {
      render(<AboutPage />);
      await settle();
      const links = screen.getAllByRole('link');
      expect(links.map((a) => a.getAttribute('href'))).toContain(
        'https://github.com/t3hk0d3/esp32-p4-otbr',
      );
      for (const a of links) {
        expect(a.getAttribute('target')).toBe('_blank');
        expect(a.getAttribute('rel')).toBe('noopener');
      }
      expect(links).toHaveLength(6);
    });

    it('lists Preact, @preact/signals, preact-iso (MIT) and IBM Plex Sans (SIL OFL 1.1)', async () => {
      render(<AboutPage />);
      await settle();
      const t = screen.getByRole('region', { name: 'Licences' }).textContent ?? '';
      for (const w of [
        'Preact',
        '@preact/signals',
        'preact-iso',
        'IBM Plex Sans',
        'MIT',
        'SIL OFL 1.1',
      ])
        expect(t).toContain(w);
    });
  });

  describe('On Show licence texts', () => {
    it('fetches /ui/licenses.txt once and shows it', async () => {
      render(<AboutPage />);
      await settle();
      expect(paths()).not.toContain('/ui/licenses.txt');
      fireEvent.click(screen.getByRole('button', { name: 'Show licence texts' }));
      await settle();
      expect(screen.getByTestId('licence-texts').textContent).toContain('Jason Miller');
      expect(paths().filter((p) => p === '/ui/licenses.txt')).toHaveLength(1);
      expect(screen.queryByRole('button', { name: 'Show licence texts' })).toBeNull();
    });

    it('a failure shows errorMessage', async () => {
      licences = new Response('', { status: 404 });
      render(<AboutPage />);
      await settle();
      fireEvent.click(screen.getByRole('button', { name: 'Show licence texts' }));
      await settle();
      expect(screen.getByText('Request failed (HTTP 404): http_404')).toBeTruthy();
    });
  });
});

describe('public/licenses.txt', () => {
  it('holds every licence text the page names', () => {
    const t = readFileSync(join(__dirname, '../../../public/licenses.txt'), 'utf8');
    for (const w of [
      'Jason Miller',
      'Preact Team',
      'The Preact Authors',
      'SIL OPEN FONT LICENSE Version 1.1',
      'IBM Corp',
    ])
      expect(t).toContain(w);
  });
});
