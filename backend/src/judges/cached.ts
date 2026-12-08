import { createHash } from 'node:crypto';
import type { Item, RelevanceJudge, Verdict } from '../types.js';

/** The part of the Vercel Runtime Cache API that this module uses (see `@vercel/functions` getCache()). */
export interface KeyValueCache {
  get(key: string): Promise<unknown | null>;
  set(key: string, value: unknown, options?: { ttl?: number; tags?: string[]; name?: string }): Promise<void>;
}

interface CachedVerdict {
  r: boolean;
  p: number;
}

export function normalizeQuery(query: string): string {
  return query.toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * The cache key is a hash of the model, the normalized query and the item content
 * (title, price, details). The item ID is not in the key: a client could send a known ID
 * with a different title, and that must not change the verdict that other users get.
 */
export function cacheKey(model: string, query: string, item: Item): string {
  const material = JSON.stringify([model, normalizeQuery(query), item.title, item.price ?? '', item.details ?? '']);
  return 'verdict:v1:' + createHash('sha256').update(material).digest('hex');
}

/**
 * Wraps a judge with a verdict cache. Cached items do not call the model.
 * Failed verdicts (probability null) are not cached. Cache errors are ignored (the judge still runs).
 */
export class CachedJudge implements RelevanceJudge {
  readonly name: string;

  constructor(
    private readonly inner: RelevanceJudge,
    private readonly cache: KeyValueCache,
    private readonly ttlSeconds: number,
  ) {
    this.name = inner.name;
  }

  async judge(query: string, items: Item[], options?: { abortSignal?: AbortSignal }): Promise<Verdict[]> {
    const keys = items.map((item) => cacheKey(this.inner.name, query, item));
    const cached = await Promise.all(keys.map((k) => this.cache.get(k).catch(() => null)));

    const result = new Map<string, Verdict>();
    const misses: Item[] = [];
    items.forEach((item, i) => {
      const c = cached[i] as CachedVerdict | null;
      if (c && typeof c.p === 'number') result.set(item.id, { id: item.id, relevant: c.r, probability: c.p });
      else misses.push(item);
    });

    if (misses.length > 0) {
      const fresh = await this.inner.judge(query, misses, options);
      const writes: Promise<unknown>[] = [];
      fresh.forEach((v) => {
        result.set(v.id, v);
        if (typeof v.probability !== 'number' || v.error) return;
        const item = misses.find((m) => m.id === v.id);
        if (!item) return;
        const value: CachedVerdict = { r: v.relevant, p: v.probability };
        writes.push(
          this.cache.set(cacheKey(this.inner.name, query, item), value, { ttl: this.ttlSeconds, tags: ['verdicts'], name: 'verdict' }).catch(() => {}),
        );
      });
      await Promise.all(writes);
    }

    return items.map((item) => result.get(item.id) ?? { id: item.id, relevant: true, probability: null, error: 'No verdict' });
  }
}
