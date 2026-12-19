// Turns tier hits into DecisionMatch values: view, newerThanIssue flag, explanation text.
import type {
  DecisionMatch,
  DecisionRecord,
  DecisionView,
  Reason,
} from '../../contracts/types';
import type { SuggestHit } from './suggest';
import { compareRank, type TierHit } from './tiers';

/** Maps a stored record to the view shape. Optional strings are omitted, never ''. */
export function toDecisionView(r: DecisionRecord): DecisionView {
  const v: DecisionView = {
    id: r.id,
    text: r.text,
    state: r.state,
    pageId: r.pageId,
    pageTitle: r.pageTitle,
    pageUrl: r.pageUrl,
    decidedAt: r.decidedAt,
    dateSource: r.dateSource,
  };
  if (r.spaceKey) v.spaceKey = r.spaceKey;
  if (r.sectionPath) v.sectionPath = r.sectionPath;
  if (r.pageAuthorId) v.pageAuthorId = r.pageAuthorId;
  return v;
}

/**
 * f4: an inline date is exact, so newer means after the issue was created. A page date is an
 * upper bound: older than the issue means surely not newer, otherwise we can't tell.
 * `issueCreated` is epoch seconds (IssueSnapshot.created).
 */
export function newerThanIssue(
  r: Pick<DecisionRecord, 'decidedAt' | 'dateSource'>,
  issueCreated: number,
): boolean | 'maybe' {
  if (r.dateSource === 'inline-date') return r.decidedAt > issueCreated;
  return r.decidedAt < issueCreated ? false : 'maybe';
}

function innerText(code: Exclude<Reason['code'], 'VIA_PARENT'>, key: string): string {
  switch (code) {
    case 'DECISION_NAMES_ISSUE':
      return `decision names ${key}`;
    case 'ISSUE_LINKS_PAGE':
      return 'parent links the page';
    case 'PAGE_MENTIONS_ISSUE':
      return `page mentions ${key}`;
  }
}

/** One short sentence per reason, e.g. "Decision names C" or "Via parent E: page mentions E". */
export function explainReason(r: Reason): string {
  switch (r.code) {
    case 'DECISION_NAMES_ISSUE':
      return `Decision names ${r.issueKey}`;
    case 'ISSUE_LINKS_PAGE':
      return 'This work item links the page';
    case 'PAGE_MENTIONS_ISSUE':
      return `On a related page: page mentions ${r.issueKey}`;
    case 'VIA_PARENT':
      return `Via parent ${r.issueKey}: ${r.inner ? innerText(r.inner, r.issueKey) : 'a rule holds'}`;
  }
}

const DIRECT: ReadonlySet<Reason['code']> = new Set(['DECISION_NAMES_ISSUE', 'ISSUE_LINKS_PAGE']);

/**
 * Template for Linked and Related. Reasons are joined with "; " in their stored order. When a direct
 * reason exists (the decision names the work item, or the work item links the page), the weaker
 * indirect ones are left out: a Linked row reads "This work item links the page", not that plus
 * "Via parent ..." (seen on the live panel, 19 Dec). All reasons stay in the data.
 */
export function explainReasons(reasons: readonly Reason[]): string {
  const direct = reasons.filter((r) => DIRECT.has(r.code));
  return (direct.length > 0 ? direct : reasons).map(explainReason).join('; ');
}

/** Template for Suggested and topic hits, e.g. "Shares: cache, exchange, rates (score 0.40)". */
export function explainSuggested(displayTerms: readonly string[], score: number): string {
  return `Shares: ${displayTerms.join(', ')} (score ${score.toFixed(2)})`;
}

/**
 * Match for a Linked/Related hit. `issueCreated` (epoch seconds) drives `newerThanIssue`.
 */
export function tierMatch(hit: TierHit, issueCreated: number): DecisionMatch {
  return {
    decision: toDecisionView(hit.record),
    tier: hit.tier,
    reasons: hit.reasons,
    newerThanIssue: newerThanIssue(hit.record, issueCreated),
    explanation: explainReasons(hit.reasons),
  };
}

/**
 * Match for a Suggested hit (or a find-decisions hit). `record` is the stored decision for
 * `hit.id`. Without `issueCreated` (topic search, no work item) newerThanIssue is `false`:
 * there is no ticket to be newer than, so callers should ignore the flag.
 */
export function suggestedMatch(record: DecisionRecord, hit: SuggestHit, issueCreated?: number): DecisionMatch {
  return {
    decision: toDecisionView(record),
    tier: 'suggested',
    reasons: [],
    score: hit.score,
    sharedTerms: [...hit.sharedTerms],
    newerThanIssue: issueCreated === undefined ? false : newerThanIssue(record, issueCreated),
    explanation: explainSuggested(hit.displayTerms, hit.score),
  };
}

export interface TierCaps {
  linked: number;
  related: number;
  suggested: number;
}

/**
 * Splits matches by tier, orders each tier (Linked/Related: most reasons, newest, id;
 * Suggested: best score, newest, id) and applies the caps. Call it after the permission gate,
 * so a hidden decision never uses up a slot.
 */
export function groupMatches(
  matches: readonly DecisionMatch[],
  caps: TierCaps,
): { linked: DecisionMatch[]; related: DecisionMatch[]; suggested: DecisionMatch[] } {
  const rank = (m: DecisionMatch) => ({ reasons: m.reasons.length, decidedAt: m.decision.decidedAt, id: m.decision.id });
  const byReasons = (a: DecisionMatch, b: DecisionMatch) => compareRank(rank(a), rank(b));
  const bySimilarity = (a: DecisionMatch, b: DecisionMatch) =>
    (b.score ?? 0) - (a.score ?? 0) || compareRank({ ...rank(a), reasons: 0 }, { ...rank(b), reasons: 0 });
  const pick = (tier: DecisionMatch['tier'], cmp: typeof byReasons, cap: number) => {
    const seen = new Set<string>();
    const ofTier = matches.filter((m) => {
      if (m.tier !== tier || seen.has(m.decision.id)) return false;
      seen.add(m.decision.id);
      return true;
    });
    return ofTier.sort(cmp).slice(0, Math.max(0, cap));
  };
  return {
    linked: pick('linked', byReasons, caps.linked),
    related: pick('related', byReasons, caps.related),
    suggested: pick('suggested', bySimilarity, caps.suggested),
  };
}
