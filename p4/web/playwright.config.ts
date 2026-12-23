import { defineConfig } from '@playwright/test';

/** Not the preview's own default (8766), so a preview someone has open does not answer instead. */
const PORT = 8767;
/** Set to a directory to also save the screenshots of e2e/screenshots.spec.ts there (never in `make web-e2e`). */
const SHOTS_DIR = process.env.OTBR_SHOTS_DIR;
/** Set to a directory to write the documentation images of e2e/docs_shots.spec.ts there (`make docs-screenshots`). */
const DOCS_SHOTS = process.env.OTBR_DOCS_SHOTS;

// End-to-end tests against the built UI (make web-build) served by tools/docs_preview.py, which replays the committed
// recording of a real board. Chromium only.
export default defineConfig({
  testDir: 'e2e',
  testIgnore: [
    ...(SHOTS_DIR ? [] : ['screenshots.spec.ts']),
    ...(DOCS_SHOTS ? [] : ['docs_shots.spec.ts']),
  ],
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: 'list',
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    browserName: 'chromium',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: `python3 ../../tools/docs_preview.py --port ${PORT}`,
    url: `http://127.0.0.1:${PORT}/ui/`,
    reuseExistingServer: false,
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
