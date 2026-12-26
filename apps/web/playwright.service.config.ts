import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e-service',
  workers: 1, // The fixture worker accepts one investigation at a time.
  use: { ...devices['Desktop Chrome'], baseURL: 'http://127.0.0.1:5188', trace: 'retain-on-failure' },
  webServer: [
    { command: 'cd ../.. && npm run demo:preview', url: 'http://127.0.0.1:5188' },
    { command: 'cd ../.. && npm run demo:worker',
      url: 'http://127.0.0.1:18787/api/health' },
  ],
});
