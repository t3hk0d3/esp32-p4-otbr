import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeviceStatus } from '../../../src/api/types';
import { captureDecode as decode } from '../../../src/pages/capture/capture_decode';
import {
  addNetworkKey,
  captureSession as session,
} from '../../../src/pages/capture/capture_session';
import { KeysDialog } from '../../../src/pages/capture/keys_dialog';
import { MoreSheet } from '../../../src/pages/capture/more_sheet';
import { stubDialog, viewport } from '../../ui/dialog_stub';
import { UNREADABLE } from './fake_analyzer';
import { liveCapture } from './live_capture';

const mocks = vi.hoisted(() => ({
  loadAnalyzerFiles: vi.fn(),
  startAnalyzer: vi.fn(),
  openCapture: vi.fn(),
}));
vi.mock('../../../src/pages/capture/analyzer_files', async (original) => ({
  ...(await original<object>()),
  loadAnalyzerFiles: mocks.loadAnalyzerFiles,
}));
vi.mock('../../../src/pages/capture/analyzer_client', async (original) => ({
  ...(await original<object>()),
  startAnalyzer: mocks.startAnalyzer,
}));
vi.mock('../../../src/pages/capture/capture_stream', () => ({ openCapture: mocks.openCapture }));
const live = liveCapture(mocks);
const more = () => screen.getByRole('button', { name: 'More' });
const sheet = () => screen.getByRole('dialog', { name: 'This capture' });
const closed = () => expect(screen.queryByRole('dialog')).toBeNull();
const openSheet = async () => {
  more().focus();
  fireEvent.click(more());
  await live.pass();
};
const choose = async (name: RegExp) => {
  const target = within(sheet()).getByRole('button', { name });
  target.focus();
  fireEvent.click(target);
  await live.pass();
};
const value = (label: string) =>
  within(sheet()).getByText(label, { selector: 'dt' }).nextSibling?.textContent;

beforeEach(async () => {
  stubDialog();
  viewport({ phone: true });
  live.setUp();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  render(
    <>
      <MoreSheet />
      <KeysDialog />
    </>,
  );
  await live.begin();
  await live.arrive(1200);
  await live.arrive(4, UNREADABLE);
});
afterEach(() => {
  cleanup();
  live.tearDown();
  vi.restoreAllMocks();
});

describe('more_sheet', () => {
  describe('render', () => {
    describe('Opened', () => {
      it('shows frames, dropped and not decrypted', async () => {
        await live.boardSays({ sniffer: { active: true, drops: 2 } as DeviceStatus['sniffer'] });
        // The session watches the board; here nothing does.
        act(() => {
          session.drops.value = 2;
        });
        await openSheet();
        expect(value('Frames')).toBe('1,204');
        expect(value('Dropped')).toBe('2');
        expect(value('Not decrypted')).toBe('4');
      });

      it('offers "Pause list", "Save .pcap", "Keys" and "Filter help", and says what each does', async () => {
        addNetworkKey({ kind: 'zigbee', text: '1'.repeat(32), name: '', remember: false });
        await openSheet();
        expect(
          within(sheet())
            .getAllByRole('button')
            .map((b) => b.textContent),
        ).toEqual([
          '',
          'Pause listNew frames keep arriving. The list stops moving.',
          'Save .pcapThe 1,204 frames on this page, for Wireshark.',
          'Keys0 Thread keys, 1 Zigbee key',
          'Filter helpWhat you can type, with examples.',
        ]);
      });
    });

    describe('One chosen', () => {
      it('pauses the list and closes, and then offers to follow again', async () => {
        await openSheet();
        await choose(/^Pause list/);
        expect(decode.following.value).toBe(false);
        closed();
        expect(document.activeElement).toBe(more());
        await openSheet();
        await choose(/^Follow new frames/);
        expect(decode.following.value).toBe(true);
        closed();
      });

      it('saves the frames and closes', async () => {
        await openSheet();
        await choose(/^Save \.pcap/);
        expect(session.unsaved.value).toBe(false);
        closed();
      });
    });

    describe('Escape, or a tap outside', () => {
      it.each([
        ['Escape', () => fireEvent(sheet(), new Event('cancel', { cancelable: true }))],
        ['a tap outside', () => fireEvent.click(sheet())],
        ['"Close"', () => fireEvent.click(within(sheet()).getByRole('button', { name: 'Close' }))],
      ])('closes it and gives focus back to "More" (%s)', async (_, close) => {
        await openSheet();
        close();
        await live.pass();
        closed();
        expect(document.activeElement).toBe(more());
      });
    });

    describe('"Keys", then closing the dialog', () => {
      it('gives focus back to "More"', async () => {
        await openSheet();
        await choose(/^Keys/);
        const keys = screen.getByRole('dialog', { name: 'Keys' });
        fireEvent.click(within(keys).getByRole('button', { name: 'Close' }));
        await live.pass();
        closed();
        expect(document.activeElement).toBe(more());
      });
    });
  });
});
