/**
 * Fuzzy match unit tests
 *
 * Covers the subsequence matching and feed filtering helpers used by the
 * Manage Feeds search box: exact and partial matches, out-of-order
 * (subsequence) queries, normalization (case and diacritics), empty
 * queries, and filtering behavior.
 */

import { describe, it, expect } from 'vitest';

import {
  normalizeForSearch,
  fuzzyMatch,
  fuzzyFilterByTitle,
} from '../../src/lib/fuzzy-match.js';

describe('normalizeForSearch', () => {
  it('lowercases text', () => {
    expect(normalizeForSearch('Hacker News')).toBe('hacker news');
  });

  it('folds Latin diacritics', () => {
    expect(normalizeForSearch('Café Français')).toBe('cafe francais');
  });

  it('returns an empty string for nullish input', () => {
    expect(normalizeForSearch(null)).toBe('');
    expect(normalizeForSearch(undefined)).toBe('');
  });
});

describe('fuzzyMatch', () => {
  it('matches exact substrings', () => {
    expect(fuzzyMatch('news', 'Hacker News')).toBe(true);
  });

  it('matches full titles', () => {
    expect(fuzzyMatch('Hacker News', 'Hacker News')).toBe(true);
  });

  it('matches out-of-order subsequence characters', () => {
    expect(fuzzyMatch('hn', 'Hacker News')).toBe(true);
    expect(fuzzyMatch('hks', 'Hacker News')).toBe(true);
  });

  it('matches case-insensitively', () => {
    expect(fuzzyMatch('HACKER', 'hacker news')).toBe(true);
    expect(fuzzyMatch('hacker', 'HACKER NEWS')).toBe(true);
  });

  it('folds diacritics on either side', () => {
    expect(fuzzyMatch('cafe', 'Café')).toBe(true);
    expect(fuzzyMatch('café', 'Cafe')).toBe(true);
  });

  it('rejects when characters are missing', () => {
    expect(fuzzyMatch('zoo', 'Hacker News')).toBe(false);
  });

  it('rejects when characters are out of order', () => {
    expect(fuzzyMatch('sw', 'Hacker News')).toBe(false);
  });

  it('matches everything for an empty query', () => {
    expect(fuzzyMatch('', 'Anything')).toBe(true);
  });

  it('matches everything for a whitespace-only query', () => {
    expect(fuzzyMatch('   ', 'Anything')).toBe(true);
  });

  it('matches everything for nullish queries', () => {
    expect(fuzzyMatch(null, 'Anything')).toBe(true);
    expect(fuzzyMatch(undefined, 'Anything')).toBe(true);
  });

  it('matches whitespace between query characters', () => {
    expect(fuzzyMatch('h news', 'Hacker News')).toBe(true);
  });

  it('matches against an empty title only with an empty query', () => {
    expect(fuzzyMatch('', '')).toBe(true);
    expect(fuzzyMatch('a', '')).toBe(false);
  });
});

describe('fuzzyFilterByTitle', () => {
  const feeds = [
    { name: 'Hacker News', feedID: 'f1' },
    { name: 'Ars Technica', feedID: 'f2' },
    { name: 'Jacobin Magazine', feedID: 'f3' },
    { name: null, feedID: 'f4' },
  ];

  it('returns every feed for an empty query', () => {
    expect(fuzzyFilterByTitle(feeds, '')).toHaveLength(4);
    expect(fuzzyFilterByTitle(feeds, '   ')).toHaveLength(4);
  });

  it('keeps only feeds whose titles match', () => {
    const result = fuzzyFilterByTitle(feeds, 'news');
    expect(result).toHaveLength(1);
    expect(result[0].feedID).toBe('f1');
  });

  it('matches out-of-order characters', () => {
    const result = fuzzyFilterByTitle(feeds, 'jbn');
    expect(result).toHaveLength(1);
    expect(result[0].feedID).toBe('f3');
  });

  it('matches unnamed feeds as "Untitled Feed"', () => {
    const result = fuzzyFilterByTitle(feeds, 'untitled');
    expect(result).toHaveLength(1);
    expect(result[0].feedID).toBe('f4');
  });

  it('preserves input order and does not mutate the original array', () => {
    const before = [...feeds];
    const result = fuzzyFilterByTitle([...feeds].reverse(), 'a');
    expect(result.map((feed) => feed.feedID)).toEqual(['f3', 'f2', 'f1']);
    expect(feeds).toEqual(before);
  });

  it('returns an empty array for no matches', () => {
    expect(fuzzyFilterByTitle(feeds, 'zzz')).toEqual([]);
  });

  it('returns an empty array for non-array input', () => {
    expect(fuzzyFilterByTitle(null, '')).toEqual([]);
    expect(fuzzyFilterByTitle(undefined, '')).toEqual([]);
  });
});
