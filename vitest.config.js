import { defineConfig } from 'vitest/config';
import { loadEnv } from 'vite';

// Integration tests run against TEST_DATABASE_URL, a disposable database that
// they wipe and re-seed. They never touch DATABASE_URL, and they are skipped
// when TEST_DATABASE_URL is not configured.
const fileEnv = loadEnv('test', process.cwd(), '');
const testDatabaseUrl = process.env.TEST_DATABASE_URL ?? fileEnv.TEST_DATABASE_URL ?? '';
const devDatabaseUrl = process.env.DATABASE_URL ?? fileEnv.DATABASE_URL ?? '';

if (testDatabaseUrl && testDatabaseUrl === devDatabaseUrl) {
  throw new Error('TEST_DATABASE_URL must not be the same database as DATABASE_URL (the tests wipe it).');
}

export default defineConfig({
  test: {
    include: ['tests/**/*.test.js'],
    // Integration test files share one database, so run files one at a time.
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 60_000,
    env: {
      TEST_DATABASE_URL: testDatabaseUrl,
      DATABASE_URL: testDatabaseUrl,
      BUSINESS_DATE: '2026-12-08',
    },
  },
});
