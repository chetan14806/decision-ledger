import { describe, expect, it } from 'vitest';
import {
  isoDateToEpochSec,
  isoTimestampToEpochSec,
  newerThanIssue,
  resolveDecidedAt,
  timestampToIsoDate,
} from '../../src/core/dates';

const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 1000;

describe('timestampToIsoDate', () => {
  it('converts ADF millisecond timestamps (string or number) to a UTC date', () => {
    expect(timestampToIsoDate('1737936000000')).toBe('2025-01-27');
    expect(timestampToIsoDate(1737936000000)).toBe('2025-01-27');
  });
  it('uses UTC, not local time', () => {
    expect(timestampToIsoDate('1737935999999')).toBe('2025-01-26'); // 1 ms before UTC midnight
    expect(timestampToIsoDate(0)).toBe('1970-01-01');
  });
  it('rejects junk, negatives and out-of-range values without throwing', () => {
    for (const bad of [undefined, null, '', 'abc', '-1', -5, NaN, Infinity, 1e20, '99999999999999999', {}, [], true]) {
      expect(timestampToIsoDate(bad)).toBeUndefined();
    }
  });
});

describe('isoDateToEpochSec', () => {
  it('gives midnight UTC', () => {
    expect(isoDateToEpochSec('2025-01-27')).toBe(1737936000);
  });
  it('rejects impossible dates and other formats', () => {
    for (const bad of ['2025-02-30', '2025-13-01', '2025-1-1', '25-01-01', 'x', '']) {
      expect(isoDateToEpochSec(bad)).toBeUndefined();
    }
    expect(isoDateToEpochSec('2024-02-29')).toBe(day('2024-02-29'));
  });
});

describe('isoTimestampToEpochSec', () => {
  it('parses page version dates', () => {
    expect(isoTimestampToEpochSec('2025-01-27T10:00:00.000Z')).toBe(1737972000);
    expect(isoTimestampToEpochSec('garbage')).toBeUndefined();
    expect(isoTimestampToEpochSec(5)).toBeUndefined();
  });
});

describe('resolveDecidedAt', () => {
  const page = '2026-12-01T09:30:00.000Z';
  const pageSec = Date.parse(page) / 1000;
  const now = 1_800_000_000;

  it('uses the page version date when there is no inline date (source: page)', () => {
    expect(resolveDecidedAt({ inlineDates: [], pageVersionCreatedAt: page }, now)).toEqual({ decidedAt: pageSec, dateSource: 'page' });
  });
  it('prefers the earliest inline date (source: inline-date)', () => {
    const r = resolveDecidedAt({ inlineDates: ['2026-11-20', '2026-11-05', '2026-11-30'], pageVersionCreatedAt: page }, now);
    expect(r).toEqual({ decidedAt: day('2026-11-05'), dateSource: 'inline-date' });
  });
  it('ignores invalid inline dates', () => {
    expect(resolveDecidedAt({ inlineDates: ['nope'], pageVersionCreatedAt: page }, now).dateSource).toBe('page');
  });
  it('ignores a future inline date (a deadline, not the decision day): the page date is used', () => {
    const r = resolveDecidedAt({ inlineDates: ['2027-03-01'], pageVersionCreatedAt: page }, now);
    expect(r).toEqual({ decidedAt: pageSec, dateSource: 'page' });
  });
  it('keeps the earlier inline dates and drops only the future one', () => {
    const r = resolveDecidedAt({ inlineDates: ['2027-03-01', '2026-11-20'], pageVersionCreatedAt: page }, now);
    expect(r).toEqual({ decidedAt: day('2026-11-20'), dateSource: 'inline-date' });
  });
  it('accepts an inline date on the day of the page version (midnight is not later than the edit)', () => {
    expect(resolveDecidedAt({ inlineDates: ['2026-12-01'], pageVersionCreatedAt: page }, now)).toEqual({ decidedAt: day('2026-12-01'), dateSource: 'inline-date' });
  });
  it('a future inline date falls back to the stored page date when there is one', () => {
    const previous = { decidedAt: pageSec - 86_400 * 30, dateSource: 'page' as const };
    expect(resolveDecidedAt({ inlineDates: ['2027-03-01'], pageVersionCreatedAt: page, previous }, now)).toEqual(previous);
  });
  it('also ignores a date later than "now" when the page date is unreadable', () => {
    const r = resolveDecidedAt({ inlineDates: ['2030-01-01', '2026-11-20'], pageVersionCreatedAt: 'bad' }, now);
    expect(r).toEqual({ decidedAt: day('2026-11-20'), dateSource: 'inline-date' });
    expect(resolveDecidedAt({ inlineDates: ['2030-01-01'], pageVersionCreatedAt: 'bad' }, now)).toEqual({ decidedAt: now, dateSource: 'page' });
  });
  it('keeps an inline date that is after the page version but not in the future', () => {
    const r = resolveDecidedAt({ inlineDates: ['2026-12-10'], pageVersionCreatedAt: page }, now);
    expect(r).toEqual({ decidedAt: day('2026-12-10'), dateSource: 'inline-date' });
  });
  it('a date exactly at "now" is not in the future', () => {
    expect(resolveDecidedAt({ inlineDates: ['2027-01-15'], pageVersionCreatedAt: page }, day('2027-01-15')).dateSource).toBe('inline-date');
    expect(resolveDecidedAt({ inlineDates: ['2027-01-15'], pageVersionCreatedAt: page }, day('2027-01-15') - 1).dateSource).toBe('page');
  });
  it('ignores a date later than "now" even when the page date is later still', () => {
    const futurePage = '2027-06-01T00:00:00.000Z';
    expect(resolveDecidedAt({ inlineDates: ['2027-03-01'], pageVersionCreatedAt: futurePage }, now).dateSource).toBe('page');
  });
  it('keeps an earlier page date on later edits', () => {
    const previous = { decidedAt: pageSec - 86_400 * 30, dateSource: 'page' as const };
    expect(resolveDecidedAt({ inlineDates: [], pageVersionCreatedAt: page, previous }, now)).toEqual(previous);
  });
  it('an inline date beats a stored page date', () => {
    const previous = { decidedAt: pageSec, dateSource: 'page' as const };
    expect(resolveDecidedAt({ inlineDates: ['2026-10-01'], pageVersionCreatedAt: page, previous }, now).dateSource).toBe('inline-date');
  });
  it('falls back to the current page date if an inline date was removed', () => {
    const previous = { decidedAt: day('2026-01-01'), dateSource: 'inline-date' as const };
    expect(resolveDecidedAt({ inlineDates: [], pageVersionCreatedAt: page, previous }, now)).toEqual({ decidedAt: pageSec, dateSource: 'page' });
  });
  it('uses the supplied "now" only when the page date is unreadable', () => {
    expect(resolveDecidedAt({ inlineDates: [], pageVersionCreatedAt: 'bad' }, now)).toEqual({ decidedAt: now, dateSource: 'page' });
  });
  it('is deterministic: same input, same output', () => {
    const input = { inlineDates: ['2026-11-05'], pageVersionCreatedAt: page };
    expect(resolveDecidedAt(input, now)).toEqual(resolveDecidedAt(input, now + 999));
  });
});

describe('newerThanIssue (f4)', () => {
  const created = day('2026-12-01');
  it('inline-date is exact', () => {
    expect(newerThanIssue(day('2026-12-05'), 'inline-date', created)).toBe(true);
    expect(newerThanIssue(day('2026-11-05'), 'inline-date', created)).toBe(false);
    expect(newerThanIssue(created, 'inline-date', created)).toBe(false);
  });
  it('page dates are an upper bound: false if older than the issue, else maybe', () => {
    expect(newerThanIssue(day('2026-11-05'), 'page', created)).toBe(false);
    expect(newerThanIssue(day('2026-12-05'), 'page', created)).toBe('maybe');
    expect(newerThanIssue(created, 'page', created)).toBe('maybe');
  });
});
