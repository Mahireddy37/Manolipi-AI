import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'e2e',
  testMatch: /.*\.spec\.ts/,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  // PW_CHANNEL=chrome runs the suite in an installed browser instead of Playwright's own download.
  use: { channel: process.env.PW_CHANNEL, baseURL: 'http://localhost:4173', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  webServer: { command: 'node e2e/serve.mjs', url: 'http://localhost:4173', reuseExistingServer: false, timeout: 120_000 },
})
