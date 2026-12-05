import { defineConfig, devices } from '@playwright/test';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const databasePath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'phase7_auth_test.sqlite3',
);
const databaseUrl = `sqlite:///${databasePath.replace(/\\/g, '/')}`;

export default defineConfig({
  testDir: './tests',
  timeout: 60_000,
  fullyParallel: false,
  retries: 0,
  reporter: [['line'], ['html', { open: 'never' }]],
  outputDir: 'test-results',
  use: {
    baseURL: 'http://127.0.0.1:5175',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: [
    {
      command: 'python manage.py runserver 127.0.0.1:8001 --noreload',
      cwd: '../unifiedbackend',
      url: 'http://127.0.0.1:8001/api/courses/',
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        DATABASE_URL: databaseUrl,
        DEBUG: 'True',
        SECRET_KEY: 'phase7-local-only-secret-key',
        CORS_ALLOWED_ORIGINS: 'http://127.0.0.1:5175,http://localhost:5175',
      },
    },
    {
      command: 'npm run dev -- --host 127.0.0.1 --port 5175 --strictPort',
      cwd: '.',
      url: 'http://127.0.0.1:5175',
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        VITE_API_BASE_URL: 'http://127.0.0.1:8001/api',
      },
    },
  ],
});
