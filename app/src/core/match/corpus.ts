// Corpus: DecisionRecords -> CorpusEntry (stemmed terms), plus the idf index the scorer uses.
import { LIMITS } from '../../config/limits';
import type { CorpusEntry } from '../../contracts/services';
import type { DecisionRecord } from '../../contracts/types';
import { uniqueTerms } from '../text';

/** Weight of a page title / section term relative to a decision text term (f3). */
export const CONTEXT_WEIGHT = 0.5;

/** One decision as stemmed terms. `context` holds title/section terms not already in `text`. */
export function toCorpusEntry(r: DecisionRecord): CorpusEntry {
  const text = uniqueTerms(r.text);
  const inText = new Set(text);
  const context = uniqueTerms(`${r.pageTitle} ${r.sectionPath ?? ''}`).filter((t) => !inText.has(t));
  return { id: r.id, pageId: r.pageId, spaceId: r.spaceId, decidedAt: r.decidedAt, text, context };
}

/**
 * Builds the corpus the matcher searches. Duplicate ids keep the first record. Newest decisions
 * come first (decidedAt desc, id asc), so when more than `cap` exist the oldest are the ones cut
 * and `capped` is true.
 */
export function buildCorpus(
  records: readonly DecisionRecord[],
  cap: number = LIMITS.corpusCap,
): { entries: CorpusEntry[]; capped: boolean } {
  const seen = new Set<string>();
  const unique: DecisionRecord[] = [];
  for (const r of records) {
    if (seen.has(r.id)) continue;
    seen.add(r.id);
    unique.push(r);
  }
  unique.sort((a, b) => b.decidedAt - a.decidedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const kept = unique.slice(0, Math.max(0, cap));
  return { entries: kept.map(toCorpusEntry), capped: unique.length > kept.length };
}

interface Posting {
  /** Index into `entries`. */
  i: number;
  /** Term weight in that decision: 1.0 for text, 0.5 for title/section (max per term). */
  w: number;
}

/** Precomputed idf, postings and vector norms. Build once per corpus version and reuse. */
export interface CorpusIndex {
  readonly entries: readonly CorpusEntry[];
  readonly postings: ReadonlyMap<string, readonly Posting[]>;
  readonly norms: readonly number[];
  /** idf(t) = ln(1 + N / (1 + df(t))); a term in no decision gets the maximum, ln(1 + N). */
  idf(term: string): number;
  /** Number of decisions containing the term. */
  df(term: string): number;
}

export function buildCorpusIndex(entries: readonly CorpusEntry[]): CorpusIndex {
  const n = entries.length;
  const postings = new Map<string, Posting[]>();
  entries.forEach((e, i) => {
    const weights = new Map<string, number>();
    for (const t of e.context) weights.set(t, CONTEXT_WEIGHT);
    for (const t of e.text) weights.set(t, 1);
    for (const [t, w] of weights) {
      const list = postings.get(t);
      if (list) list.push({ i, w });
      else postings.set(t, [{ i, w }]);
    }
  });
  const idfOf = (df: number): number => Math.log(1 + n / (1 + df));
  const idfCache = new Map<string, number>();
  const sumSq = new Array<number>(n).fill(0);
  for (const [t, list] of postings) {
    const idf = idfOf(list.length);
    idfCache.set(t, idf);
    for (const p of list) sumSq[p.i] = (sumSq[p.i] ?? 0) + (p.w * idf) ** 2;
  }
  return {
    entries,
    postings,
    norms: sumSq.map(Math.sqrt),
    idf: (term) => idfCache.get(term) ?? idfOf(0),
    df: (term) => postings.get(term)?.length ?? 0,
  };
}

/** Accepts either raw entries or an index already built for them. */
export function asIndex(corpus: readonly CorpusEntry[] | CorpusIndex): CorpusIndex {
  return Array.isArray(corpus) ? buildCorpusIndex(corpus as readonly CorpusEntry[]) : (corpus as CorpusIndex);
}
