import { signal } from '@preact/signals';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it } from 'vitest';
import type { Theme, ThemeChoice } from '../../src/lib/theme';
import { ThemeButton } from '../../src/ui/theme_button';

function fakeTheme(c: ThemeChoice, eff: 'light' | 'dark' = 'dark') {
  let cycles = 0;
  const theme: Theme = {
    choice: signal(c),
    effective: signal(eff),
    cycle: () => {
      cycles += 1;
    },
  };
  return { theme, cycles: () => cycles };
}

afterEach(cleanup);

describe('ThemeButton', () => {
  describe('on each choice', () => {
    const cases: Array<[ThemeChoice, string, string]> = [
      ['system', 'Theme: System (dark). Switch to Light.', 'half'],
      ['light', 'Theme: Light. Switch to Dark.', 'sun'],
      ['dark', 'Theme: Dark. Switch to System.', 'moon'],
    ];
    for (const [choice, name, icon] of cases) {
      describe(`on ${choice}`, () => {
        it(`shows the ${icon} icon`, () => {
          const { theme } = fakeTheme(choice);
          const { container } = render(<ThemeButton theme={theme} />);
          expect(container.querySelector(`svg[data-icon="${icon}"]`)).not.toBeNull();
        });
        it(`has the accessible name "${name}"`, () => {
          const { theme } = fakeTheme(choice);
          render(<ThemeButton theme={theme} />);
          expect(screen.getByRole('button', { name })).toBeTruthy();
        });
      });
    }
    it('names the effective theme in lowercase for system on light', () => {
      const { theme } = fakeTheme('system', 'light');
      render(<ThemeButton theme={theme} />);
      expect(
        screen.getByRole('button', { name: 'Theme: System (light). Switch to Light.' }),
      ).toBeTruthy();
    });
  });
  describe('on click', () => {
    it('cycles once', () => {
      const { theme, cycles } = fakeTheme('light');
      render(<ThemeButton theme={theme} />);
      fireEvent.click(screen.getByRole('button'));
      expect(cycles()).toBe(1);
    });
  });
});
