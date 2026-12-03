import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, render, screen, within } from '@testing-library/preact';
import { afterEach, describe, expect, it } from 'vitest';
import type { Health, StripSegment } from '../../src/shell/status_logic';
import { StatusStrip } from '../../src/shell/status_strip';

afterEach(cleanup);

function segments(health: Health, title: string): [StripSegment, StripSegment, StripSegment] {
  return [
    { id: 'board', health, title, line: 'Up 2 h 3 min', href: '/ui/board' },
    {
      id: 'thread',
      health: 'ok',
      title: 'Thread router',
      line: 'home, channel 15',
      href: '/ui/thread/network',
    },
    {
      id: 'zigbee',
      health: 'off',
      title: 'Zigbee off',
      line: 'No radio runs Zigbee',
      href: '/ui/zigbee',
    },
  ];
}

describe('StatusStrip', () => {
  describe('on each health', () => {
    const cases: Array<[Health, string]> = [
      ['ok', 'Board OK'],
      ['warn', 'Thread starting'],
      ['fault', 'Board fault'],
      ['off', 'Thread off'],
      ['unknown', 'No answer from the board'],
    ];
    for (const [health, title] of cases) {
      it(`shows the ${health} light and the title text (status is never colour alone)`, () => {
        render(<StatusStrip segments={segments(health, title)} />);
        const link = screen.getByRole('link', { name: new RegExp(`^${title}`) });
        expect(link.querySelector(`[data-health="${health}"]`)).not.toBeNull();
        expect(within(link).getByText(title)).toBeTruthy();
      });
    }
  });

  describe('on a segment', () => {
    it('shows its line and links to its page', () => {
      render(<StatusStrip segments={segments('ok', 'Board OK')} />);
      const board = screen.getByRole('link', { name: /^Board OK/ });
      expect(board.getAttribute('href')).toBe('/ui/board');
      expect(within(board).getByText('Up 2 h 3 min')).toBeTruthy();
      expect(screen.getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual([
        '/ui/board',
        '/ui/thread/network',
        '/ui/zigbee',
      ]);
    });

    it('renders board text as text, never as markup', () => {
      const { container } = render(
        <StatusStrip segments={segments('ok', '<img src=x onerror=alert(1)>')} />,
      );
      expect(container.querySelector('img')).toBeNull();
      expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeTruthy();
    });

    it('is a labelled region', () => {
      render(<StatusStrip segments={segments('ok', 'Board OK')} />);
      expect(screen.getByRole('region', { name: 'Status' })).toBeTruthy();
    });
  });

  describe('on keyboard focus', () => {
    it('draws the focus ring inside the segment, where the strip does not clip it', () => {
      const css = readFileSync(resolve(process.cwd(), 'src/shell/status_strip.module.css'), 'utf8');
      expect(css).toMatch(/\.segment:focus-visible\s*\{[^}]*outline-offset:\s*-\d/);
    });
  });
});
