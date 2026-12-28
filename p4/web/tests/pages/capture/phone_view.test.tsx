import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FrameDetail } from '../../../src/pages/capture/analyzer_types';
import {
  captureDecode as decode,
  selectFrame,
  setFilter,
} from '../../../src/pages/capture/capture_decode';
import { CapturePage } from '../../../src/pages/capture/capture_page';
import { captureSession as session } from '../../../src/pages/capture/capture_session';
import { tucked } from '../../../src/state/tucked';
import { stubDialog, viewport } from '../../ui/dialog_stub';
import { fakeHistory } from './fake_history';
import { liveCapture, PINGS, stubScrolling } from './live_capture';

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
/** The list shows ten rows of two lines. */
const ROW = 61;

/** What the analyzer says about every frame. */
const detail = (number: number): FrameDetail => ({
  number,
  views: [
    { name: 'Frame (20 bytes)', bytes: new Uint8Array(20) },
    { name: 'Decrypted MLE payload (9 bytes)', bytes: new TextEncoder().encode('Hi there!') },
  ],
  fields: [
    {
      label: 'IEEE 802.15.4 Data',
      start: 0,
      length: 9,
      view: 0,
      reference: null,
      filter: '',
      children: [],
    },
    {
      label: 'Mesh Link Establishment',
      start: 0,
      length: 9,
      view: 1,
      reference: null,
      filter: '',
      children: [
        {
          label: 'Command: 4',
          start: 8,
          length: 1,
          view: 1,
          reference: null,
          filter: '',
          children: [],
        },
        {
          label: 'Weighting: 65',
          start: 0,
          length: 2,
          view: 1,
          reference: null,
          filter: '',
          children: [],
        },
        {
          label: `Reply to: 1`,
          start: 0,
          length: 0,
          view: 0,
          reference: 1,
          filter: '',
          children: [],
        },
      ],
    },
  ],
});

let turn: (phone: boolean) => void;
let restore: () => void;

const button = (name: string) => screen.getByRole('button', { name });
const tab = (name: string) => screen.getByRole('tab', { name });
const seen = (text: string | RegExp) =>
  screen.getByText(text, { ignore: '[data-testid="capture-announcer"]' });
const press = async (target: HTMLElement) => {
  target.focus();
  fireEvent.click(target);
  await live.pass(5);
};
const title = () => screen.getByRole('heading', { name: /^\d+ MLE/ });
const list = () => screen.queryByRole('grid');
const open = async (number: number) => {
  await press(screen.getByText(`Info ${number}`));
};
const back = async () => {
  history.back();
  await live.pass(5);
};

beforeEach(async () => {
  stubDialog();
  turn = viewport({ phone: true });
  live.setUp();
  restore = stubScrolling(10 * ROW);
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  live.set = { frame: async (number: number) => detail(number) };
  fakeHistory('/ui/capture');
  render(
    <LocationProvider scope="/ui/">
      <CapturePage />
    </LocationProvider>,
  );
});
afterEach(() => {
  cleanup();
  restore();
  live.tearDown();
  vi.restoreAllMocks();
});

/** Rows that look like real ones. */
function realRows(): void {
  const { rows } = live.analyzer;
  live.analyzer.rows = async (...args) => {
    const answer = await rows(...args);
    return {
      ...answer,
      rows: answer.rows.map((r) => ({
        ...r,
        source: 'fe80::1',
        destination: 'ff02::1',
        protocol: 'MLE',
        rssi: '-58 dBm',
        info: `Info ${r.number}`,
      })),
    };
  };
}
async function capture(count = 6, limits?: typeof SMALL): Promise<void> {
  await live.begin(limits);
  realRows();
  await live.arrive(count);
}

describe('phone_view', () => {
  describe('scrolling the list', () => {
    /** A person scrolls down by `px`; negative: up. */
    const swipe = async (px: number) => {
      const grid = list() as HTMLElement;
      grid.scrollTop += px;
      fireEvent.scroll(grid);
      await live.pass(20);
    };
    beforeEach(async () => {
      await live.begin();
      await live.arrive(40);
      // Away from the end, where it follows.
      await swipe(-900);
    });

    it('down hides what is above the list, up brings it back', async () => {
      expect(tucked.value).toBe(false);
      await swipe(100);
      expect(tucked.value).toBe(true);
      await swipe(100);
      expect(tucked.value).toBe(true);
      await swipe(-60);
      expect(tucked.value).toBe(false);
    });

    it('a small move changes nothing', async () => {
      await swipe(15);
      expect(tucked.value).toBe(false);
    });

    it('new frames change nothing', async () => {
      await live.arrive(10);
      expect(tucked.value).toBe(false);
      await swipe(100);
      await live.arrive(10);
      expect(tucked.value).toBe(true);
    });

    it('new frames change nothing at the end either, where the list follows them', async () => {
      await swipe(5000);
      expect(tucked.value).toBe(true);
      await live.arrive(10);
      expect(tucked.value).toBe(true);
      await swipe(-100);
      expect(tucked.value).toBe(false);
    });

    it('the filter that gets the focus brings it back', async () => {
      await swipe(100);
      act(() => screen.getByLabelText('Filter').focus());
      expect(tucked.value).toBe(false);
    });

    it('the filter that has the focus gives it to the list', async () => {
      screen.getByLabelText('Filter').focus();
      await swipe(100);
      expect(document.activeElement).toBe(list());
      expect(tucked.value).toBe(true);
    });

    it('the end of the capture brings it back', async () => {
      await swipe(100);
      await live.end();
      expect(tucked.value).toBe(false);
    });

    it('a stopped analyzer brings it back', async () => {
      await swipe(100);
      await live.crash();
      expect(tucked.value).toBe(false);
    });

    it('a frame has the top bar, and the list is as before after it', async () => {
      await swipe(100);
      await press(screen.getAllByRole('row').at(-1) as HTMLElement);
      expect(list()).toBeNull();
      expect(tucked.value).toBe(false);
      await press(button('All frames'));
      expect(list()).not.toBeNull();
      expect(tucked.value).toBe(true);
    });

    it('the wide layout and another page have the top bar', async () => {
      await swipe(100);
      act(() => turn(false));
      expect(tucked.value).toBe(false);
      act(() => turn(true));
      await swipe(-900);
      await swipe(100);
      expect(tucked.value).toBe(true);
      cleanup();
      expect(tucked.value).toBe(false);
    });
  });

  describe('render', () => {
    describe('List', () => {
      it('shows two lines per frame', async () => {
        await capture();
        const rows = within(list() as HTMLElement).getAllByRole('row');
        expect(rows).toHaveLength(6);
        expect(
          within(rows[1] as HTMLElement)
            .getAllByRole('gridcell')
            .map((c) => c.textContent),
        ).toEqual(['Frame 2 MLE Info 2', 'fe80::1 → ff02::1-58 dBm1.000 s']);
        expect(list()?.getAttribute('aria-rowcount')).toBe('6');
      });

      it('offers every quick filter in one row', async () => {
        await capture();
        for (const name of [
          'Hide acks',
          'Hide beacons',
          'Thread control',
          'CoAP',
          'DNS',
          'Not decrypted',
        ])
          expect(button(name).parentElement).toBe(button('Hide acks').parentElement);
      });

      it('keeps "Stop" above the list, with the channel and the time left', async () => {
        await capture();
        expect(seen('Ch 15, 9:59 left')).toBeTruthy();
        const place = button('Stop').compareDocumentPosition(list() as HTMLElement);
        expect(place & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        await press(button('Stop'));
        expect(live.calls).toContain('DELETE /device/sniffer');
      });
    });

    describe('Frame tapped', () => {
      it('opens it on its own screen, with "Fields" first and focus on its title', async () => {
        await capture();
        await open(3);
        expect(list()).toBeNull();
        expect(title().textContent).toBe('3 MLE Info 3');
        expect(document.activeElement).toBe(title());
        expect(seen('fe80::1 → ff02::1')).toBeTruthy();
        expect(seen('-58 dBm, 2.000 s')).toBeTruthy();
        expect(tab('Fields').getAttribute('aria-selected')).toBe('true');
        expect(screen.getByRole('tree')).toBeTruthy();
        expect(seen('Live')).toBeTruthy();
      });

      it('opens the selected one on Enter', async () => {
        await capture();
        const grid = list() as HTMLElement;
        fireEvent.keyDown(grid, { key: 'Home' });
        await live.pass();
        fireEvent.keyDown(grid, { key: 'Enter' });
        await live.pass();
        expect(title().textContent).toBe('1 MLE Info 1');
      });
    });

    describe('Field with others inside tapped', () => {
      it('selects it and opens or closes it', async () => {
        await capture();
        await open(3);
        expect(seen('Command: 4')).toBeTruthy();
        const field = seen('Mesh Link Establishment');
        await press(field);
        expect(screen.queryByText('Command: 4')).toBeNull();
        expect(field.closest('[role=treeitem]')?.getAttribute('aria-selected')).toBe('true');
        await press(field);
        expect(seen('Command: 4')).toBeTruthy();
      });
    });

    describe('"Filter by this frame"', () => {
      it('applies the choice and goes back to the list, which shows it', async () => {
        await capture();
        Object.assign(live.analyzer, PINGS);
        await open(3);
        await press(button('Filter by this frame'));
        await press(button('Include type'));
        await live.pass(1000);
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(list()).toBeTruthy();
        expect((screen.getByLabelText('Filter') as HTMLInputElement).value).toBe(
          'icmpv6.type == 129',
        );
      });
    });

    describe('"Bytes" of a selected field', () => {
      beforeEach(async () => {
        await capture();
        await open(3);
        await press(seen('Command: 4'));
        await press(button('Bytes'));
      });

      it("opens the Bytes tab in the field's byte view, and keeps the focus", () => {
        expect(tab('Bytes').getAttribute('aria-selected')).toBe('true');
        expect(document.activeElement).toBe(tab('Bytes'));
        expect(tab('Decrypted MLE payload').getAttribute('aria-selected')).toBe('true');
      });

      it('marks its bytes and names the field', () => {
        expect(document.querySelector('mark')?.textContent).toBe('21');
        expect(seen('Command: 4')).toBeTruthy();
        expect(seen('Byte 8 of Decrypted MLE payload')).toBeTruthy();
      });

      it('names several bytes by the first and the last', async () => {
        await press(tab('Fields'));
        await press(seen('Weighting: 65'));
        await press(button('Bytes'));
        expect(seen('Bytes 0 to 1 of Decrypted MLE payload')).toBeTruthy();
      });

      it('shows 8 bytes to a row, with their characters', () => {
        const rows = [...document.querySelectorAll('[data-line]')];
        expect(rows.map((row) => row.textContent)).toEqual([
          '0000  48 69 20 74 68 65 72 65',
          '0008  21',
        ]);
        expect(rows.map((row) => row.nextSibling?.textContent)).toEqual(['Hi there', '!']);
      });
    });

    describe('Field that refers to another frame', () => {
      it('opens that frame, with focus on its title', async () => {
        await capture();
        await open(3);
        await press(button('Go to frame 1'));
        expect(title().textContent).toBe('1 MLE Info 1');
        expect(document.activeElement).toBe(title());
      });

      it('knows its title also when the filter hides it', async () => {
        await capture();
        act(() => setFilter('every 3'));
        await live.pass();
        await open(3);
        await press(button('Go to frame 1'));
        expect(title().textContent).toBe('1 MLE Info 1');
      });
    });

    describe('"Previous" and "Next"', () => {
      it('go through the filtered list, and are off at its ends', async () => {
        await capture();
        act(() => setFilter('every 2'));
        await live.pass();
        await open(2);
        expect(button('Previous').getAttribute('aria-disabled')).toBe('true');
        await press(button('Next'));
        expect(title().textContent).toBe('4 MLE Info 4');
        expect(button('Previous').getAttribute('aria-disabled')).toBe('false');
        await press(button('Next'));
        expect(title().textContent).toBe('6 MLE Info 6');
        expect(button('Next').getAttribute('aria-disabled')).toBe('true');
        await press(button('Next'));
        expect(title().textContent).toBe('6 MLE Info 6');
        await press(button('Previous'));
        expect(title().textContent).toBe('4 MLE Info 4');
      });

      it('keep focus and announce the new title', async () => {
        await capture();
        await open(2);
        const said = screen.getByTestId('frame-announcer');
        expect(said.textContent).toBe('');
        await press(button('Next'));
        expect(document.activeElement).toBe(button('Next'));
        expect(said.textContent).toBe('3 MLE Info 3');
      });

      it('stay on the tab that is open', async () => {
        await capture();
        await open(2);
        await press(tab('Bytes'));
        await press(button('Next'));
        expect(tab('Bytes').getAttribute('aria-selected')).toBe('true');
      });
    });

    describe('"All frames"', () => {
      it.each([
        ['the button', () => press(button('All frames'))],
        ['Back', back],
      ])('shows the list where it was left, with focus on that frame (%s)', async (_, goBack) => {
        await capture(100);
        act(() => {
          (list() as HTMLElement).scrollTop = 40 * ROW + 20;
          fireEvent.scroll(list() as HTMLElement);
        });
        await live.pass();
        await open(45);
        await live.arrive(10);
        await goBack();
        expect(list()?.scrollTop).toBe(40 * ROW + 20);
        expect(document.activeElement).toBe(list());
        const active = list()?.getAttribute('aria-activedescendant') ?? '';
        expect(document.getElementById(active)?.textContent).toContain('Info 45');
        expect(session.phase.value).toBe('capturing');
        expect(screen.queryByRole('dialog')).toBeNull();
      });

      it('brings a frame reached with "Next" into view', async () => {
        await capture(100);
        await open(100);
        for (let i = 0; i < 15; i++) await press(button('Previous'));
        await press(button('All frames'));
        expect(list()?.scrollTop).toBe(84 * ROW);
      });
    });

    describe('Analyzer stopped, older frames gone, ended', () => {
      it('shows the message about the analyzer, with its buttons', async () => {
        await capture();
        await live.crash();
        expect(seen('The packet analyzer stopped')).toBeTruthy();
        expect(seen('Not decoding')).toBeTruthy();
        expect(button('Restart analyzer')).toBeTruthy();
        expect(button('Save .pcap')).toBeTruthy();
        expect(button('Stop')).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'More' })).toBeNull();
      });

      it('says that older frames have left', async () => {
        await capture(20, SMALL);
        expect(seen(/^10 older frames have left this page/)).toBeTruthy();
      });

      it('shows the end with its buttons, and "Filter help" in place of "More"', async () => {
        await capture();
        await live.end();
        expect(seen(/^6 frames in/)).toBeTruthy();
        for (const name of ['Save .pcap', 'New capture', 'Filter help'])
          expect(button(name)).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'More' })).toBeNull();
      });

      it('says on the screen of a frame that it has left', async () => {
        await capture(6, SMALL);
        await open(2);
        await live.arrive(15);
        expect(seen('This frame has left the page.')).toBeTruthy();
        expect(title().textContent).toBe('2 MLE Info 2');
      });

      it('shows on the screen of a frame that the capture has ended', async () => {
        await capture();
        await open(2);
        await live.end();
        expect(seen('Ended')).toBeTruthy();
      });
    });

    describe('Turned to a wide screen with a frame open', () => {
      it('keeps the frame selected', async () => {
        await capture();
        await open(3);
        act(() => turn(false));
        await live.pass();
        expect(list()).toBeTruthy();
        expect(screen.getByRole('heading', { name: 'Frame 3' })).toBeTruthy();
        expect(decode.selected.value?.number).toBe(3);
        act(() => turn(true));
        await live.pass();
        expect(title().textContent).toBe('3 MLE Info 3');
      });

      it('leaves a frame that was only selected on the wide screen in the list', async () => {
        act(() => turn(false));
        await capture();
        act(() => selectFrame(3));
        await live.pass();
        act(() => turn(true));
        await live.pass();
        expect(list()).toBeTruthy();
      });
    });
  });
});
