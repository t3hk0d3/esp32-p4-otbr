import { expect, type Page, test } from '@playwright/test';
import { stubMissingAnswers } from './board';

/** The dark page colour, #131B22. */
const DARK_PAGE = 'rgb(19, 27, 34)';

const themeButton = (page: Page) => page.getByRole('button', { name: /^Theme: / });

test.beforeEach(async ({ page }) => {
  await stubMissingAnswers(page);
});

test.describe('theme', () => {
  test.describe('On a stored dark choice', () => {
    test.use({ colorScheme: 'light' });

    test.beforeEach(async ({ page }) => {
      await page.addInitScript(() => {
        localStorage.setItem('otbr.theme', 'dark');
        // What the page says at DOMContentLoaded, read by the test.
        document.addEventListener('DOMContentLoaded', () => {
          const html = document.documentElement;
          Reflect.set(window, 'themeAtDomContentLoaded', html.dataset.theme);
          Reflect.set(
            window,
            'backgroundAtDomContentLoaded',
            getComputedStyle(html).backgroundColor,
          );
        });
      });
      // No app script at all: only the inline script in index.html can set the theme.
      await page.route(/\/ui\/a\/[^/]+\.js$/, (route) => route.abort());
    });

    test('<html data-theme="dark"> is set at DOMContentLoaded, before the app script runs', async ({
      page,
    }) => {
      await page.goto('/ui/');
      expect(await page.evaluate(() => Reflect.get(window, 'themeAtDomContentLoaded'))).toBe(
        'dark',
      );
      await expect(page.locator('#app')).toBeEmpty();
    });

    test('the page background at first paint is the dark page colour', async ({ page }) => {
      await page.goto('/ui/');
      expect(await page.evaluate(() => Reflect.get(window, 'backgroundAtDomContentLoaded'))).toBe(
        DARK_PAGE,
      );
    });
  });

  test.describe('On clicking the theme icon three times', () => {
    test.use({ colorScheme: 'dark' });

    test('goes light -> dark -> system and remembers the choice after a reload', async ({
      page,
    }) => {
      await page.goto('/ui/');
      const html = page.locator('html');
      await expect(themeButton(page)).toHaveAccessibleName(/^Theme: System \(dark\)\./);
      await expect(html).toHaveAttribute('data-theme', 'dark');

      await themeButton(page).click();
      await expect(themeButton(page)).toHaveAccessibleName(/^Theme: Light\./);
      await expect(html).toHaveAttribute('data-theme', 'light');
      await page.reload();
      await expect(themeButton(page)).toHaveAccessibleName(/^Theme: Light\./);
      await expect(html).toHaveAttribute('data-theme', 'light');

      await themeButton(page).click();
      await expect(themeButton(page)).toHaveAccessibleName(/^Theme: Dark\./);
      await expect(html).toHaveAttribute('data-theme', 'dark');
      await page.reload();
      await expect(themeButton(page)).toHaveAccessibleName(/^Theme: Dark\./);

      await themeButton(page).click();
      await expect(themeButton(page)).toHaveAccessibleName(/^Theme: System \(dark\)\./);
      await page.reload();
      await expect(themeButton(page)).toHaveAccessibleName(/^Theme: System \(dark\)\./);
      expect(await page.evaluate(() => localStorage.getItem('otbr.theme'))).toBe('system');
    });
  });

  test.describe('On storage blocked', () => {
    test.use({ colorScheme: 'dark' });

    test('the page renders with the system theme and the icon still cycles', async ({ page }) => {
      await page.addInitScript(() => {
        Object.defineProperty(window, 'localStorage', {
          get() {
            throw new DOMException('blocked', 'SecurityError');
          },
        });
      });
      await page.goto('/ui/');
      const html = page.locator('html');
      await expect(page.getByRole('main').getByRole('heading', { name: 'Overview' })).toHaveCount(
        1,
      );
      await expect(html).toHaveAttribute('data-theme', 'dark');
      await expect(themeButton(page)).toHaveAccessibleName(/^Theme: System \(dark\)\./);

      await themeButton(page).click();
      await expect(themeButton(page)).toHaveAccessibleName(/^Theme: Light\./);
      await expect(html).toHaveAttribute('data-theme', 'light');
      await themeButton(page).click();
      await expect(themeButton(page)).toHaveAccessibleName(/^Theme: Dark\./);
      await expect(html).toHaveAttribute('data-theme', 'dark');
      await themeButton(page).click();
      await expect(themeButton(page)).toHaveAccessibleName(/^Theme: System \(dark\)\./);
    });
  });
});
