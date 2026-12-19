// Server-side admin check (judge round 1, MAJOR-3): every admin resolver function refuses non-admins before doing
// anything, and only the Forge consent error is allowed to escape.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FORBIDDEN_MESSAGE, createAdminResolver, isConsentError, makeAdminCheck } from '../../src/handlers/adminResolver';
import { callResolver, makeAdminEnv } from '../fakes/wp8';

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

const ok = (json: unknown, status = 200) => async () => ({ status, json });
const adminUser = { operations: [{ operation: 'read', targetType: 'space' }, { operation: 'administer', targetType: 'application' }] };

const FORBIDDEN = { error: { code: 'FORBIDDEN', message: 'Only Confluence administrators can use this page.' } };

const CALLS: [string, unknown][] = [
  ['getAdminStatus', {}],
  ['rescan', {}],
  ['listSampleTargets', {}],
  ['createSampleData', { spaceId: '100', projectKey: 'SMP' }],
];

describe('makeAdminCheck', () => {
  it('passes a user with administer on application', async () => {
    expect(await makeAdminCheck(ok(adminUser))()).toBe(true);
  });

  it.each([
    ['non-admin', ok({ operations: [{ operation: 'administer', targetType: 'space' }, { operation: 'read', targetType: 'application' }] })],
    ['no operations', ok({ operations: [] })],
    ['403', ok(adminUser, 403)],
    ['401', ok(adminUser, 401)],
    ['500', ok(adminUser, 500)],
    ['204 with a body', ok(adminUser, 204)],
    ['no body', ok(undefined)],
    ['null body', ok(null)],
    ['string body', ok('administer')],
    ['operations is not a list', ok({ operations: { operation: 'administer', targetType: 'application' } })],
    ['odd entries', ok({ operations: [null, 5, 'administer', {}, { operation: 'administer' }, { targetType: 'application' }] })],
    ['operation as an array', ok({ operations: [{ operation: ['administer'], targetType: 'application' }] })],
    ['a plain error', async () => { throw new Error('network down'); }],
    ['a rejected timeout', () => Promise.reject(Object.assign(new Error('admin check timed out'), { code: 'UPSTREAM_TIMEOUT' }))],
  ])('fails closed on %s', async (_name, fetchUser) => {
    expect(await makeAdminCheck(fetchUser)()).toBe(false);
  });

  it('rethrows the consent error so Forge can show the "Allow access" prompt', async () => {
    const byCode = Object.assign(new Error('x'), { code: 'NEEDS_AUTHENTICATION_ERR' });
    const byName = Object.assign(new Error('x'), { name: 'NEEDS_AUTHENTICATION_ERR' });
    const byMessage = new Error('NEEDS_AUTHENTICATION_ERR: user has not consented');
    for (const e of [byCode, byName, byMessage]) {
      await expect(makeAdminCheck(async () => { throw e; })()).rejects.toBe(e);
    }
    expect(isConsentError(new Error('other'))).toBe(false);
    expect(isConsentError(null)).toBe(false);
    expect(isConsentError('NEEDS_AUTHENTICATION_ERR')).toBe(false);
  });
});

describe('the four admin resolver functions', () => {
  it.each(CALLS)('%s runs for an administrator', async (name, payload) => {
    const env = makeAdminEnv();
    const h = createAdminResolver(() => env.deps, makeAdminCheck(ok(adminUser)));
    const r = await callResolver(h, name, payload);
    expect((r as { error?: unknown }).error).toBeUndefined();
  });

  const refusals: [string, () => Promise<{ status: number; json: unknown }>][] = [
    ['a non-admin', ok({ operations: [{ operation: 'read', targetType: 'space' }] })],
    ['a 403', ok({}, 403)],
    ['a malformed answer', ok('nope')],
    ['a thrown error', async () => { throw new Error('boom'); }],
  ];
  for (const [who, fetchUser] of refusals) {
    it.each(CALLS)(`%s returns FORBIDDEN for ${who} and does nothing`, async (name, payload) => {
      const env = makeAdminEnv();
      const h = createAdminResolver(() => env.deps, makeAdminCheck(fetchUser));
      expect(await callResolver(h, name, payload)).toEqual(FORBIDDEN);
      expect(env.queue.jobs).toHaveLength(0); // no scan started
      expect(env.queue.pushes).toHaveLength(0);
      expect(env.jira.createdIssues).toHaveLength(0); // no work item created
      expect(env.confluence.created).toHaveLength(0); // no page created
      expect(env.calls).toEqual([]); // not even a read through the sample service
      expect(await env.store.kv.get('scan:state')).toBeUndefined();
    });
  }

  it('checks before it validates the payload, so a non-admin learns nothing about the shape', async () => {
    const env = makeAdminEnv();
    const h = createAdminResolver(() => env.deps, makeAdminCheck(ok({}, 403)));
    expect(await callResolver(h, 'createSampleData', { junk: true })).toEqual(FORBIDDEN);
    expect(await callResolver(h, 'getAdminStatus', { admin: true })).toEqual(FORBIDDEN);
  });

  it('never builds the real adapters for a non-admin', async () => {
    const getDeps = vi.fn(() => makeAdminEnv().deps);
    const h = createAdminResolver(getDeps, async () => false);
    for (const [name, payload] of CALLS) await callResolver(h, name, payload);
    expect(getDeps).not.toHaveBeenCalled();
  });

  it('lets the consent error out of every function instead of returning a result', async () => {
    const env = makeAdminEnv();
    const consent = Object.assign(new Error('needs consent'), { code: 'NEEDS_AUTHENTICATION_ERR' });
    const h = createAdminResolver(() => env.deps, makeAdminCheck(async () => { throw consent; }));
    for (const [name, payload] of CALLS) await expect(callResolver(h, name, payload)).rejects.toBe(consent);
    expect(env.queue.jobs).toHaveLength(0);
  });

  it('asks once per call and keeps no answer between calls (admin rights can be taken away)', async () => {
    const env = makeAdminEnv();
    const check = vi.fn<() => Promise<boolean>>().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const h = createAdminResolver(() => env.deps, check);
    expect((await callResolver(h, 'getAdminStatus')) as { error?: unknown }).not.toHaveProperty('error');
    expect(await callResolver(h, 'getAdminStatus')).toEqual(FORBIDDEN);
    expect(check).toHaveBeenCalledTimes(2);
  });

  it('uses a fixed message', () => {
    expect(FORBIDDEN_MESSAGE).toBe('Only Confluence administrators can use this page.');
  });
});
