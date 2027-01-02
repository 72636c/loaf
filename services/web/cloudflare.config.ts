import { type Environment, isEnvironment } from '@loaf/core/env';
import { bindings, defineConfig } from 'cf/config';

import * as entrypoint from './src/index.ts' with { type: 'cf-worker' };

const domain: Record<Environment, string> = {
  prd: 'loaf.here',
  stg: 'loaf.page',
};

export default defineConfig({
  worker: ({ mode }) => {
    if (!isEnvironment(mode)) {
      throw new Error(
        `Expected --mode "prd" or "stg", got ${JSON.stringify(mode)}`,
      );
    }

    return {
      domains: [domain[mode]],
      name: 'web',
      compatibilityDate: '2027-01-01',
      entrypoint,
      env: {
        ENVIRONMENT: bindings.text(mode),
      },
      previewUrls: false,
      workersDev: false,
    };
  },
});
