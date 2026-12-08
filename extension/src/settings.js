// Shared defaults. Loaded by the background service worker and the options page.
// The API key is NOT here. The key stays in the backend (Vercel env vars).
globalThis.BETTERSHOP_DEFAULTS = Object.freeze({
  enabled: true,
  // The deployed backend. Use "http://localhost:3000" for a local backend.
  backendUrl: 'https://better-shop.vercel.app',
  // "dim" makes not-relevant results faded. "hide" removes them from view.
  mode: 'dim',
});
