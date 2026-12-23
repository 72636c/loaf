import { defineConfig } from 'cf/config';

import * as entrypoint from './src/index.ts' with { type: 'cf-worker' };

export default defineConfig({
  worker: {
    // TODO: Support different environments
    domains: ['loaf.here'],

    name: 'web',

    compatibilityDate: '2026-12-16',
    entrypoint,
    previewUrls: false,
    workersDev: false,
  },
});
