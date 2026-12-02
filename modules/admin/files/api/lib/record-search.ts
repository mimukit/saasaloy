import { z } from "zod";

// The request and the answer every admin record search source shares, so the palette
// reads one shape from each. `ecommerce` and `cms` import it for their own sources.

/** The longest query a search accepts. The palette sends nothing longer. */
export const SEARCH_QUERY_MAX = 100;

/** The most results one search answers. The palette asks for 5. */
export const SEARCH_LIMIT_MAX = 10;

/**
 * `?q=<text>&limit=<n>`. `q` is trimmed and needs 1 to 100 characters. The palette sends
 * 2 or more, but a single `%` is a fair query from another caller, and the cap keeps the
 * `ilike` bounded.
 */
export const searchQuery = z.object({
  q: z.string().trim().min(1).max(SEARCH_QUERY_MAX),
  limit: z.coerce.number().int().min(1).max(SEARCH_LIMIT_MAX).default(5),
});

/** One record a search found. `to` is the admin path that opens it. */
export interface SearchResult {
  id: string;
  title: string;
  subtitle?: string;
  to: string;
}
