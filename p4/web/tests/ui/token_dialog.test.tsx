import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { useState } from 'preact/hooks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeviceNetwork, Role } from '../../src/api/types';
import type { TokenPurpose } from '../../src/lib/pairing';
import { network, status } from '../../src/state/board';
import { locked } from '../../src/state/lock';
import { TokenDialog } from '../../src/ui/token_dialog';
import { NAMES, NETWORK, STATUS } from '../pages/overview/fixtures';
import { CREATED, json, SECRET, token } from '../pages/security/fixtures';
import { stubDialog } from './dialog_stub';

let routes: Record<string, (init?: RequestInit) => Response | Promise<Response>>;
let fetchMock: ReturnType<typeof vi.fn>;
let onClose: ReturnType<typeof vi.fn<() => void>>;

const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
const bodies = () =>
  fetchMock.mock.calls
    .filter(([, init]) => init?.method === 'POST')
    .map(([, init]) => JSON.parse(String(init.body)));

/** A page with a button that opens the dialog. */
function Host({ purpose }: { purpose?: TokenPurpose }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      <TokenDialog
        open={open}
        purpose={purpose}
        onClose={() => {
          onClose();
          setOpen(false);
        }}
      />
    </>
  );
}

async function open(purpose?: TokenPurpose) {
  const view = render(<Host purpose={purpose} />);
  screen.getByRole('button', { name: 'Open' }).focus();
  fireEvent.click(screen.getByRole('button', { name: 'Open' }));
  await settle();
  return view;
}
const dialog = () => within(screen.getByRole('dialog'));
const radio = (name: RegExp) => dialog().getByRole('radio', { name }) as HTMLInputElement;
const name = () => dialog().getByLabelText('Name') as HTMLInputElement;
const create = async () => {
  fireEvent.click(dialog().getByRole('button', { name: 'Create token' }));
  await settle();
};
const THREAD = /^Home Assistant, Thread/;
const ZHA = /^Home Assistant, Zigbee/;

beforeEach(() => {
  stubDialog();
  onClose = vi.fn<() => void>();
  status.value = STATUS;
  network.value = NETWORK;
  routes = {
    'GET /device/auth': () =>
      json({ enabled: false, clock_set: true, tokens: [token()], sessions: 0 }),
    'GET /device/names': () => json(NAMES),
    'POST /device/auth/tokens': (init) =>
      json({ id: '9e8d7c6b', created: 1, token: SECRET, ...JSON.parse(String(init?.body)) }, 201),
  };
  fetchMock = vi.fn(async (path: string, init?: RequestInit) => {
    const route = routes[`${init?.method ?? 'GET'} ${path}`];
    return route ? route(init) : json({ error: 'not_found' }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  act(() => cleanup());
  status.value = null;
  network.value = null;
  locked.value = false;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('TokenDialog', () => {
  describe('On New token', () => {
    it('offers the four purposes, the first one chosen', async () => {
      await open();
      expect(screen.getByRole('dialog', { name: 'New token' })).toBeTruthy();
      expect(dialog().getAllByRole('radio')).toHaveLength(4);
      expect(radio(THREAD).checked).toBe(true);
      expect(document.activeElement).toBe(radio(THREAD));
    });

    it('the name follows the purpose until the user edits it', async () => {
      await open();
      expect(name().value).toBe('Home Assistant');
      fireEvent.click(radio(/^Monitoring/));
      expect(name().value).toBe('Monitoring');
      fireEvent.input(name(), { target: { value: 'Grafana' } });
      fireEvent.click(radio(/^Script/));
      expect(name().value).toBe('Grafana');
    });
  });

  describe('On a purpose given by the page', () => {
    it.each([
      ['thread', THREAD, 'Home Assistant'],
      ['zha', ZHA, 'ZHA'],
    ] as const)('%s opens with it chosen', async (purpose, label, suggested) => {
      await open(purpose);
      expect(radio(label).checked).toBe(true);
      expect(name().value).toBe(suggested);
    });
  });

  describe('On no address for a Home Assistant purpose', () => {
    it('no network carries it: neither can be chosen, and the notes say why', async () => {
      network.value = {
        mode: 'split',
        interfaces: [
          { name: 'a', vlan: 1, ipv4: '10.0.0.1', roles: ['admin'] },
          { name: 'b', vlan: 2, ipv4: '10.0.0.2', roles: ['thread-backbone'] },
        ],
      };
      await open('thread');
      expect(radio(THREAD).disabled).toBe(true);
      expect(radio(THREAD).checked).toBe(false);
      expect(radio(ZHA).disabled).toBe(true);
      expect(dialog().getByText(/No network carries Thread management/)).toBeTruthy();
      expect(dialog().getByText(/No network carries Zigbee/)).toBeTruthy();
      await create();
      expect(bodies()).toEqual([]);
      expect(dialog().getByText('Choose what the token is for.')).toBeTruthy();
    });

    it('no IPv4 address yet: the host name stands in', async () => {
      network.value = { interfaces: [{ name: 'eth', vlan: 0, ipv4: '' }] };
      await open('thread');
      expect(radio(THREAD).disabled).toBe(false);
      await create();
      expect(dialog().getByText(`http://ha:${SECRET}@esp-otbr-d2cafc.local`)).toBeTruthy();
    });

    it('neither an address nor a name: says that there is none yet', async () => {
      network.value = null;
      routes['GET /device/names'] = () => json({}, 500);
      await open('thread');
      expect(radio(THREAD).disabled).toBe(true);
      expect(dialog().getByText('No address to give yet.')).toBeTruthy();
    });
  });

  describe('On an address that goes away while the dialog is open (the board restarts its network)', () => {
    const without = { interfaces: [{ name: 'eth', vlan: 0, ipv4: '' }] };

    it('keeps the address it had', async () => {
      routes['GET /device/names'] = () => json({}, 500);
      await open('thread');
      act(() => {
        network.value = without;
      });
      expect(radio(THREAD).checked).toBe(true);
      await create();
      expect(dialog().getByText(`http://ha:${SECRET}@192.168.1.117`)).toBeTruthy();
    });

    it('takes a new address instead', async () => {
      await open('thread');
      act(() => {
        network.value = { interfaces: [{ name: 'eth', vlan: 0, ipv4: '192.168.1.118' }] };
      });
      await create();
      expect(dialog().getByText(`http://ha:${SECRET}@192.168.1.118`)).toBeTruthy();
    });

    it('does not keep it when no network carries the role any more', async () => {
      await open('thread');
      act(() => {
        network.value = {
          mode: 'split',
          interfaces: [
            { name: 'a', vlan: 1, ipv4: '10.0.0.1', roles: ['admin'] },
            { name: 'b', vlan: 2, ipv4: '10.0.0.2', roles: ['thread-backbone'] },
          ],
        };
      });
      expect(radio(THREAD).disabled).toBe(true);
    });

    describe('when the role has moved to a network without an address', () => {
      const net = (carrier: 2 | 3): DeviceNetwork => {
        const roles = (vlan: 2 | 3): Role[] => (vlan === carrier ? ['thread-mgmt', 'zigbee'] : []);
        return {
          mode: 'split',
          interfaces: [
            { name: 'a', vlan: 1, ipv4: '10.0.0.1', roles: ['admin'] },
            { name: 'b', vlan: 2, ipv4: '10.0.0.2', roles: roles(2) },
            { name: 'c', vlan: 3, ipv4: '', roles: roles(3) },
          ],
        };
      };
      beforeEach(() => {
        routes['GET /device/names'] = () => json({}, 500);
        network.value = net(2);
      });
      const move = () =>
        act(() => {
          network.value = net(3);
        });

      it.each([
        ['thread', THREAD],
        ['zha', ZHA],
      ] as const)(
        '%s: does not keep the old one, and says that there is none',
        async (purpose, label) => {
          await open(purpose);
          expect(radio(label).checked).toBe(true);
          move();
          expect(radio(label).disabled).toBe(true);
          expect(dialog().getAllByText('No address to give yet.')).toHaveLength(2);
          await create();
          expect(bodies()).toEqual([]);
        },
      );

      it('a token that is on screen already stays', async () => {
        await open('thread');
        await create();
        move();
        expect(dialog().getByText(`http://ha:${SECRET}@10.0.0.2`)).toBeTruthy();
      });
    });

    it('zha: keeps it while the same network has no address', async () => {
      const net = (ipv4: string): DeviceNetwork => ({
        mode: 'split',
        interfaces: [
          { name: 'a', vlan: 1, ipv4: '10.0.0.1', roles: ['admin'] },
          { name: 'b', vlan: 2, ipv4, roles: ['zigbee'] },
        ],
      });
      network.value = net('10.0.0.2');
      await open('zha');
      act(() => {
        network.value = net('');
      });
      await create();
      expect(
        dialog().getByText(`ws://zha:${SECRET}@10.0.0.2:${location.port}/zigbee`),
      ).toBeTruthy();
    });
  });

  describe('On Create token', () => {
    it.each([
      ['thread', { name: 'Home Assistant', scope: 'thread' }, `http://ha:${SECRET}@10.0.10.5`],
      [
        'zha',
        { name: 'ZHA', scope: 'zigbee' },
        `ws://zha:${SECRET}@10.0.10.5:${location.port}/zigbee`,
      ],
      ['monitoring', { name: 'Monitoring', scope: 'read' }, SECRET],
      ['script', { name: 'Script', scope: 'admin' }, SECRET],
    ] as const)('%s: sends %o and shows %s with Copy', async (purpose, body, value) => {
      // The page is open on the Admin network, which carries neither: the addresses are the other network's.
      network.value = {
        mode: 'split',
        interfaces: [
          { name: 'a', vlan: 1, ipv4: '10.0.20.7', roles: ['admin'] },
          { name: 'b', vlan: 2, ipv4: '10.0.10.5', roles: ['thread-mgmt', 'zigbee'] },
        ],
      };
      await open(purpose);
      await create();
      expect(bodies()).toEqual([body]);
      expect(dialog().getByText(value)).toBeTruthy();
      expect(document.activeElement).toBe(dialog().getByRole('button', { name: 'Copy' }));
      expect(dialog().getByText('Copy it now. It is not shown again.')).toBeTruthy();
    });

    it('zha: lists the steps for a new ZHA and for one that uses this board, with its warning', async () => {
      await open('zha');
      await create();
      expect(
        dialog()
          .getAllByRole('heading', { level: 3 })
          .map((h) => h.textContent),
      ).toEqual(['ZHA is not set up yet', 'ZHA already uses this board']);
      expect(dialog().getAllByRole('list')).toHaveLength(2);
      expect(dialog().getByText(/Do not add ZHA again/)).toBeTruthy();
      expect(dialog().getByText(/Do not choose "Erase network settings/)).toBeTruthy();
    });

    it('the secret is in no storage, no address and no console output', async () => {
      const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
        vi.spyOn(console, m),
      );
      await open('thread');
      await create();
      expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }])).not.toContain(SECRET);
      expect(location.href).not.toContain(SECRET);
      expect(JSON.stringify(logs.flatMap((l) => l.mock.calls))).not.toContain(SECRET);
    });

    it('a name that does not fit shows at its field; nothing is sent', async () => {
      await open();
      fireEvent.input(name(), { target: { value: ' ' } });
      await create();
      expect(dialog().getByRole('alert').textContent).toBe('Enter a name.');
      expect(document.activeElement).toBe(name());
      expect(bodies()).toEqual([]);
    });

    it('while it runs a second click sends nothing, and Escape does not close', async () => {
      await open();
      routes['POST /device/auth/tokens'] = () => new Promise(() => {});
      await create();
      fireEvent.click(dialog().getByRole('button', { name: 'Creating…' }));
      fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
      expect(bodies()).toHaveLength(1);
      expect(onClose).not.toHaveBeenCalled();
    });

    it('a refusal shows why and keeps the form', async () => {
      routes['POST /device/auth/tokens'] = () => json({ error: 'storage_failed' }, 500);
      await open();
      await create();
      expect(dialog().getByText(/storage_failed/)).toBeTruthy();
      expect(name().value).toBe('Home Assistant');
    });

    it('a lost answer: says that the token may exist', async () => {
      routes['POST /device/auth/tokens'] = () => {
        throw new TypeError('down');
      };
      await open();
      await create();
      expect(dialog().getByText(/may have been created/)).toBeTruthy();
    });
  });

  describe('On Done or leaving the page', () => {
    it('Done forgets the secret and gives the focus back', async () => {
      const { container } = await open('thread');
      await create();
      fireEvent.click(dialog().getByRole('button', { name: 'Done' }));
      await settle();
      expect(container.innerHTML).not.toContain(SECRET);
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Open' }));
      fireEvent.click(screen.getByRole('button', { name: 'Open' }));
      await settle();
      expect(container.innerHTML).not.toContain(SECRET);
      expect(dialog().getByRole('button', { name: 'Create token' })).toBeTruthy();
    });

    it('a click beside the dialog and Escape do not lose it; Done closes', async () => {
      await open('thread');
      await create();
      fireEvent.click(screen.getByRole('dialog'));
      fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
      expect(onClose).not.toHaveBeenCalled();
      expect(dialog().getByText(`http://ha:${SECRET}@192.168.1.117`)).toBeTruthy();
      fireEvent.click(dialog().getByRole('button', { name: 'Done' }));
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('Escape closes it before there is a token', async () => {
      await open('thread');
      fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('unmounting takes it off the page', async () => {
      const { unmount } = await open('thread');
      await create();
      act(() => unmount());
      expect(document.body.innerHTML).not.toContain(SECRET);
    });
  });

  describe('On a login that ends', () => {
    it('with the secret on screen: forgets it, and names the token that is on the board', async () => {
      const { container } = await open('thread');
      fireEvent.input(name(), { target: { value: ' Living room ' } });
      await create();
      act(() => {
        locked.value = true;
      });
      await settle();
      expect(container.innerHTML).not.toContain(SECRET);
      act(() => {
        locked.value = false;
      });
      expect(container.innerHTML).not.toContain(SECRET);
      expect(dialog().getByRole('status').textContent).toBe(
        'The token "Living room" is on the board, but its text is not shown again. If you did not copy it, delete the token on the Security page and create a new one.',
      );
    });

    it('before the answer: never shows the secret', async () => {
      let answer: (r: Response) => void = () => {};
      routes['POST /device/auth/tokens'] = () =>
        new Promise((resolve) => {
          answer = resolve;
        });
      const { container } = await open('thread');
      await create();
      act(() => {
        locked.value = true;
      });
      answer(json(CREATED, 201));
      await settle();
      act(() => {
        locked.value = false;
      });
      expect(container.innerHTML).not.toContain(SECRET);
      expect(dialog().getByText(/may have been created/)).toBeTruthy();
    });

    it('with the form open: keeps what was typed', async () => {
      await open();
      fireEvent.input(name(), { target: { value: 'Grafana' } });
      act(() => {
        locked.value = true;
      });
      await settle();
      expect(name().value).toBe('Grafana');
      expect(onClose).not.toHaveBeenCalled();
    });
  });

  describe('On 8 tokens already', () => {
    const full = () => {
      expect(dialog().getByText(/There are 8 tokens already/)).toBeTruthy();
      expect(dialog().getByRole('link', { name: 'Security' }).getAttribute('href')).toBe(
        '/ui/security',
      );
      expect(dialog().queryByRole('button', { name: 'Create token' })).toBeNull();
    };

    it('says so and links to the Security page', async () => {
      const tokens = Array.from({ length: 8 }, (_, i) => token({ id: `1a2b3c4${i}` }));
      routes['GET /device/auth'] = () =>
        json({ enabled: true, clock_set: true, tokens, sessions: 1 });
      await open();
      full();
    });

    it('also when the board refuses the ninth', async () => {
      routes['POST /device/auth/tokens'] = () => json({ error: 'too_many_tokens' }, 409);
      await open();
      await create();
      full();
    });
  });
});
