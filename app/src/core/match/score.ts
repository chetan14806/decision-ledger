// Weighted idf cosine (design f3 "Scorer"). Pure; the same input always gives the same output.
import type { CorpusIndex } from './corpus';

export interface SharedTerm {
  term: string;
  /** Contribution to the dot product: query weight * decision weight * idf^2. */
  weight: number;
}

export interface ScoredEntry {
  /** Index into `index.entries`. */
  i: number;
  /** Cosine, rounded to 3 decimals. */
  score: number;
  /** Every shared term, heaviest first (ties by term). */
  shared: SharedTerm[];
}

export function round3(x: number): number {
  return Math.round(x * 1000) / 1000;
}

function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Scores every decision that shares at least one term with the query (term -> weight).
 * Keeps the ones with score >= `threshold` and at least `minShared` shared terms. Sorted by
 * score desc, then decidedAt desc, then id asc.
 */
export function scoreQuery(
  index: CorpusIndex,
  query: ReadonlyMap<string, number>,
  opts: { threshold: number; minShared: number; excludeIds?: ReadonlySet<string> },
): ScoredEntry[] {
  let qSumSq = 0;
  for (const [t, w] of query) qSumSq += (w * index.idf(t)) ** 2;
  const qNorm = Math.sqrt(qSumSq);
  if (!(qNorm > 0)) return [];

  const acc = new Map<number, SharedTerm[]>();
  for (const [t, qw] of query) {
    const idf = index.idf(t);
    for (const p of index.postings.get(t) ?? []) {
      const list = acc.get(p.i);
      const weight = qw * p.w * idf * idf;
      if (list) list.push({ term: t, weight });
      else acc.set(p.i, [{ term: t, weight }]);
    }
  }

  const out: ScoredEntry[] = [];
  for (const [i, shared] of acc) {
    const entry = index.entries[i];
    const norm = index.norms[i];
    if (!entry || !norm || opts.excludeIds?.has(entry.id)) continue;
    if (shared.length < opts.minShared) continue;
    const dot = shared.reduce((s, x) => s + x.weight, 0);
    const score = round3(dot / (qNorm * norm));
    if (score < opts.threshold) continue;
    shared.sort((a, b) => b.weight - a.weight || cmpStr(a.term, b.term));
    out.push({ i, score, shared });
  }
  out.sort((a, b) => {
    const ea = index.entries[a.i]!;
    const eb = index.entries[b.i]!;
    return b.score - a.score || eb.decidedAt - ea.decidedAt || cmpStr(ea.id, eb.id);
  });
  return out;
}
