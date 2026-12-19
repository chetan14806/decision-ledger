// Suggested tier (work item -> decisions by text) and topic search (find-decisions).
import { TUNING } from '../../config/tuning';
import type { CorpusEntry } from '../../contracts/services';
import type { IssueSnapshot } from '../../contracts/types';
import { analyze } from '../text';
import { asIndex, type CorpusIndex } from './corpus';
import { scoreQuery } from './score';

/** The matching knobs (design e8). Defaults come from `src/config/tuning.ts`. */
export interface MatchTuning {
  suggestThreshold: number;
  suggestMinShared: number;
  suggestTopK: number;
  findThreshold: number;
  descTermsTopN: number;
}

export const DEFAULT_TUNING: MatchTuning = TUNING;

export const SUMMARY_WEIGHT = 1;
export const LABEL_WEIGHT = 1;
export const DESCRIPTION_WEIGHT = 0.6;
const MAX_SHARED_SHOWN = 3;
const FIND_DEFAULT_LIMIT = 10;

/** A text-similarity hit. `sharedTerms` are stems; `displayTerms` the words to show a person. */
export interface SuggestHit {
  id: string;
  pageId: string;
  decidedAt: number;
  score: number;
  sharedTerms: string[];
  displayTerms: string[];
}

export interface SuggestOptions {
  /** Decision ids to skip (already Linked or Related). */
  excludeIds?: ReadonlySet<string>;
  /** Max hits returned. Pass more than `suggestTopK` if you gate afterwards and then cut to 3. */
  limit?: number;
  tuning?: MatchTuning;
}

type IssueText = Pick<IssueSnapshot, 'summary' | 'descriptionText' | 'labels' | 'components'>;

interface Query {
  weights: Map<string, number>;
  /** stem -> first surface word seen, to show "cache" instead of "cach". */
  words: Map<string, string>;
}

function add(q: Query, text: string, weight: number): void {
  for (const t of analyze(text)) {
    if (!q.words.has(t.term)) q.words.set(t.term, t.word);
    if ((q.weights.get(t.term) ?? 0) < weight) q.weights.set(t.term, weight);
  }
}

function issueQuery(index: CorpusIndex, issue: IssueText, descTopN: number): Query {
  const q: Query = { weights: new Map(), words: new Map() };
  add(q, issue.summary ?? '', SUMMARY_WEIGHT);
  for (const l of [...(issue.labels ?? []), ...(issue.components ?? [])]) add(q, l, LABEL_WEIGHT);

  // Long descriptions must not drown the summary (M7): keep the description terms with the
  // highest idf. Terms found in no decision cannot match anything, so they don't compete for
  // the slots.
  const desc: Query = { weights: new Map(), words: new Map() };
  add(desc, issue.descriptionText ?? '', DESCRIPTION_WEIGHT);
  const ranked = [...desc.weights.keys()]
    .filter((t) => index.df(t) > 0)
    .sort((a, b) => index.idf(b) - index.idf(a) || (a < b ? -1 : a > b ? 1 : 0))
    .slice(0, Math.max(0, descTopN));
  for (const t of ranked) {
    if (!q.words.has(t)) q.words.set(t, desc.words.get(t) ?? t);
    if ((q.weights.get(t) ?? 0) < DESCRIPTION_WEIGHT) q.weights.set(t, DESCRIPTION_WEIGHT);
  }
  return q;
}

function toHits(
  index: CorpusIndex,
  q: Query,
  opts: { threshold: number; minShared: number; excludeIds?: ReadonlySet<string>; limit: number },
): SuggestHit[] {
  const scored = scoreQuery(index, q.weights, opts).slice(0, Math.max(0, opts.limit));
  return scored.map((s) => {
    const e = index.entries[s.i] as CorpusEntry;
    const top = s.shared.slice(0, MAX_SHARED_SHOWN).map((x) => x.term);
    return {
      id: e.id,
      pageId: e.pageId,
      decidedAt: e.decidedAt,
      score: s.score,
      sharedTerms: top,
      displayTerms: top.map((t) => q.words.get(t) ?? t),
    };
  });
}

/**
 * Suggested tier: decisions whose text resembles the work item (idf cosine >= suggestThreshold
 * and >= suggestMinShared shared terms), best first, at most `limit` (default suggestTopK).
 */
export function suggestForIssue(
  corpus: readonly CorpusEntry[] | CorpusIndex,
  issue: IssueText,
  opts: SuggestOptions = {},
): SuggestHit[] {
  const tuning = opts.tuning ?? DEFAULT_TUNING;
  const index = asIndex(corpus);
  const q = issueQuery(index, issue, tuning.descTermsTopN);
  return toHits(index, q, {
    threshold: tuning.suggestThreshold,
    minShared: tuning.suggestMinShared,
    excludeIds: opts.excludeIds,
    limit: opts.limit ?? tuning.suggestTopK,
  });
}

/**
 * Topic search for find-decisions: scores the topic like an issue summary against
 * `findThreshold`, needs >= 1 shared term (>= 2 when the topic has 4 or more terms).
 * `limit` defaults to 10.
 */
export function findByTopic(
  corpus: readonly CorpusEntry[] | CorpusIndex,
  topic: string,
  opts: SuggestOptions = {},
): SuggestHit[] {
  const tuning = opts.tuning ?? DEFAULT_TUNING;
  const index = asIndex(corpus);
  const q: Query = { weights: new Map(), words: new Map() };
  add(q, topic, SUMMARY_WEIGHT);
  return toHits(index, q, {
    threshold: tuning.findThreshold,
    minShared: q.weights.size >= 4 ? 2 : 1,
    excludeIds: opts.excludeIds,
    limit: opts.limit ?? FIND_DEFAULT_LIMIT,
  });
}
