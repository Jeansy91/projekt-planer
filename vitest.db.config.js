import { defineConfig } from 'vitest/config';

// Tests against a real Postgres with all migrations, run by scripts/test-db.sh
export default defineConfig({
  test: {
    include: ['server/**/*.dbtest.js'],
    environment: 'node',
    fileParallelism: false,
    testTimeout: 60_000,
  },
});
