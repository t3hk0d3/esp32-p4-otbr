import { cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WiringDraft } from '../../../src/pages/radios/wired_logic';
import { WiringFields } from '../../../src/pages/radios/wiring_fields';
import { PINS, PINS_FREE } from './fixtures';

afterEach(cleanup);

const DRAFT: WiringDraft = { name: 'H2', tx: '23', rx: '21', rts: '', cts: '', reset: '20' };
const LABELS = {
  tx: 'Board TX → radio RX',
  rx: 'Board RX ← radio TX',
  reset: 'Reset (active low)',
  rts: 'Board RTS → radio CTS',
  cts: 'Board CTS ← radio RTS',
};
const select = (label: string) => screen.getByLabelText(label) as HTMLSelectElement;
const texts = (label: string) => [...select(label).options].map((o) => o.textContent);

function show(over: Partial<Parameters<typeof WiringFields>[0]> = {}) {
  const onChange = vi.fn();
  render(
    <WiringFields
      table={PINS_FREE}
      draft={DRAFT}
      ownId={null}
      disabled={false}
      invalid={null}
      onChange={onChange}
      {...over}
    />,
  );
  return onChange;
}

describe('WiringFields', () => {
  describe('On a pin table', () => {
    it('shows the five dropdowns with their labels, grouped as "Wiring" and "Optional"', () => {
      show();
      const wiring = within(screen.getByRole('group', { name: 'Wiring' }));
      expect(wiring.getByLabelText(LABELS.tx)).toBeTruthy();
      expect(wiring.getByLabelText(LABELS.rx)).toBeTruthy();
      const optional = within(screen.getByRole('group', { name: 'Optional' }));
      expect(optional.getByLabelText(LABELS.reset)).toBeTruthy();
      const flow = within(optional.getByRole('group', { name: 'RTS / CTS' }));
      expect(flow.getByLabelText(LABELS.rts)).toBeTruthy();
      expect(flow.getByLabelText(LABELS.cts)).toBeTruthy();
      expect(screen.getAllByRole('combobox')).toHaveLength(5);
    });
    it('each option reads "Pin <label> · GPIO <n>", greyed ones with their reason', () => {
      show();
      expect(texts(LABELS.rts)).toContain('Pin 19 · GPIO 3');
      const radio = [...select(LABELS.rts).options].find((o) => o.value === '6');
      expect(radio?.textContent).toBe('Pin 15 · GPIO 6 — built-in radio');
      expect(radio?.disabled).toBe(true);
      expect(texts(LABELS.reset)[0]).toBe('— none —');
      expect(texts(LABELS.tx)[0]).toBe('Choose a pin');
    });
    it('each dropdown shows the pick of the draft', () => {
      show();
      expect(select(LABELS.tx).value).toBe('23');
      expect(select(LABELS.rx).value).toBe('21');
      expect(select(LABELS.reset).value).toBe('20');
      expect(select(LABELS.rts).value).toBe('');
    });
    it("a pin of the other wired radio is greyed, one of this radio's is not", () => {
      show({ table: PINS, ownId: 'uart-2', draft: { ...DRAFT, tx: '', rx: '', reset: '' } });
      const other = [...select(LABELS.tx).options].find((o) => o.value === '23');
      expect(other?.textContent).toBe('Pin 7 · GPIO 23 — used by uart-1');
      expect(other?.disabled).toBe(true);
      cleanup();
      show({ table: PINS, ownId: 'uart-1' });
      expect([...select(LABELS.tx).options].find((o) => o.value === '23')?.disabled).toBe(false);
    });
  });

  describe('On inPanel (under a panel titled "Wiring")', () => {
    it('the first group keeps its name, shown to screen readers only', () => {
      show({ inPanel: true });
      const group = screen.getByRole('group', { name: 'Wiring' });
      expect(group.querySelector('legend')?.className).toBe('visually-hidden');
      cleanup();
      show();
      expect(
        screen.getByRole('group', { name: 'Wiring' }).querySelector('legend')?.className,
      ).not.toBe('visually-hidden');
    });
  });

  describe('On a pick', () => {
    it('calls onChange with the draft changed in that role only', () => {
      const onChange = show();
      fireEvent.change(select(LABELS.rts), { target: { value: '3' } });
      expect(onChange).toHaveBeenCalledWith({ ...DRAFT, rts: '3' });
    });
  });

  describe('On "— none —" for an optional role', () => {
    it('calls onChange with that role empty', () => {
      const onChange = show();
      fireEvent.change(select(LABELS.reset), { target: { value: '' } });
      expect(onChange).toHaveBeenCalledWith({ ...DRAFT, reset: '' });
    });
  });

  describe('On invalid="rx"', () => {
    it('the RX dropdown has aria-invalid and the others do not', () => {
      show({ invalid: 'rx' });
      expect(select(LABELS.rx).getAttribute('aria-invalid')).toBe('true');
      for (const l of [LABELS.tx, LABELS.reset, LABELS.rts, LABELS.cts])
        expect(select(l).hasAttribute('aria-invalid')).toBe(false);
    });
  });

  describe('On disabled', () => {
    it('every dropdown is disabled', () => {
      show({ disabled: true });
      for (const s of screen.getAllByRole('combobox'))
        expect((s as HTMLSelectElement).disabled).toBe(true);
    });
  });

  describe('On no pin table', () => {
    it('shows "Reading the board\'s pins…" and no dropdown', () => {
      show({ table: null });
      expect(screen.getByText("Reading the board's pins…")).toBeTruthy();
      expect(screen.queryAllByRole('combobox')).toHaveLength(0);
    });
  });

  describe('On hostile text from the board', () => {
    it('renders it as text', () => {
      const evil = {
        board: 'x',
        mapped: true,
        pins: [
          { gpio: 9, header: '<b>9</b>', usable: false, reason: '<img src=x>', used_by: null },
        ],
      };
      const { container } = render(
        <WiringFields
          table={evil}
          draft={DRAFT}
          ownId={null}
          disabled={false}
          invalid={null}
          onChange={() => {}}
        />,
      );
      expect(container.querySelector('b, img')).toBeNull();
      expect(container.textContent).toContain('Pin <b>9</b> · GPIO 9 — <img src=x>');
    });
  });
});
