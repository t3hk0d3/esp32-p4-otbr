import { expect, test } from '@playwright/test';
import { stubMissingAnswers } from './board';

test.use({ viewport: { width: 1280, height: 800 } });

test.beforeEach(async ({ page }) => {
  await stubMissingAnswers(page);
});

test.describe('Logs live view', () => {
  test('On Connect with the fake socket sending 300 frames: the view shows them and the count', async ({
    page,
  }) => {
    await page.routeWebSocket(/\/device\/logging\/ws/, (ws) => {
      for (let i = 0; i < 300; i++) ws.send(`I (${i}) zigbee: frame ${i}`);
    });
    await page.goto('/ui/logs');
    await page.getByRole('button', { name: 'Connect' }).click();
    const log = page.getByRole('log', { name: 'Live log' });
    await expect(log.getByText('zigbee: frame 299')).toBeVisible();
    // 300 frames and the page's own "# Connected" notice.
    await expect(page.getByText('301 lines', { exact: true })).toBeVisible();
    await expect(page.getByText('Connected', { exact: true })).toBeVisible();
  });
});
