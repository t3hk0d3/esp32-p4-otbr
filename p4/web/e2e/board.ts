// Shared pieces of the end-to-end specs: a changed /device/status, and what the page logs and requests.

import type { Page, Request, Route } from '@playwright/test';

const pathIs = (path: string) => (url: URL) => url.pathname === path;

/** Answers the recorded /device/status with `change` applied over it. */
export async function routeStatus(
  page: Page,
  change: (status: Record<string, unknown>) => Record<string, unknown>,
): Promise<void> {
  await page.route(pathIs('/device/status'), async (route: Route) => {
    const recorded = await route.fetch();
    const status = (await recorded.json()) as Record<string, unknown>;
    await route.fulfill({ response: recorded, json: change(status) });
  });
}

/** Console errors and uncaught exceptions of the page, collected from now on. */
export function consoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

/** Every request the page makes from now on. */
export function requests(page: Page): Request[] {
  const seen: Request[] = [];
  page.on('request', (r) => seen.push(r));
  return seen;
}
