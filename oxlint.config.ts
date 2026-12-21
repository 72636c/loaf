import { defineConfig } from 'oxlint';

export default defineConfig({
  categories: {
    correctness: 'error',
    perf: 'warn',
    suspicious: 'warn',
  },
  options: {
    reportUnusedDisableDirectives: 'error',
    typeAware: true,
  },
  plugins: ['import', 'node', 'oxc', 'promise', 'typescript', 'unicorn'],
});
