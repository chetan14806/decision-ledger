// Pure helpers for the Decision Register page (kept apart from the UI Kit code so they can be unit-tested).
// Local on purpose: the shared helpers folder belongs to WP6.
import type { RegisterQuery, RegisterRow } from '../../contracts/services';
import type { Notice } from '../../contracts/types';
import { SAMPLE_HINT } from '../shared/format';

export const PAGE_SIZE = 25;
export const HEADER_TEXT = 'Showing decisions you can see';
export const QUOTE_MAX_CHARS = 400;
export const TEXT_MAX_CHARS = 200;

export type RegisterTab = 'all' | 'gaps';

export interface Filters {
  tab: RegisterTab;
  spaceId: string; // '' = every space
  text: string; // the applied search text, '' = none
}

/** The resolver payload for one page. Empty filters are left out; the resolver validates the rest. */
export function buildQuery(f: Filters, cursor?: string): RegisterQuery {
  const q: RegisterQuery = { tab: f.tab, pageSize: PAGE_SIZE };
  if (f.spaceId) q.spaceId = f.spaceId;
  const text = f.text.trim().slice(0, TEXT_MAX_CHARS);
  if (text) q.text = text;
  if (cursor) q.cursor = cursor;
  return q;
}

/** A resolver reports failures as { error: { code, message } } instead of throwing. */
export function errorMessage(r: unknown): string | null {
  if (typeof r !== 'object' || r === null || !('error' in r)) return null;
  const e = (r as { error?: { message?: unknown } }).error;
  return typeof e?.message === 'string' ? e.message : 'Could not load decisions.';
}

/** "2026-12-01", or "on or before 2026-12-01" when the date is the page date, not an exact one. */
export function formatDecided(r: Pick<RegisterRow, 'decidedAt' | 'dateSource'>): string {
  const day = new Date(r.decidedAt * 1000).toISOString().slice(0, 10);
  return r.dateSource === 'inline-date' ? day : `on or before ${day}`;
}

/** Page links are shown as links only when they are plain https URLs (the text is stored data). */
export function safeHttpsUrl(url: string): string | null {
  return /^https:\/\/[^\s]+$/i.test(url) ? url : null;
}

/** Keys link to Jira, which enforces its own permissions. No issue data is fetched. */
export function browseHref(key: string): string {
  return `/browse/${encodeURIComponent(key)}`;
}

export function quote(text: string): string {
  return text.length > QUOTE_MAX_CHARS ? `${text.slice(0, QUOTE_MAX_CHARS - 1)}…` : text;
}

/** Notices that mean "something is missing" are warnings; the rest are information. */
export function noticeAppearance(n: Notice): 'warning' | 'information' {
  return n.code === 'INDEXING_IN_PROGRESS' || n.code === 'CAPPED' || n.code === 'JIRA_NOT_CONNECTED'
    ? 'information'
    : 'warning';
}

export function stateAppearance(state: string): 'success' | 'moved' {
  return state === 'DECIDED' ? 'success' : 'moved';
}

/** Copy for the empty table. Never says how many decisions exist anywhere. */
export function emptyCopy(f: Filters): { header: string; description: string } {
  if (f.text.trim()) {
    return { header: 'No decisions match your search', description: 'Try other words, or clear the search.' };
  }
  if (f.tab === 'gaps') {
    return {
      header: 'Nothing without linked work',
      description: 'Every decision you can see here mentions a work item, or none are recorded yet.',
    };
  }
  if (f.spaceId) {
    return { header: 'No decisions in this space', description: 'Pick another space, or record one with /decision.' };
  }
  return {
    header: 'No decisions to show yet',
    description: `Decisions come from Confluence decision elements: type /decision on a page and it appears here within a few minutes. ${SAMPLE_HINT}`,
  };
}

/**
 * The empty state must not claim "no decisions" when the real reason is that nothing could be
 * checked (no access verification, Jira not connected on the gaps tab, timeouts).
 */
export function suppressEmptyState(f: Filters, notices: readonly Notice[]): boolean {
  return notices.some(
    (n) =>
      n.code === 'PERMISSION_UNVERIFIED' ||
      n.code === 'PARTIAL_TIMEOUT' ||
      n.code === 'RATE_LIMITED' ||
      (f.tab === 'gaps' && n.code === 'JIRA_NOT_CONNECTED'),
  );
}

/** Keeps rows unique by id when a "Load more" page repeats a row (a changing index can shift a boundary). */
export function appendRows(prev: readonly RegisterRow[], next: readonly RegisterRow[]): RegisterRow[] {
  const seen = new Set(prev.map((r) => r.id));
  return [...prev, ...next.filter((r) => !seen.has(r.id))];
}
