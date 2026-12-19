// Pure helpers of the Decision Register page.
import { describe, expect, it } from 'vitest';
import type { RegisterRow } from '../../src/contracts/services';
import {
  HEADER_TEXT,
  PAGE_SIZE,
  appendRows,
  browseHref,
  buildQuery,
  emptyCopy,
  errorMessage,
  formatDecided,
  noticeAppearance,
  quote,
  safeHttpsUrl,
  stateAppearance,
  suppressEmptyState,
} from '../../src/frontend/register/logic';
import { validateRegisterQuery } from '../../src/lib/validate';

const row = (id: string): RegisterRow => ({
  id, text: 't', state: 'DECIDED', pageId: '1', pageTitle: 'P', pageUrl: 'https://x.atlassian.net/wiki/p/1',
  decidedAt: 1_764_547_200, dateSource: 'inline-date', linkedKeys: [],
});

describe('register logic', () => {
  it('the header says what the list is and never how big it is', () => {
    expect(HEADER_TEXT).toBe('Showing decisions you can see');
  });

  it('builds a query the resolver accepts, leaving out empty filters', () => {
    const q = buildQuery({ tab: 'all', spaceId: '', text: '  ' });
    expect(q).toEqual({ tab: 'all', pageSize: PAGE_SIZE });
    expect(() => validateRegisterQuery(q)).not.toThrow();
    const full = buildQuery({ tab: 'gaps', spaceId: '42', text: ' cache ' }, 'cur');
    expect(full).toEqual({ tab: 'gaps', pageSize: PAGE_SIZE, spaceId: '42', text: 'cache', cursor: 'cur' });
    expect(() => validateRegisterQuery(full)).not.toThrow();
  });

  it('cuts overlong search text to what the resolver accepts', () => {
    const q = buildQuery({ tab: 'all', spaceId: '', text: 'x'.repeat(500) });
    expect(q.text?.length).toBe(200);
    expect(() => validateRegisterQuery(q)).not.toThrow();
  });

  it('reads resolver errors', () => {
    expect(errorMessage({ rows: [] })).toBeNull();
    expect(errorMessage(null)).toBeNull();
    expect(errorMessage({ error: { code: 'X', message: 'Try later' } })).toBe('Try later');
    expect(errorMessage({ error: {} })).toBe('Could not load decisions.');
  });

  it('formats exact and page dates', () => {
    expect(formatDecided({ decidedAt: 1_764_547_200, dateSource: 'inline-date' })).toBe('2025-12-01');
    expect(formatDecided({ decidedAt: 1_764_547_200, dateSource: 'page' })).toBe('on or before 2025-12-01');
  });

  it('only plain https URLs become page links', () => {
    expect(safeHttpsUrl('https://x.atlassian.net/wiki/spaces/A/pages/1')).not.toBeNull();
    for (const bad of ['javascript:alert(1)', 'http://x.net', '//x.net', 'https://a b', '', 'data:text/html,x']) {
      expect(safeHttpsUrl(bad), bad).toBeNull();
    }
  });

  it('keys link to /browse/KEY', () => {
    expect(browseHref('MC-53')).toBe('/browse/MC-53');
  });

  it('truncates long quotes', () => {
    expect(quote('short')).toBe('short');
    const q = quote('y'.repeat(1000));
    expect(q.length).toBe(400);
    expect(q.endsWith('…')).toBe(true);
  });

  it('styles notices and states', () => {
    expect(noticeAppearance({ code: 'PERMISSION_UNVERIFIED', message: '' })).toBe('warning');
    expect(noticeAppearance({ code: 'JIRA_NOT_CONNECTED', message: '' })).toBe('information');
    expect(stateAppearance('DECIDED')).toBe('success');
    expect(stateAppearance('UNDECIDED')).toBe('moved');
  });

  it('empty copy depends on the filters and never quotes a number', () => {
    for (const f of [
      { tab: 'all', spaceId: '', text: '' },
      { tab: 'all', spaceId: '1', text: '' },
      { tab: 'gaps', spaceId: '', text: '' },
      { tab: 'all', spaceId: '', text: 'cache' },
    ] as const) {
      const c = emptyCopy(f);
      expect(c.header.length).toBeGreaterThan(0);
      expect(`${c.header} ${c.description}`).not.toMatch(/\d/);
    }
    expect(emptyCopy({ tab: 'all', spaceId: '', text: 'cache' }).header).toMatch(/search/);
  });

  it('the plain empty state explains the decision element and points an admin at Create sample data', () => {
    const c = emptyCopy({ tab: 'all', spaceId: '', text: '' });
    expect(c.description).toContain('/decision');
    expect(c.description).toContain('decision elements');
    expect(c.description).toContain('choose Decision Ledger, then Create sample data');
  });

  it('does not claim "no decisions" when nothing could be checked', () => {
    const all = { tab: 'all', spaceId: '', text: '' } as const;
    const gaps = { tab: 'gaps', spaceId: '', text: '' } as const;
    expect(suppressEmptyState(all, [])).toBe(false);
    expect(suppressEmptyState(all, [{ code: 'PERMISSION_UNVERIFIED', message: '' }])).toBe(true);
    expect(suppressEmptyState(all, [{ code: 'PARTIAL_TIMEOUT', message: '' }])).toBe(true);
    expect(suppressEmptyState(all, [{ code: 'JIRA_NOT_CONNECTED', message: '' }])).toBe(false);
    expect(suppressEmptyState(gaps, [{ code: 'JIRA_NOT_CONNECTED', message: '' }])).toBe(true);
  });

  it('appends rows without repeating ids', () => {
    expect(appendRows([row('a'), row('b')], [row('b'), row('c')]).map((r) => r.id)).toEqual(['a', 'b', 'c']);
  });
});
