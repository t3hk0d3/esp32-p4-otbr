import { expect, test } from '@playwright/test';
import { requests, stubMissingAnswers } from './board';

test.use({ viewport: { width: 1280, height: 800 } });

test.beforeEach(async ({ page }) => {
  await stubMissingAnswers(page);
});

const isUpdate = (url: URL) => url.pathname === '/device/update';

test.describe('Firmware update check', () => {
  test('On opening /ui/firmware with a cached update older than 3600 s: exactly one check=true', async ({
    page,
  }) => {
    await page.route(isUpdate, async (route) => {
      const recorded = await route.fetch();
      const body = (await recorded.json()) as Record<string, unknown>;
      const check = new URL(route.request().url()).searchParams.get('check') === 'true';
      await route.fulfill({
        response: recorded,
        json: check
          ? { ...body, state: 'done', checked_age_s: 0 }
          : { ...body, state: 'done', checked_age_s: 3601 },
      });
    });
    const seen = requests(page);
    await page.goto('/ui/firmware');
    await expect(
      page.getByRole('main').getByRole('heading', { name: 'Firmware', exact: true }),
    ).toHaveCount(1);
    await page.waitForLoadState('networkidle');
    const checks = seen.filter((r) => new URL(r.url()).searchParams.get('check') === 'true');
    expect(checks).toHaveLength(1);
  });

  test('On opening /ui/firmware with a fresh cached update: no check', async ({ page }) => {
    await page.route(isUpdate, async (route) => {
      const recorded = await route.fetch();
      const body = (await recorded.json()) as Record<string, unknown>;
      await route.fulfill({
        response: recorded,
        json: { ...body, state: 'done', checked_age_s: 3600 },
      });
    });
    const seen = requests(page);
    await page.goto('/ui/firmware');
    await page.waitForLoadState('networkidle');
    expect(seen.filter((r) => new URL(r.url()).searchParams.get('check') === 'true')).toEqual([]);
  });
});
