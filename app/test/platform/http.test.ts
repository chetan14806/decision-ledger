import { beforeEach, describe, expect, it, vi } from 'vitest';
import { route } from '@forge/api';
import { isAppError } from '../../src/contracts/errors';
import { res } from './helpers';

const h = vi.hoisted(() => ({
  app: { requestConfluence: vi.fn(), requestJira: vi.fn() },
  user: { requestConfluence: vi.fn(), requestJira: vi.fn() },
}));
vi.mock('@forge/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@forge/api')>();
  return { ...actual, asApp: () => h.app, asUser: () => h.user };
});

import { createApiCaller, JOB_PROFILE, parseRetryAfter, UI_PROFILE } from '../../src/platform/http';

const req = { as: 'app', product: 'confluence', route: route`/wiki/api/v2/pages`, label: 'test.call' } as const;

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

describe('createApiCaller', () => {
  const sleeps: number[] = [];
  const sleep = async (ms: number) => {
    sleeps.push(ms);
  };
  beforeEach(() => {
    sleeps.length = 0;
    for (const m of [h.app.requestConfluence, h.app.requestJira, h.user.requestConfluence, h.user.requestJira]) m.mockReset();
  });

  it('routes by identity and product and parses JSON', async () => {
    h.user.requestJira.mockResolvedValue(res(200, { a: 1 }));
    const http = createApiCaller(UI_PROFILE, { sleep });
    const r = await http({ ...req, as: 'user', product: 'jira' });
    expect(r).toEqual({ status: 200, json: { a: 1 } });
    expect(h.user.requestJira).toHaveBeenCalledTimes(1);
    expect(h.app.requestConfluence).not.toHaveBeenCalled();
  });

  it('sends a JSON body with a content type, and a timeout signal', async () => {
    h.app.requestConfluence.mockResolvedValue(res(200, {}));
    await createApiCaller(UI_PROFILE, { sleep })({ ...req, method: 'POST', body: { x: 1 } });
    const init = h.app.requestConfluence.mock.calls[0]?.[1];
    expect(init.method).toBe('POST');
    expect(init.body).toBe('{"x":1}');
    expect(init.headers['Content-Type']).toBe('application/json');
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('returns empty or non-JSON bodies as undefined json', async () => {
    h.app.requestConfluence.mockResolvedValueOnce(res(204)).mockResolvedValueOnce(res(200, '<html>'));
    const http = createApiCaller(UI_PROFILE, { sleep });
    expect((await http(req)).json).toBeUndefined();
    expect((await http(req)).json).toBeUndefined();
  });

  it('returns accepted non-2xx statuses instead of throwing', async () => {
    h.app.requestConfluence.mockResolvedValue(res(404, { secret: 'x' }));
    const r = await createApiCaller(UI_PROFILE, { sleep })({ ...req, accept: [404] });
    expect(r.status).toBe(404);
  });

  it('retries 429 after the Retry-After delay, then succeeds', async () => {
    h.app.requestConfluence.mockResolvedValueOnce(res(429, {}, { 'Retry-After': '2' })).mockResolvedValueOnce(res(200, { ok: 1 }));
    const r = await createApiCaller(UI_PROFILE, { sleep })(req);
    expect(r.json).toEqual({ ok: 1 });
    expect(sleeps).toEqual([2000]);
  });

  it('turns a Retry-After longer than the profile allows into RATE_LIMITED with retryAfterSec', async () => {
    h.app.requestConfluence.mockResolvedValue(res(429, 'internal detail', { 'retry-after': '30' }));
    const err = await createApiCaller(UI_PROFILE, { sleep })(req).catch((e) => e);
    expect(isAppError(err)).toBe(true);
    expect(err).toMatchObject({ code: 'RATE_LIMITED', retryable: true, retryAfterSec: 30 });
    expect(sleeps).toEqual([]);
    expect(h.app.requestConfluence).toHaveBeenCalledTimes(1);
  });

  it('job profile never retries: 429 without a header gives retryAfterSec 60', async () => {
    h.app.requestConfluence.mockResolvedValue(res(429, {}));
    const err = await createApiCaller(JOB_PROFILE, { sleep })(req).catch((e) => e);
    expect(err).toMatchObject({ code: 'RATE_LIMITED', retryAfterSec: 60 });
    expect(h.app.requestConfluence).toHaveBeenCalledTimes(1);
  });

  it('gives up after the configured retries on 5xx with a retryable UPSTREAM_ERROR', async () => {
    h.app.requestConfluence.mockResolvedValue(res(503, { trace: 'stack at /srv/app' }));
    const err = await createApiCaller(UI_PROFILE, { sleep })(req).catch((e) => e);
    expect(err).toMatchObject({ code: 'UPSTREAM_ERROR', retryable: true });
    expect(h.app.requestConfluence).toHaveBeenCalledTimes(3); // 1 + 2 retries
    expect(sleeps.length).toBe(2);
    expect(err.message).not.toContain('stack');
  });

  it.each([
    [401, 'FORBIDDEN'],
    [403, 'FORBIDDEN'],
    [404, 'NOT_FOUND'],
    [400, 'UPSTREAM_ERROR'],
  ])('maps %i to %s without retrying and without the body', async (status, code) => {
    h.app.requestConfluence.mockResolvedValue(res(status, { message: 'SECRET-BODY' }));
    const err = await createApiCaller(UI_PROFILE, { sleep })(req).catch((e) => e);
    expect(err).toMatchObject({ code, retryable: false });
    expect(err.message).not.toContain('SECRET');
    expect(h.app.requestConfluence).toHaveBeenCalledTimes(1);
  });

  it('times out a call that never answers', async () => {
    h.app.requestConfluence.mockReturnValue(new Promise(() => {}));
    const err = await createApiCaller({ timeoutMs: 20, retries: 2, maxRetryWaitMs: 1000 }, { sleep })(req).catch((e) => e);
    expect(err).toMatchObject({ code: 'UPSTREAM_TIMEOUT', retryable: true });
    expect(h.app.requestConfluence).toHaveBeenCalledTimes(1);
  });

  it('times out a body that never arrives', async () => {
    h.app.requestConfluence.mockResolvedValue({ ...res(200), text: () => new Promise(() => {}) });
    const err = await createApiCaller({ timeoutMs: 20, retries: 0, maxRetryWaitMs: 0 }, { sleep })(req).catch((e) => e);
    expect(err).toMatchObject({ code: 'UPSTREAM_TIMEOUT' });
  });

  it('uses the status of a platform error that was thrown (no raw message)', async () => {
    h.app.requestJira.mockRejectedValue(Object.assign(new Error('https://x.atlassian.net/rest?token=abc denied'), { status: 403 }));
    const err = await createApiCaller(UI_PROFILE, { sleep })({ ...req, product: 'jira' }).catch((e) => e);
    expect(err).toMatchObject({ code: 'FORBIDDEN' });
    expect(err.message).not.toContain('token');
  });

  it('passes NEEDS_AUTHENTICATION_ERR through untouched (code, name or message), without retrying', async () => {
    const byCode = Object.assign(new Error('consent'), { code: 'NEEDS_AUTHENTICATION_ERR' });
    const byName = Object.assign(new Error('consent'), { name: 'NEEDS_AUTHENTICATION_ERR' });
    const byMessage = new Error('NEEDS_AUTHENTICATION_ERR https://secret.example/x');
    for (const e of [byCode, byName, byMessage]) {
      h.user.requestJira.mockReset();
      h.user.requestJira.mockRejectedValue(e);
      const err = await createApiCaller(UI_PROFILE, { sleep })({ ...req, as: 'user', product: 'jira' }).catch((x) => x);
      expect(err).toBe(e);
      expect(isAppError(err)).toBe(false);
      expect(h.user.requestJira).toHaveBeenCalledTimes(1);
    }
  });

  it('logs the consent error with a fixed event and no message', async () => {
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((l: string) => void lines.push(l));
    h.user.requestJira.mockRejectedValue(new Error('NEEDS_AUTHENTICATION_ERR https://secret.example/x'));
    await createApiCaller(UI_PROFILE, { sleep })({ ...req, as: 'user', product: 'jira' }).catch(() => {});
    expect(lines.some((l) => l.includes('needs_authentication'))).toBe(true);
    expect(lines.join('')).not.toContain('secret.example');
  });

  it('wraps an unknown thrown error without its message', async () => {
    h.app.requestConfluence.mockRejectedValue(new Error('connect ECONNRESET https://secret.example/path?key=1'));
    const err = await createApiCaller(UI_PROFILE, { sleep })(req).catch((e) => e);
    expect(err).toMatchObject({ code: 'UPSTREAM_ERROR', retryable: true });
    expect(err.message).not.toContain('secret');
  });
});

describe('parseRetryAfter', () => {
  it('reads seconds, HTTP dates and rejects junk', () => {
    expect(parseRetryAfter('7')).toBe(7);
    expect(parseRetryAfter(' 0 ')).toBe(0);
    expect(parseRetryAfter('Wed, 21 Oct 2026 07:28:10 GMT', Date.parse('Wed, 21 Oct 2026 07:28:00 GMT'))).toBe(10);
    expect(parseRetryAfter('soon')).toBeUndefined();
    expect(parseRetryAfter(null)).toBeUndefined();
    expect(parseRetryAfter('-5')).toBeUndefined();
  });
});
