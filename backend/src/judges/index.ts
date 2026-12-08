import type { RelevanceJudge } from '../types.js';
import { DecisionModelJudge } from './decision-model.js';
import { KeywordJudge } from './keyword.js';
import { CachedJudge, type KeyValueCache } from './cached.js';
import { getCache } from '@vercel/functions';

export const DEFAULT_DECISION_MODEL = 'typesafe-ai/jev';

/**
 * Select the judge from environment variables.
 *
 * - JUDGE_PROVIDER: "decision" (default) or "keyword" (offline, for tests).
 * - DECISION_MODEL: AI Gateway decision model ID. Default "typesafe-ai/jev".
 * - RELEVANCE_THRESHOLD: number from 0 to 1. Default 0.5.
 * - JUDGE_CONCURRENCY: maximum model calls at the same time. Default 10.
 * - VERDICT_CACHE_TTL: seconds to keep a verdict in the Vercel Runtime Cache. Default 259200 (3 days). 0 turns the cache off.
 *
 * The AI Gateway key comes from AI_GATEWAY_API_KEY, or from Vercel OIDC on Vercel.
 */
export function createJudgeFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  cache: KeyValueCache | null = null,
): RelevanceJudge {
  const judge = createBaseJudge(env);
  const ttl = parseNumber(env.VERDICT_CACHE_TTL, 3 * 24 * 60 * 60);
  if (ttl <= 0) return judge;
  return new CachedJudge(judge, cache ?? getCache({ namespace: 'bettershop' }), ttl);
}

function createBaseJudge(env: NodeJS.ProcessEnv): RelevanceJudge {
  const provider = (env.JUDGE_PROVIDER ?? 'decision').trim().toLowerCase();
  switch (provider) {
    case 'keyword':
      return new KeywordJudge();
    case 'decision':
      return new DecisionModelJudge({
        model: env.DECISION_MODEL?.trim() || DEFAULT_DECISION_MODEL,
        threshold: parseNumber(env.RELEVANCE_THRESHOLD, 0.5),
        concurrency: parseNumber(env.JUDGE_CONCURRENCY, 10),
      });
    default:
      throw new Error(`Unknown JUDGE_PROVIDER "${provider}". Use "decision" or "keyword".`);
  }
}

function parseNumber(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return value !== undefined && value !== '' && Number.isFinite(n) ? n : fallback;
}
