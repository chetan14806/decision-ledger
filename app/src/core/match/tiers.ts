// Linked / Related rules (design f3). Pure: the caller supplies already-loaded records.
import type { DecisionRecord, Reason, ReasonCode } from '../../contracts/types';

type InnerCode = Exclude<ReasonCode, 'VIA_PARENT'>;

export interface ClassifyInput {
  /** The viewed work item, e.g. "PROJ-12". */
  issueKey: string;
  parentKey?: string;
  /** Page ids the work item's remote links resolve to (Confluence links only). */
  linkedPageIds: Iterable<string>;
  /** Same for the parent. */
  parentLinkedPageIds?: Iterable<string>;
  /**
   * Pages Jira's automatic "mentioned in" remote link points at. They count as pages that mention the issue
   * (Related), never as linked pages, so a page that merely names the issue does not promote all its decisions.
   */
  mentionedPageIds?: Iterable<string>;
  /** Same for the parent. */
  parentMentionedPageIds?: Iterable<string>;
  /** Candidate decisions, e.g. every decision on pages that reference or link the issue/parent. */
  decisions: readonly DecisionRecord[];
}

export interface TierHit {
  tier: 'linked' | 'related';
  record: DecisionRecord;
  /** All the reasons that hold, in a fixed order; the tier comes from the best one. */
  reasons: Reason[];
}

/** True when the comma-separated list holds exactly `key` (SMP-1 must not match SMP-12). */
function csvHas(list: string | undefined, key: string): boolean {
  if (!list || !list.includes(key)) return false; // cheap pre-check: most records have no keys
  return list.split(',').some((x) => x.trim() === key);
}

/** Rules that hold for `key`, in a fixed order (names, links, mentions), which is the reason order. */
function rulesHolding(
  r: DecisionRecord,
  key: string,
  linked: ReadonlySet<string>,
  mentioned: ReadonlySet<string>,
): InnerCode[] {
  if (!key) return [];
  const out: InnerCode[] = [];
  if (csvHas(r.issueKeys, key)) out.push('DECISION_NAMES_ISSUE');
  if (linked.has(r.pageId)) out.push('ISSUE_LINKS_PAGE');
  if (csvHas(r.pageKeys, key) || mentioned.has(r.pageId)) out.push('PAGE_MENTIONS_ISSUE');
  return out;
}

/** Shared ordering: more reasons first, then newer, then id. */
export function compareRank(
  a: { reasons: number; decidedAt: number; id: string },
  b: { reasons: number; decidedAt: number; id: string },
): number {
  return b.reasons - a.reasons || b.decidedAt - a.decidedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/**
 * Applies the Linked and Related rules. A decision lands in its best tier and keeps all its
 * reasons. Decisions matching neither rule are left out (they may still be Suggested).
 * Result order: linked before related; within a tier by `compareRank`. Not capped: gate first,
 * then cap (see `groupMatches`).
 */
export function classifyDecisions(input: ClassifyInput): TierHit[] {
  const linked = new Set(input.linkedPageIds);
  const parentKey = input.parentKey && input.parentKey !== input.issueKey ? input.parentKey : '';
  const parentLinked = new Set(parentKey ? (input.parentLinkedPageIds ?? []) : []);

  const mentioned = new Set(input.mentionedPageIds ?? []);
  const parentMentioned = new Set(parentKey ? (input.parentMentionedPageIds ?? []) : []);

  const seen = new Set<string>();
  const hits: TierHit[] = [];
  for (const record of input.decisions) {
    if (seen.has(record.id)) continue;
    seen.add(record.id);
    const own = rulesHolding(record, input.issueKey, linked, mentioned);
    const viaParent = rulesHolding(record, parentKey, parentLinked, parentMentioned);
    const reasons: Reason[] = [
      ...own.map((code): Reason => ({ code, issueKey: input.issueKey })),
      ...viaParent.map((inner): Reason => ({ code: 'VIA_PARENT', issueKey: parentKey, inner })),
    ];
    if (reasons.length === 0) continue;
    const isLinked = own.includes('DECISION_NAMES_ISSUE') || own.includes('ISSUE_LINKS_PAGE');
    hits.push({ tier: isLinked ? 'linked' : 'related', record, reasons });
  }

  const key = (h: TierHit) => ({ reasons: h.reasons.length, decidedAt: h.record.decidedAt, id: h.record.id });
  return hits.sort((a, b) => (a.tier === b.tier ? compareRank(key(a), key(b)) : a.tier === 'linked' ? -1 : 1));
}
