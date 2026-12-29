import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    testTimeout: 30000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: [
        'src/reporters/dashboard/compiledCss.ts',
        'src/reporters/dashboard/client.ts',
        'src/index.ts',
      ],
      reporter: ['text', 'lcov'],
    },
  },
});
