import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

const mock = (f) => fileURLToPath(new URL(`./supabase/functions/_test/${f}`, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      'https://esm.sh/@supabase/supabase-js@2': mock('supabase-js.mock.ts'),
      'npm:nodemailer@6': mock('nodemailer.mock.ts'),
    },
  },
  test: {
    include: ['src/**/*.{test,spec}.{js,jsx}', 'server/**/*.test.js', 'supabase/functions/**/*.test.ts'],
    environment: 'node',
  },
});
