import { defineConfig } from '@playwright/test';

const baseURL = process.env.IMAGECHEF_TEST_URL ?? 'http://127.0.0.1:8000/';

export default defineConfig({
  testDir: './tests/browser',
  use: {
    baseURL,
    viewport: { width: 1440, height: 1000 },
  },
  webServer: process.env.IMAGECHEF_TEST_URL ? undefined : {
    command: 'python -m http.server 8000 --bind 127.0.0.1 --directory public',
    url: new URL('js/ui/app.js', baseURL).href,
    reuseExistingServer: true,
  },
});
