import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  loadNetwork,
  networkState,
  resetNetwork,
  resetSecrets,
} from '../../../src/pages/network/network_state';
import { status } from '../../../src/state/board';
import { ADDRESSES, gui, json, PROPS, STATUS } from './fixtures';

let routes: Record<string, () => Response | Promise<Response>>;
let fetchMock: ReturnType<typeof vi.fn>;
const paths = () => fetchMock.mock.calls.map((c) => String(c[0]));

beforeEach(() => {
  resetNetwork();
  status.value = STATUS;
  routes = {
    '/get_properties': () => json(gui(PROPS)),
    '/ipaddr': () => json(gui(ADDRESSES)),
    '/device/names': () =>
      json({ hostname_live: 'esp-otbr-d2cafc', ha_name_effective: 'Kitchen BR' }),
  };
  fetchMock = vi.fn(async (path: string) => {
    const route = routes[path];
    return route ? route() : json({ error: 'not_found' }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const { props, addresses, names, stale, pskcShown } = networkState;

describe('network_state', () => {
  describe('loadNetwork', () => {
    describe('On BR_RUNNING', () => {
      it('reads /get_properties, then /ipaddr, then /device/names', async () => {
        expect(await loadNetwork()).toBe(true);
        expect(paths()).toEqual(['/get_properties', '/ipaddr', '/device/names']);
        expect(props.value?.['Network:Name']).toBe('MyHome');
        expect(addresses.value).toEqual(ADDRESSES);
        expect(names.value?.ha_name_effective).toBe('Kitchen BR');
        expect(stale.value).toBe('');
      });
    });

    describe('On a gate', () => {
      it('sends nothing and clears what it had', async () => {
        await loadNetwork();
        fetchMock.mockClear();
        status.value = { ...STATUS, mode: 'SNIFFER' };
        expect(await loadNetwork()).toBe(true);
        expect(paths()).toEqual([]);
        expect(props.value).toBeNull();
        expect(addresses.value).toBeNull();
      });
    });

    describe('On a failed properties read', () => {
      it('keeps the last values, sets stale and asks no addresses', async () => {
        await loadNetwork();
        fetchMock.mockClear();
        routes['/get_properties'] = () =>
          json({ error: 13, result: 'failed', message: 'radio not available' }, 503);
        expect(await loadNetwork()).toBe(false);
        expect(props.value?.['Network:Name']).toBe('MyHome');
        expect(stale.value).toBe(
          'The Thread network could not be read: The Thread network is not running (radio not available).',
        );
        expect(paths()).toEqual(['/get_properties']);
      });
    });

    describe('On a failed address read', () => {
      it('empties the table', async () => {
        await loadNetwork();
        routes['/ipaddr'] = () => json({ error: 1, result: null, message: 'x' });
        await loadNetwork();
        expect(addresses.value).toEqual([]);
      });
    });

    describe('On a failed names read', () => {
      it('keeps the names it had', async () => {
        await loadNetwork();
        routes['/device/names'] = () => json({ error: 'internal' }, 500);
        await loadNetwork();
        expect(names.value?.ha_name_effective).toBe('Kitchen BR');
      });
    });

    describe('On the mode leaving BR_RUNNING while the properties are read', () => {
      it('drops the answer and asks no addresses', async () => {
        let release: (r: Response) => void = () => {};
        routes['/get_properties'] = () => new Promise<Response>((resolve) => (release = resolve));
        const p = loadNetwork();
        status.value = { ...STATUS, mode: 'SNIFFER' };
        release(json(gui(PROPS)));
        await p;
        expect(props.value).toBeNull();
        expect(paths()).toEqual(['/get_properties']);
      });
    });
  });

  describe('resetSecrets', () => {
    it('hides the PSKc and drops it from what is kept', async () => {
      await loadNetwork();
      pskcShown.value = true;
      resetSecrets();
      expect(pskcShown.value).toBe(false);
      expect(props.value?.['OpenThread:PSKc']).toBeUndefined();
      expect(props.value?.['Network:Name']).toBe('MyHome');
    });
  });
});
