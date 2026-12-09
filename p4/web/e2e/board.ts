// Shared pieces of the end-to-end specs: answers the recording lacks, and what the page logs and requests.

import type { Page, Request, Route } from '@playwright/test';

/** `thread` of /device/status as the current firmware sends it; a recorded board answer has none yet. */
export const THREAD = {
  role: 'leader',
  network_name: 'OpenThread-docs',
  channel: 26,
  pan_id: '0x4f2a',
  ext_pan_id: '5965b57e30c0def4',
};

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

/** The GETs the pages read that the committed recording lacks or answers in an older shape. */
export async function stubMissingAnswers(page: Page): Promise<void> {
  // stub until re-recorded in the on-board pass: the recording predates `thread` and `uptime_s` in /device/status.
  await routeStatus(page, (s) => ({ thread: THREAD, uptime_s: 29990, ...s }));
  // stub until re-recorded in the on-board pass: /device/topology (Overview's mesh row) is not in the recording.
  await page.route(pathIs('/device/topology'), (route) =>
    route.fulfill({ json: { state: 'idle', age_s: null, result: null } }),
  );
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
