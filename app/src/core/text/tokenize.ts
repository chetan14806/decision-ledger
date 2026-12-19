// Tokeniser for the matcher (design f3, H5). Pure and deterministic.
import { stem } from './porter';
import { STOP_WORDS } from './stopwords';

/** One kept token: `term` is the stem used for matching, `word` the lowercase surface form. */
export interface Token {
  term: string;
  word: string;
}

const MAX_INPUT_CHARS = 20_000; // hostile input guard; decisions are <= 2,000 chars, issues <= 1,500
const MAX_TOKEN_CHARS = 40; // longer runs are hashes or base64, not words
const MIN_TOKEN_CHARS = 3;

// Same shape as an issue key (design f2), without the look-around rules: keys are removed
// before splitting so "PROJ-12" never leaves a "proj" token behind.
const ISSUE_KEY = /\b[A-Z][A-Z0-9_]{1,9}-[1-9]\d{0,6}\b/g;
const NOT_WORD = /[^\p{L}\p{N}]+/u;
const ONLY_DIGITS = /^\p{N}+$/u;
const MARKS = /\p{M}+/gu;
const ASCII_WORD = /^[a-z]+$/;

// Stop words also match after stemming, so "decisions" and "tickets" are caught by their
// singular entries. Computed once at load.
const STOP_STEMS: ReadonlySet<string> = new Set([...STOP_WORDS].map((w) => stem(w)));

/**
 * NFKD, strip diacritics, lowercase, split on non-alphanumerics, then drop short tokens,
 * numbers, issue keys and stop words. Letters-only ASCII tokens are Porter-stemmed; other
 * tokens (digits mixed in, other scripts) are kept as they are. Order and repeats are kept.
 */
export function analyze(text: string): Token[] {
  if (typeof text !== 'string' || text.length === 0) return [];
  const clipped = text.length > MAX_INPUT_CHARS ? text.slice(0, MAX_INPUT_CHARS) : text;
  const folded = clipped.replace(ISSUE_KEY, ' ').normalize('NFKD').replace(MARKS, '').toLowerCase();
  const out: Token[] = [];
  for (const word of folded.split(NOT_WORD)) {
    if (word.length < MIN_TOKEN_CHARS || word.length > MAX_TOKEN_CHARS) continue;
    if (ONLY_DIGITS.test(word) || STOP_WORDS.has(word)) continue;
    const term = ASCII_WORD.test(word) ? stem(word) : word;
    if (term.length < MIN_TOKEN_CHARS || STOP_STEMS.has(term)) continue;
    out.push({ term, word });
  }
  return out;
}

/** Stemmed terms in order, repeats kept. */
export function tokenize(text: string): string[] {
  return analyze(text).map((t) => t.term);
}

/** Distinct stemmed terms in first-seen order. */
export function uniqueTerms(text: string): string[] {
  return [...new Set(tokenize(text))];
}
