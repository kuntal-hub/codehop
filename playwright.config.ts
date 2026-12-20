import { defineConfig, devices } from '@playwright/test'
import { FAKE_CAMERA_FILE } from './e2e/fakeCamera'

const isCI = process.env.CI === 'true'

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: false,
  workers: 1,
  retries: isCI ? 1 : 0,
  reporter: isCI ? 'github' : 'list',
  use: {
    // E2E runs against the production build (vite preview), not the dev server.
    baseURL: 'http://localhost:4173',
    trace: 'retain-on-failure',
    // The service worker precaches the whole build (~19 MB) in every new context: only the tests
    // that need it allow it (`test.use({ serviceWorkers: 'allow' })`).
    serviceWorkers: 'block',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] }, testIgnore: /qr-scan\.spec\.ts/ },
    {
      // A fake camera that plays a QR video the test writes before opening the scanner.
      name: 'camera',
      testMatch: /qr-scan\.spec\.ts/,
      use: {
        ...devices['Desktop Chrome'],
        permissions: ['camera'],
        launchOptions: {
          args: [
            '--use-fake-device-for-media-stream',
            // Without this Chromium refuses the camera (NotSupportedError) despite the permission.
            '--use-fake-ui-for-media-stream',
            `--use-file-for-fake-video-capture=${FAKE_CAMERA_FILE}`,
          ],
        },
      },
    },
  ],
  webServer: [
    {
      command: 'pnpm --filter @codehop/server exec tsx src/index.ts',
      url: 'http://localhost:8787/health',
      reuseExistingServer: !isCI,
      // Every browser context shares one IP here, so allow more room creations per minute.
      // ENABLE_TEST_RESET exposes POST /__test/restart for the restore test (never in production).
      env: {
        LOG_LEVEL: 'silent',
        PORT: '8787',
        ROOM_CREATE_LIMIT_PER_MIN: '1000',
        ENABLE_TEST_RESET: '1',
      },
      timeout: 60_000,
    },
    {
      command: 'pnpm --filter @codehop/web build && pnpm --filter @codehop/web preview',
      url: 'http://localhost:4173',
      reuseExistingServer: !isCI,
      // No STUN servers: two local browsers connect directly with host candidates, so file
      // transfer tests need no internet.
      env: { VITE_STUN_URLS: '' },
      timeout: 120_000,
    },
  ],
})
