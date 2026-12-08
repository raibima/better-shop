import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Experimental_DecisionModel } from 'ai';
import { DecisionModelJudge, mapWithConcurrency } from '../src/judges/decision-model.js';
import { KeywordJudge } from '../src/judges/keyword.js';
import { createJudgeFromEnv } from '../src/judges/index.js';
import { parseJudgeRequest, ValidationError, LIMITS } from '../src/validate.js';
import { handleJudge } from '../src/handler.js';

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
  const tooMany = Array.from({ length: LIMITS.maxItems + 1 }, (_, i) => ({ id: String(i), title: 't' }));
  assert.throws(() => parseJudgeRequest({ query: 'x', items: tooMany }), ValidationError);
});

test('handleJudge returns verdicts with CORS headers', async () => {
  const req = new Request('http://x/api/judge', {
    method: 'POST',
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
  const bad = await handleJudge(new Request('http://x', { method: 'POST', body: '{' }), new KeywordJudge());
  assert.equal(bad.status, 400);
  const invalid = await handleJudge(
    new Request('http://x', { method: 'POST', body: JSON.stringify({ query: 'x' }) }),
    new KeywordJudge(),
  );
  assert.equal(invalid.status, 400);
});
