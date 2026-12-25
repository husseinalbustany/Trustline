/** Set when the app is built (EXPO_PUBLIC_…): which server it speaks to, and whether it is the preview on invented data. `metro.config.js` refuses to build an app for people without the first. */
export const apiUrl = process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:3001/api/v1';
export const isPreview = process.env.EXPO_PUBLIC_PREVIEW === '1';
/** The code the preview's camera reads, in the web app's own form. */
export const sampleCode = 'https://preview.invalid/en/training/check-in/66666666-0000-4000-8000-000000000800?c=preview';
