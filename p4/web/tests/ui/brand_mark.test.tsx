import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, render } from '@testing-library/preact';
import { afterEach, describe, expect, it } from 'vitest';
import { BrandMark } from '../../src/ui/brand_mark';

/** The project icon, the source of the favicons (tools/icons.py). */
const SOURCE = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../docs/images/icon.svg');
const SHAPES = 'rect, path, circle';

type Shape = { tag: string; attrs: Record<string, string> };

function shapes(svg: Element): Shape[] {
  return [...svg.querySelectorAll(SHAPES)].map((el) => ({
    tag: el.tagName.toLowerCase(),
    attrs: Object.fromEntries([...el.attributes].map((a) => [a.name, a.value])),
  }));
}

function sourceIcon(): Element {
  const doc = new DOMParser().parseFromString(readFileSync(SOURCE, 'utf8'), 'image/svg+xml');
  return doc.documentElement;
}

afterEach(cleanup);

describe('BrandMark', () => {
  describe('On render', () => {
    it('draws the shapes of docs/images/icon.svg, in its order and on its grid', () => {
      const { container } = render(<BrandMark />);
      const mark = container.querySelector('svg') as SVGSVGElement;
      const source = sourceIcon();
      expect(shapes(source).length).toBeGreaterThan(3);
      expect(shapes(mark)).toEqual(shapes(source));
      expect(mark.getAttribute('viewBox')).toBe(source.getAttribute('viewBox'));
    });

    it('clips the drawing to the rounded tile', () => {
      const { container } = render(<BrandMark />);
      const clip = container.querySelector('clipPath') as Element;
      const group = container.querySelector('g') as Element;
      expect(clip.id).not.toBe('');
      expect(group.getAttribute('clip-path')).toBe(`url(#${clip.id})`);
    });

    it('is decorative: hidden from assistive technology and not focusable', () => {
      const { container } = render(<BrandMark />);
      const mark = container.querySelector('svg') as SVGSVGElement;
      expect(mark.getAttribute('aria-hidden')).toBe('true');
      expect(mark.getAttribute('focusable')).toBe('false');
    });
  });

  describe('On a size', () => {
    it('is 20 px square by default and takes another size', () => {
      const { container, rerender } = render(<BrandMark />);
      const mark = container.querySelector('svg') as SVGSVGElement;
      expect([mark.getAttribute('width'), mark.getAttribute('height')]).toEqual(['20', '20']);
      rerender(<BrandMark size={32} />);
      expect([mark.getAttribute('width'), mark.getAttribute('height')]).toEqual(['32', '32']);
    });
  });
});
