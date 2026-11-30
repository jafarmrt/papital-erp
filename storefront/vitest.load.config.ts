import { defineConfig } from 'vitest/config';

// v12 phase 10 (launch pack part 8): the load check runs on its own, after the page tests (`npm test`), so its twenty
// visitors neither slow the other tests down nor share the machine with them while it measures; its measurement line is
// printed (vitest hides a passing test's output otherwise)
export default defineConfig({
  test: { include: ['tests/load/**/*.load.ts'], environment: 'node', testTimeout: 60_000, silent: false },
});
