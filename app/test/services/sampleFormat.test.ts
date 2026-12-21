// Pure helpers behind the admin page (src/frontend/admin/format.ts) and the sample content builder.
import { describe, expect, it } from 'vitest';
import { LIMITS } from '../../src/config/limits';
import type { AdminStatus, SampleState } from '../../src/contracts/types';
import { buildSampleContent, sampleDateMs, SAMPLE_AGE_DAYS } from '../../src/sample/content';
import {
  canRescan,
  errorOf,
  formatTime,
  isStalled,
  sampleLabel,
  sampleProgress,
  sampleTargetHints,
  scanLabel,
  SAMPLE_STEPS_TOTAL,
} from '../../src/frontend/admin/format';

const NOW = Date.UTC(2026, 11, 19, 6, 0, 0);
const scan = (over: Partial<AdminStatus['scan']> = {}): AdminStatus['scan'] => ({ state: 'idle', pagesSeen: 0, decisions: 0, capped: false, ...over });
const sample = (over: Partial<SampleState> = {}): SampleState => ({ status: 'none', issues: {}, pages: {}, remoteLinkDone: false, links: [], ...over });

describe('formatTime', () => {
  it('prints UTC to the minute, and "never" for a missing or broken value', () => {
    expect(formatTime(NOW)).toBe('2026-12-19 06:00 UTC');
    expect(formatTime(undefined)).toBe('never');
    expect(formatTime(Number.NaN)).toBe('never');
  });
});

describe('scan staleness on the page', () => {
  it('a running scan is stalled once the heartbeat is scanStaleMin old, and Rescan is then allowed', () => {
    const fresh = scan({ state: 'running', heartbeatAt: NOW - 60_000 });
    const old = scan({ state: 'running', heartbeatAt: NOW - LIMITS.scanStaleMin * 60_000 });
    expect(isStalled(fresh, NOW)).toBe(false);
    expect(canRescan(fresh, NOW)).toBe(false);
    expect(scanLabel(fresh, NOW).text).toBe('Running');
    expect(isStalled(old, NOW)).toBe(true);
    expect(canRescan(old, NOW)).toBe(true);
    expect(scanLabel(old, NOW)).toEqual({ text: 'Stalled', appearance: 'removed' });
  });

  it('labels the other states and always allows Rescan when nothing runs', () => {
    expect(scanLabel(scan(), NOW).text).toBe('Not started');
    expect(scanLabel(scan({ state: 'done' }), NOW).appearance).toBe('success');
    expect(scanLabel(scan({ state: 'error' }), NOW).appearance).toBe('removed');
    for (const state of ['idle', 'done', 'error'] as const) expect(canRescan(scan({ state }), NOW)).toBe(true);
  });
});

describe('sample progress and labels', () => {
  it('counts finished steps and caps at the total', () => {
    expect(sampleProgress(sample())).toEqual({ done: 0, total: SAMPLE_STEPS_TOTAL });
    expect(sampleProgress(sample({ issues: { epic: 'A-1', a: 'A-2' }, parentPageId: '1', pages: { arch: '2' } }))).toEqual({ done: 4, total: 9 });
    expect(sampleProgress(sample({ status: 'done' })).done).toBe(9);
  });

  it('has a label for every status', () => {
    for (const status of ['none', 'running', 'done', 'partial', 'error'] as const) expect(sampleLabel(sample({ status })).text).toBeTruthy();
  });
});

describe('errorOf', () => {
  it('reads a resolver error and ignores ordinary results', () => {
    expect(errorOf({ error: { code: 'JIRA_NOT_CONNECTED', message: 'Connect Jira.' } })).toEqual({ code: 'JIRA_NOT_CONNECTED', message: 'Connect Jira.' });
    expect(errorOf({ error: {} })).toEqual({ code: 'INTERNAL', message: 'Something went wrong. Please try again.' });
    expect(errorOf({ scan: {} })).toBeUndefined();
    expect(errorOf(null)).toBeUndefined();
    expect(errorOf('x')).toBeUndefined();
  });
});

describe('sample content', () => {
  const keys = { epic: 'DL-1', a: 'DL-2', b: 'DL-3', c: 'DL-4' };

  it('dates every decision 21 days before today, at midnight UTC', () => {
    const d = sampleDateMs(NOW);
    expect(new Date(d).toISOString()).toBe('2026-11-28T00:00:00.000Z');
    expect(SAMPLE_AGE_DAYS).toBe(21);
    const c = buildSampleContent(keys, { nowMs: NOW, epicParent: true });
    const dates = JSON.stringify(c).match(/"timestamp":"(\d+)"/g) ?? [];
    expect(dates).toHaveLength(6);
    expect(new Set(dates)).toEqual(new Set([`"timestamp":"${d}"`]));
  });

  it('is deterministic and contains no key but the templated ones', () => {
    const one = JSON.stringify(buildSampleContent(keys, { nowMs: NOW, epicParent: true }));
    expect(JSON.stringify(buildSampleContent(keys, { nowMs: NOW, epicParent: true }))).toBe(one);
    const found = new Set(one.match(/\b[A-Z][A-Z0-9_]{1,9}-\d+\b/g));
    expect([...found].sort()).toEqual(['DL-1', 'DL-4']); // the epic (arch, notes) and Story C; A and B are never named in a normal run
  });

  it('names Story A instead of the epic when A has no parent', () => {
    const none = JSON.stringify(buildSampleContent(keys, { nowMs: NOW, epicParent: false }));
    expect(new Set(none.match(/\bDL-\d+\b/g))).toEqual(new Set(['DL-1', 'DL-2', 'DL-4']));
    expect(none).toContain('Reporting work for DL-2 was discussed');
  });
});

describe('sampleTargetHints (clean-site install: a new Jira site has no project)', () => {
  it('says nothing when both pickers have options', () => {
    expect(sampleTargetHints({ spaces: [{}], projects: [{}] })).toEqual([]);
  });
  it('tells the admin to create a Jira project when there is none', () => {
    const h = sampleTargetHints({ spaces: [{}], projects: [] });
    expect(h).toHaveLength(1);
    expect(h[0]).toMatch(/No Jira project found/);
    expect(h[0]).toMatch(/Check again/);
  });
  it('tells the admin to create a space when there is none', () => {
    const h = sampleTargetHints({ spaces: [], projects: [{}] });
    expect(h).toEqual([expect.stringMatching(/No Confluence space found/)]);
  });
  it('lists both when both are missing', () => {
    expect(sampleTargetHints({ spaces: [], projects: [] })).toHaveLength(2);
  });
});
