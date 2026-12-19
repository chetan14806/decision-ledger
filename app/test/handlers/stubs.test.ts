// The WP0 handler stubs return well-formed empty results and read identity only from the platform context.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { checkConflicts, decisionsForIssue, findDecisions } from '../../src/handlers/actions';
import { handler as adminHandler } from '../../src/handlers/adminResolver';
import { handler as installedHandler } from '../../src/handlers/installed';
import { handler as indexHandler } from '../../src/handlers/indexConsumer';
import { handler as issueHandler } from '../../src/handlers/issueResolver';
import { handler as pageEventsHandler } from '../../src/handlers/pageEvents';
import { handler as reconcileHandler } from '../../src/handlers/reconcile';
import { handler as registerHandler } from '../../src/handlers/registerResolver';

// The stubs log one line per call; keep the test output quiet.
beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

type Invoke = (req: { call: { functionKey: string; payload?: unknown }; context: Record<string, unknown> }) => Promise<unknown>;

const call = (h: unknown, functionKey: string, payload: unknown, context: Record<string, unknown> = {}) =>
  (h as Invoke)({ call: { functionKey, payload }, context });

const issueCtx = { accountId: 'acc-1', extension: { issue: { key: 'MC-53' } } };

describe('issue-resolver stub', () => {
  // The "empty result" stub case was removed on 19 Dec: WP5 replaced the stub with the real
  // resolver, covered by test/services/query/issueResolver.test.ts (integration note W5-2).
  it('ignores a key smuggled in the payload by rejecting the payload', async () => {
    const r = (await call(issueHandler, 'getIssueDecisions', { issueKey: 'EVIL-1' }, issueCtx)) as { error: { code: string } };
    expect(r.error.code).toBe('BAD_INPUT');
  });
  it('rejects a missing or malformed context key', async () => {
    for (const ctx of [{}, { extension: {} }, { extension: { issue: { key: 'bad key' } } }, { extension: { issue: { key: 53 } } }]) {
      const r = (await call(issueHandler, 'getIssueDecisions', {}, ctx)) as { error: { code: string } };
      expect(r.error.code).toBe('BAD_INPUT');
    }
  });
});

// 19 Dec: stub-shape cases removed; the real register, admin and action handlers have their own tests
// (W7-1, W8-1, W9-1). The input-validation and identity cases below still apply to the real handlers.
describe('register-resolver stub', () => {
  it('returns BAD_INPUT, never a thrown error, for hostile payloads', async () => {
    const r = (await call(registerHandler, 'listDecisions', { tab: 'all', pageSize: 5000 })) as { error: { code: string; message: string } };
    expect(r.error.code).toBe('BAD_INPUT');
    const r2 = (await call(registerHandler, 'getIndexState', { counts: true })) as { error: { code: string } };
    expect(r2.error.code).toBe('BAD_INPUT');
  });
});

// admin-resolver stub block removed 19 Dec: the real resolver is covered by test/services/sampleAdmin.test.ts (W8-1).

describe('background stubs', () => {
  it('resolve without throwing', async () => {
    await expect(pageEventsHandler({}, {})).resolves.toBeUndefined();
    await expect(installedHandler({}, {})).resolves.toBeUndefined();
    await expect(indexHandler({}, {})).resolves.toBeUndefined();
    await expect(reconcileHandler({}, {})).resolves.toBeUndefined();
  });
});

describe('action stubs', () => {
  const ctx = { principal: { accountId: 'acc-1' } };

  it('fail with status error when there is no principal (context.accountId is not used)', async () => {
    for (const c of [{}, { principal: {} }, { principal: { accountId: '' } }]) {
      expect((await findDecisions({ topic: 'caching' }, c)).status).toBe('error');
    }
    const legacy = { accountId: 'acc-1' } as unknown as Parameters<typeof findDecisions>[1];
    expect((await findDecisions({ topic: 'caching' }, legacy)).status).toBe('error');
  });
  it('does not trust payload.context.accountId', async () => {
    const r = await findDecisions({ topic: 'caching', context: { accountId: 'acc-evil' } }, {});
    expect(r.status).toBe('error');
  });
  it('turn bad input into an error result, not a throw', async () => {
    expect((await findDecisions({ topic: 'x' }, ctx)).status).toBe('error');
    expect((await findDecisions({ topic: 'caching', limit: 99 }, ctx)).status).toBe('error');
    expect((await decisionsForIssue({ issueKey: 'nope' }, ctx)).status).toBe('error');
  });
  it('asks which work item when none is given or implied', async () => {
    const r = await decisionsForIssue({}, ctx);
    expect(r.status).toBe('error');
    expect(r.message).toMatch(/Which work item/);
  });
});
