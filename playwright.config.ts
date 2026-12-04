import { defineConfig } from '@playwright/test';
import { authLocal, clavePublica } from './tests/acceso/entorno';

export default defineConfig({
  testDir: 'tests/acceso',
  testMatch: '**/*.pw.ts',
  outputDir: '.cache/acceso-e2e',
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:3000',
    browserName: 'chromium',
    launchOptions: { ignoreDefaultArgs: ['--disable-back-forward-cache'] },
  },
  webServer: {
    command: 'pnpm --filter @finperz/web exec next start --hostname 127.0.0.1 --port 3000',
    url: 'http://127.0.0.1:3000/entrar',
    env: {
      FINPERZ_SUPABASE_URL: authLocal,
      FINPERZ_SUPABASE_PUBLIC_KEY: clavePublica,
      NEXT_TELEMETRY_DISABLED: '1',
    },
  },
});
