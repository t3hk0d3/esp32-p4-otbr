import { act, cleanup, fireEvent, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { u } from './fixtures';
import { board, card, FW_STATUS, line, open, paths, posts, settle, setup } from './harness';

beforeEach(() => {
  setup();
  board.updates = [u({ checked_age_s: 30 })];
});
afterEach(() => {
  act(() => cleanup());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const JUMPER = { ...FW_STATUS, jumper: { present: true } };
const rec = () => card('Radio recovery');

describe('RecoveryCard', () => {
  describe('On the jumper not fitted', () => {
    it('shows the jumper link text and no Recover button', async () => {
      await open();
      expect(rec().getByText('Jumper not fitted')).toBeTruthy();
      expect(rec().getByRole('link', { name: 'How to fit the jumper' })).toBeTruthy();
      expect(rec().queryByRole('button', { name: 'Recover radio' })).toBeNull();
    });
  });

  describe('On the jumper fitted', () => {
    it('Recover confirmed POSTs, shows the detail and refreshes the store', async () => {
      board.post = () => ({ status: 200, body: { recovered: true, detail: 'base rewritten' } });
      await open(JUMPER);
      expect(rec().getByText('Jumper fitted')).toBeTruthy();
      fireEvent.click(rec().getByRole('button', { name: 'Recover radio' }));
      await settle();
      const dialog = screen.getByRole('dialog');
      expect(dialog.textContent).toContain(
        'Rewrite the radio co-processor base image over the maintenance jumper?',
      );
      fireEvent.click(within(dialog).getAllByRole('button').at(-1) as HTMLElement);
      await settle();
      expect(posts()).toEqual(['POST /device/radio/recover']);
      expect(line('recover-message').textContent).toBe('base rewritten');
      expect(paths()).toContain('GET /device/status');
    });

    it('without a detail says Done.', async () => {
      board.post = () => ({ status: 200, body: { recovered: true } });
      await open(JUMPER);
      fireEvent.click(rec().getByRole('button', { name: 'Recover radio' }));
      await settle();
      fireEvent.click(
        within(screen.getByRole('dialog')).getAllByRole('button').at(-1) as HTMLElement,
      );
      await settle();
      expect(line('recover-message').textContent).toBe('Done.');
    });

    it('cancelled sends nothing', async () => {
      await open(JUMPER);
      fireEvent.click(rec().getByRole('button', { name: 'Recover radio' }));
      await settle();
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
      await settle();
      expect(posts()).toEqual([]);
    });

    it('a last failed recovery is named', async () => {
      await open({ ...FW_STATUS, jumper: { present: true, recovery_failed: true } });
      expect(rec().getByText('Jumper fitted, last recovery failed')).toBeTruthy();
    });
  });

  describe('On Show radio console', () => {
    it('GETs the log as text into a pre block', async () => {
      await open(JUMPER);
      expect(screen.queryByTestId('radio-log')).toBeNull();
      fireEvent.click(rec().getByRole('button', { name: 'Show radio console' }));
      await settle();
      expect(screen.getByTestId('radio-log').textContent).toBe('I (1) boot');
    });

    it('"(empty)" for no text; a failure shows in the line', async () => {
      board.log = { status: 200, text: '' };
      await open(JUMPER);
      fireEvent.click(rec().getByRole('button', { name: 'Show radio console' }));
      await settle();
      expect(screen.getByTestId('radio-log').textContent).toBe('(empty)');
      board.log = { status: 412, body: { error: 'no_jumper' } };
      fireEvent.click(rec().getByRole('button', { name: 'Show radio console' }));
      await settle();
      expect(line('recover-message').textContent).toBe(
        'Not possible without the maintenance jumper: no_jumper',
      );
    });
  });
});
