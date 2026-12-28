import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { useState } from 'preact/hooks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureDecode, resetDecode } from '../../../src/pages/capture/capture_decode';
import { FrameFields } from '../../../src/pages/capture/frame_fields';
import type { FieldView, FrameView } from '../../../src/pages/capture/frame_refs';

const field = (label: string, more: Partial<FieldView> = {}): FieldView => ({
  label,
  start: 0,
  length: 0,
  view: 0,
  reference: null,
  filter: '',
  children: [],
  ...more,
});
const VIEW: FrameView = {
  number: 1268,
  views: [],
  fields: [
    field('Frame 1268: 105 bytes', { children: [field('Frame Length: 105')] }),
    field('IEEE 802.15.4 Data'),
    field('Mesh Link Establishment', {
      children: [
        field('Command: Advertisement (4)', { start: 5, length: 1, filter: 'mle.cmd == 4' }),
        field('Leader Data TLV', { children: [field('Weighting: <b>65</b>')] }),
        field('Response In: 1274', { reference: { number: 1274, onPage: true } }),
        field('Request In: 900', { reference: { number: 900, onPage: true } }),
        field('Earlier: 3', { reference: { number: 3, onPage: false } }),
      ],
    }),
  ],
};
const onBytes = vi.fn();
const onReference = vi.fn();
let selected: FieldView | null;
function Fields({ bytes = false }) {
  const [now, setNow] = useState<FieldView | null>(null);
  selected = now;
  return (
    <FrameFields
      view={VIEW}
      selected={now}
      onSelect={setNow}
      onReference={onReference}
      {...(bytes ? { onBytes } : {})}
    />
  );
}
const tree = () => screen.getByRole('tree', { name: 'Fields of frame 1268' });
const items = () => screen.getAllByRole('treeitem');
const labels = () => items().map((item) => item.querySelector('[data-label]')?.textContent);
const item = (label: string) => screen.getByText(label).closest('[role=treeitem]') as HTMLElement;
const press = (...keys: string[]) => {
  for (const key of keys) fireEvent.keyDown(tree(), { key });
};

beforeEach(() => {
  vi.clearAllMocks();
  captureDecode.counts.value = { ...captureDecode.counts.peek(), gone: 1000 };
});
afterEach(() => {
  cleanup();
  resetDecode();
  captureDecode.counts.value = { ...captureDecode.counts.peek(), gone: 0 };
});

describe('frame_fields', () => {
  describe('render', () => {
    it('shows the fields as a tree, with only the innermost protocol open', () => {
      render(<Fields />);
      expect(labels()).toEqual([
        'Frame 1268: 105 bytes',
        'IEEE 802.15.4 Data',
        'Mesh Link Establishment',
        'Command: Advertisement (4)',
        'Leader Data TLV',
        'Response In: 1274',
        'Request In: 900',
        'Earlier: 3',
      ]);
      expect(items().map((i) => i.getAttribute('aria-expanded'))).toEqual([
        'false',
        null,
        'true',
        null,
        'false',
        null,
        null,
        null,
      ]);
      expect(items().map((i) => i.getAttribute('aria-level'))).toEqual([
        '1',
        '1',
        '1',
        '2',
        '2',
        '2',
        '2',
        '2',
      ]);
    });

    it('opens and closes a field with a click on its arrow, and selects with one on its text', () => {
      render(<Fields />);
      fireEvent.click(item('Leader Data TLV').querySelector('[data-toggle]') as Element);
      expect(labels()).toContain('Weighting: <b>65</b>');
      expect(selected).toBeNull();
      fireEvent.click(screen.getByText('Leader Data TLV'));
      expect(selected?.label).toBe('Leader Data TLV');
      expect(item('Leader Data TLV').getAttribute('aria-selected')).toBe('true');
      fireEvent.click(item('Leader Data TLV').querySelector('[data-toggle]') as Element);
      expect(labels()).not.toContain('Weighting: <b>65</b>');
    });

    it('links to a frame on the page by its number in the capture', () => {
      captureDecode.counts.value = { ...captureDecode.counts.peek(), gone: 800 };
      render(<Fields />);
      fireEvent.click(screen.getByRole('button', { name: 'Go to frame 1274' }));
      expect(onReference).toHaveBeenCalledWith(1274);
      expect(screen.getByRole('button', { name: 'Go to frame 900' })).toBeTruthy();
    });

    it('shows the whole text around the link, also where the number comes again', () => {
      const view: FrameView = {
        ...VIEW,
        fields: [
          field('Frame: 1, payload: 0-95 (96 bytes) of 1', {
            reference: { number: 1, onPage: true },
          }),
          field('Piece 12 in frame 2, byte 2', { reference: { number: 2, onPage: true } }),
        ],
      };
      captureDecode.counts.value = { ...captureDecode.counts.peek(), gone: 0 };
      render(
        <FrameFields view={view} selected={null} onSelect={vi.fn()} onReference={onReference} />,
      );
      expect(labels()).toEqual([
        'Frame: 1, payload: 0-95 (96 bytes) of 1',
        'Piece 12 in frame 2, byte 2',
      ]);
      const link = screen.getByRole('button', { name: 'Go to frame 2' });
      expect(link.previousSibling?.textContent).toBe('Piece 12 in frame ');
    });

    it('shows the number of a frame that has left, or left since, without a link', () => {
      render(<Fields />);
      expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
        'Go to frame 1274',
      ]);
      expect(labels()).toContain('Request In: 900');
      expect(labels()).toContain('Earlier: 3');
    });
  });

  describe('Field with a filter selected', () => {
    it.each([false, true])('offers to include and to exclude its value (phone: %s)', (bytes) => {
      render(<Fields bytes={bytes} />);
      expect(screen.queryByRole('button', { name: 'Include this value' })).toBeNull();
      fireEvent.click(item('Command: Advertisement (4)'));
      fireEvent.click(screen.getByRole('button', { name: 'Include this value' }));
      expect(captureDecode.filterText.value).toBe('mle.cmd == 4');
      fireEvent.click(screen.getByRole('button', { name: 'Exclude this value' }));
      expect(captureDecode.filterText.value).toBe('not (mle.cmd == 4)');
    });

    it('offers nothing for a field without a filter', () => {
      render(<Fields />);
      fireEvent.click(screen.getByRole('treeitem', { name: /Response In/ }));
      expect(screen.queryByRole('button', { name: 'Include this value' })).toBeNull();
    });
  });

  describe('keyboard', () => {
    it('is one Tab stop, and says where it is', () => {
      render(<Fields bytes />);
      press('ArrowDown');
      expect(tree().tabIndex).toBe(0);
      expect(tree().getAttribute('aria-activedescendant')).toBe(items()[0]?.id);
      expect([...tree().querySelectorAll('button')].every((b) => b.tabIndex === -1)).toBe(true);
    });

    it('goes up and down the open fields, and to both ends', () => {
      render(<Fields />);
      press('ArrowDown');
      expect(selected?.label).toBe('Frame 1268: 105 bytes');
      press('ArrowDown', 'ArrowDown', 'ArrowDown');
      expect(selected?.label).toBe('Command: Advertisement (4)');
      press('ArrowUp');
      expect(selected?.label).toBe('Mesh Link Establishment');
      press('End');
      expect(selected?.label).toBe('Earlier: 3');
      press('ArrowDown', 'Home', 'ArrowUp');
      expect(selected?.label).toBe('Frame 1268: 105 bytes');
    });

    it('opens with Right and closes with Left, and goes in and out with them', () => {
      render(<Fields />);
      press('Home', 'ArrowRight');
      expect(labels()).toContain('Frame Length: 105');
      expect(selected?.label).toBe('Frame 1268: 105 bytes');
      press('ArrowRight');
      expect(selected?.label).toBe('Frame Length: 105');
      press('ArrowLeft');
      expect(selected?.label).toBe('Frame 1268: 105 bytes');
      press('ArrowLeft');
      expect(labels()).not.toContain('Frame Length: 105');
    });

    it('does on Enter what the "Bytes" button does', () => {
      render(<Fields bytes />);
      press('End', 'Enter');
      expect(onBytes).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByRole('button', { name: 'Bytes' }));
      expect(onBytes).toHaveBeenCalledTimes(2);
      expect(onBytes.mock.calls[0]).toEqual(onBytes.mock.calls[1]);
    });

    it('goes to the frame on Enter where the bytes are always in view', () => {
      render(<Fields />);
      press('End', 'ArrowUp', 'ArrowUp', 'Enter');
      expect(onReference).toHaveBeenCalledWith(1274);
      press('ArrowDown', 'Enter');
      expect(onReference).toHaveBeenCalledTimes(1);
    });
  });
});
