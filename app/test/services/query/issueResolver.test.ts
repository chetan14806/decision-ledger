// The issue resolver: key from context only, viewer from context.accountId, no leaks of upstream bodies.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '../../../src/contracts/errors';
import type { IssueDecisionsResult, ViewerCtx } from '../../../src/contracts/services';
import { LIMITS } from '../../../src/config/limits';
import { createIssueResolver, handler } from '../../../src/handlers/issueResolver';

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

// The Forge resolver sets context.accountId from the runtime payload's principal, overwriting anything the
// caller put in `context`. So the viewer is passed as the second argument, exactly as the platform does.
type Invoke = (
  req: { call: { functionKey: string; payload?: unknown }; context: Record<string, unknown> },
  runtime?: { principal?: { accountId?: unknown } },
) => Promise<unknown>;
const call = (h: unknown, payload: unknown, context: Record<string, unknown>, accountId: unknown = 'acc-1') =>
  (h as Invoke)(
    { call: { functionKey: 'getIssueDecisions', payload }, context },
    accountId === undefined ? {} : { principal: { accountId } },
  );

const empty = (issueKey: string): IssueDecisionsResult => ({ issueKey, linked: [], related: [], suggested: [], notices: [] });

function spyService() {
  const calls: { ctx: ViewerCtx; key: string }[] = [];
  return {
    calls,
    svc: {
      decisionsForIssue: async (ctx: ViewerCtx, key: string) => {
        calls.push({ ctx, key });
        return empty(key);
      },
    },
  };
}

const goodCtx = { extension: { issue: { key: 'MC-53' } } };

describe('issue resolver', () => {
  it('passes the context key and accountId to the service, on the jira-resolver surface with the 20 s deadline', async () => {
    const { svc, calls } = spyService();
    let now = 1_000_000;
    const h = createIssueResolver(() => svc, () => now);
    expect(await call(h, {}, goodCtx)).toEqual(empty('MC-53'));
    expect(calls).toEqual([{ ctx: { accountId: 'acc-1', surface: 'jira-resolver', deadlineAt: 1_000_000 + LIMITS.resolverDeadlineMs }, key: 'MC-53' }]);
    now += 1;
  });

  it('ignores an accountId smuggled into the context or the payload', async () => {
    const { svc, calls } = spyService();
    const h = createIssueResolver(() => svc);
    await call(h, {}, { accountId: 'victim', extension: goodCtx.extension });
    expect(calls[0]?.ctx.accountId).toBe('acc-1');
    const r = (await call(h, { accountId: 'victim' }, goodCtx)) as { error: { code: string } };
    expect(r.error.code).toBe('BAD_INPUT');
  });

  it('rejects a key (or anything) in the payload and never calls the service', async () => {
    const { svc, calls } = spyService();
    const h = createIssueResolver(() => svc);
    for (const payload of [{ issueKey: 'EVIL-1' }, { accountId: 'victim' }, { key: 'X-1' }]) {
      const r = (await call(h, payload, goodCtx)) as { error: { code: string } };
      expect(r.error.code).toBe('BAD_INPUT');
    }
    expect(calls).toEqual([]);
  });

  it('rejects a missing or malformed key in the context', async () => {
    const { svc, calls } = spyService();
    const h = createIssueResolver(() => svc);
    for (const extension of [undefined, {}, { issue: {} }, { issue: { key: 'bad key' } }, { issue: { key: 53 } }, { issue: { key: 'mc-53' } }]) {
      const r = (await call(h, {}, { extension })) as { error: { code: string } };
      expect(r.error.code).toBe('BAD_INPUT');
    }
    expect(calls).toEqual([]);
  });

  it('refuses when the platform gave no accountId', async () => {
    const { svc, calls } = spyService();
    const h = createIssueResolver(() => svc);
    for (const accountId of [null, '', 42]) {
      const r = (await call(h, {}, goodCtx, accountId)) as { error: { code: string } };
      expect(r.error.code).toBe('FORBIDDEN');
    }
    expect(calls).toEqual([]);
  });

  it('returns a plain error for a service failure and never leaks the upstream text', async () => {
    const h = createIssueResolver(() => ({
      decisionsForIssue: async () => { throw new Error('GET https://x.atlassian.net/rest/api/3/issue -> 500 {"secret":"tok-123"}'); },
    }));
    const r = (await call(h, {}, goodCtx)) as { error: { code: string; message: string; retryable: boolean } };
    expect(r.error.code).toBe('INTERNAL');
    expect(JSON.stringify(r)).not.toMatch(/secret|tok-123|atlassian\.net/);
  });

  it('passes AppError codes through (for example a store outage)', async () => {
    const h = createIssueResolver(() => ({
      decisionsForIssue: async () => { throw new AppError('UPSTREAM_ERROR', 'Could not read the decision index. Please try again.', true); },
    }));
    const r = (await call(h, {}, goodCtx)) as { error: { code: string; retryable: boolean } };
    expect(r.error).toMatchObject({ code: 'UPSTREAM_ERROR', retryable: true });
  });

  it('JIRA_NOT_CONNECTED from the service reaches the panel as a coded error', async () => {
    const h = createIssueResolver(() => ({
      decisionsForIssue: async () => { throw new AppError('JIRA_NOT_CONNECTED', 'Jira is not connected to this app.', false); },
    }));
    const r = (await call(h, {}, goodCtx)) as { error: { code: string } };
    expect(r.error.code).toBe('JIRA_NOT_CONNECTED');
  });

  it('a service that cannot be built is a plain error, not a crash', async () => {
    const h = createIssueResolver(() => { throw new Error('platform adapters missing'); });
    const r = (await call(h, {}, goodCtx)) as { error: { code: string; message: string } };
    expect(r.error.code).toBe('INTERNAL');
    expect(r.error.message).not.toContain('adapters');
  });

  it('the exported handler validates before it touches the service', async () => {
    const r = (await call(handler, { issueKey: 'EVIL-1' }, goodCtx)) as { error: { code: string } };
    expect(r.error.code).toBe('BAD_INPUT');
  });

  it('logs ids, counts and codes only', async () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const h = createIssueResolver(() => ({ decisionsForIssue: async () => { throw new AppError('BUSY', 'try later', true); } }));
    await call(h, {}, goodCtx);
    const lines = spy.mock.calls.map((c) => String(c[0]));
    expect(lines.length).toBeGreaterThan(0);
    for (const l of lines) expect(l).not.toMatch(/acc-1|try later/);
  });
});
