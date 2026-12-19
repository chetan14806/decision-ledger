// Pure display logic for decision lists (issue panel now, Plan B lookup later).
// No React and no @forge imports here, so every mapping can be unit-tested in the node test env.
// The components in IssueDecisionsView.tsx only render what these functions return.
import type { IssueDecisionsResult } from '../../contracts/services';
import type { DateSource, DecisionMatch, DecisionState, Notice, NoticeCode, Tier } from '../../contracts/types';

// ---------- tiers ----------

export const TIER_ORDER: readonly Tier[] = ['linked', 'related', 'suggested'];

export const TIER_TITLE: Record<Tier, string> = {
  linked: 'Linked',
  related: 'Related',
  suggested: 'Suggested',
};

export const TIER_HINT: Record<Tier, string> = {
  linked: 'The decision names this work item, or this work item links the page.',
  related: 'Found through a parent work item or a page that mentions this one. Not tied to it directly.',
  suggested: 'A suggestion only: matched by shared words, not confirmed. Check it before relying on it.',
};

/** Linked is open; Related and Suggested start collapsed so the strongest evidence is read first. */
export const TIER_OPEN_BY_DEFAULT: Record<Tier, boolean> = {
  linked: true,
  related: false,
  suggested: false,
};

// ---------- dates ----------

/** 'YYYY-MM-DD' (UTC, so every viewer sees the same day), or null when the value is not a usable date. */
export function isoDay(epochSeconds: number): string | null {
  if (typeof epochSeconds !== 'number' || !Number.isFinite(epochSeconds)) return null;
  const d = new Date(epochSeconds * 1000);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

/**
 * "2026-12-01" for an exact (inline) date. A page date only bounds when the decision was made,
 * so it reads "on or before 2026-12-01" (design f4).
 */
export function formatDate(epochSeconds: number, source: DateSource): string {
  const day = isoDay(epochSeconds);
  if (day === null) return 'Date unknown';
  return source === 'inline-date' ? day : `on or before ${day}`;
}

export function formatDecided(m: DecisionMatch): string {
  return formatDate(m.decision.decidedAt, m.decision.dateSource);
}

export function newerLabel(m: DecisionMatch): string | null {
  if (m.newerThanIssue === true) return 'Newer than this work item';
  if (m.newerThanIssue === 'maybe') return 'May be newer than this work item';
  return null;
}

// ---------- state lozenge ----------

export type LozengeAppearance = 'success' | 'inprogress' | 'default';

export interface StateView {
  label: string;
  appearance: LozengeAppearance;
}

const MAX_STATE_LABEL = 24;

/** attrs.state is a free string [R5]: known values get a name and colour, others are shown trimmed. */
export function stateView(state: DecisionState): StateView {
  if (state === 'DECIDED') return { label: 'Decided', appearance: 'success' };
  if (state === 'UNDECIDED') return { label: 'Undecided', appearance: 'inprogress' };
  const raw = typeof state === 'string' ? state.trim() : '';
  if (raw === '') return { label: 'Unknown state', appearance: 'default' };
  return { label: raw.length > MAX_STATE_LABEL ? `${raw.slice(0, MAX_STATE_LABEL - 1)}…` : raw, appearance: 'default' };
}

// ---------- text and links ----------

const MAX_QUOTE = 500;

/** The decision text as a quote. It is page content, so it is only ever rendered as plain text. */
export function quoteText(text: string): string {
  const flat = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '';
  const cut = flat.length > MAX_QUOTE ? `${flat.slice(0, MAX_QUOTE - 1).trimEnd()}…` : flat;
  return `“${cut}”`;
}

/** Only http(s) links are rendered as links; anything else (javascript:, data:, junk) shows as plain text. */
export function safeHref(url: unknown): string | null {
  if (typeof url !== 'string') return null;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
  } catch {
    return null;
  }
}

export function spaceLabel(spaceKey: string | undefined): string | null {
  return spaceKey && spaceKey.trim() !== '' ? `Space ${spaceKey.trim()}` : null;
}

/**
 * The deterministic "why" line. Suggested hits carry stems in `sharedTerms` (e.g. "cach"), which read
 * badly, so the readable words are taken from the server's own explanation: "Shares: a, b (score 0.40)".
 */
export function whyText(m: DecisionMatch): string {
  const e = typeof m.explanation === 'string' ? m.explanation.trim() : '';
  if (m.tier === 'suggested') {
    const hit = /^Shares:\s*(.+?)(?:\s*\(score\s*([0-9.]+)\))?$/.exec(e);
    if (hit?.[1]) {
      const words = `Shares the words ${hit[1]}`;
      return hit[2] ? `${words} (match score ${hit[2]})` : words;
    }
  }
  return e !== '' ? e : 'No reason recorded.';
}

// ---------- notices ----------

export type NoticeAppearance = 'warning' | 'information';

/** Notices that mean "something is missing or wrong" are warnings; progress and caps are information. */
export function noticeKind(n: Notice): NoticeAppearance {
  return n.code === 'INDEXING_IN_PROGRESS' || n.code === 'UPDATING_LINKED_PAGES' || n.code === 'CAPPED'
    ? 'information'
    : 'warning';
}

const NOTICE_TEXT: Record<Exclude<NoticeCode, 'CAPPED'>, { title: string; message: string }> = {
  INDEXING_IN_PROGRESS: {
    title: 'Indexing in progress',
    message: 'Pages are still being indexed, so this list may be incomplete. Reopen the panel in a few minutes.',
  },
  UPDATING_LINKED_PAGES: {
    title: 'Updating linked pages',
    message: 'We are reading the pages linked to this work item. Reopen the panel in a minute.',
  },
  JIRA_NOT_CONNECTED: {
    title: 'Jira is not connected',
    message:
      'Jira is not connected to Decision Ledger, so only decisions that name this work item are shown. An admin can connect Jira in the app settings.',
  },
  PERMISSION_UNVERIFIED: {
    title: 'Decisions are hidden',
    message: "Decisions are hidden because we couldn't confirm your access.",
  },
  PARTIAL_TIMEOUT: {
    title: 'Some results are missing',
    message: 'Some results are missing because loading took too long or part of the data was unavailable. Reopen the panel to retry.',
  },
  RATE_LIMITED: {
    title: 'Atlassian is limiting requests',
    message: 'Atlassian is limiting requests right now, so some results may be missing. Try again shortly.',
  },
};

export interface NoticeView {
  code: string;
  appearance: NoticeAppearance;
  title: string;
  message: string;
}

/**
 * Known codes use fixed wording so the panel reads the same everywhere. CAPPED (which says what was
 * cut) and codes this UI does not know yet use the server's message.
 */
export function noticeView(n: Notice): NoticeView {
  const known = n.code === 'CAPPED' ? undefined : NOTICE_TEXT[n.code as Exclude<NoticeCode, 'CAPPED'>];
  const serverMessage = typeof n.message === 'string' ? n.message.trim() : '';
  if (known) return { code: n.code, appearance: noticeKind(n), title: known.title, message: known.message };
  return {
    code: String(n.code),
    appearance: noticeKind(n),
    title: n.code === 'CAPPED' ? 'Results are limited' : 'Notice',
    message: serverMessage !== '' ? serverMessage : 'Some results may be missing.',
  };
}

// ---------- empty and error states ----------

export interface EmptyView {
  header: string;
  description: string;
}

/** Empty states point at the one-click way to see the app working: sample data, on the admin page. */
export const SAMPLE_HINT =
  'A Confluence admin can try it right away: in Confluence, open Settings (gear icon), scroll the left menu to the bottom, choose Decision Ledger, then Create sample data. It is also under Manage apps, Decision Ledger, Get started.';

export const EMPTY_VIEW: EmptyView = {
  header: 'No decisions found for this work item',
  description:
    'Decisions come from Confluence decision elements. To record one, open a Confluence page, type /decision, write the decision, and mention this work item key in it or link the page from this work item. It shows up here within a few minutes. ' +
    SAMPLE_HINT,
};

export const ROVO_UNAVAILABLE_MESSAGE = "Rovo isn't available on this site; everything else works";

export const LOAD_FAILED_MESSAGE = 'Could not load decisions. Please try again.';

/** A resolver reports failures as { error: { code, message } } instead of throwing. */
export function errorMessage(r: unknown): string | null {
  if (typeof r !== 'object' || r === null || !('error' in r)) return null;
  const e = (r as { error?: { message?: unknown } }).error;
  return typeof e?.message === 'string' && e.message.trim() !== '' ? e.message : 'Could not load decisions.';
}

export type ParsedResult = { ok: true; result: IssueDecisionsResult } | { ok: false; message: string };

const isArray = Array.isArray;

/** Checks what came back from invoke() before it is rendered: an error object, or a result with all lists. */
export function parseIssueResult(r: unknown): ParsedResult {
  const err = errorMessage(r);
  if (err !== null) return { ok: false, message: err };
  if (typeof r !== 'object' || r === null) return { ok: false, message: LOAD_FAILED_MESSAGE };
  const o = r as Partial<IssueDecisionsResult>;
  if (!isArray(o.linked) || !isArray(o.related) || !isArray(o.suggested) || !isArray(o.notices)) {
    return { ok: false, message: LOAD_FAILED_MESSAGE };
  }
  return { ok: true, result: { ...o, issueKey: typeof o.issueKey === 'string' ? o.issueKey : '' } as IssueDecisionsResult };
}

// ---------- the whole panel as data ----------

export interface MatchView {
  id: string;
  quote: string;
  state: StateView;
  pageTitle: string;
  href: string | null;
  space: string | null;
  date: string;
  newer: string | null;
  why: string;
}

export interface TierView {
  tier: Tier;
  title: string;
  hint: string;
  count: number;
  openByDefault: boolean;
  items: MatchView[];
}

export interface IssueView {
  issueKey: string;
  notices: NoticeView[];
  tiers: TierView[];
  /** null when there is something to show, or when decisions are hidden (then "none found" would mislead). */
  empty: EmptyView | null;
}

export function matchView(m: DecisionMatch): MatchView {
  const d = m.decision;
  return {
    id: d.id,
    quote: quoteText(d.text),
    state: stateView(d.state),
    pageTitle: typeof d.pageTitle === 'string' && d.pageTitle.trim() !== '' ? d.pageTitle : 'Untitled page',
    href: safeHref(d.pageUrl),
    space: spaceLabel(d.spaceKey),
    date: formatDecided(m),
    newer: newerLabel(m),
    why: whyText(m),
  };
}

export function issueView(r: IssueDecisionsResult): IssueView {
  const lists: Record<Tier, DecisionMatch[]> = { linked: r.linked, related: r.related, suggested: r.suggested };
  const tiers: TierView[] = TIER_ORDER.filter((t) => lists[t].length > 0).map((t) => ({
    tier: t,
    title: TIER_TITLE[t],
    hint: TIER_HINT[t],
    count: lists[t].length,
    openByDefault: TIER_OPEN_BY_DEFAULT[t],
    items: lists[t].map(matchView),
  }));
  const hidden = r.notices.some((n) => n.code === 'PERMISSION_UNVERIFIED');
  return {
    issueKey: r.issueKey,
    notices: r.notices.map(noticeView),
    tiers,
    empty: tiers.length === 0 && !hidden ? EMPTY_VIEW : null,
  };
}

/** "Show" / "Hide" label for a collapsible tier. */
export function toggleLabel(open: boolean, count: number): string {
  return open ? 'Hide' : `Show ${count}`;
}
