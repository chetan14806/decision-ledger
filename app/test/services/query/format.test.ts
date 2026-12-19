// Pure display helpers of the issue panel.
import { describe, expect, it } from 'vitest';
import { errorMessage, formatDecided, newerLabel, noticeKind } from '../../../src/frontend/issue/format';
import type { DecisionMatch } from '../../../src/contracts/types';

const match = (over: Partial<DecisionMatch> & { dateSource?: 'inline-date' | 'page' } = {}): DecisionMatch => ({
  decision: {
    id: 'p:1', text: 't', state: 'DECIDED', pageId: 'p', pageTitle: 'P', pageUrl: 'https://x',
    decidedAt: Date.UTC(2026, 11, 1) / 1000, dateSource: over.dateSource ?? 'inline-date',
  },
  tier: 'linked', reasons: [], newerThanIssue: false, explanation: '', ...over,
});

describe('format', () => {
  it('shows exact dates plainly and page dates as an upper bound', () => {
    expect(formatDecided(match())).toBe('2026-12-01');
    expect(formatDecided(match({ dateSource: 'page' }))).toBe('on or before 2026-12-01');
  });
  it('labels newer-than-issue flags', () => {
    expect(newerLabel(match({ newerThanIssue: true }))).toBe('Newer than this work item');
    expect(newerLabel(match({ newerThanIssue: 'maybe' }))).toBe('May be newer than this work item');
    expect(newerLabel(match({ newerThanIssue: false }))).toBeNull();
  });
  it('classifies notices and extracts resolver errors', () => {
    expect(noticeKind({ code: 'PERMISSION_UNVERIFIED', message: '' })).toBe('warning');
    expect(noticeKind({ code: 'INDEXING_IN_PROGRESS', message: '' })).toBe('information');
    expect(errorMessage({ error: { code: 'X', message: 'nope' } })).toBe('nope');
    expect(errorMessage({ error: {} })).toBe('Could not load decisions.');
    expect(errorMessage({ issueKey: 'A-1' })).toBeNull();
    expect(errorMessage(null)).toBeNull();
  });
});
