import { randomBytes } from 'node:crypto';
import { defineConfig } from '@playwright/test';
import { authLocal, clavePublica } from './tests/acceso/entorno';

// Contraseña temporal del rol del motor: la usa el servidor de la app y la habilita preparar-motor.ts.
process.env.FINPERZ_TEST_MOTOR_CLAVE ??= randomBytes(24).toString('hex');
const urlDelMotor = new URL(process.env.FINPERZ_TEST_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres');
urlDelMotor.username = 'finperz_motor';
urlDelMotor.password = process.env.FINPERZ_TEST_MOTOR_CLAVE;

export default defineConfig({
  globalSetup: './tests/acceso/preparar-motor.ts',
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
      FINPERZ_DATABASE_URL: urlDelMotor.href,
      FINPERZ_SUPABASE_URL: authLocal,
      FINPERZ_SUPABASE_PUBLIC_KEY: clavePublica,
      NEXT_TELEMETRY_DISABLED: '1',
    },
  },
});
