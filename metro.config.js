// Sentry's Metro setup: tags each JavaScript bundle so crash reports can be
// matched to the original files and lines (source maps)
const { getSentryExpoConfig } = require("@sentry/react-native/metro");

module.exports = getSentryExpoConfig(__dirname);
