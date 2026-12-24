import { resolve } from 'node:path';

import { defineConfig } from 'oxlint';

export default defineConfig({
  categories: {
    correctness: 'error',
    perf: 'warn',
    suspicious: 'warn',
  },
  jsPlugins: [resolve(import.meta.dirname, 'scripts', 'oxlint-plugin.ts')],
  options: {
    reportUnusedDisableDirectives: 'error',
    typeAware: true,
  },
  plugins: ['import', 'node', 'oxc', 'promise', 'typescript', 'unicorn', 'vitest'],
  rules: {
    'eslint/func-style': ['error', 'expression'],
    'eslint/prefer-arrow-callback': 'error',
    'loaf/no-unnecessary-template': 'error',
    'vitest/valid-expect': ['error', { maxArgs: 2 }],
  },
});
