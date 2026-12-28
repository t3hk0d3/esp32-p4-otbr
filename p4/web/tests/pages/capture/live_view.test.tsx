import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeviceStatus } from '../../../src/api/types';
import {
  captureDecode as decode,
  selectFrame,
  setFilter,
} from '../../../src/pages/capture/capture_decode';
import { CapturePage } from '../../../src/pages/capture/capture_page';
import {
  restartAnalyzer,
  savePcap,
  captureSession as session,
} from '../../../src/pages/capture/capture_session';
import { FILTER_EXAMPLES } from '../../../src/pages/capture/filters';
import { stubDialog, viewport } from '../../ui/dialog_stub';
import { UNREADABLE } from './fake_analyzer';
import { liveCapture, PINGS } from './live_capture';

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
const SMALL = { keep: 10, trimAt: 15, stoppedMax: 30 };

const button = (name: string) => screen.getByRole('button', { name });
const noButton = (name: string) => expect(screen.queryByRole('button', { name })).toBeNull();
const click = async (name: string) => {
  const target = button(name);
  target.focus();
  fireEvent.click(target);
  await live.pass();
};
/** On the page; the texts that are only read out do not count. */
const NOT_ANNOUNCED = { ignore: '[data-testid="capture-announcer"]' };
const seen = (text: string | RegExp) => screen.getByText(text, NOT_ANNOUNCED);
const unseen = (text: string | RegExp) =>
  expect(screen.queryByText(text, NOT_ANNOUNCED)).toBeNull();
const value = (label: string) =>
  screen.getByText(label, { selector: 'dt' }).nextSibling?.textContent;
const said = () => screen.getByTestId('capture-announcer').textContent;
const dialog = () => screen.getByRole('dialog');

beforeEach(() => {
  stubDialog();
  viewport();
  live.setUp();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  render(<CapturePage />);
});
afterEach(() => {
  cleanup();
  live.tearDown();
  vi.restoreAllMocks();
});

describe('live_view', () => {
  describe('render', () => {
    describe('Capturing', () => {
      it('shows channel, time left, frames, dropped, "Save .pcap" and "Stop capture"', async () => {
        await live.begin();
        await live.arrive(3);
        await live.pass(77_000);
        expect(value('Channel')).toBe('15');
        expect(value('Time left')).toBe('8:42');
        expect(value('Frames')).toBe('3');
        expect(value('Dropped')).toBe('0');
        expect(button('Save .pcap')).toBeTruthy();
        await click('Stop capture');
        expect(live.calls).toContain('DELETE /device/sniffer');
      });

      it('takes the place of the form, also once the board says that it captures', async () => {
        await live.begin();
        await live.boardSays({});
        expect(screen.queryByLabelText('Channel')).toBeNull();
        expect(seen('Live')).toBeTruthy();
      });
    });

    describe('Capture started', () => {
      it('moves focus to the status heading', async () => {
        await live.begin();
        expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Live' }));
      });
    });

    describe('No frame yet, none matches, or none selected', () => {
      it('says that none has come yet', async () => {
        await live.begin();
        expect(
          seen('No frames yet on channel 15. Frames appear here as devices send them.'),
        ).toBeTruthy();
        await live.arrive(1);
        unseen(/No frames yet/);
      });

      it('offers "Clear filters" when none matches, and then puts focus on the list', async () => {
        await live.begin();
        await live.arrive(3);
        act(() => setFilter('every 50'));
        await live.pass();
        expect(seen('None of the 3 frames match the filters.')).toBeTruthy();
        await click('Clear filters');
        unseen(/match the filters/);
        expect(document.activeElement).toBe(screen.getByRole('grid'));
      });

      it('says how to see the fields and bytes', async () => {
        await live.begin();
        await live.arrive(3);
        expect(seen('Select a frame to see its fields and bytes.')).toBeTruthy();
      });
    });

    describe('Frame selected', () => {
      it('shows its fields and bytes, and marks those of the selected field', async () => {
        await live.begin();
        await live.arrive(3);
        act(() => selectFrame(2));
        await live.pass();
        expect(screen.getByRole('heading', { name: 'Frame 2' })).toBeTruthy();
        expect(screen.getByRole('tree')).toBeTruthy();
        expect(screen.getByRole('tab', { name: 'Raw' })).toBeTruthy();
        noButton('Bytes');
        expect(document.querySelector('mark')).toBeNull();
        fireEvent.click(screen.getByRole('treeitem', { name: /Response To/ }));
        expect(document.querySelector('mark')?.textContent?.trim()).toMatch(/^[0-9a-f]{2}$/);
      });

      it('keeps the selected field while new frames arrive', async () => {
        await live.begin();
        await live.arrive(3);
        act(() => selectFrame(2));
        await live.pass();
        fireEvent.click(screen.getByRole('treeitem', { name: /Response To/ }));
        await live.arrive(3);
        await live.pass();
        expect(screen.getByRole('treeitem', { selected: true })).toBeTruthy();
        expect(document.querySelector('mark')).toBeTruthy();
      });

      it('goes to a frame that a field refers to, and keeps the focus there', async () => {
        await live.begin();
        await live.arrive(3);
        act(() => selectFrame(2));
        await live.pass();
        await click('Go to frame 1');
        expect(decode.selected.value?.number).toBe(1);
        expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Frame 1' }));
      });

      it('says that it has left the page, and keeps its fields', async () => {
        await live.begin(SMALL);
        await live.arrive(3);
        act(() => selectFrame(2));
        await live.pass();
        await live.arrive(15);
        expect(seen('This frame has left the page.')).toBeTruthy();
        expect(screen.getByRole('tree')).toBeTruthy();
      });

      it('says that it could not be decoded when it stopped the analyzer', async () => {
        await live.begin();
        await live.arrive(3);
        live.analyzer.stopsAt = (request) => (request === 'frame 2' ? 'crash' : undefined);
        act(() => selectFrame(2));
        await live.pass();
        expect(seen('This frame could not be decoded.')).toBeTruthy();
      });
    });

    describe('Older frames have left', () => {
      it('says how many, that they cannot be brought back, and how to keep all next time', async () => {
        await live.begin(SMALL);
        await live.arrive(14);
        unseen(/have left this page/);
        await live.arrive(6);
        expect(
          seen(
            '10 older frames have left this page and cannot be brought back. It keeps at least the newest 20,000, and "Save .pcap" saves only those. To keep every frame next time, choose "In a file".',
          ),
        ).toBeTruthy();
      });
    });

    describe('Frames dropped', () => {
      it('says how many, also after the end', async () => {
        await live.begin();
        await live.arrive(3);
        await live.boardSays({ sniffer: { active: true, drops: 12 } as DeviceStatus['sniffer'] });
        expect(value('Dropped')).toBe('12');
        expect(seen('12 frames were dropped, so the list has gaps.')).toBeTruthy();
        await live.end('ended', { drops: 13 });
        expect(seen('13 frames were dropped, so the list has gaps.')).toBeTruthy();
      });
    });

    describe('Filter help', () => {
      it('explains filters, and an example fills the field in, applies and closes the help', async () => {
        await live.begin();
        await live.arrive(3);
        await click('Filter help');
        const help = screen.getByRole('dialog', { name: 'Filter help' });
        for (const { expression, meaning } of FILTER_EXAMPLES) {
          expect(within(help).getByText(expression)).toBeTruthy();
          expect(within(help).getByText(meaning)).toBeTruthy();
        }
        fireEvent.click(within(help).getByRole('button', { name: /^mle\b/ }));
        await live.pass(1000);
        expect(screen.queryByRole('dialog')).toBeNull();
        expect((screen.getByLabelText('Filter') as HTMLInputElement).value).toBe('mle');
        expect(decode.filterText.value).toBe('mle');
        expect(document.activeElement).toBe(button('Filter help'));
      });

      it('closes without a change', async () => {
        await live.begin();
        await live.arrive(3);
        await click('Filter help');
        await click('Close');
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(decode.filterText.value).toBe('');
      });
    });

    describe('Filter by this frame', () => {
      const open = async () => {
        live.set = PINGS;
        await live.begin();
        await live.arrive(3);
        act(() => selectFrame(2));
        await live.pass();
        await click('Filter by this frame');
      };
      const choose = async (name: string) => {
        fireEvent.click(within(dialog()).getByRole('button', { name }));
        await live.pass(1000);
      };

      it('names what the frame can be filtered by, each with "Include" and "Exclude"', async () => {
        await open();
        const box = screen.getByRole('dialog', { name: 'Filter by frame 2' });
        for (const name of ['sender', 'receiver', 'type', 'protocol']) {
          expect(within(box).getByRole('button', { name: `Include ${name}` })).toBeTruthy();
          expect(within(box).getByRole('button', { name: `Exclude ${name}` })).toBeTruthy();
        }
        expect(within(box).getByText('Ping reply')).toBeTruthy();
        expect(within(box).getAllByText('0x0400 · 02:00:00:00:00:00:0a:01')).toHaveLength(2);
      });

      it('says when a device is known by one address only', async () => {
        await open();
        expect(within(dialog()).getByText('EUI64 not known yet')).toBeTruthy();
      });

      it('puts the choice into the filter field, adds the next one, and closes', async () => {
        await open();
        await choose('Include sender');
        expect(screen.queryByRole('dialog')).toBeNull();
        const field = () => (screen.getByLabelText('Filter') as HTMLInputElement).value;
        const sender = 'wpan.src16 == 0x0400 or wpan.src64 == 02:00:00:00:00:00:0a:01';
        expect(field()).toBe(`(${sender})`);
        expect(document.activeElement).toBe(button('Filter by this frame'));
        await click('Filter by this frame');
        await choose('Exclude type');
        expect(field()).toBe(`(${sender}) and not (icmpv6.type == 129)`);
      });

      it('has the selected field too', async () => {
        await open();
        await click('Close');
        fireEvent.click(screen.getByRole('treeitem', { name: /Hop Limit/ }));
        await click('Filter by this frame');
        expect(within(dialog()).getByText('Hop Limit: 64')).toBeTruthy();
        await choose('Exclude selected field');
        expect(decode.filterText.value).toBe('not (ipv6.hlim == 64)');
      });

      it('opens on a right-click on a frame in the list, and selects that frame', async () => {
        live.set = PINGS;
        await live.begin();
        await live.arrive(3);
        const row = screen.getAllByRole('row')[2] as HTMLElement;
        expect(fireEvent.contextMenu(row)).toBe(false);
        await live.pass();
        expect(decode.selected.value?.number).toBe(2);
        expect(screen.getByRole('dialog', { name: 'Filter by frame 2' })).toBeTruthy();
        expect(within(dialog()).getByText('Ping reply')).toBeTruthy();
      });

      it('does not stay open for the next capture', async () => {
        await open();
        cleanup();
        render(<CapturePage />);
        await live.pass();
        expect(screen.queryByRole('dialog')).toBeNull();
      });
    });

    describe('Frames not decrypted', () => {
      it('says how many and names both causes, with "Show them" and the only "Keys"', async () => {
        await live.begin();
        await live.arrive(3);
        await live.arrive(4, UNREADABLE);
        const line = seen(
          '4 frames could not be decrypted: their key is missing, or their sender is not known yet.',
        ).parentElement as HTMLElement;
        expect(screen.getAllByRole('button', { name: 'Keys' })).toHaveLength(1);
        fireEvent.click(within(line).getByRole('button', { name: 'Keys' }));
        expect(within(dialog()).getByRole('list', { name: 'Thread network keys' })).toBeTruthy();
        fireEvent.click(within(dialog()).getByRole('button', { name: 'Close' }));
        await click('Show them');
        expect(decode.rows.value.items.map((row) => row.number)).toEqual([4, 5, 6, 7]);
      });
    });

    describe('Decoding again', () => {
      it('says so, and that the capture goes on only while it does', async () => {
        await live.begin();
        await live.arrive(3);
        live.set = { takes: { replace: 100 } };
        await act(() => restartAnalyzer());
        expect(seen('Decoding the frames again. The capture goes on.')).toBeTruthy();
        await live.pass(100);
        unseen(/Decoding the frames again/);
        await live.end();
        await act(() => restartAnalyzer());
        expect(seen('Decoding the frames again.')).toBeTruthy();
      });
    });

    describe('Frames left out', () => {
      it('says how many, and that the saved file has them', async () => {
        await live.begin();
        await live.arrive(3);
        await live.crash();
        await click('Restart analyzer');
        expect(
          seen('1 frame is not decoded, because it stopped the analyzer. "Save .pcap" has it.'),
        ).toBeTruthy();
      });
    });

    describe('Analyzer stops by itself', () => {
      it('starts again without a press, leaves out what stopped it, and says so', async () => {
        await live.begin();
        await live.arrive(3);
        await live.stumble();
        await live.pass(1000);
        expect(screen.queryByRole('heading', { name: 'The packet analyzer stopped' })).toBeNull();
        expect(
          seen('1 frame is not decoded, because it stopped the analyzer. "Save .pcap" has it.'),
        ).toBeTruthy();
        await live.arrive(2);
        expect(decode.rows.value.items.map((row) => row.number)).toEqual([1, 2, 3, 4, 5, 6]);
        expect(seen('Live')).toBeTruthy();
      });
    });

    describe('Analyzer stopped, capture running', () => {
      beforeEach(async () => {
        await live.begin();
        await live.arrive(3);
        await live.crash();
        await live.arrive(4);
      });

      it('says that the capture is still running', () => {
        expect(screen.getByRole('heading', { name: 'The packet analyzer stopped' })).toBeTruthy();
        expect(seen('Capturing, not decoding')).toBeTruthy();
        expect(
          seen(/It could not handle one of the frames, also after it was started again\./),
        ).toBeTruthy();
        expect(
          seen('The capture is still running, and this page keeps the frames it receives.'),
        ).toBeTruthy();
        expect(seen('boom')).toBeTruthy();
      });

      it('says up to which frame the list goes and how many are not decoded yet', () => {
        expect(
          seen('The list ends at frame 3. The 5 frames after it are kept but not decoded yet.'),
        ).toBeTruthy();
      });

      it('offers no filters, which nobody could apply', () => {
        expect(screen.queryByLabelText('Filter')).toBeNull();
        noButton('Hide acks');
        unseen(/are not decoded, because/);
      });

      it('offers "Restart analyzer" and "Save .pcap", and keeps the focus', async () => {
        expect(button('Save .pcap')).toBeTruthy();
        live.set = { takes: { replace: 100 } };
        await click('Restart analyzer');
        expect(document.activeElement?.textContent).toBe(
          'Decoding the frames again. The capture goes on.',
        );
        await live.pass(100);
        expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Live' }));
      });
    });

    describe('Analyzer stopped while the filter had the focus', () => {
      it('moves the focus to the message', async () => {
        await live.begin();
        await live.arrive(3);
        screen.getByLabelText('Filter').focus();
        await live.crash();
        expect(document.activeElement).toBe(
          screen.getByRole('heading', { name: 'The packet analyzer stopped' }),
        );
      });
    });

    describe('Analyzer stopped on the typed filter', () => {
      beforeEach(async () => {
        await live.begin();
        await live.arrive(3);
        live.analyzer.stopsAt = (request) => (request.startsWith('check') ? 'crash' : undefined);
        const field = screen.getByLabelText('Filter');
        fireEvent.input(field, { target: { value: 'every 2' } });
        fireEvent.blur(field);
        await live.pass();
      });

      it('says so, and that a restart goes without it', () => {
        expect(seen(/It stopped on the filter you typed\./)).toBeTruthy();
        expect(seen(/Restarting takes a few seconds, and leaves that filter out\./)).toBeTruthy();
        unseen(/one of the frames/);
      });

      it('keeps its text after the restart, with the reason why it is not applied', async () => {
        await click('Restart analyzer');
        await live.pass(1000);
        expect(screen.getByLabelText<HTMLInputElement>('Filter').value).toBe('every 2');
        expect(
          screen.getAllByText(
            'The packet analyzer stopped on this filter, so it is not applied.',
          )[0],
        ).toBeTruthy();
        unseen(/Not a valid filter/);
      });
    });

    describe('Analyzer stopped, and a key is to blame', () => {
      it('opens the keys, and stays stopped until it is restarted', async () => {
        await live.begin();
        await live.arrive(3);
        await live.crash();
        await click('Keys');
        expect(screen.getByRole('dialog', { name: 'Keys' })).toBeTruthy();
        fireEvent.click(within(dialog()).getByRole('button', { name: 'Close' }));
        await live.pass();
        expect(screen.getByRole('heading', { name: 'The packet analyzer stopped' })).toBeTruthy();
      });
    });

    describe('Analyzer stopped, without an answer', () => {
      it('says that it stopped answering', async () => {
        await live.begin();
        await live.arrive(3);
        await live.crash('append', 'silent');
        expect(seen(/It stopped answering, also after it was started again\./)).toBeTruthy();
      });
    });

    describe('Analyzer stopped, capture ended', () => {
      it('does not say that a capture is running', async () => {
        await live.begin();
        await live.arrive(3);
        await live.end();
        await live.crash();
        expect(
          seen(
            'It could not go on decoding. The capture has ended, and this page still has its frames.',
          ),
        ).toBeTruthy();
        unseen(/still running/);
        unseen('Capturing, not decoding');
      });
    });

    describe('Ended, by a radio fault, or by a lost connection', () => {
      beforeEach(async () => {
        await live.begin(SMALL);
        await live.arrive(3);
        await live.pass(60_000);
      });

      it('says how many frames came in which time, with both buttons', async () => {
        await live.end();
        expect(screen.getByRole('heading', { name: 'Ended' })).toBeTruthy();
        expect(seen('3 frames in 1 min. Thread is reconnecting.')).toBeTruthy();
        expect(button('Save .pcap')).toBeTruthy();
        expect(button('New capture')).toBeTruthy();
        noButton('Stop capture');
      });

      it('names a radio fault', async () => {
        await live.end('ended', { ended_by_fault: true });
        await live.boardSays({ mode: 'RADIO_FAULT' });
        expect(screen.getByRole('heading', { name: 'Ended early' })).toBeTruthy();
        expect(
          seen(
            'A radio fault ended the capture. The 3 frames received before it are below. Thread cannot run until the radio works again. See the status above.',
          ),
        ).toBeTruthy();
      });

      it('names a lost connection', async () => {
        await live.end('lost');
        expect(screen.getByRole('heading', { name: 'Ended early' })).toBeTruthy();
        expect(
          seen(
            'The connection to the board broke. The 3 frames received before that are below. This also happens when a phone locks or a computer goes to sleep. Thread is reconnecting.',
          ),
        ).toBeTruthy();
      });

      it('says how many frames are still here when older ones have left', async () => {
        await live.arrive(17);
        await live.end();
        expect(seen(/^20 frames in 1 min\. The newest 10 are still here\./)).toBeTruthy();
      });

      it("says that Thread is back only when the board's status says so", async () => {
        await live.end();
        unseen(/running again/);
        await live.boardSays({ mode: 'BR_RUNNING' });
        expect(seen('3 frames in 1 min. Thread is running again.')).toBeTruthy();
      });

      it.each([
        ['"Stop capture"', () => button('Stop capture')],
        ['the status heading', () => screen.getByRole('heading', { name: 'Live' })],
      ])('moves focus to the line when it was on %s', async (_, focused) => {
        focused().focus();
        await live.end();
        expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Ended' }));
      });

      it('leaves the focus elsewhere alone', async () => {
        screen.getByRole('grid').focus();
        await live.end();
        expect(document.activeElement).toBe(screen.getByRole('grid'));
      });
    });

    describe('"New capture", frames not saved', () => {
      beforeEach(async () => {
        await live.begin();
        await live.arrive(3);
        await live.end();
        await click('New capture');
      });

      it('asks, with "Keep them" first, "Save .pcap" and "Discard and continue"', async () => {
        expect(within(dialog()).getByRole('heading').textContent).toBe('Discard these frames?');
        expect(
          seen('The 3 frames on this page are not saved. A new capture replaces them.'),
        ).toBeTruthy();
        expect(
          within(dialog())
            .getAllByRole('button')
            .map((b) => b.textContent),
        ).toEqual(['Keep them', 'Save .pcap', 'Discard and continue']);
        await click('Keep them');
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(decode.counts.value.held).toBe(3);
        expect(document.activeElement).toBe(button('New capture'));
      });

      it('saves them and stays', async () => {
        fireEvent.click(within(dialog()).getByRole('button', { name: 'Save .pcap' }));
        await live.pass();
        expect(session.unsaved.value).toBe(false);
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(session.phase.value).toBe('ended');
      });

      it('goes to the form when they are discarded, with focus on its heading', async () => {
        await click('Discard and continue');
        expect(screen.getByLabelText('Channel')).toBeTruthy();
        expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Capture' }));
      });
    });

    describe('"New capture", frames saved or none', () => {
      it.each([0, 3])('goes to the form, with focus on its heading (%i frames)', async (count) => {
        await live.begin();
        if (count > 0) await live.arrive(count);
        await live.end();
        savePcap();
        await click('New capture');
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Capture' }));
      });
    });

    describe('Announcements', () => {
      it('say start, analyzer stopped, decoding again and the end with its cause, once each', async () => {
        expect(said()).toBe('');
        await live.begin();
        expect(said()).toBe('The capture has started.');
        await live.arrive(3);
        await live.crash();
        expect(said()).toBe('The packet analyzer stopped. The capture is still running.');
        live.set = { takes: { replace: 100 } };
        await act(() => restartAnalyzer());
        expect(said()).toBe('Decoding the frames again.');
        await live.pass(100);
        await live.end('ended', { ended_by_fault: true });
        expect(said()).toBe('The capture has ended. A radio fault ended it.');
      });

      it('say the first time that frames left or were dropped', async () => {
        await live.begin(SMALL);
        await live.arrive(16);
        expect(said()).toBe('The oldest frames have started to leave this page.');
        const dropped = (drops: number) =>
          live.boardSays({ sniffer: { active: true, drops } as DeviceStatus['sniffer'] });
        await dropped(1);
        expect(said()).toBe('Some frames were dropped, so the list has gaps.');
        await live.arrive(16);
        await dropped(2);
        expect(said()).toBe('Some frames were dropped, so the list has gaps.');
      });

      it('do not say time left, counts or new rows', async () => {
        await live.begin();
        await live.arrive(3);
        await live.pass(5000);
        expect(said()).toBe('The capture has started.');
        for (const element of [screen.getByRole('grid'), screen.getByText('Time left')])
          expect(element.closest('[aria-live], [role="status"]')).toBeNull();
      });
    });
  });
});
