import { cleanup, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it } from 'vitest';
import { Row } from '../../src/ui/row';

afterEach(cleanup);

function renderValue(value: string | string[]): HTMLElement {
  const { container } = render(<Row label="Address" value={value} />);
  return container.querySelector('[data-value]') as HTMLElement;
}

describe('Row', () => {
  describe('on a value with colons (an IPv6 address, an EUI-64 with separators)', () => {
    for (const value of [
      'fd8f:b5a1:3cbe:1:c158:979b:6560:a15f',
      'd8:85:ac:ff:fe:f9:cb:4c',
      'fd00::1',
    ]) {
      it(`break opportunities sit only after ':' in ${value}`, () => {
        const el = renderValue(value);
        const breaks = [...el.querySelectorAll('wbr')];
        expect(breaks.length).toBe(value.split(':').length - 1);
        for (const b of breaks) expect(b.previousSibling?.textContent?.endsWith(':')).toBe(true);
      });

      it(`the value ${value} is one selectable unit with exactly its text`, () => {
        const el = renderValue(value);
        expect(el.textContent).toBe(value);
        expect([...el.childNodes].every((n) => n.nodeType === 3 || n.nodeName === 'WBR')).toBe(
          true,
        );
        expect(el.className).toContain('value');
      });
    }
  });

  describe('on a value without colons', () => {
    it('is one text node with no break opportunity', () => {
      const el = renderValue('192.168.1.117');
      expect(el.childNodes.length).toBe(1);
      expect(el.querySelector('wbr')).toBeNull();
    });
  });

  describe('on a list', () => {
    const list = ['fe80::1', 'automatic'];
    it('has one line per entry with exactly its text', () => {
      const el = renderValue(list);
      expect([...el.children].map((line) => line.textContent)).toEqual(list);
    });

    it('each line is a selectable unit, the list is not', () => {
      const el = renderValue(list);
      for (const line of el.children) expect(line.className).toContain('value');
      expect(el.className).not.toContain('value');
    });
  });

  describe('on a label', () => {
    it('shows the label next to the value', () => {
      renderValue('x');
      expect(screen.getByText('Address')).toBeTruthy();
    });
  });
});
