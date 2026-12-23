import js from '@eslint/js';

export default [
  // Built output: linted as its TypeScript source instead.
  { ignores: ['**/dist/**'] },
  js.configs.recommended,
  {
    files: ['**/*.js', '**/*.mjs', '**/*.cjs'],
    languageOptions: {
      sourceType: 'module',
      globals: {
        console: 'readonly',
        process: 'readonly',
        __dirname: 'readonly',
        URL: 'readonly',
        // Node 18+ globals the packages use.
        Buffer: 'readonly',
        structuredClone: 'readonly',
        fetch: 'readonly',
        AbortSignal: 'readonly',
        AbortController: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly'
      }
    },
    rules: {
      'no-console': 'off'
    }
  },
  {
    // The claim kit measures and strips terminal control characters on purpose (text.js, report.js)
    // and its tests look for them, so a control character in a pattern is intended there.
    files: ['packages/frai-claim/**'],
    rules: { 'no-control-regex': 'off' }
  }
];
