import { defineConfig } from 'oxfmt';

export default defineConfig({
  jsdoc: true,
  printWidth: 80,
  singleQuote: true,
  sortImports: true,
  sortPackageJson: {
    sortScripts: true,
  },
});
