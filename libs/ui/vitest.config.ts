import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'happy-dom',
    // Absolute dates are asserted in tests; pin the zone so they do not move with the machine.
    env: { TZ: 'UTC' },
    setupFiles: ['./src/test/setup.ts'],
    // Same headroom as apps/web (#3271): this package shares the `Test (web)` runner with apps/web.
    testTimeout: 20000,
    teardownTimeout: 10000,
  },
});
