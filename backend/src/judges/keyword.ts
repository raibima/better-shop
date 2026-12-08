import type { Item, RelevanceJudge, Verdict } from '../types.js';

/**
 * A simple offline judge for local tests. It does not call a model.
 * An item is relevant when its title contains at least half of the query words.
 */
export class KeywordJudge implements RelevanceJudge {
  readonly name = 'keyword';

  async judge(query: string, items: Item[]): Promise<Verdict[]> {
    const words = tokenize(query);
    return items.map((item) => {
      if (words.length === 0) return { id: item.id, relevant: true, probability: 1 };
      const title = new Set(tokenize(item.title));
      const hits = words.filter((w) => title.has(w)).length;
      const probability = hits / words.length;
      return { id: item.id, relevant: probability >= 0.5, probability };
    });
  }
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 1);
}
