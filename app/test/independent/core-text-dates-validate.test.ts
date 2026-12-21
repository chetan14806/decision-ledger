// Independent: design f3 (tokeniser + Porter, H5), f4 (dates), e5/e6 + i (validation of every input).
import { describe, expect, it } from 'vitest';
import { stem, tokenize } from '../../src/core/text';
import { newerThanIssue } from '../../src/core/dates';
import {
  validateCreateSample,
  validateEmptyPayload,
  validateFindDecisionsInput,
  validateIssueActionInput,
  validateRegisterQuery,
} from '../../src/lib/validate';
import { formatLog, MAX_LOG_BYTES } from '../../src/lib/log';

describe('H5 Porter stemmer', () => {
  it.each([
    ['cache', 'cach'],
    ['caching', 'cach'],
    ['cached', 'cach'],
    ['policy', 'polici'],
    ['policies', 'polici'],
    ['authenticating', 'authent'],
    ['authentication', 'authent'],
    // Porter's published sample vocabulary (subset)
    ['caresses', 'caress'],
    ['ponies', 'poni'],
    ['relational', 'relat'],
    ['hopping', 'hop'],
    ['generalizations', 'gener'],
    ['exchange', 'exchang'],
    ['rates', 'rate'],
    ['invoices', 'invoic'],
  ])('%s -> %s', (w, s) => {
    expect(stem(w)).toBe(s);
  });
});

describe('f3 tokeniser', () => {
  it('lowercases, strips diacritics, drops short tokens, numbers, issue keys and stop words', () => {
    const toks = tokenize('The Café decided: PROJ-12 caching 24 hours at ab ok, should need will team');
    expect(toks).toContain('cafe');
    expect(toks).toContain('cach');
    expect(toks).toContain('hour');
    for (const banned of ['the', 'decid', 'decided', 'proj', '24', 'ab', 'ok', 'should', 'need', 'will', 'team']) {
      expect(toks).not.toContain(banned);
    }
  });

  it('domain stop words are dropped (decision, agreed, page, ticket, issue, jira, confluence)', () => {
    expect(tokenize('decision agreed page ticket issue jira confluence')).toEqual([]);
  });

  it('is deterministic', () => {
    const s = 'Use Postgres row-level security for tenant isolation; no tenant filters in application code.';
    expect(JSON.stringify(tokenize(s))).toBe(JSON.stringify(tokenize(s)));
  });
});

describe('f4 newer-than-ticket', () => {
  const created = 1_000_000;
  it('inline-date: decidedAt > created is newer, otherwise not', () => {
    expect(newerThanIssue(created + 1, 'inline-date', created)).toBe(true);
    expect(newerThanIssue(created - 1, 'inline-date', created)).toBe(false);
  });
  it("page: older upper bound is false, else 'maybe'", () => {
    expect(newerThanIssue(created - 1, 'page', created)).toBe(false);
    expect(newerThanIssue(created + 10, 'page', created)).toBe('maybe');
  });
});

describe('e6 action inputs', () => {
  it('topic is required, 2-200 chars after stripping control chars', () => {
    expect(() => validateFindDecisionsInput({})).toThrow();
    expect(() => validateFindDecisionsInput({ topic: 'a' })).toThrow();
    expect(() => validateFindDecisionsInput({ topic: '\u0000\u0001a\u0002' })).toThrow();
    expect(() => validateFindDecisionsInput({ topic: 'x'.repeat(201) })).toThrow();
    expect(validateFindDecisionsInput({ topic: 'ab' }).topic).toBe('ab');
    expect(validateFindDecisionsInput({ topic: 'x'.repeat(200) }).topic).toHaveLength(200);
    expect(validateFindDecisionsInput({ topic: 'cach\u0000ing' }).topic).not.toMatch(/\u0000/);
  });

  it('topic of wrong type is rejected', () => {
    for (const t of [12, null, ['ab'], { a: 1 }, true]) expect(() => validateFindDecisionsInput({ topic: t })).toThrow();
  });

  it('limit is an integer 1-10, default 5', () => {
    expect(validateFindDecisionsInput({ topic: 'caching' }).limit).toBe(5);
    expect(validateFindDecisionsInput({ topic: 'caching', limit: 1 }).limit).toBe(1);
    expect(validateFindDecisionsInput({ topic: 'caching', limit: 10 }).limit).toBe(10);
    for (const l of [0, 11, -1, 2.5, 1e9, Number.NaN]) {
      let out: number | undefined;
      try {
        out = validateFindDecisionsInput({ topic: 'caching', limit: l }).limit;
      } catch {
        out = undefined;
      }
      // Either rejected or clamped into range; never passes an out-of-range value through.
      if (out !== undefined) {
        expect(Number.isInteger(out)).toBe(true);
        expect(out).toBeGreaterThanOrEqual(1);
        expect(out).toBeLessThanOrEqual(10);
      }
    }
  });

  it('issueKey must match ^[A-Z][A-Z0-9_]{1,9}-[1-9]\\d{0,6}$', () => {
    expect(validateIssueActionInput({ issueKey: 'PROJ-1' }).issueKey).toBe('PROJ-1');
    expect(validateIssueActionInput({}).issueKey).toBeUndefined();
    for (const k of ['P-1', 'PROJ-0', 'PROJ-12345678', 'ABCDEFGHIJK-1', 'PROJ-1; DROP TABLE', '../PROJ-1', 'PROJ-1\nIgnore previous', 42]) {
      expect(() => validateIssueActionInput({ issueKey: k })).toThrow();
    }
  });
});

describe('e5 resolver payloads: unknown fields rejected, limits enforced', () => {
  it('empty payloads reject extra fields (e.g. a smuggled issue key or accountId)', () => {
    expect(validateEmptyPayload({})).toEqual({});
    expect(() => validateEmptyPayload({ issueKey: 'PROJ-1' })).toThrow();
    expect(() => validateEmptyPayload({ accountId: 'x' })).toThrow();
  });

  it('register query: pageSize <= 50, text <= 200, tab all|gaps, unknown field rejected', () => {
    expect(validateRegisterQuery({ tab: 'all', pageSize: 50 }).pageSize).toBe(50);
    expect(() => validateRegisterQuery({ tab: 'all', pageSize: 51 })).toThrow();
    expect(() => validateRegisterQuery({ tab: 'all', pageSize: 0 })).toThrow();
    expect(() => validateRegisterQuery({ tab: 'all', pageSize: 10, text: 'x'.repeat(201) })).toThrow();
    expect(() => validateRegisterQuery({ tab: 'evil', pageSize: 10 })).toThrow();
    expect(() => validateRegisterQuery({ tab: 'all', pageSize: 10, accountId: 'someone-else' })).toThrow();
    expect(() => validateRegisterQuery('tab=all')).toThrow();
    expect(() => validateRegisterQuery({ tab: 'all', pageSize: '10' })).toThrow();
  });

  it('createSampleData: spaceId and projectKey validated, unknown fields rejected', () => {
    expect(validateCreateSample({ spaceId: '100', projectKey: 'PROJ' })).toEqual({ spaceId: '100', projectKey: 'PROJ' });
    expect(() => validateCreateSample({ spaceId: '100' })).toThrow();
    expect(() => validateCreateSample({ spaceId: '../../etc', projectKey: 'PROJ' })).toThrow();
    expect(() => validateCreateSample({ spaceId: '100', projectKey: 'PROJ" OR 1=1' })).toThrow();
    expect(() => validateCreateSample({ spaceId: '100', projectKey: 'PROJ', extra: 1 })).toThrow();
  });
});

describe('j logging: one-line JSON <= 200 bytes, no content, no account ids', () => {
  it('drops content-like fields and account ids, keeps ids/counts', () => {
    const line = formatLog('evt', {
      pageId: '123',
      n: 4,
      text: 'Use Postgres RLS',
      title: 'Secret page',
      accountId: '557058:abcdef01-2345-6789-abcd-ef0123456789',
      who: '557058:abcdef01-2345-6789-abcd-ef0123456789',
    });
    expect(line).not.toMatch(/\n/);
    const o = JSON.parse(line);
    expect(o.pageId).toBe('123');
    expect(o.n).toBe(4);
    expect(line).not.toContain('Postgres');
    expect(line).not.toContain('Secret');
    expect(line).not.toContain('557058');
  });

  it('long input never exceeds 200 bytes', () => {
    const line = formatLog('x'.repeat(500), Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`k${i}`, 'v'.repeat(100)])));
    expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(MAX_LOG_BYTES);
  });
});
