import { defineConfig } from 'oxfmt';

export default defineConfig({
  jsdoc: true,
  singleQuote: true,
  sortImports: true,
  sortPackageJson: {
    sortScripts: true,
  },
});
