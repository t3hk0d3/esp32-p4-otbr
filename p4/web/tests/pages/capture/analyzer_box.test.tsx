import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AnalyzerBox } from '../../../src/pages/capture/analyzer_box';
import type { LoadFailure } from '../../../src/pages/capture/analyzer_types';
import {
  type LoadState,
  resetSession,
  captureSession as session,
} from '../../../src/pages/capture/capture_session';

const actions = vi.hoisted(() => ({
  loadAnalyzer: vi.fn(),
  cancelLoad: vi.fn(),
  restartAnalyzer: vi.fn(),
}));
vi.mock('../../../src/pages/capture/capture_session', async (original) => ({
  ...(await original<object>()),
  ...actions,
}));

const saveToFile = vi.fn();
const ready = vi.fn();
const open = (load?: LoadState) => {
  if (load) session.load.value = load;
  render(<AnalyzerBox onSaveToFile={saveToFile} onReady={ready} />);
};
const become = (load: LoadState, analyzer: typeof session.analyzer.value = 'none') =>
  act(() => {
    session.load.value = load;
    session.analyzer.value = analyzer;
  });
const failed = (failure: LoadFailure): LoadState => ({ state: 'failed', failure });
const button = (name: string) => screen.queryByRole('button', { name });
const box = () => screen.getByTestId('analyzer-box').textContent ?? '';
const NO_CAPTURE = 'No capture has started';
const LOAD = 'Load packet analyzer';

beforeEach(() => {
  resetSession();
  vi.clearAllMocks();
});
afterEach(() => {
  cleanup();
  resetSession();
});

describe('analyzer_box', () => {
  describe('render', () => {
    describe('Not loaded', () => {
      it('names the size and where it comes from, and loads on a press only', () => {
        open();
        expect(box()).toContain('It is a 22 MB download from cdn.jsdelivr.net');
        expect(actions.loadAnalyzer).not.toHaveBeenCalled();
        fireEvent.click(button(LOAD) as HTMLElement);
        expect(actions.loadAnalyzer).toHaveBeenCalledTimes(1);
      });
    });

    describe('Loading', () => {
      it('shows how much has come, with a progress bar and "Cancel"', () => {
        open({ state: 'loading', done: 14_300_000, total: 22_400_000 });
        expect(box()).toContain('14 of 22 MB from cdn.jsdelivr.net');
        const bar = screen.getByRole('progressbar');
        expect(bar.getAttribute('aria-valuenow')).toBe('64');
        expect(bar.getAttribute('aria-valuetext')).toBe('14 of 22 MB');
        fireEvent.click(button('Cancel') as HTMLElement);
        expect(actions.cancelLoad).toHaveBeenCalledTimes(1);
      });

      it('names the size also before the first byte', () => {
        open({ state: 'loading', done: 0, total: 0 });
        expect(box()).toContain('0 of 22 MB');
      });

      it('moves focus to "Cancel", and back when it was cancelled', () => {
        open();
        button(LOAD)?.focus();
        become({ state: 'loading', done: 0, total: 0 });
        expect(document.activeElement).toBe(button('Cancel'));
        become({ state: 'starting' });
        expect(document.activeElement).toBe(button('Cancel'));
        become({ state: 'idle' });
        expect(document.activeElement).toBe(button(LOAD));
      });
    });

    describe('Downloaded, starting', () => {
      it('says so', () => {
        open({ state: 'starting' });
        expect(box()).toContain('Downloaded. Starting the analyzer…');
      });
    });

    describe('Unreachable', () => {
      const load = failed({ kind: 'unreachable', detail: 'https://cdn/x: No data for 15 s' });

      it('says that no capture has started and that Thread keeps running', () => {
        open(load);
        expect(screen.getByRole('heading', { name: 'The packet analyzer could not be loaded' }));
        expect(box()).toContain('Your browser got no answer from cdn.jsdelivr.net.');
        expect(box()).toContain(`${NO_CAPTURE}, and the Thread network keeps running.`);
      });

      it('offers "Try again" and "Save to a file instead"', () => {
        open(load);
        fireEvent.click(button('Try again') as HTMLElement);
        expect(actions.loadAnalyzer).toHaveBeenCalledTimes(1);
        fireEvent.click(button('Save to a file instead') as HTMLElement);
        expect(saveToFile).toHaveBeenCalledTimes(1);
      });

      it('has the address and the reason under "Details"', () => {
        open(load);
        const details = screen.getByText('Details').closest('details');
        expect(details?.open).toBe(false);
        expect(details?.textContent).toContain('https://cdn/x: No data for 15 s');
      });

      it("moves focus to the error's title, but not away from another field", () => {
        open();
        button(LOAD)?.focus();
        become({ state: 'loading', done: 0, total: 0 });
        become(load);
        expect(document.activeElement?.textContent).toBe('The packet analyzer could not be loaded');

        const field = document.body.appendChild(document.createElement('input'));
        become({ state: 'loading', done: 0, total: 0 });
        field.focus();
        become(load);
        expect(document.activeElement).toBe(field);
        field.remove();
      });
    });

    describe('CDN answered with an error', () => {
      it('names the HTTP status, not "no answer"', () => {
        open(failed({ kind: 'unreachable', detail: 'x', status: 503 }));
        expect(box()).toContain('cdn.jsdelivr.net answered with an error (HTTP 503).');
        expect(box()).not.toContain('no answer');
        expect(button('Try again')).not.toBeNull();
      });
    });

    describe('Refused', () => {
      it('says so, with the same buttons', () => {
        open(failed({ kind: 'refused', detail: 'wiregasm.js: checksum does not match' }));
        expect(screen.getByRole('heading', { name: 'The packet analyzer was refused' }));
        expect(box()).toContain('is not the one this firmware expects');
        expect(box()).toContain(NO_CAPTURE);
        expect(button('Try again')).not.toBeNull();
        expect(button('Save to a file instead')).not.toBeNull();
      });
    });

    describe('Unsupported', () => {
      it('says so and offers only "Save to a file instead"', () => {
        open(failed({ kind: 'unsupported', detail: 'x' }));
        expect(
          screen.getByRole('heading', { name: 'This browser cannot run the packet analyzer' }),
        );
        expect(box()).toContain('Close other tabs, reload this page and try again.');
        expect(box()).toContain(NO_CAPTURE);
        expect(button('Try again')).toBeNull();
        expect(button('Save to a file instead')).not.toBeNull();
      });
    });

    describe('Loaded', () => {
      it('says how long it stays', () => {
        session.analyzer.value = 'running';
        open({ state: 'loaded' });
        expect(box()).toContain('It stays loaded until you close or reload this tab.');
        expect(screen.queryAllByRole('button')).toEqual([]);
      });

      it('hands focus on only when it was in the box', () => {
        open();
        become({ state: 'loading', done: 0, total: 0 });
        become({ state: 'loaded' }, 'running');
        expect(ready).not.toHaveBeenCalled();
        become({ state: 'idle' });
        button(LOAD)?.focus();
        become({ state: 'starting' });
        become({ state: 'loaded' }, 'running');
        expect(ready).toHaveBeenCalledTimes(1);
      });
    });

    describe('Analyzer stopped or restarting', () => {
      it('offers "Restart analyzer"', () => {
        session.analyzer.value = 'stopped';
        open({ state: 'loaded' });
        expect(box()).toContain('The packet analyzer has stopped. Restart it to start a capture.');
        fireEvent.click(button('Restart analyzer') as HTMLElement);
        expect(actions.restartAnalyzer).toHaveBeenCalledTimes(1);
      });

      it('keeps the button, switched off, while it restarts', () => {
        session.analyzer.value = 'restarting';
        open({ state: 'loaded' });
        const restart = button('Restart analyzer') as HTMLElement;
        expect(restart.getAttribute('aria-disabled')).toBe('true');
        fireEvent.click(restart);
        expect(actions.restartAnalyzer).not.toHaveBeenCalled();
        expect(box()).toContain('Starting the analyzer…');
      });
    });
  });
});
