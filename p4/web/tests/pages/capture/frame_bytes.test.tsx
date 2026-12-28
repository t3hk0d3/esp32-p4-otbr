import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it } from 'vitest';
import { FrameBytes } from '../../../src/pages/capture/frame_bytes';
import type { FieldView, FrameView } from '../../../src/pages/capture/frame_refs';

const bytes = (n: number) => Uint8Array.from({ length: n }, (_, i) => i);
const VIEW: FrameView = {
  number: 7,
  views: [
    { name: 'Frame (20 bytes)', bytes: bytes(20) },
    { name: 'Decrypted IEEE 802.15.4 payload (18 bytes)', bytes: bytes(18) },
    { name: 'Reassembled 6LoWPAN (4 bytes)', bytes: bytes(4) },
  ],
  fields: [],
};
const field = (view: number, start: number, length: number): FieldView => ({
  label: 'x',
  start,
  length,
  view,
  reference: null,
  filter: '',
  children: [],
});
const show = (selected: FieldView | null = null, perRow: 8 | 16 = 16) => (
  <FrameBytes view={VIEW} selected={selected} perRow={perRow} />
);
const tabs = () => screen.getAllByRole('tab');
const open = () => tabs().find((tab) => tab.getAttribute('aria-selected') === 'true')?.textContent;
const panel = () => screen.getByRole('tabpanel');
const lines = () => [...panel().querySelectorAll('[data-line]')].map((l) => l.textContent);
const marked = () => [...panel().querySelectorAll('mark')].map((m) => m.textContent?.trim());

afterEach(cleanup);

describe('frame_bytes', () => {
  describe('render', () => {
    describe('Several byte views', () => {
      it('has a tab for each, in their order', () => {
        render(show());
        expect(tabs().map((tab) => tab.textContent)).toEqual([
          'Raw',
          'Decrypted IEEE 802.15.4 payload',
          'Reassembled 6LoWPAN',
        ]);
        expect(open()).toBe('Raw');
        expect(panel().getAttribute('aria-labelledby')).toBe(tabs()[0]?.id);
      });

      it('is one Tab stop, used with the arrow keys', () => {
        render(show());
        tabs()[0]?.focus();
        const press = (key: string) =>
          fireEvent.keyDown(document.activeElement as Element, { key });
        press('ArrowRight');
        expect(open()).toBe('Decrypted IEEE 802.15.4 payload');
        expect(document.activeElement).toBe(tabs()[1]);
        expect(tabs().map((tab) => tab.tabIndex)).toEqual([-1, 0, -1]);
        press('End');
        expect(open()).toBe('Reassembled 6LoWPAN');
        press('ArrowRight');
        expect(open()).toBe('Raw');
        press('ArrowLeft');
        expect(open()).toBe('Reassembled 6LoWPAN');
        press('Home');
        expect(open()).toBe('Raw');
      });
    });

    it('shows the bytes in rows with their place', () => {
      render(show());
      expect(lines()).toEqual([
        '0000  00 01 02 03 04 05 06 07  08 09 0a 0b 0c 0d 0e 0f',
        '0010  10 11 12 13',
      ]);
      cleanup();
      render(show(null, 8));
      expect(lines()).toEqual([
        '0000  00 01 02 03 04 05 06 07',
        '0008  08 09 0a 0b 0c 0d 0e 0f',
        '0010  10 11 12 13',
      ]);
    });

    describe('Field selected', () => {
      it('opens its byte view and marks its bytes', () => {
        const { rerender } = render(show());
        rerender(show(field(1, 14, 3)));
        expect(open()).toBe('Decrypted IEEE 802.15.4 payload');
        expect(marked()).toEqual(['0e 0f', '10']);
      });

      it('leaves the tab a person opens afterwards, where nothing is marked', () => {
        render(show(field(1, 0, 2)));
        fireEvent.click(tabs()[0] as Element);
        expect(open()).toBe('Raw');
        expect(marked()).toEqual([]);
        fireEvent.click(tabs()[1] as Element);
        expect(marked()).toEqual(['00 01']);
      });
    });

    describe('Field without bytes', () => {
      it('marks nothing and stays on the tab', () => {
        const { rerender } = render(show());
        fireEvent.click(tabs()[2] as Element);
        rerender(show(field(0, 0, 0)));
        expect(open()).toBe('Reassembled 6LoWPAN');
        expect(marked()).toEqual([]);
      });
    });
  });
});
