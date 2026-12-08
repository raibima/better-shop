import type { Item } from './types.js';

export const LIMITS = {
  maxItems: 60,
  maxQueryLength: 200,
  maxIdLength: 100,
  maxTitleLength: 300,
  maxPriceLength: 60,
  maxDetailsLength: 500,
} as const;

export interface JudgeRequest {
  query: string;
  items: Item[];
}

export class ValidationError extends Error {}

function clip(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

/** Validate and normalize the request body. Throws ValidationError for bad input. */
export function parseJudgeRequest(body: unknown): JudgeRequest {
  if (typeof body !== 'object' || body === null) {
    throw new ValidationError('Body must be a JSON object.');
  }
  const { query, items } = body as Record<string, unknown>;

  const cleanQuery = clip(query, LIMITS.maxQueryLength);
  if (!cleanQuery) throw new ValidationError('"query" must be a non-empty string.');

  if (!Array.isArray(items)) throw new ValidationError('"items" must be an array.');
  if (items.length > LIMITS.maxItems) {
    throw new ValidationError(`"items" can have a maximum of ${LIMITS.maxItems} entries.`);
  }

  const seen = new Set<string>();
  const cleanItems: Item[] = [];
  for (const raw of items) {
    if (typeof raw !== 'object' || raw === null) {
      throw new ValidationError('Each item must be an object.');
    }
    const r = raw as Record<string, unknown>;
    const id = clip(r.id, LIMITS.maxIdLength);
    const title = clip(r.title, LIMITS.maxTitleLength);
    if (!id || !title) throw new ValidationError('Each item must have a non-empty "id" and "title".');
    if (seen.has(id)) continue;
    seen.add(id);
    const item: Item = { id, title };
    const price = clip(r.price, LIMITS.maxPriceLength);
    const details = clip(r.details, LIMITS.maxDetailsLength);
    if (price) item.price = price;
    if (details) item.details = details;
    cleanItems.push(item);
  }

  return { query: cleanQuery, items: cleanItems };
}
