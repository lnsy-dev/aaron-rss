/**
 * Fuzzy text matching utilities.
 *
 * Dependency-free subsequence matching: a query matches a title when every
 * query character appears in the title in order (gaps allowed), so "go lang"
 * style out-of-order typing still finds feeds. Both sides are normalized
 * (lowercased, diacritics folded) before comparing.
 */

/**
 * Normalize text for fuzzy comparison: lowercase and fold Latin diacritics.
 *
 * @param {string} text - Raw text (null/undefined allowed)
 * @returns {string} Normalized text
 */
export function normalizeForSearch(text) {
  return String(text ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/**
 * Test whether the query is a fuzzy (subsequence) match for the text.
 *
 * An empty or whitespace-only query matches everything.
 *
 * @param {string} query - User-typed search text
 * @param {string} text - Text to match against (e.g. a feed title)
 * @returns {boolean} True when every query character appears in order
 */
export function fuzzyMatch(query, text) {
  const needle = normalizeForSearch(query).trim();
  if (!needle) {
    return true;
  }

  const haystack = normalizeForSearch(text);
  let cursor = 0;

  for (const char of needle) {
    const found = haystack.indexOf(char, cursor);
    if (found === -1) {
      return false;
    }
    cursor = found + 1;
  }

  return true;
}

/**
 * Filter feeds by fuzzy-matching their titles against the query.
 *
 * Feeds without a name match on the "Untitled Feed" fallback the UI shows.
 * Input order is preserved; nothing is mutated.
 *
 * @param {Array<{name?: string}>} feeds - Feeds to filter
 * @param {string} query - User-typed search text
 * @returns {Array<{name?: string}>} Feeds whose titles fuzzy-match the query
 */
export function fuzzyFilterByTitle(feeds, query) {
  if (!Array.isArray(feeds)) {
    return [];
  }
  return feeds.filter((feed) => fuzzyMatch(query, feed.name || 'Untitled Feed'));
}
