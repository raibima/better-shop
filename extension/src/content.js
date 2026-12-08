// BetterShop content script for shopee.co.id.
// 1. Reads the search query and the product cards.
// 2. Sends new cards to the background service worker, which calls the backend.
// 3. Dims or hides the cards that the model judges not relevant.
(function () {
  const { getQuery, findCards } = globalThis.BetterShopExtract;
  const BATCH_SIZE = 30;
  const DEBOUNCE_MS = 600;
  const STATE_ATTR = 'data-bettershop';
  // "dim", "hide" or "pending". The CSS uses this attribute, not a class, because
  // Shopee (React) can write the card's className again and remove our classes.
  const ACTION_ATTR = 'data-bettershop-action';

  let settings = { enabled: true, mode: 'dim' };
  let currentQuery = '';
  let showAll = false;
  /** Verdicts for the current query: id -> { relevant, probability }. */
  let verdicts = new Map();
  /** IDs that are waiting for a verdict. */
  let pending = new Set();
  let timer = null;

  function log(...args) {
    console.debug('[BetterShop]', ...args);
  }

  function applyVerdict(card, id) {
    const v = verdicts.get(id);
    let action = '';
    if (!v) {
      if (pending.has(id)) action = 'pending';
      card.removeAttribute(STATE_ATTR);
    } else {
      card.setAttribute(STATE_ATTR, v.relevant ? 'relevant' : 'irrelevant');
      if (v.probability !== null && v.probability !== undefined) {
        card.title = `BetterShop: ${Math.round(v.probability * 100)}% relevant`;
      }
      if (!v.relevant && !showAll && settings.enabled) action = settings.mode === 'hide' ? 'hide' : 'dim';
    }
    if (action) {
      if (card.getAttribute(ACTION_ATTR) !== action) card.setAttribute(ACTION_ATTR, action);
    } else {
      card.removeAttribute(ACTION_ATTR);
    }
  }

  function setText(el, text) {
    if (el.textContent !== text) el.textContent = text;
  }

  /** IDs of the cards on the page now (Shopee shows one result page at a time). */
  let pageIds = [];

  function updateBadge() {
    let badge = document.getElementById('bettershop-badge');
    if (!currentQuery || !settings.enabled) {
      if (badge) badge.remove();
      return;
    }
    if (!badge) {
      badge = document.createElement('div');
      badge.id = 'bettershop-badge';
      badge.innerHTML = '<span></span><button type="button"></button>';
      badge.querySelector('button').addEventListener('click', () => {
        showAll = !showAll;
        scan(false);
      });
      document.body.appendChild(badge);
    }
    // Count only the cards on this page. Verdicts from other result pages stay in
    // the cache, but they must not change the count.
    const onPage = pageIds.map((id) => verdicts.get(id)).filter(Boolean);
    const judged = onPage.length;
    const filtered = onPage.filter((v) => !v.relevant).length;
    const waiting = pageIds.filter((id) => pending.has(id)).length;
    const status = waiting > 0 ? ` (checking ${waiting}...)` : '';
    setText(badge.querySelector('span'), `BetterShop: ${filtered} of ${judged} not relevant${status}`);
    setText(badge.querySelector('button'), showAll ? 'Filter' : 'Show all');
  }

  async function judge(query, batch) {
    for (const { id } of batch) pending.add(id);
    updateBadge();
    try {
      // 1. Apply the cached verdicts at once.
      const hit = await chrome.runtime.sendMessage({
        type: 'bettershop:lookup',
        query,
        ids: batch.map((c) => c.id),
      });
      if (query !== currentQuery) return;
      if (hit && hit.ok && hit.verdicts.length > 0) {
        for (const v of hit.verdicts) {
          verdicts.set(v.id, v);
          pending.delete(v.id);
        }
        scan(false);
        batch = batch.filter((c) => !verdicts.has(c.id));
        if (batch.length === 0) return;
      }
      // 2. Ask the backend about the rest.
      const res = await chrome.runtime.sendMessage({
        type: 'bettershop:judge',
        query,
        items: batch.map((c) => c.item),
      });
      if (query !== currentQuery) return; // The user searched for something else.
      if (!res || !res.ok) {
        log('judge failed:', res && res.error);
        // Fail open: mark the items as relevant so we do not ask again in a loop.
        for (const { id } of batch) verdicts.set(id, { relevant: true, probability: null });
      } else {
        for (const v of res.verdicts) verdicts.set(v.id, v);
      }
    } catch (error) {
      log('message failed:', error);
      for (const { id } of batch) verdicts.set(id, { relevant: true, probability: null });
    } finally {
      for (const { id } of batch) pending.delete(id);
      scan(false);
    }
  }

  /** Read the page, apply known verdicts, and (when `sendNew` is true) send new cards. */
  function scan(sendNew = true) {
    const query = getQuery(location.href);
    if (query !== currentQuery) {
      currentQuery = query;
      verdicts = new Map();
      pending = new Set();
      showAll = false;
    }
    if (!currentQuery) {
      pageIds = [];
      updateBadge();
      return;
    }

    const cards = findCards(document);
    pageIds = cards.map((c) => c.id);
    const fresh = [];
    for (const c of cards) {
      applyVerdict(c.card, c.id);
      if (!verdicts.has(c.id) && !pending.has(c.id)) fresh.push(c);
    }
    if (sendNew && settings.enabled) {
      for (let i = 0; i < fresh.length; i += BATCH_SIZE) {
        judge(currentQuery, fresh.slice(i, i + BATCH_SIZE));
      }
    }
    updateBadge();
  }

  function scheduleScan() {
    clearTimeout(timer);
    timer = setTimeout(() => scan(true), DEBOUNCE_MS);
  }

  async function init() {
    settings = await chrome.storage.sync.get({ enabled: true, mode: 'dim' });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'sync') return;
      for (const [key, { newValue }] of Object.entries(changes)) settings[key] = newValue;
      if (changes.backendUrl) verdicts = new Map();
      scan(true);
    });

    // Shopee is a single-page app. Watch the DOM for new cards and for URL changes.
    let lastHref = location.href;
    new MutationObserver((mutations) => {
      const urlChanged = location.href !== lastHref;
      lastHref = location.href;
      // Ignore changes to our own badge, or the badge update makes a loop.
      const pageChanged = mutations.some((m) => !(m.target instanceof Element && m.target.closest('#bettershop-badge')) &&
        ![...m.addedNodes, ...m.removedNodes].every((n) => n.id === 'bettershop-badge'));
      if (urlChanged || pageChanged) scheduleScan();
    }).observe(document.body, { childList: true, subtree: true });

    scheduleScan();
  }

  init();
})();
