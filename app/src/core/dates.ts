// Decision dates (design f4). Pure: the caller passes "now"; nothing here reads a clock.
import type { DateSource } from '../contracts/types';

// 9999-12-31T23:59:59.999Z: beyond this `toISOString` no longer gives a 4-digit year.
const MAX_TIMESTAMP_MS = 253_402_300_799_999;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** ADF `date` node timestamp (milliseconds, a numeric string or a number) -> UTC 'YYYY-MM-DD'. */
export function timestampToIsoDate(timestamp: unknown): string | undefined {
  let ms: number;
  if (typeof timestamp === 'number') ms = timestamp;
  else if (typeof timestamp === 'string' && /^\d{1,16}$/.test(timestamp.trim())) ms = Number(timestamp.trim());
  else return undefined;
  if (!Number.isFinite(ms) || ms < 0 || ms > MAX_TIMESTAMP_MS) return undefined;
  return new Date(ms).toISOString().slice(0, 10);
}

/** 'YYYY-MM-DD' -> epoch seconds at 00:00 UTC; undefined if it is not a real calendar date. */
export function isoDateToEpochSec(date: string): number | undefined {
  const m = ISO_DATE.exec(date);
  if (!m) return undefined;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const ms = Date.UTC(y, mo - 1, d);
  const back = new Date(ms);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return undefined;
  return Math.floor(ms / 1000);
}

/** ISO timestamp string (page version date) -> epoch seconds; undefined if unparseable. */
export function isoTimestampToEpochSec(value: unknown): number | undefined {
  if (typeof value !== 'string') return undefined;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && ms >= 0 ? Math.floor(ms / 1000) : undefined;
}

export interface DecidedAtInput {
  /** `ExtractedDecision.inlineDates` ('YYYY-MM-DD'). */
  inlineDates: readonly string[];
  /** `PageMeta.versionCreatedAt` of the page version being indexed. */
  pageVersionCreatedAt: string;
  /** The stored date of this decision from an earlier index run, if any. */
  previous?: { decidedAt: number; dateSource: DateSource };
}

/**
 * When was this decision made? Two tiers (decision 2):
 * 1. 'inline-date': the earliest date written in the decision itself. Exact, and wins over everything.
 *    A date in the future (later than `nowSec`) is a deadline or target ("migrate by 2027-03-01"), not the day
 *    the decision was made, so it is ignored and the next tier applies.
 * 2. 'page': the page version date at which the decision was FIRST indexed. An earlier 'page' date is kept
 *    on later edits (a later edit must not make an old decision look new). If an earlier 'inline-date' was
 *    removed by the author, the decision falls back to the current page version date.
 * `nowSec` also bounds inline dates (above) and is the last resort when the page date cannot be parsed.
 */
export function resolveDecidedAt(input: DecidedAtInput, nowSec: number): { decidedAt: number; dateSource: DateSource } {
  const inline = input.inlineDates
    .map(isoDateToEpochSec)
    .filter((s): s is number => s !== undefined && s <= nowSec);
  if (inline.length > 0) return { decidedAt: Math.min(...inline), dateSource: 'inline-date' };
  const prev = input.previous;
  if (prev && prev.dateSource === 'page' && Number.isFinite(prev.decidedAt)) {
    return { decidedAt: prev.decidedAt, dateSource: 'page' };
  }
  return { decidedAt: isoTimestampToEpochSec(input.pageVersionCreatedAt) ?? nowSec, dateSource: 'page' };
}

/**
 * Is the decision newer than the work item? (f4)
 * - 'inline-date' is exact: `decidedAt > issueCreated`.
 * - 'page' is an upper bound ("on or before"): `false` when it is older than the issue, else `'maybe'`.
 */
export function newerThanIssue(decidedAt: number, dateSource: DateSource, issueCreated: number): boolean | 'maybe' {
  if (dateSource === 'inline-date') return decidedAt > issueCreated;
  return decidedAt < issueCreated ? false : 'maybe';
}
