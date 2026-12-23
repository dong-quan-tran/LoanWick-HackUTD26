import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e-service',
  workers: 1, // The fixture worker accepts one investigation at a time.
  use: { ...devices['Desktop Chrome'], baseURL: 'http://127.0.0.1:5188', trace: 'retain-on-failure' },
  webServer: [
    { command: 'vite preview --host 127.0.0.1 --port 5188 --strictPort', url: 'http://127.0.0.1:5188' },
    { command: 'node --import tsx ../worker/src/api.ts', env: { AGENT_MODE: 'fixture', WORKER_API_PORT: '18787' },
      url: 'http://127.0.0.1:18787/api/health' },
  ],
});
