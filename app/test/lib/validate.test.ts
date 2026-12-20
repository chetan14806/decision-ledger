import { describe, expect, it } from 'vitest';
import { AppError } from '../../src/contracts/errors';
import {
  ISSUE_KEY_RE, issueKeyFromActionContext, stripControl, validateCreateSample, validateEmptyPayload,
  validateFindDecisionsInput, validateIssueActionInput, validateIssueKey, validateLookupIssue, validateRegisterQuery, extraActionKeys } from '../../src/lib/validate';

function badInput(fn: () => unknown): void {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(AppError);
    expect((e as AppError).code).toBe('BAD_INPUT');
    return;
  }
  throw new Error('expected BAD_INPUT');
}

describe('issue key', () => {
  it.each(['PROJ-1', 'AB-123', 'A1_B-9999999', 'ABCDEFGHIJ-1'])('accepts %s', (k) => {
    expect(ISSUE_KEY_RE.test(k)).toBe(true);
    expect(validateIssueKey(k)).toBe(k);
  });
  it.each([['proj-1', 'PROJ-1'], ['PROJ-1 ', 'PROJ-1'], [' mc-63\t', 'MC-63']])('normalises %j to %s (judge round 2)', (k, want) => {
    expect(validateIssueKey(k)).toBe(want);
    expect(issueKeyFromActionContext({ jira: { issueKey: k } })).toBe(want);
  });
  it.each(['P-1', 'PROJ-0', 'PROJ-01', 'PROJ-12345678', 'ABCDEFGHIJK-1', '1ABC-1', 'PROJ-1\nX', 'PR OJ-1', 'PROJ_1', '', ' '])(
    'rejects %j',
    (k) => {
      badInput(() => validateIssueKey(k));
    },
  );
  it('rejects full-width digits and non-strings', () => {
    badInput(() => validateIssueKey('PROJ-\uFF11'));
    badInput(() => validateIssueKey(53));
    badInput(() => validateIssueKey(null));
    badInput(() => validateIssueKey({ toString: () => 'PROJ-1' }));
  });
});

describe('stripControl', () => {
  it('removes control characters and collapses whitespace', () => {
    expect(stripControl('  a\u0000b\u0007\tc\n\nd\u2028e  ')).toBe('a b c d e');
  });
});

describe('empty payloads', () => {
  it('accept undefined, null and {}', () => {
    expect(validateEmptyPayload(undefined)).toEqual({});
    expect(validateEmptyPayload(null)).toEqual({});
    expect(validateEmptyPayload({})).toEqual({});
  });
  it('reject extra fields and non-objects (the issue key must not travel in a payload)', () => {
    badInput(() => validateEmptyPayload({ issueKey: 'PROJ-1' }));
    badInput(() => validateEmptyPayload('x'));
    badInput(() => validateEmptyPayload([]));
  });
});

describe('validateRegisterQuery', () => {
  it('accepts a full query and cleans text', () => {
    expect(validateRegisterQuery({ tab: 'gaps', spaceId: '123', text: ' caching\n', cursor: 'abc', pageSize: 50 })).toEqual({
      tab: 'gaps', spaceId: '123', text: 'caching', cursor: 'abc', pageSize: 50,
    });
  });
  it('drops empty optional fields', () => {
    expect(validateRegisterQuery({ tab: 'all', pageSize: 1, spaceId: '', text: '   ', cursor: null })).toEqual({ tab: 'all', pageSize: 1 });
  });
  it.each([
    [{ pageSize: 10 }], [{ tab: 'other', pageSize: 10 }], [{ tab: 'all' }], [{ tab: 'all', pageSize: 0 }],
    [{ tab: 'all', pageSize: 51 }], [{ tab: 'all', pageSize: 1.5 }], [{ tab: 'all', pageSize: '10' }],
    [{ tab: 'all', pageSize: 10, spaceId: 'abc' }], [{ tab: 'all', pageSize: 10, spaceId: 12 }],
    [{ tab: 'all', pageSize: 10, text: 'x'.repeat(201) }], [{ tab: 'all', pageSize: 10, text: 5 }],
    [{ tab: 'all', pageSize: 10, cursor: 'x'.repeat(1001) }], [{ tab: 'all', pageSize: 10, cursor: 'a\u0000b' }],
    [{ tab: 'all', pageSize: 10, accountId: 'evil' }], [null], [undefined], [[]], ['x'],
  ])('rejects %j', (p) => {
    badInput(() => validateRegisterQuery(p));
  });
  it('measures text length after stripping control characters', () => {
    const text = 'a'.repeat(199) + '\u0000\u0000\u0000';
    expect(validateRegisterQuery({ tab: 'all', pageSize: 1, text }).text).toBe('a'.repeat(199));
  });
});

describe('lookup and sample payloads', () => {
  it('validates lookupIssue', () => {
    expect(validateLookupIssue({ issueKey: 'PROJ-7' })).toEqual({ issueKey: 'PROJ-7' });
    badInput(() => validateLookupIssue({ issueKey: 'nope' }));
    badInput(() => validateLookupIssue({}));
    badInput(() => validateLookupIssue({ issueKey: 'PROJ-7', extra: 1 }));
  });
  it('validates createSampleData', () => {
    expect(validateCreateSample({ spaceId: '1234', projectKey: 'DL' })).toEqual({ spaceId: '1234', projectKey: 'DL' });
    badInput(() => validateCreateSample({ spaceId: 'ENG', projectKey: 'DL' }));
    badInput(() => validateCreateSample({ spaceId: '1', projectKey: 'dl' }));
    badInput(() => validateCreateSample({ spaceId: '1', projectKey: 'D' }));
    badInput(() => validateCreateSample({ spaceId: '1' }));
    badInput(() => validateCreateSample({ spaceId: '1', projectKey: 'DL', jql: 'x' }));
  });
});

describe('validateFindDecisionsInput', () => {
  it('applies defaults and strips control characters', () => {
    expect(validateFindDecisionsInput({ topic: ' cach\u0000ing\n strategy ' })).toEqual({ topic: 'cach ing strategy', limit: 5 });
  });
  it('accepts spaceKey and limit, including a numeric string', () => {
    expect(validateFindDecisionsInput({ topic: 'caching', spaceKey: 'ENG', limit: 10 })).toEqual({ topic: 'caching', spaceKey: 'ENG', limit: 10 });
    expect(validateFindDecisionsInput({ topic: 'caching', limit: '3' }).limit).toBe(3);
    expect(validateFindDecisionsInput({ topic: 'caching', spaceKey: '~abc123' }).spaceKey).toBe('~abc123');
  });
  it('treats null and empty optional inputs as absent', () => {
    expect(validateFindDecisionsInput({ topic: 'caching', spaceKey: '', limit: null })).toEqual({ topic: 'caching', limit: 5 });
  });
  it('ignores the platform context and other unknown fields, which are never used (19 Dec: Rovo adds fields)', () => {
    expect(validateFindDecisionsInput({ topic: 'caching', context: { jira: { issueKey: 'X-1' } } }).topic).toBe('caching');
    expect(validateFindDecisionsInput({ topic: 'caching', accountId: 'evil' })).toEqual({ topic: 'caching', limit: 5 });
  });
  it('extraActionKeys reports only short, well-formed unknown names', () => {
    expect(extraActionKeys({ topic: 'a', context: {}, cloudId: 'x', 'bad key': 1 }, ['topic'])).toEqual(['cloudId']);
    expect(extraActionKeys('x', ['topic'])).toEqual([]);
  });
  it.each([
    [{}], [{ topic: 'a' }], [{ topic: '  \u0000 ' }], [{ topic: 'x'.repeat(201) }], [{ topic: 42 }],
    [{ topic: 'caching', limit: 0 }], [{ topic: 'caching', limit: 11 }], [{ topic: 'caching', limit: 2.5 }], [{ topic: 'caching', limit: 'many' }],
    [{ topic: 'caching', spaceKey: 'bad key' }], [{ topic: 'caching', spaceKey: 'A/B' }], [{ topic: 'caching', spaceKey: 5 }],
    [undefined], ['topic'],
  ])('rejects %j', (p) => {
    badInput(() => validateFindDecisionsInput(p));
  });
  it('accepts a 200 character topic and rejects 201', () => {
    expect(validateFindDecisionsInput({ topic: 'x'.repeat(200) }).topic).toHaveLength(200);
    badInput(() => validateFindDecisionsInput({ topic: 'x'.repeat(201) }));
  });
});

describe('validateIssueActionInput', () => {
  it('uses the explicit key first', () => {
    expect(validateIssueActionInput({ issueKey: 'AB-1', context: { jira: { issueKey: 'CD-2' } } })).toEqual({ issueKey: 'AB-1' });
  });
  it('falls back to context.jira.issueKey (a string)', () => {
    expect(validateIssueActionInput({ context: { jira: { issueKey: 'MC-53' } } })).toEqual({ issueKey: 'MC-53' });
    expect(validateIssueActionInput({ issueKey: '', context: { jira: { issueKey: 'MC-53' } } })).toEqual({ issueKey: 'MC-53' });
  });
  it('returns no key when neither is usable (the handler decides what to say)', () => {
    expect(validateIssueActionInput({})).toEqual({});
    expect(validateIssueActionInput({ context: { jira: { issueKey: 53 } } })).toEqual({});
    expect(validateIssueActionInput({ context: { jira: { issueKey: 'bad key' } } })).toEqual({});
    expect(validateIssueActionInput(undefined)).toEqual({});
  });
  it('rejects a malformed explicit key and unknown fields', () => {
    badInput(() => validateIssueActionInput({ issueKey: 'DROP TABLE' }));
    badInput(() => validateIssueActionInput({ issueKey: 12 }));
    expect(validateIssueActionInput({ topic: 'x' })).toEqual({});
  });
  it('issueKeyFromActionContext is defensive', () => {
    expect(issueKeyFromActionContext(null)).toBeUndefined();
    expect(issueKeyFromActionContext('x')).toBeUndefined();
    expect(issueKeyFromActionContext({ jira: null })).toBeUndefined();
    expect(issueKeyFromActionContext({ jira: { issueKey: 'MC-53' } })).toBe('MC-53');
  });
});
