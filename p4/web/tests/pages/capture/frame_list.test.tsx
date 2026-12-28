import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  captureDecode as decode,
  selectFrame,
  setFilter,
  setFollowing,
} from '../../../src/pages/capture/capture_decode';
import { restartAnalyzer } from '../../../src/pages/capture/capture_session';
import { FrameList } from '../../../src/pages/capture/frame_list';
import { UNREADABLE } from './fake_analyzer';
import { liveCapture, stubScrolling } from './live_capture';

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
/** Ten rows and the heading. */
const ROW = 34;
const HEIGHT = 11 * ROW;
let restore: () => void;

const grid = () => screen.getByRole('grid', { name: 'Frames' });
const drawn = () => within(grid()).getAllByRole('row').slice(1);
const numbers = () =>
  drawn().map((row) => Number(within(row).getAllByRole('gridcell')[0]?.textContent));
/** The rows in view, and how far the first one is cut off. */
const inView = () => {
  const top = grid().scrollTop;
  const seen = drawn().filter((row) => {
    const at = Number.parseFloat(row.style.top);
    return at + ROW > top && at < top + 10 * ROW;
  });
  const cell = (row?: HTMLElement) =>
    Number(row && within(row).getAllByRole('gridcell')[0]?.textContent);
  return {
    first: cell(seen[0]),
    last: cell(seen.at(-1)),
    at: Number.parseFloat(seen[0]?.style.top ?? '0') - top,
  };
};
const scrollTo = async (top: number) => {
  act(() => {
    grid().scrollTop = top;
    fireEvent.scroll(grid());
  });
  await live.pass();
};
const press = async (key: string, more = {}) => {
  fireEvent.keyDown(grid(), { key, ...more });
  await live.pass();
};
const chosen = () => decode.selected.value?.number;

beforeEach(() => {
  live.setUp();
  restore = stubScrolling(HEIGHT);
  render(<FrameList compact={false} />);
});
afterEach(() => {
  cleanup();
  restore();
  live.tearDown();
});

describe('frame_list', () => {
  describe('render', () => {
    describe('Thousands of frames', () => {
      beforeEach(async () => {
        await live.begin();
        await live.arrive(5000);
      });

      it('draws only the rows in view and a few around them', async () => {
        expect(drawn().length).toBeLessThanOrEqual(30);
        await scrollTo(1000 * ROW);
        expect(drawn().length).toBeLessThanOrEqual(30);
        expect(inView()).toEqual({ first: 1001, last: 1010, at: 0 });
        expect(numbers()[0]).toBe(991);
      });

      it('scrolls as long as all of them, and says how many there are', () => {
        expect(grid().scrollHeight).toBe(5001 * ROW);
        expect(grid().getAttribute('aria-rowcount')).toBe('5001');
        expect(drawn().at(-1)?.getAttribute('aria-rowindex')).toBe('5001');
      });

      it('asks for no rows while those it has are enough', async () => {
        await scrollTo(1000 * ROW);
        live.analyzer.log.length = 0;
        await scrollTo(1005 * ROW);
        expect(live.analyzer.log).toEqual([]);
        await scrollTo(1015 * ROW);
        expect(live.analyzer.log).toEqual(['rows 1005 30']);
      });
    });

    it('has a heading for each column, and a row with number, time and info', async () => {
      await live.begin();
      await live.arrive(2);
      expect(screen.getAllByRole('columnheader').map((c) => c.textContent)).toEqual([
        'No.',
        'Time',
        'Source',
        'Destination',
        'Protocol',
        'RSSI',
        'Info',
      ]);
      const cells = within(drawn()[1] as HTMLElement).getAllByRole('gridcell');
      expect(cells.map((c) => c.textContent)).toEqual([
        '2',
        '1.000',
        '2',
        '',
        '',
        '',
        'Reassembled in #2',
      ]);
    });

    it('shows the RSSI without its unit', async () => {
      await live.begin();
      const { rows } = live.analyzer;
      live.analyzer.rows = async (...args) => {
        const answer = await rows(...args);
        return { ...answer, rows: answer.rows.map((r) => ({ ...r, rssi: '-48 dBm' })) };
      };
      await live.arrive(1);
      expect(within(drawn()[0] as HTMLElement).getAllByRole('gridcell')[5]?.textContent).toBe(
        '-48',
      );
    });

    describe('New frames while following', () => {
      it('stays at the end', async () => {
        await live.begin();
        await live.arrive(50);
        expect(inView().last).toBe(50);
        await live.arrive(7);
        expect(inView().last).toBe(57);
        // The browser reports the scrolling the list did itself.
        fireEvent.scroll(grid());
        expect(decode.following.value).toBe(true);
      });
    });

    describe('New frames while a finger is on the list', () => {
      it('stays where it is until the finger is gone', async () => {
        await live.begin();
        await live.arrive(40);
        const grid = screen.getByRole('grid');
        const at = grid.scrollTop;
        expect(at).toBeGreaterThan(0);
        fireEvent.touchStart(grid, { touches: [{ clientY: 100 }] });
        await live.arrive(5);
        expect(grid.scrollTop).toBe(at);
        fireEvent.touchEnd(grid, { touches: [] });
        await live.arrive(5);
        expect(grid.scrollTop).toBe(grid.scrollHeight - grid.clientHeight);
      });
    });

    describe('Scrolled up, or a frame selected', () => {
      beforeEach(async () => {
        await live.begin();
        await live.arrive(50);
      });

      it('stops following and stays where it is', async () => {
        await scrollTo(20 * ROW + 5);
        expect(decode.following.value).toBe(false);
        await live.arrive(10);
        expect(inView()).toEqual({ first: 21, last: 31, at: -5 });
      });

      it('does so too on a click', async () => {
        const before = inView();
        fireEvent.click(screen.getByText('Reassembled in #45'));
        await live.pass();
        expect(chosen()).toBe(45);
        expect(decode.following.value).toBe(false);
        await live.arrive(10);
        expect(inView()).toEqual(before);
      });

      it('does not follow again because fewer frames match', async () => {
        await scrollTo(20 * ROW);
        act(() => setFilter('every 25'));
        await live.pass();
        fireEvent.scroll(grid());
        expect(decode.following.value).toBe(false);
      });
    });

    describe('Scrolled back to the end, or following switched on', () => {
      beforeEach(async () => {
        await live.begin();
        await live.arrive(50);
        await scrollTo(0);
      });

      it('follows again when it is scrolled to the end', async () => {
        await scrollTo(41 * ROW);
        expect(decode.following.value).toBe(true);
        await live.arrive(10);
        expect(inView().last).toBe(60);
      });

      it('goes to the end when following is switched on', async () => {
        act(() => setFollowing(true));
        await live.pass();
        expect(inView().last).toBe(50);
      });
    });

    describe('Older frames leave while it does not follow', () => {
      it('keeps the same rows at the same height on the screen', async () => {
        await live.begin({ keep: 100, trimAt: 120, stoppedMax: 200 });
        await live.arrive(110);
        await scrollTo(60 * ROW + 7);
        const before = inView();
        expect(before.first).toBe(61);
        await live.arrive(10);
        expect(decode.counts.value.gone).toBe(20);
        expect(inView()).toEqual(before);
        await scrollTo(grid().scrollTop - ROW);
        expect(inView().first).toBe(60);
      });
    });

    describe('Selected row', () => {
      it('is marked, also for assistive technology', async () => {
        await live.begin();
        await live.arrive(20);
        act(() => selectFrame(15));
        await live.pass();
        const row = drawn().find((r) => r.getAttribute('aria-selected') === 'true');
        expect(row?.textContent).toContain('Reassembled in #15');
        expect(grid().getAttribute('aria-activedescendant')).toBe(row?.id);
        expect(drawn().filter((r) => r.getAttribute('aria-selected') === 'true')).toHaveLength(1);
      });

      it('is brought into view when something else selects it', async () => {
        await live.begin();
        await live.arrive(200);
        act(() => selectFrame(30));
        await live.pass();
        expect(inView().first).toBe(30);
        act(() => selectFrame(90));
        await live.pass();
        expect(inView().last).toBe(90);
      });
    });

    describe('Frame that was left out', () => {
      it('says so in place of its info', async () => {
        await live.begin();
        await live.arrive(3);
        await live.crash();
        await act(() => restartAnalyzer());
        await live.pass(1000);
        expect(drawn().at(-1)?.textContent).toContain('Left out of decoding');
      });
    });

    describe('Frame that no key has opened', () => {
      it('is marked before its info, and only that one', async () => {
        await live.begin();
        await live.arrive(2);
        await live.arrive(1, UNREADABLE);
        expect(drawn().map((r) => r.textContent?.includes('Encrypted'))).toEqual([
          false,
          false,
          true,
        ]);
        expect(drawn()[2]?.textContent).toContain('Encrypted Reassembled in #3');
      });
    });

    describe('Long address', () => {
      it('gives way in its middle: its end, where devices differ, is a part that is never cut', async () => {
        await live.begin();
        const { rows } = live.analyzer;
        const ADDRESS = 'fd11:2233:4455::ff:fe00:800';
        live.analyzer.rows = async (...args) => {
          const answer = await rows(...args);
          return {
            ...answer,
            rows: answer.rows.map((r) => ({ ...r, source: ADDRESS, destination: 'Broadcast' })),
          };
        };
        await live.arrive(1);
        const [, , source, destination] = within(drawn()[0] as HTMLElement).getAllByRole(
          'gridcell',
        );
        expect(source?.textContent).toBe(ADDRESS);
        expect(source?.title).toBe(ADDRESS);
        expect(source?.querySelector('[data-end]')?.textContent).toBe(':fe00:800');
        expect(destination?.textContent).toBe('Broadcast');
        expect(destination?.querySelector('[data-end]')).toBeNull();
      });
    });

    describe('Info with HTML in it', () => {
      it('shows it as text', async () => {
        await live.begin();
        const { rows } = live.analyzer;
        live.analyzer.rows = async (...args) => {
          const answer = await rows(...args);
          return { ...answer, rows: answer.rows.map((r) => ({ ...r, info: '<img src=x>' })) };
        };
        await live.arrive(1);
        expect(screen.getByText('<img src=x>')).toBeTruthy();
        expect(grid().querySelector('img')).toBeNull();
      });
    });
  });

  describe('keyboard', () => {
    beforeEach(async () => {
      await live.begin();
      await live.arrive(100);
    });

    it('selects a frame with the arrow keys and brings it into view', async () => {
      act(() => selectFrame(91));
      await live.pass();
      await press('ArrowDown');
      expect(chosen()).toBe(92);
      await press('ArrowUp');
      await press('ArrowUp');
      expect(chosen()).toBe(90);
      expect(inView().first).toBe(90);
    });

    it('goes on from the selected frame while the list followed, and stays there', async () => {
      act(() => selectFrame(95));
      await live.pass();
      act(() => setFollowing(true));
      await live.pass();
      await press('ArrowUp');
      expect(chosen()).toBe(94);
      expect(decode.following.value).toBe(false);
      await live.arrive(20);
      expect(inView().first).toBeLessThanOrEqual(94);
      expect(inView().last).toBeGreaterThanOrEqual(94);
    });

    it('keeps the selected frame at its height when the filter is emptied', async () => {
      setFilter('every 5');
      await live.pass();
      act(() => selectFrame(50));
      await live.pass();
      const heightOf = (number: number) => {
        const at = drawn().find((r) => r.textContent?.includes(`in #${number}`))?.style.top;
        return Number.parseFloat(at ?? 'NaN') - grid().scrollTop;
      };
      const before = heightOf(50);
      setFilter('');
      await live.pass();
      expect(heightOf(50)).toBe(before);
    });

    it('goes a page, and to both ends', async () => {
      act(() => selectFrame(91));
      await live.pass();
      await press('PageUp');
      expect(chosen()).toBe(81);
      expect(inView().first).toBe(81);
      await press('PageDown');
      expect(chosen()).toBe(91);
      await press('Home');
      expect(chosen()).toBe(1);
      expect(inView().first).toBe(1);
      await press('End');
      expect(chosen()).toBe(100);
      expect(inView().last).toBe(100);
    });

    it('begins with a row in view when none is selected', async () => {
      await scrollTo(50 * ROW);
      await press('ArrowDown');
      expect(chosen()).toBe(51);
    });

    it('goes to an end also when none is selected', async () => {
      await press('Home');
      expect(chosen()).toBe(1);
    });

    it('leaves other keys and shortcuts alone', async () => {
      const ev = new KeyboardEvent('keydown', {
        key: 'Home',
        ctrlKey: true,
        cancelable: true,
        bubbles: true,
      });
      grid().dispatchEvent(ev);
      expect(ev.defaultPrevented).toBe(false);
      await press('a');
      expect(decode.selected.value).toBeNull();
    });

    it('is one Tab stop', () => {
      expect(grid().tabIndex).toBe(0);
      expect(grid().querySelectorAll('[tabindex], button, a, input')).toHaveLength(0);
    });
  });
});
