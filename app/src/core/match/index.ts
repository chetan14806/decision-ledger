/**
 * Matcher (design f3, f4). Pure: no I/O, no clock. Everything a service needs to decide which
 * decisions show for a work item, or answer a topic search.
 *
 * Typical flow for `decisionsForIssue`:
 *  1. `classifyDecisions({ issueKey, parentKey, linkedPageIds, parentLinkedPageIds, decisions })`
 *     gives the Linked and Related hits (rules, reasons, order).
 *  2. `suggestForIssue(index, issue, { excludeIds, limit })` gives Suggested hits from the
 *     corpus (`buildCorpus` -> `buildCorpusIndex`, cached per `index:version`). Ask for more than
 *     3 if you gate afterwards.
 *  3. Load the records, build `tierMatch(hit, issue.created)` / `suggestedMatch(record, hit,
 *     issue.created)`, gate them, then `groupMatches(matches, caps)` orders and caps each tier.
 * For find-decisions use `findByTopic(index, topic)` and `suggestedMatch(record, hit)`.
 *
 * Terms are Porter stems (see `../text`). `sharedTerms` are stems; the explanation shows the
 * readable words from the work item or topic.
 */
export { DEFAULT_TUNING, findByTopic, suggestForIssue } from './suggest';
export type { MatchTuning, SuggestHit, SuggestOptions } from './suggest';
export { classifyDecisions, compareRank } from './tiers';
export type { ClassifyInput, TierHit } from './tiers';
export { buildCorpus, buildCorpusIndex, asIndex, toCorpusEntry, CONTEXT_WEIGHT } from './corpus';
export type { CorpusIndex } from './corpus';
export {
  explainReason,
  explainReasons,
  explainSuggested,
  groupMatches,
  newerThanIssue,
  suggestedMatch,
  tierMatch,
  toDecisionView,
} from './explain';
export type { TierCaps } from './explain';
