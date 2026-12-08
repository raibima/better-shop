import { experimental_decide, type Experimental_DecisionModel } from 'ai';
import type { Item, RelevanceJudge, Verdict } from '../types.js';

export interface DecisionModelJudgeOptions {
  /**
   * A decision model instance, or a Vercel AI Gateway model ID string
   * (for example "typesafe-ai/jev").
   */
  model: Experimental_DecisionModel;
  /** Name shown in API responses. */
  name?: string;
  /** Items with a probability at or above this value are relevant. Default 0.5. */
  threshold?: number;
  /** Maximum number of model calls at the same time. Default 10. */
  concurrency?: number;
}

/** The question set that the model answers for each item. */
export const RELEVANCE_QUESTIONS = {
  relevant: {
    type: 'boolean',
    instructions:
      'A shopper typed "query" into the search box of an online marketplace. ' +
      'Is "product" what the shopper wants to find? ' +
      'A product that only shares a keyword with the query is not relevant. ' +
      'Examples of not relevant: an accessory, a spare part, a case, or a sticker ' +
      'for the searched product, when the shopper did not ask for it.',
    criteria: {
      true: 'The product is the thing the shopper searched for, or a close match for it.',
      false: 'The product is a different thing, an accessory, a part, or unrelated.',
    },
  },
} as const;

/**
 * Judges relevance with a decision model through the AI SDK `experimental_decide` API.
 * The default model is TypeSafe AI Jev ("typesafe-ai/jev") on Vercel AI Gateway,
 * but any decision model from the AI SDK works.
 *
 * Jev treats one state as one input, so this judge makes one call per item.
 * Calls run in parallel, with a concurrency limit.
 */
export class DecisionModelJudge implements RelevanceJudge {
  readonly name: string;
  private readonly model: Experimental_DecisionModel;
  private readonly threshold: number;
  private readonly concurrency: number;

  constructor(options: DecisionModelJudgeOptions) {
    this.model = options.model;
    this.name = options.name ?? (typeof options.model === 'string' ? options.model : options.model.modelId);
    this.threshold = options.threshold ?? 0.5;
    this.concurrency = Math.max(1, options.concurrency ?? 10);
  }

  async judge(query: string, items: Item[], options: { abortSignal?: AbortSignal } = {}): Promise<Verdict[]> {
    return mapWithConcurrency(items, this.concurrency, (item) => this.judgeOne(query, item, options.abortSignal));
  }

  private async judgeOne(query: string, item: Item, abortSignal?: AbortSignal): Promise<Verdict> {
    try {
      const result = await experimental_decide({
        model: this.model,
        state: {
          query,
          product: {
            title: item.title,
            ...(item.price ? { price: item.price } : {}),
            ...(item.details ? { details: item.details } : {}),
          },
        },
        questions: RELEVANCE_QUESTIONS,
        maxRetries: 1,
        abortSignal,
      });
      const probability = result.answers.relevant.probability;
      return { id: item.id, relevant: probability >= this.threshold, probability };
    } catch (error) {
      // Fail open: when the model fails, keep the item visible.
      return {
        id: item.id,
        relevant: true,
        probability: null,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }
}

/** Run `fn` on each entry with at most `limit` calls at the same time. Keeps the input order. */
export async function mapWithConcurrency<T, R>(
  entries: readonly T[],
  limit: number,
  fn: (entry: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(entries.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, entries.length) }, async () => {
    while (next < entries.length) {
      const index = next++;
      results[index] = await fn(entries[index]!);
    }
  });
  await Promise.all(workers);
  return results;
}
