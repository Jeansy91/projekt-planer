import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.{test,spec}.{js,jsx}', 'server/**/*.test.js', 'docker/**/*.test.js'],
    environment: 'node',
  },
});
