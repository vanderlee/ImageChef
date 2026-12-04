import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';

export default defineConfig([
  globalIgnores(['public/vendor/', '.playwright-mcp/', 'playwright-report/', 'test-results/']),
  {
    files: ['**/*.{js,mjs}'],
    extends: [js.configs.recommended],
    rules: {
      'no-unused-vars': ['error', { ignoreRestSiblings: true }],
    },
  },
  {
    files: ['public/js/**/*.js'],
    ignores: ['public/js/images/pipeline-worker.js'],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ['public/js/images/pipeline-worker.js'],
    languageOptions: { globals: globals.worker },
  },
  {
    files: ['*.{js,mjs}', 'scripts/**/*.mjs', 'tests/**/*.mjs'],
    languageOptions: { globals: globals.nodeBuiltin },
  },
  {
    // Playwright evaluate callbacks run in the page.
    files: ['tests/browser/**/*.mjs'],
    languageOptions: { globals: globals.browser },
  },
]);
