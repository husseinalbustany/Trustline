const { getDefaultConfig } = require('expo/metro-config');

// An app that people sign in to never guesses its server, and a phone never gets the preview.
const { NODE_ENV, EXPO_PUBLIC_API_URL: server, EXPO_PUBLIC_PREVIEW: preview } = process.env;
if (NODE_ENV === 'production') {
  if (preview !== '1' && !server) throw new Error('Set EXPO_PUBLIC_API_URL to the server this app is for, like https://trustline.example/api/v1');
  if (preview === '1' && process.argv.some((a) => /android|ios/.test(a))) throw new Error('EXPO_PUBLIC_PREVIEW is for the web preview only: unset it to build for phones');
}

module.exports = getDefaultConfig(__dirname);
