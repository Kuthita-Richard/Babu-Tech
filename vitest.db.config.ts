import { defineConfig } from 'vitest/config';

try {
  process.loadEnvFile('.env'); // local settings for the database tests; real environment variables win
} catch {
  // no .env file: rely on the environment
}

// Database tests run one file at a time: they share real databases and must not interleave.
export default defineConfig({
  test: {
    include: [
      'packages/*/test/**/*.db.test.ts',
      'services/*/test/**/*.db.test.ts',
      'apps/*/test/**/*.db.test.ts',
    ],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
