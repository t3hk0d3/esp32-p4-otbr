import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  addNetworkKey,
  type BoardNetwork,
  resetSession,
  captureSession as session,
} from '../../../src/pages/capture/capture_session';
import { KeysPanel } from '../../../src/pages/capture/keys_panel';
import { stubDialog, viewport } from '../../ui/dialog_stub';

const KEY = '00112233445566778899aabbccdd9f3c';
const OTHER = '0102030405060708090a0b0c0d0e0d10';
const add = (hex: string, name: string, kind: 'thread' | 'zigbee' = 'thread', remember = false) =>
  addNetworkKey({ kind, text: hex, name, remember });
const list = (name: string) => screen.getByRole('list', { name });
const rows = (name: string) =>
  within(list(name))
    .getAllByRole('listitem')
    .map((row) => row.textContent);
const button = (name: string) => screen.getByRole('button', { name });
const dialog = () => screen.queryByRole('dialog');
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const submit = () => fireEvent.submit(dialog()?.querySelector('form') as HTMLFormElement);
const type = (label: string, value: string) => fireEvent.input(field(label), { target: { value } });
const THREAD = 'Thread network keys';
const ZIGBEE = 'Zigbee network keys';

beforeEach(() => {
  localStorage.clear();
  resetSession();
  stubDialog();
  viewport();
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  resetSession();
});

describe('keys_panel', () => {
  describe('render', () => {
    it('says where keys stay and that they are never sent', () => {
      render(<KeysPanel />);
      expect(
        screen.getByText(
          "The packet analyzer needs a network's key to show what is inside its frames. Keys are never sent anywhere. They are forgotten when you reload this page, unless you choose to remember them.",
        ),
      ).toBeTruthy();
    });

    describe("Board's network known", () => {
      it('lists it first, without "Remove"', () => {
        session.boardNetwork.value = {
          state: 'known',
          name: 'ha-thread-7c42',
          key: KEY,
          meshLocalPrefix: null,
        };
        add(OTHER, 'Neighbor network');
        render(<KeysPanel />);
        expect(rows(THREAD)).toEqual([
          'ha-thread-7c42, read from this boardAlways used',
          'Neighbor network, added by you, ends in 0d10Remove',
        ]);
      });
    });

    it.each<[BoardNetwork, string]>([
      [{ state: 'unread' }, 'Key read when the analyzer loads.'],
      [{ state: 'none' }, 'This board has no Thread network.'],
      [
        { state: 'unreadable' },
        "This board's key could not be read. Its frames may stay encrypted. You can add the key yourself.",
      ],
    ])('says in the board’s row that it is %o', (network, text) => {
      session.boardNetwork.value = network;
      render(<KeysPanel />);
      expect(rows(THREAD)[0]).toContain(text);
      expect(rows(THREAD)[0]).not.toContain('Always used');
    });

    describe('Keys added', () => {
      it('shows name and last four digits, never the whole key, and marks the remembered ones', () => {
        add(KEY, '<b>x</b>', 'zigbee', true);
        add(OTHER, '', 'zigbee');
        render(<KeysPanel />);
        expect(rows(ZIGBEE)).toEqual([
          '<b>x</b>, remembered in this browser, ends in 9f3cRemove',
          'Zigbee key, added by you, ends in 0d10Remove',
        ]);
        expect(document.body.innerHTML).not.toContain(KEY);
        expect(document.body.innerHTML).not.toContain(OTHER);
      });

      it('has no empty list', () => {
        render(<KeysPanel />);
        expect(screen.queryByRole('list', { name: ZIGBEE })).toBeNull();
      });
    });

    describe('On a phone', () => {
      it('has the add button after its list', () => {
        viewport({ phone: true });
        add(OTHER, 'Neighbor network');
        render(<KeysPanel />);
        const names = screen.getAllByRole('button').map((b) => b.textContent);
        expect(names).toEqual(['Remove', 'Add Thread key', 'Add Zigbee key']);
      });
    });

    describe('"Remove"', () => {
      it('removes the key and moves focus to the next "Remove", else to the add button', () => {
        add(KEY, 'one');
        add(OTHER, 'two');
        render(<KeysPanel />);
        fireEvent.click(button('Remove one'));
        expect(session.keys.value.map((key) => key.name)).toEqual(['two']);
        expect(document.activeElement).toBe(button('Remove two'));
        fireEvent.click(button('Remove two'));
        expect(session.keys.value).toEqual([]);
        expect(document.activeElement).toBe(button('Add Thread key'));
      });
    });
  });
});

describe('key_dialog', () => {
  const open = (kind: 'Thread' | 'Zigbee' = 'Thread') => {
    render(<KeysPanel />);
    fireEvent.click(button(`Add ${kind} key`));
  };

  describe('submit', () => {
    describe('Valid key', () => {
      it.each([
        ['Thread', KEY, 'thread'],
        [
          'Zigbee',
          '[0, 17, 34, 51, 68, 85, 102, 119, 136, 153, 170, 187, 204, 221, 159, 60]',
          'zigbee',
        ],
      ] as const)('%s: adds it and closes', (kind, text, stored) => {
        open(kind);
        expect(screen.getByRole('heading', { name: `Add a ${kind} network key` })).toBeTruthy();
        type('Network key', text);
        type('Name', 'Home');
        submit();
        expect(session.keys.value).toMatchObject([
          { kind: stored, hex: KEY, name: 'Home', remembered: false },
        ]);
        expect(dialog()).toBeNull();
      });

      it('is empty when it is opened again', () => {
        open();
        type('Network key', KEY);
        submit();
        fireEvent.click(button('Add Thread key'));
        expect(field('Network key').value).toBe('');
      });
    });

    describe('Invalid or repeated key', () => {
      it('shows the reason under the field and stays open', () => {
        add(KEY, 'one');
        open();
        type('Network key', KEY.slice(4));
        submit();
        expect(screen.getByRole('alert').textContent).toBe(
          'This key has 28 hex digits. It needs 32.',
        );
        expect(field('Network key').getAttribute('aria-invalid')).toBe('true');
        expect(document.activeElement).toBe(field('Network key'));
        type('Network key', KEY);
        submit();
        expect(screen.getByRole('alert').textContent).toBe('This key is already in the list.');
        expect(dialog()).not.toBeNull();
        expect(session.keys.value).toHaveLength(1);
      });
    });

    describe('"Remember this key in this browser"', () => {
      it('is off at first, and says how the key is stored', () => {
        open();
        const check = field('Remember this key in this browser');
        expect(check.checked).toBe(false);
        expect(
          screen.getByText(
            'The key is stored unencrypted. Anyone who can use this browser can read it. Leave this off on a shared computer.',
          ).id,
        ).toBe(check.getAttribute('aria-describedby'));
        type('Network key', KEY);
        fireEvent.click(check);
        submit();
        expect(session.keys.value[0]?.remembered).toBe(true);
      });
    });

    describe('During a capture', () => {
      const NOTE =
        'Changing the keys restarts the packet analyzer. The capture goes on, and the frames already received are decoded again.';
      it('says what happens, and says nothing of it otherwise', () => {
        open();
        expect(screen.queryByText(NOTE)).toBeNull();
        act(() => {
          session.phase.value = 'capturing';
        });
        expect(screen.getByText(NOTE)).toBeTruthy();
      });
    });
  });
});
