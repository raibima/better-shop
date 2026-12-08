// BetterShop background service worker.
// It calls the backend for the content script, so the backend URL and the
// host permissions stay in the extension (not in the Shopee page).
importScripts('settings.js');

const DEFAULTS = globalThis.BETTERSHOP_DEFAULTS;
const TIMEOUT_MS = 30000;

async function callBackend(query, items) {
  const { backendUrl } = await chrome.storage.sync.get({ backendUrl: DEFAULTS.backendUrl });
  const url = backendUrl.replace(/\/+$/, '') + '/api/judge';
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, items }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Backend returned HTTP ${res.status}`);
  return body;
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.type !== 'bettershop:judge') return false;
  callBackend(message.query, message.items)
    .then((body) => sendResponse({ ok: true, model: body.model, verdicts: body.verdicts || [] }))
    .catch((error) => sendResponse({ ok: false, error: String(error && error.message ? error.message : error) }));
  return true; // Keep the channel open for the async response.
});

chrome.runtime.onInstalled.addListener(async () => {
  const current = await chrome.storage.sync.get(null);
  await chrome.storage.sync.set({ ...DEFAULTS, ...current });
});

chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());
