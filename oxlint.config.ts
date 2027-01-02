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
  plugins: [
    'import',
    'node',
    'oxc',
    'promise',
    'typescript',
    'unicorn',
    'vitest',
  ],
  rules: {
    'eslint/func-style': ['error', 'expression'],
    'eslint/no-restricted-imports': [
      'error',
      {
        paths: [
          {
            name: 'crypto',
            message: 'Use the Web Crypto API (`crypto`) instead.',
          },
          {
            name: 'node:crypto',
            message: 'Use the Web Crypto API (`crypto`) instead.',
          },
        ],
      },
    ],
    'eslint/prefer-arrow-callback': 'error',
    'loaf/no-unnecessary-template': 'error',
    'vitest/valid-expect': ['error', { maxArgs: 2 }],
  },
  overrides: [
    {
      files: ['packages/core/**/*.ts'],
      excludeFiles: ['**/*.test.ts'],
      rules: {
        'eslint/no-restricted-globals': [
          'error',
          'process',
          'Buffer',
          'global',
          '__dirname',
          '__filename',
          'require',
          'module',
          'exports',
          'setImmediate',
          'clearImmediate',
        ],
        'eslint/no-restricted-imports': [
          'error',
          {
            patterns: ['@loaf/node', '@loaf/node/*'],
          },
        ],
        'import/no-nodejs-modules': 'error',
      },
    },
    {
      files: ['services/web/src/**/*.ts'],
      rules: {
        'import/no-nodejs-modules': 'error',
      },
    },
  ],
});
