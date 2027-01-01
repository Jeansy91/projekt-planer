import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

export default [
  { ignores: ['dist/', 'coverage/', 'test-results/', 'playwright-report/', '.yarn/'] },
  js.configs.recommended,
  {
    languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'no-unused-vars': ['error', { ignoreRestSiblings: true }],
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
  { files: ['src/**/*.{js,jsx}', 'public/**/*.js'], languageOptions: { globals: globals.browser } },
  { files: ['src/**/*.test.{js,jsx}'], languageOptions: { globals: globals.node } },
  { files: ['server/**/*.js', 'docker/**/*.js'], languageOptions: { globals: globals.node } },
  { files: ['*.js', 'scripts/**/*.mjs', 'e2e/**/*.js'], languageOptions: { globals: { ...globals.node, ...globals.browser } } },
];
