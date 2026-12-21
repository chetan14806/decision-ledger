// Independent: the real PermissionGate (d3, f8: Authorize canRead, fallback asUser pages?id=, fail closed) and the
// HTTP caller (g, h: per-call timeout, 429 Retry-After, retries in UI only, no raw upstream bodies).
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  canRead: (_id: string): Promise<unknown> => Promise.resolve(true),
  aaid: undefined as string | undefined,
  responses: [] as (() => Promise<unknown>)[],
  requests: [] as { as: string; product: string; route: string; init: unknown }[],
}));

vi.mock('@forge/api', () => {
  const routeTag = (s: TemplateStringsArray, ...v: unknown[]) => ({ value: s.reduce((a, x, i) => a + x + (i < v.length ? encodeURIComponent(String(v[i])) : ''), '') });
  const client = (as: string) => ({
    requestConfluence: (r: { value: string }, init: unknown) => {
      state.requests.push({ as, product: 'confluence', route: r.value, init });
      const next = state.responses.shift();
      return next ? next() : Promise.reject(new Error('no response queued'));
    },
    requestJira: (r: { value: string }, init: unknown) => {
      state.requests.push({ as, product: 'jira', route: r.value, init });
      const next = state.responses.shift();
      return next ? next() : Promise.reject(new Error('no response queued'));
    },
  });
  return {
    authorize: () => ({ onConfluenceContent: (id: string) => ({ canRead: () => state.canRead(id) }) }),
    __getRuntime: () => ({ aaid: state.aaid }),
    assumeTrustedRoute: (s: string) => ({ value: s }),
    route: routeTag,
    asApp: () => client('app'),
    asUser: () => client('user'),
  };
});

import { createPermissionGate } from '../../src/platform/permissionGate';
import { createApiCaller, UI_PROFILE, JOB_PROFILE } from '../../src/platform/http';
import type { ApiCaller } from '../../src/platform/http';
import { AppError } from '../../src/contracts/errors';

const res = (status: number, body: unknown, headers: Record<string, string> = {}) => () =>
  Promise.resolve({ status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)), headers: { get: (k: string) => headers[k.toLowerCase()] ?? null } });

beforeEach(() => {
  state.canRead = () => Promise.resolve(true);
  state.aaid = undefined;
  state.responses = [];
  state.requests = [];
});

describe('PermissionGate (real implementation)', () => {
  const okHttp: ApiCaller = async () => ({ status: 200, json: { results: [] } });

  it('Authorize answers decide: true readable, false not', async () => {
    state.canRead = async (id) => id === '1';
    const g = createPermissionGate({ http: okHttp });
    const r = await g.readablePages('acc', ['1', '2']);
    expect([...r.readable]).toEqual(['1']);
    expect(r.verified).toBe(true);
  });

  it('Authorize error -> asUser fallback decides for those pages', async () => {
    state.canRead = async () => {
      throw new Error('authorize down');
    };
    const calls: string[] = [];
    const http: ApiCaller = async (req) => {
      calls.push(String((req.route as unknown as { value: string }).value));
      return { status: 200, json: { results: [{ id: '2' }, { id: '99' }] } };
    };
    const g = createPermissionGate({ http });
    const r = await g.readablePages('acc', ['1', '2']);
    expect([...r.readable]).toEqual(['2']); // 99 was never asked about
    expect(r.verified).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it('Authorize returning a non-boolean is doubt, not yes', async () => {
    state.canRead = async () => 'yes';
    const g = createPermissionGate({ http: async () => ({ status: 200, json: { results: [] } }) });
    const r = await g.readablePages('acc', ['1']);
    expect(r.readable.size).toBe(0);
  });

  it('both routes fail -> verified:false and no doubtful page readable (fail closed)', async () => {
    state.canRead = async () => {
      throw new Error('x');
    };
    const g = createPermissionGate({
      http: async () => {
        throw new AppError('UPSTREAM_ERROR', 'down', true);
      },
    });
    const r = await g.readablePages('acc', ['1', '2']);
    expect(r.verified).toBe(false);
    expect(r.readable.size).toBe(0);
  });

  it('never more than 40 pages checked; ids beyond the cap are not readable', async () => {
    const asked: string[] = [];
    state.canRead = async (id) => {
      asked.push(id);
      return true;
    };
    const g = createPermissionGate({ http: okHttp });
    const ids = Array.from({ length: 60 }, (_, i) => String(i + 1));
    const r = await g.readablePages('acc', ids);
    expect(asked.length).toBeLessThanOrEqual(40);
    for (const id of r.readable) expect(asked).toContain(id);
  });

  it('non-numeric ids (injection into the ?id= list) are never readable', async () => {
    state.canRead = async () => {
      throw new Error('x');
    };
    const routes: string[] = [];
    const g = createPermissionGate({
      http: async (req) => {
        routes.push((req.route as unknown as { value: string }).value);
        return { status: 200, json: { results: [{ id: '1' }, { id: '2' }] } };
      },
    });
    const r = await g.readablePages('acc', ['1,2', '../3', '1&limit=999']);
    expect(r.readable.size).toBe(0);
    for (const u of routes) expect(u).not.toMatch(/\.\.|&limit=999/);
  });

  it('a different invoking user than the accountId asked about -> nothing verified', async () => {
    state.aaid = 'someone-else';
    const g = createPermissionGate({ http: okHttp });
    const r = await g.readablePages('acc', ['1']);
    expect(r.readable.size).toBe(0);
    expect(r.verified).toBe(false);
    expect(await g.canViewIssue('acc', 'PROJ-1')).toBe(false);
  });

  it('empty accountId -> nothing verified', async () => {
    const g = createPermissionGate({ http: okHttp });
    const r = await g.readablePages('', ['1']);
    expect(r.readable.size).toBe(0);
    expect(r.verified).toBe(false);
  });

  it('a hanging Authorize call is cut by the per-check timeout and treated as doubt', async () => {
    state.canRead = () => new Promise(() => {});
    const g = createPermissionGate({ http: async () => ({ status: 200, json: { results: [] } }), checkTimeoutMs: 30 });
    const r = await g.readablePages('acc', ['1']);
    expect(r.readable.size).toBe(0);
  });

  it('canViewIssue: 200 yes; 403/404/errors/bad keys no', async () => {
    const g200 = createPermissionGate({ http: async () => ({ status: 200, json: {} }) });
    expect(await g200.canViewIssue('acc', 'PROJ-1')).toBe(true);
    expect(await g200.canViewIssue('acc', 'PROJ-1/../../admin')).toBe(false);
    const g404 = createPermissionGate({ http: async () => ({ status: 404, json: {} }) });
    expect(await g404.canViewIssue('acc', 'PROJ-1')).toBe(false);
    const gErr = createPermissionGate({
      http: async () => {
        throw new Error('boom');
      },
    });
    expect(await gErr.canViewIssue('acc', 'PROJ-1')).toBe(false);
  });

  it('readablePages never throws on odd inputs', async () => {
    const g = createPermissionGate({ http: okHttp });
    await expect(g.readablePages(undefined as never, undefined as never)).resolves.toMatchObject({ verified: false });
  });
});

describe('HTTP caller', () => {
  const req = { as: 'app' as const, product: 'confluence' as const, route: { value: '/wiki/api/v2/pages' } as never, label: 'test' };

  it('429 honours Retry-After within the UI wait budget, then succeeds', async () => {
    const waits: number[] = [];
    state.responses = [res(429, '', { 'retry-after': '2' }), res(200, { ok: 1 })];
    const call = createApiCaller(UI_PROFILE, { sleep: async (ms) => void waits.push(ms) });
    const r = await call(req);
    expect(r.status).toBe(200);
    expect(waits).toEqual([2000]);
  });

  it('429 with a long Retry-After becomes RATE_LIMITED with retryAfterSec (no long sleep in UI)', async () => {
    state.responses = [res(429, 'slow down', { 'retry-after': '120' })];
    const call = createApiCaller(UI_PROFILE, { sleep: async () => {} });
    await expect(call(req)).rejects.toMatchObject({ code: 'RATE_LIMITED', retryAfterSec: 120 });
  });

  it('429 without Retry-After in a job -> RATE_LIMITED, retryAfter 60 s', async () => {
    state.responses = [res(429, '')];
    const call = createApiCaller(JOB_PROFILE);
    await expect(call(req)).rejects.toMatchObject({ code: 'RATE_LIMITED', retryAfterSec: 60 });
  });

  it('5xx retried at most 2 times in UI paths; jobs do not retry', async () => {
    state.responses = [res(500, 'a'), res(502, 'b'), res(503, 'c'), res(200, {})];
    const ui = createApiCaller(UI_PROFILE, { sleep: async () => {} });
    await expect(ui(req)).rejects.toMatchObject({ code: 'UPSTREAM_ERROR' });
    expect(state.requests.length).toBe(3);
    state.requests = [];
    state.responses = [res(500, 'a'), res(200, {})];
    const job = createApiCaller(JOB_PROFILE);
    await expect(job(req)).rejects.toMatchObject({ code: 'UPSTREAM_ERROR' });
    expect(state.requests.length).toBe(1);
  });

  it('other 4xx are not retried', async () => {
    state.responses = [res(400, 'bad'), res(200, {})];
    const ui = createApiCaller(UI_PROFILE, { sleep: async () => {} });
    await expect(ui(req)).rejects.toBeInstanceOf(AppError);
    expect(state.requests.length).toBe(1);
  });

  it('raw upstream bodies never reach the error message', async () => {
    state.responses = [res(500, '<html>secret-internal-trace</html>')];
    const call = createApiCaller(JOB_PROFILE);
    try {
      await call(req);
      expect.unreachable();
    } catch (e) {
      expect(String((e as Error).message)).not.toContain('secret-internal-trace');
    }
  });

  it('network errors carrying URLs become a plain UPSTREAM_ERROR', async () => {
    state.responses = [() => Promise.reject(new Error('connect ECONNREFUSED https://10.0.0.1/secret?token=abc'))];
    const call = createApiCaller(JOB_PROFILE);
    await expect(call(req)).rejects.toSatisfy((e: Error) => e instanceof AppError && !e.message.includes('token=abc'));
  });

  it('a hanging call is cut by the per-call timeout', async () => {
    state.responses = [() => new Promise(() => {})];
    const call = createApiCaller({ timeoutMs: 30, retries: 0, maxRetryWaitMs: 0 });
    const t0 = Date.now();
    await expect(call(req)).rejects.toBeInstanceOf(AppError);
    expect(Date.now() - t0).toBeLessThan(2000);
  });
});
