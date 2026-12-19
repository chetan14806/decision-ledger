// The register resolver: viewer from context only, validated payloads, plain errors, {indexing} only.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '../../src/contracts/errors';
import type { RegisterPage, RegisterQuery, ViewerCtx } from '../../src/contracts/services';
import { LIMITS } from '../../src/config/limits';
import { createRegisterResolver, handler } from '../../src/handlers/registerResolver';
import type { RegisterBackend } from '../../src/handlers/registerResolver';

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

// Forge's resolver sets context.accountId from the runtime principal (see test/services/query/issueResolver.test.ts).
type Invoke = (
  req: { call: { functionKey: string; payload?: unknown }; context: Record<string, unknown> },
  runtime?: { principal?: { accountId?: unknown } },
) => Promise<unknown>;
const NONE = Symbol('no principal'); // a default parameter would swallow undefined
const call = (h: unknown, fn: string, payload: unknown, accountId: unknown = 'acc-1', context: Record<string, unknown> = {}) =>
  (h as Invoke)({ call: { functionKey: fn, payload }, context }, accountId === NONE ? {} : { principal: { accountId } });

const emptyPage: RegisterPage = { rows: [], notices: [], spaces: [] };

function spyBackend(over: Partial<RegisterBackend> = {}) {
  const calls: { ctx: ViewerCtx; q: RegisterQuery }[] = [];
  const backend: RegisterBackend = {
    service: { list: async (ctx, q) => { calls.push({ ctx, q }); return emptyPage; } },
    indexing: async () => false,
    ...over,
  };
  return { calls, backend };
}

const goodQuery = { tab: 'all', pageSize: 20 };

describe('register resolver: listDecisions', () => {
  it('passes the validated query and the platform accountId, on the confluence surface with the 20 s deadline', async () => {
    const { backend, calls } = spyBackend();
    const now = 5_000_000;
    const h = createRegisterResolver(() => backend, () => now);
    expect(await call(h, 'listDecisions', { ...goodQuery, spaceId: '123', text: ' cache  layer ' })).toEqual(emptyPage);
    expect(calls).toEqual([
      {
        ctx: { accountId: 'acc-1', surface: 'confluence-resolver', deadlineAt: now + LIMITS.resolverDeadlineMs },
        q: { tab: 'all', pageSize: 20, spaceId: '123', text: 'cache layer' },
      },
    ]);
  });

  it('ignores an accountId smuggled into the context or the payload', async () => {
    const { backend, calls } = spyBackend();
    const h = createRegisterResolver(() => backend);
    await call(h, 'listDecisions', goodQuery, 'acc-1', { accountId: 'victim' });
    expect(calls[0]?.ctx.accountId).toBe('acc-1');
    const r = (await call(h, 'listDecisions', { ...goodQuery, accountId: 'victim' })) as { error: { code: string } };
    expect(r.error.code).toBe('BAD_INPUT');
    expect(calls).toHaveLength(1);
  });

  it('rejects hostile payloads before touching the service', async () => {
    const { backend, calls } = spyBackend();
    const h = createRegisterResolver(() => backend);
    const bad: unknown[] = [
      { tab: 'other', pageSize: 5 },
      { tab: 'all', pageSize: 51 },
      { tab: 'all', pageSize: 0 },
      { tab: 'all', pageSize: 2.5 },
      { tab: 'all', pageSize: '5' },
      { tab: 'all', pageSize: 5, text: 'x'.repeat(201) },
      { tab: 'all', pageSize: 5, spaceId: '12; DROP' },
      { tab: 'all', pageSize: 5, cursor: 'a'.repeat(1001) },
      { tab: 'all', pageSize: 5, extra: 1 },
      [],
      'string',
    ];
    for (const payload of bad) {
      const r = (await call(h, 'listDecisions', payload)) as { error: { code: string } };
      expect(r.error.code, JSON.stringify(payload)).toBe('BAD_INPUT');
    }
    expect(calls).toEqual([]);
  });

  it('refuses when the platform gave no accountId', async () => {
    const { backend, calls } = spyBackend();
    const h = createRegisterResolver(() => backend);
    for (const accountId of [NONE, null, '', 42]) {
      const r = (await call(h, 'listDecisions', goodQuery, accountId)) as { error: { code: string } };
      expect(r.error.code).toBe('FORBIDDEN');
    }
    expect(calls).toEqual([]);
  });

  it('passes AppError codes through and hides anything else behind a plain INTERNAL error', async () => {
    const h1 = createRegisterResolver(() => spyBackend({ service: { list: async () => { throw new AppError('UPSTREAM_ERROR', 'Could not read the decision index. Please try again.', true); } } }).backend);
    expect(((await call(h1, 'listDecisions', goodQuery)) as { error: unknown }).error).toMatchObject({ code: 'UPSTREAM_ERROR', retryable: true });
    const h2 = createRegisterResolver(() => spyBackend({ service: { list: async () => { throw new Error('GET https://x.atlassian.net/wiki 500 {"secret":"tok-123"}'); } } }).backend);
    const r = (await call(h2, 'listDecisions', goodQuery)) as { error: { code: string } };
    expect(r.error.code).toBe('INTERNAL');
    expect(JSON.stringify(r)).not.toMatch(/secret|tok-123|atlassian\.net/);
  });

  it('a backend that cannot be built is a plain error, not a crash', async () => {
    const h = createRegisterResolver(() => { throw new Error('platform adapters missing'); });
    const r = (await call(h, 'listDecisions', goodQuery)) as { error: { code: string; message: string } };
    expect(r.error.code).toBe('INTERNAL');
    expect(r.error.message).not.toContain('adapters');
  });

  it('logs codes and durations only', async () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const h = createRegisterResolver(() => spyBackend({ service: { list: async () => { throw new AppError('BUSY', 'try later', true); } } }).backend);
    await call(h, 'listDecisions', goodQuery);
    const lines = spy.mock.calls.map((c) => String(c[0]));
    expect(lines.length).toBeGreaterThan(0);
    for (const l of lines) expect(l).not.toMatch(/acc-1|try later/);
  });
});

describe('register resolver: getIndexState', () => {
  it('returns exactly { indexing } and nothing else', async () => {
    for (const indexing of [true, false]) {
      const h = createRegisterResolver(() => spyBackend({ indexing: async () => indexing }).backend);
      expect(await call(h, 'getIndexState', {})).toEqual({ indexing });
    }
  });

  it('a failing check is not reported: it reads as not indexing', async () => {
    const h = createRegisterResolver(() => spyBackend({ indexing: async () => { throw new Error('KVS down 500'); } }).backend);
    expect(await call(h, 'getIndexState', {})).toEqual({ indexing: false });
  });

  it('rejects a payload and requires a viewer', async () => {
    const h = createRegisterResolver(() => spyBackend().backend);
    expect(((await call(h, 'getIndexState', { counts: true })) as { error: { code: string } }).error.code).toBe('BAD_INPUT');
    expect(((await call(h, 'getIndexState', {}, NONE)) as { error: { code: string } }).error.code).toBe('FORBIDDEN');
  });
});

describe('register resolver: exported handler', () => {
  it('validates before it builds anything, and defines only the two register keys', async () => {
    const r = (await call(handler, 'listDecisions', { tab: 'all', pageSize: 5000 })) as { error: { code: string } };
    expect(r.error.code).toBe('BAD_INPUT');
    const r2 = (await call(handler, 'getIndexState', { counts: true })) as { error: { code: string } };
    expect(r2.error.code).toBe('BAD_INPUT');
  });
});
