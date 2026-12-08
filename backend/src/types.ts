/** One product card that the extension reads from the search result page. */
export interface Item {
  /** Stable ID from the extension (for example, the Shopee shop and item ID). */
  id: string;
  /** Product title as shown on the card. */
  title: string;
  /** Price text as shown on the card, for example "Rp150.000". */
  price?: string;
  /** Other visible text on the card (sold count, location, labels). */
  details?: string;
}

/** The judgment for one item. */
export interface Verdict {
  id: string;
  /** True when the item is relevant to the query, or when the judge failed (fail open). */
  relevant: boolean;
  /** Probability that the item is relevant, from 0 to 1. Null when the judge failed. */
  probability: number | null;
  /** Error text when the judge could not judge this item. */
  error?: string;
}

/**
 * The provider interface. Each model provider implements this interface.
 * To add a new provider, implement it and register it in `src/judges/index.ts`.
 */
export interface RelevanceJudge {
  /** Name shown in API responses, for example "typesafe-ai/jev". */
  readonly name: string;
  judge(query: string, items: Item[], options?: { abortSignal?: AbortSignal }): Promise<Verdict[]>;
}
