// BetterShop background service worker.
// It calls the backend for the content script, so the backend URL and the
// host permissions stay in the extension (not in the Shopee page).
// It keeps a verdict cache, so it sends only items with no cached verdict.
importScripts('settings.js', 'cache.js');

const DEFAULTS = globalThis.BETTERSHOP_DEFAULTS;
const TIMEOUT_MS = 30000;
const cache = globalThis.BetterShopCache.createVerdictCache(chrome.storage.local);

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

/** Cached verdicts first. Only the items with no cached verdict go to the backend. */
async function judge(query, items) {
  const cached = await cache.getMany(query, items.map((i) => i.id));
  const misses = items.filter((i) => !cached.has(i.id));
  let fresh = [];
  if (misses.length > 0) {
    const body = await callBackend(query, misses);
    fresh = body.verdicts || [];
    await cache.putMany(query, fresh);
  }
  return { verdicts: [...cached.values(), ...fresh], cached: cached.size, fetched: misses.length };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message) return false;
  if (message.type === 'bettershop:judge') {
    judge(message.query, message.items)
      .then((r) => sendResponse({ ok: true, ...r }))
      .catch((error) => sendResponse({ ok: false, error: String(error && error.message ? error.message : error) }));
    return true; // Keep the channel open for the async response.
  }
  if (message.type === 'bettershop:lookup') {
    cache
      .getMany(message.query, message.ids)
      .then((m) => sendResponse({ ok: true, verdicts: [...m.values()] }))
      .catch(() => sendResponse({ ok: true, verdicts: [] }));
    return true;
  }
  if (message.type === 'bettershop:clear-cache') {
    cache.clear().then((removed) => sendResponse({ ok: true, removed }));
    return true;
  }
  return false;
});

chrome.runtime.onInstalled.addListener(async () => {
  const current = await chrome.storage.sync.get(null);
  await chrome.storage.sync.set({ ...DEFAULTS, ...current });
});

// Remove expired entries when the browser starts.
chrome.runtime.onStartup.addListener(() => cache.prune());

chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());
