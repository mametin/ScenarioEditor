import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    exclude: ['services/ai-api/server.test.mjs', 'e2e/**', '**/node_modules/**', '**/out/**'],
  },
});
