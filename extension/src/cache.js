// Verdict cache in chrome.storage.local.
// Key: normalized query + Shopee item ID ("shopId.itemId"). Value: the verdict and the time it was saved.
// Entries expire after TTL_MS. When the cache has more than MAX_ENTRIES, the oldest entries are removed.
(function (root) {
  const PREFIX = 'v1:'; // Change the version to drop all old entries after a format change.
  const TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
  const MAX_ENTRIES = 5000;
  const PRUNE_EVERY_WRITES = 200;

  /** Lowercase, trim, and collapse spaces, so "Laptop  ASUS" and "laptop asus" share entries. */
  function normalizeQuery(query) {
    return String(query || '').toLowerCase().replace(/\s+/g, ' ').trim();
  }

  // Item ID first: it has no ":" or spaces. (chrome.storage cuts keys at a NUL character, so do not use one.)
  function keyFor(query, id) {
    return `${PREFIX}${id}:${normalizeQuery(query)}`;
  }

  /** True for cache keys of any version ("v1:", "v2:", ...). */
  function isCacheKey(k) {
    return /^v\d+:/.test(k);
  }

  /**
   * @param storage An object with get(keys|null), set(items), remove(keys), like chrome.storage.local.
   * @param now Clock function, for tests.
   */
  function createVerdictCache(storage, { ttlMs = TTL_MS, maxEntries = MAX_ENTRIES, now = Date.now } = {}) {
    let writesSincePrune = 0;

    /** Returns a Map of id -> { id, relevant, probability } for the IDs that have a fresh entry. */
    async function getMany(query, ids) {
      if (ids.length === 0) return new Map();
      const keys = ids.map((id) => keyFor(query, id));
      const stored = await storage.get(keys);
      const out = new Map();
      const expired = [];
      ids.forEach((id, i) => {
        const e = stored[keys[i]];
        if (!e) return;
        if (now() - e.t > ttlMs) {
          expired.push(keys[i]);
          return;
        }
        out.set(id, { id, relevant: e.r, probability: e.p });
      });
      if (expired.length) await storage.remove(expired);
      return out;
    }

    /** Save verdicts. Verdicts with no probability (model failure) are not saved, so they are tried again. */
    async function putMany(query, verdicts) {
      const items = {};
      const t = now();
      for (const v of verdicts) {
        if (typeof v.probability !== 'number' || v.error) continue;
        items[keyFor(query, v.id)] = { r: !!v.relevant, p: v.probability, t };
      }
      const count = Object.keys(items).length;
      if (count === 0) return;
      await storage.set(items);
      writesSincePrune += count;
      if (writesSincePrune >= PRUNE_EVERY_WRITES) await prune();
    }

    /** Remove expired entries, then the oldest entries above maxEntries. */
    async function prune() {
      writesSincePrune = 0;
      const all = await storage.get(null);
      const entries = Object.entries(all).filter(([k]) => isCacheKey(k));
      const remove = [];
      const keep = [];
      for (const [k, e] of entries) {
        if (!k.startsWith(PREFIX) || !e || now() - e.t > ttlMs) remove.push(k);
        else keep.push([k, e.t]);
      }
      if (keep.length > maxEntries) {
        keep.sort((a, b) => a[1] - b[1]);
        for (const [k] of keep.slice(0, keep.length - maxEntries)) remove.push(k);
      }
      if (remove.length) await storage.remove(remove);
      return remove.length;
    }

    /** Remove all cache entries. */
    async function clear() {
      const all = await storage.get(null);
      const keys = Object.keys(all).filter(isCacheKey);
      if (keys.length) await storage.remove(keys);
      return keys.length;
    }

    return { getMany, putMany, prune, clear };
  }

  const api = { createVerdictCache, normalizeQuery, keyFor, TTL_MS, MAX_ENTRIES };
  root.BetterShopCache = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
