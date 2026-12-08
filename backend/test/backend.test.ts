import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Experimental_DecisionModel } from 'ai';
import { DecisionModelJudge, mapWithConcurrency } from '../src/judges/decision-model.js';
import { KeywordJudge } from '../src/judges/keyword.js';
import { createJudgeFromEnv } from '../src/judges/index.js';
import { parseJudgeRequest, ValidationError, LIMITS } from '../src/validate.js';
import { handleJudge } from '../src/handler.js';
import { CachedJudge, cacheKey, type KeyValueCache } from '../src/judges/cached.js';
import type { Item, RelevanceJudge, Verdict } from '../src/types.js';

const JSON_HEADERS = { 'content-type': 'application/json' };

function memoryCache(): KeyValueCache & { data: Map<string, unknown>; ttls: number[] } {
  const data = new Map<string, unknown>();
  const ttls: number[] = [];
  return {
    data,
    ttls,
    async get(k) {
      return data.has(k) ? data.get(k)! : null;
    },
    async set(k, v, o) {
      data.set(k, v);
      ttls.push(o?.ttl ?? -1);
    },
  };
}

/** A judge that counts the items it receives. */
function countingJudge(verdict: (item: Item) => Verdict): RelevanceJudge & { seen: string[] } {
  const seen: string[] = [];
  return {
    name: 'counting',
    seen,
    async judge(_q, items) {
      seen.push(...items.map((i) => i.id));
      return items.map(verdict);
    },
  };
}

/** A fake decision model. It returns P(relevant) = 0.9 when the title has "laptop", else 0.1. */
function fakeModel(calls: unknown[] = [], failOn?: string): Experimental_DecisionModel {
  return {
    specificationVersion: 'v4',
    provider: 'fake',
    modelId: 'fake-decider',
    supportedQuestionTypes: ['boolean', 'choice', 'score'],
    async doDecide(options: any) {
      calls.push(options);
      const json = options.state.find((p: any) => p.type === 'json')?.value;
      const title: string = json.product.title;
      if (failOn && title.includes(failOn)) throw new Error('model down');
      return {
        answers: { relevant: { type: 'boolean', probability: /laptop/i.test(title) ? 0.9 : 0.1 } },
        warnings: [],
      };
    },
  } as Experimental_DecisionModel;
}

const items = [
  { id: 'a', title: 'Laptop ASUS Vivobook 14', price: 'Rp7.000.000' },
  { id: 'b', title: 'Stiker keyboard laptop', price: 'Rp15.000' },
  { id: 'c', title: 'Tas ransel', details: 'Jakarta' },
];

test('DecisionModelJudge sends query and product as state and maps probability', async () => {
  const calls: any[] = [];
  const judge = new DecisionModelJudge({ model: fakeModel(calls), concurrency: 2 });
  const verdicts = await judge.judge('laptop', items);
  assert.equal(judge.name, 'fake-decider');
  assert.deepEqual(
    verdicts.map((v) => [v.id, v.relevant, v.probability]),
    [
      ['a', true, 0.9],
      ['b', true, 0.9],
      ['c', false, 0.1],
    ],
  );
  assert.equal(calls.length, 3);
  const state = calls[0].state.find((p: any) => p.type === 'json').value;
  assert.deepEqual(state, { query: 'laptop', product: { title: 'Laptop ASUS Vivobook 14', price: 'Rp7.000.000' } });
  assert.equal(calls[0].questions.relevant.type, 'boolean');
});

test('DecisionModelJudge fails open for an item when the model throws', async () => {
  const judge = new DecisionModelJudge({ model: fakeModel([], 'Tas') });
  const verdicts = await judge.judge('laptop', items);
  const c = verdicts.find((v) => v.id === 'c')!;
  assert.equal(c.relevant, true);
  assert.equal(c.probability, null);
  assert.match(c.error!, /model down/);
});

test('DecisionModelJudge uses the threshold', async () => {
  const judge = new DecisionModelJudge({ model: fakeModel(), threshold: 0.95 });
  const verdicts = await judge.judge('laptop', items);
  assert.ok(verdicts.every((v) => !v.relevant));
});

test('mapWithConcurrency keeps order and respects the limit', async () => {
  let active = 0;
  let peak = 0;
  const out = await mapWithConcurrency([1, 2, 3, 4, 5, 6], 2, async (n) => {
    active++;
    peak = Math.max(peak, active);
    await new Promise((r) => setTimeout(r, 5 * (7 - n)));
    active--;
    return n * 10;
  });
  assert.deepEqual(out, [10, 20, 30, 40, 50, 60]);
  assert.equal(peak, 2);
});

test('KeywordJudge marks items by word overlap', async () => {
  const verdicts = await new KeywordJudge().judge('laptop asus', items);
  assert.deepEqual(verdicts.map((v) => v.relevant), [true, true, false]);
});

test('createJudgeFromEnv selects the provider and default model', () => {
  assert.equal(createJudgeFromEnv({}).name, 'typesafe-ai/jev');
  assert.equal(createJudgeFromEnv({ DECISION_MODEL: 'other/model' }).name, 'other/model');
  assert.equal(createJudgeFromEnv({ JUDGE_PROVIDER: 'keyword' }).name, 'keyword');
  assert.throws(() => createJudgeFromEnv({ JUDGE_PROVIDER: 'nope' }), /Unknown JUDGE_PROVIDER/);
});

test('parseJudgeRequest validates, trims, clips and removes duplicate IDs', () => {
  const r = parseJudgeRequest({
    query: '  laptop ',
    items: [
      { id: 'a', title: ' X ', price: 'Rp1', extra: 'ignored' },
      { id: 'a', title: 'dup' },
      { id: 'b', title: 'y'.repeat(1000) },
    ],
  });
  assert.equal(r.query, 'laptop');
  assert.deepEqual(r.items[0], { id: 'a', title: 'X', price: 'Rp1' });
  assert.equal(r.items.length, 2);
  assert.equal(r.items[1]!.title.length, LIMITS.maxTitleLength);

  assert.throws(() => parseJudgeRequest(null), ValidationError);
  assert.throws(() => parseJudgeRequest({ query: '', items: [] }), ValidationError);
  assert.throws(() => parseJudgeRequest({ query: 'x', items: 'no' }), ValidationError);
  assert.throws(() => parseJudgeRequest({ query: 'x', items: [{ id: 'a' }] }), ValidationError);
  assert.throws(() => parseJudgeRequest({ query: 'q'.repeat(LIMITS.maxQueryLength + 1), items: [] }), ValidationError);
  assert.throws(() => parseJudgeRequest({ query: 'x', items: [{ id: 'i'.repeat(LIMITS.maxIdLength + 1), title: 't' }] }), ValidationError);
  assert.throws(() => parseJudgeRequest({ query: 'x', items: [{ id: 5, title: 't' }] }), ValidationError);
  const tooMany = Array.from({ length: LIMITS.maxItems + 1 }, (_, i) => ({ id: String(i), title: 't' }));
  assert.throws(() => parseJudgeRequest({ query: 'x', items: tooMany }), ValidationError);
});

test('handleJudge returns verdicts with CORS headers', async () => {
  const req = new Request('http://x/api/judge', {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ query: 'laptop', items }),
  });
  const res = await handleJudge(req, new DecisionModelJudge({ model: fakeModel() }));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('access-control-allow-origin'), '*');
  const body = await res.json();
  assert.equal(body.model, 'fake-decider');
  assert.equal(body.verdicts.length, 3);
});

test('handleJudge returns 400 for bad input', async () => {
  const bad = await handleJudge(new Request('http://x', { method: 'POST', headers: JSON_HEADERS, body: '{' }), new KeywordJudge());
  assert.equal(bad.status, 400);
  const invalid = await handleJudge(
    new Request('http://x', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ query: 'x' }) }),
    new KeywordJudge(),
  );
  assert.equal(invalid.status, 400);
});

test('handleJudge rejects a wrong content type and a large body', async () => {
  const judge = new KeywordJudge();
  const noType = await handleJudge(new Request('http://x', { method: 'POST', body: '{}' }), judge);
  assert.equal(noType.status, 415);
  const big = JSON.stringify({ query: 'x', items: [{ id: 'a', title: 'y'.repeat(LIMITS.maxBodyBytes) }] });
  const tooBig = await handleJudge(new Request('http://x', { method: 'POST', headers: JSON_HEADERS, body: big }), judge);
  assert.equal(tooBig.status, 413);
});

test('a budget-exceeded model error fails open', async () => {
  const model = {
    specificationVersion: 'v4',
    provider: 'fake',
    modelId: 'fake',
    supportedQuestionTypes: ['boolean'],
    async doDecide() {
      throw new Error('AI Gateway budget exceeded');
    },
  } as unknown as Experimental_DecisionModel;
  const verdicts = await new DecisionModelJudge({ model }).judge('laptop', items);
  assert.ok(verdicts.every((v) => v.relevant && v.probability === null && /budget/.test(v.error!)));
});

test('CachedJudge calls the model only for items with no cached verdict', async () => {
  const cache = memoryCache();
  const inner = countingJudge((i) => ({ id: i.id, relevant: i.title.includes('Laptop'), probability: 0.7 }));
  const judge = new CachedJudge(inner, cache, 3600);

  const first = await judge.judge('Laptop', items);
  assert.deepEqual(inner.seen, ['a', 'b', 'c']);
  assert.equal(cache.data.size, 3);
  assert.deepEqual(cache.ttls, [3600, 3600, 3600]);

  // Same query (other case and spaces), one new item: only the new item goes to the model.
  const more = [...items, { id: 'd', title: 'Laptop Acer' }];
  const second = await judge.judge('  laptop ', more);
  assert.deepEqual(inner.seen, ['a', 'b', 'c', 'd']);
  assert.deepEqual(second.slice(0, 3), first);
  assert.deepEqual(second.map((v) => v.id), ['a', 'b', 'c', 'd']);
});

test('CachedJudge does not cache failures, and the key depends on the item content', async () => {
  const cache = memoryCache();
  const inner = countingJudge((i) => ({ id: i.id, relevant: true, probability: null, error: 'down' }));
  const judge = new CachedJudge(inner, cache, 60);
  await judge.judge('q', items);
  assert.equal(cache.data.size, 0);

  // A client cannot change the cached verdict of a product by sending its ID with another title.
  assert.notEqual(cacheKey('m', 'q', { id: 'a', title: 'Laptop' }), cacheKey('m', 'q', { id: 'a', title: 'Spam' }));
  assert.equal(cacheKey('m', 'Q  x', { id: 'a', title: 'T' }), cacheKey('m', 'q x', { id: 'b', title: 'T' }));
  assert.notEqual(cacheKey('m1', 'q', { id: 'a', title: 'T' }), cacheKey('m2', 'q', { id: 'a', title: 'T' }));
});

test('CachedJudge still works when the cache fails', async () => {
  const broken: KeyValueCache = {
    async get() {
      throw new Error('cache down');
    },
    async set() {
      throw new Error('cache down');
    },
  };
  const inner = countingJudge((i) => ({ id: i.id, relevant: true, probability: 0.9 }));
  const verdicts = await new CachedJudge(inner, broken, 60).judge('q', items);
  assert.equal(verdicts.length, 3);
});

test('createJudgeFromEnv wraps the judge with the cache unless VERDICT_CACHE_TTL is 0', () => {
  assert.ok(createJudgeFromEnv({}, memoryCache()) instanceof CachedJudge);
  assert.ok(!(createJudgeFromEnv({ VERDICT_CACHE_TTL: '0' }) instanceof CachedJudge));
});
