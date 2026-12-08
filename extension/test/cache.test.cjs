// Unit tests for src/cache.js with an in-memory storage. Run: npm test
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createVerdictCache, normalizeQuery, keyFor } = require('../src/cache.js');

function memoryStorage() {
  const data = {};
  return {
    data,
    async get(keys) {
      if (keys === null) return { ...data };
      const out = {};
      for (const k of keys) if (k in data) out[k] = data[k];
      return out;
    },
    async set(items) {
      Object.assign(data, items);
    },
    async remove(keys) {
      for (const k of keys) delete data[k];
    },
  };
}

test('normalizeQuery lowercases and collapses spaces', () => {
  assert.equal(normalizeQuery('  Laptop   ASUS '), 'laptop asus');
  assert.equal(keyFor('Laptop', '1.2'), keyFor(' laptop ', '1.2'));
  assert.notEqual(keyFor('laptop', '1.2'), keyFor('laptop', '1.3'));
});

test('putMany then getMany returns fresh verdicts for the same query only', async () => {
  const cache = createVerdictCache(memoryStorage());
  await cache.putMany('Laptop', [
    { id: 'a', relevant: true, probability: 0.9 },
    { id: 'b', relevant: false, probability: 0.1 },
  ]);
  const hit = await cache.getMany('laptop', ['a', 'b', 'c']);
  assert.deepEqual([...hit.values()], [
    { id: 'a', relevant: true, probability: 0.9 },
    { id: 'b', relevant: false, probability: 0.1 },
  ]);
  assert.equal((await cache.getMany('iphone', ['a'])).size, 0);
});

test('failed verdicts are not cached', async () => {
  const storage = memoryStorage();
  const cache = createVerdictCache(storage);
  await cache.putMany('q', [
    { id: 'a', relevant: true, probability: null, error: 'model down' },
    { id: 'b', relevant: true, probability: 0.8, error: 'x' },
  ]);
  assert.equal(Object.keys(storage.data).length, 0);
});

test('expired entries are not returned and are removed', async () => {
  let t = 1000;
  const storage = memoryStorage();
  const cache = createVerdictCache(storage, { ttlMs: 100, now: () => t });
  await cache.putMany('q', [{ id: 'a', relevant: true, probability: 0.9 }]);
  t = 1050;
  assert.equal((await cache.getMany('q', ['a'])).size, 1);
  t = 1200;
  assert.equal((await cache.getMany('q', ['a'])).size, 0);
  assert.equal(Object.keys(storage.data).length, 0);
});

test('prune removes expired entries and the oldest entries above the cap', async () => {
  let t = 0;
  const storage = memoryStorage();
  storage.data.backendUrl = 'keep-me'; // Other keys stay.
  const cache = createVerdictCache(storage, { ttlMs: 1000, maxEntries: 3, now: () => t });
  for (let i = 0; i < 6; i++) {
    t = i * 100;
    await cache.putMany('q', [{ id: String(i), relevant: true, probability: 0.5 }]);
  }
  t = 1250; // Entries 0, 1 and 2 are older than 1000 ms.
  const removed = await cache.prune();
  assert.equal(removed, 3);
  assert.deepEqual([...(await cache.getMany('q', ['0', '1', '2', '3', '4', '5'])).keys()], ['3', '4', '5']);

  t = 1300;
  await cache.putMany('q', [{ id: '6', relevant: true, probability: 0.5 }]);
  await cache.prune(); // 4 fresh entries, cap 3: entry 3 (oldest) goes.
  assert.deepEqual([...(await cache.getMany('q', ['3', '4', '5', '6'])).keys()], ['4', '5', '6']);
  assert.equal(storage.data.backendUrl, 'keep-me');
});

test('clear removes only cache entries', async () => {
  const storage = memoryStorage();
  storage.data.other = 1;
  const cache = createVerdictCache(storage);
  await cache.putMany('q', [{ id: 'a', relevant: true, probability: 0.9 }]);
  assert.equal(await cache.clear(), 1);
  assert.deepEqual(Object.keys(storage.data), ['other']);
});
