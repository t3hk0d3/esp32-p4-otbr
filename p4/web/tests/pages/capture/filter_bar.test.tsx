import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearFilters, captureDecode as decode } from '../../../src/pages/capture/capture_decode';
import { FilterBar } from '../../../src/pages/capture/filter_bar';
import { ACK, CONTROL } from './fake_analyzer';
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
const box = () => screen.getByLabelText('Filter') as HTMLInputElement;
const type = (value: string) => fireEvent.input(box(), { target: { value } });
const enter = async () => {
  fireEvent.submit(box().form as HTMLFormElement);
  await live.pass();
};
const shown = () => decode.rows.value.items.map((row) => row.number);
const said = () => screen.getByRole('status').textContent;
const quick = (name: string) => screen.getByRole('button', { name });

beforeEach(async () => {
  live.setUp();
  render(<FilterBar compact={false} />);
  await live.begin();
  await live.arrive(6);
});
afterEach(() => {
  cleanup();
  live.tearDown();
});

describe('filter_bar', () => {
  describe('typed filter', () => {
    it('applies when typing pauses', async () => {
      type('every');
      await live.pass(100);
      type('every 2');
      await live.pass(100);
      expect(shown()).toEqual([1, 2, 3, 4, 5, 6]);
      await live.pass(500);
      expect(shown()).toEqual([2, 4, 6]);
      expect(live.analyzer.log.filter((r) => r.startsWith('check'))).toEqual(['check every 2']);
    });

    it('applies at once on Enter, and once', async () => {
      type('every 3');
      await enter();
      expect(shown()).toEqual([3, 6]);
      await live.pass(1000);
      expect(live.analyzer.log.filter((r) => r.startsWith('check'))).toEqual(['check every 3']);
    });

    describe('Invalid', () => {
      it('shows the reason, marks the field and keeps the rows', async () => {
        type('every 2');
        await enter();
        type('nonsense');
        await live.pass(1000);
        const problem = screen.getByText(/^Not a valid filter: "nonsense" is no filter/);
        expect(box().getAttribute('aria-invalid')).toBe('true');
        expect(box().getAttribute('aria-describedby')).toBe(problem.id);
        expect(shown()).toEqual([2, 4, 6]);
        expect(problem.textContent).toContain('The list still shows the frames for "every 2".');
        type('every 3');
        await live.pass(1000);
        expect(box().getAttribute('aria-invalid')).toBeNull();
        expect(screen.queryByText(/Not a valid filter/)).toBeNull();
      });

      it('says that the list has no typed filter when none was valid before', async () => {
        type('nonsense');
        await live.pass(1000);
        expect(
          screen.getByText(/The list is shown without it\. "Filter help" has examples\.$/),
        ).toBeTruthy();
      });

      it('announces it on Enter or when the field is left, not after a pause', async () => {
        type('nonsense');
        await live.pass(1000);
        expect(said()).toBe('');
        await enter();
        expect(said()).toContain('Not a valid filter');
        type('nonsense 2');
        await live.pass(1000);
        expect(said()).toBe('');
        fireEvent.blur(box());
        expect(said()).toContain('"nonsense 2" is no filter');
      });
    });

    it('is emptied when the filters are cleared elsewhere', async () => {
      type('every 2');
      await enter();
      clearFilters();
      await live.pass();
      expect(box().value).toBe('');
    });
  });

  describe('Clear filter', () => {
    const clear = () => screen.queryByRole('button', { name: 'Clear filter' });

    it('is there only when the field has text', () => {
      expect(clear()).toBeNull();
      type('e');
      expect(clear()).toBeTruthy();
      type('');
      expect(clear()).toBeNull();
    });

    it('empties the field, shows all frames at once and puts the cursor in the field', async () => {
      type('every 2');
      await enter();
      fireEvent.click(clear() as HTMLElement);
      await live.pass();
      expect(box().value).toBe('');
      expect(shown()).toEqual([1, 2, 3, 4, 5, 6]);
      expect(document.activeElement).toBe(box());
    });

    it('leaves the quick filters as they are', async () => {
      type('every 2');
      await enter();
      fireEvent.click(clear() as HTMLElement);
      await live.pass();
      expect(quick('Hide acks').getAttribute('aria-pressed')).toBe('true');
    });

    it('drops a text that has not been applied yet', async () => {
      type('every 2');
      fireEvent.click(clear() as HTMLElement);
      await live.pass(1000);
      expect(box().value).toBe('');
      expect(live.analyzer.log.filter((r) => r.startsWith('check'))).toEqual([]);
    });

    it('does not take the focus from the field when pressed, which would apply the text', () => {
      type('every 2');
      expect(fireEvent.mouseDown(clear() as HTMLElement)).toBe(false);
    });

    it('takes the message about an invalid filter away', async () => {
      type('nonsense');
      await enter();
      fireEvent.click(clear() as HTMLElement);
      await live.pass();
      expect(screen.queryByText(/Not a valid filter/)).toBeNull();
      expect(said()).toBe('');
    });
  });

  describe('quick filters', () => {
    it('switches the filter and says so to assistive technology', async () => {
      expect(quick('Hide acks').getAttribute('aria-pressed')).toBe('true');
      await live.arrive(1, ACK);
      expect(shown()).toEqual([1, 2, 3, 4, 5, 6]);
      fireEvent.click(quick('Hide acks'));
      await live.pass();
      expect(quick('Hide acks').getAttribute('aria-pressed')).toBe('false');
      expect(shown()).toEqual([1, 2, 3, 4, 5, 6, 7]);
      expect(quick('Thread control').getAttribute('aria-pressed')).toBe('false');
      await live.arrive(1, CONTROL);
      fireEvent.click(quick('Thread control'));
      await live.pass();
      expect(shown()).toEqual([8]);
    });
  });

  describe('count', () => {
    it('shows how many of the frames on the page match', async () => {
      expect(screen.getByText('6 of 6 frames')).toBeTruthy();
      type('every 2');
      await enter();
      expect(screen.getByText('3 of 6 frames')).toBeTruthy();
    });
  });

  describe('Pause list', () => {
    it('stops following, and then offers to follow again', async () => {
      fireEvent.click(quick('Pause list'));
      expect(decode.following.value).toBe(false);
      fireEvent.click(quick('Follow new frames'));
      expect(decode.following.value).toBe(true);
      expect(quick('Pause list')).toBeTruthy();
    });

    it('is not there after the end', async () => {
      await live.end();
      expect(screen.queryByRole('button', { name: 'Pause list' })).toBeNull();
    });
  });
});
