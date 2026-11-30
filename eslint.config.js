// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*'],
  },
  // The server (Cloudflare Workers): its built-in modules and globals only
  // exist on Cloudflare, so the checker can't find them on this computer
  {
    files: ['api/src/**/*.js'],
    languageOptions: {
      globals: { WebSocketPair: 'readonly' },
    },
    rules: {
      'import/no-unresolved': ['error', { ignore: ['^cloudflare:'] }],
    },
  },
]);
