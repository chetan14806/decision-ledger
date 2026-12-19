import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LIMITS } from '../../src/config/limits';
import { fakeHttp, ok, path } from './helpers';

const h = vi.hoisted(() => ({
  runtime: { aaid: undefined as string | undefined },
  readable: new Map<string, boolean | 'throw' | 'hang' | 'garbage' | 'needsAuth'>(),
  checked: [] as string[],
  authorizeThrows: false,
}));
vi.mock('@forge/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@forge/api')>();
  return {
    ...actual,
    __getRuntime: () => h.runtime,
    authorize: () => {
      if (h.authorizeThrows) throw new Error('This API can only be used inside user-invoked modules.');
      return {
        onConfluenceContent: (id: string) => ({
          canRead: async () => {
            h.checked.push(String(id));
            const v = h.readable.get(String(id)) ?? false;
            if (v === 'throw') throw new Error('permission service down');
            if (v === 'needsAuth') throw Object.assign(new Error('consent'), { code: 'NEEDS_AUTHENTICATION_ERR' });
            if (v === 'hang') return new Promise(() => {});
            return v === 'garbage' ? { not: 'boolean' } : v;
          },
        }),
      };
    },
  };
});

import { createPermissionGate } from '../../src/platform/permissionGate';

const ACCOUNT = 'acct-viewer-1';

beforeEach(() => {
  h.runtime.aaid = ACCOUNT;
  h.readable.clear();
  h.checked.length = 0;
  h.authorizeThrows = false;
});

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

describe('PermissionGate.readablePages: Authorize API (primary)', () => {
  it('returns exactly the pages canRead says true, verified, without touching the fallback', async () => {
    h.readable.set('1', true);
    h.readable.set('2', false);
    h.readable.set('3', true);
    const http = fakeHttp(() => ok({}));
    const out = await createPermissionGate({ http }).readablePages(ACCOUNT, ['1', '2', '3']);
    expect([...out.readable].sort()).toEqual(['1', '3']);
    expect(out.verified).toBe(true);
    expect(http.calls).toHaveLength(0);
  });

  it('checks each page once, drops duplicates and non-numeric ids, and treats empty input as verified', async () => {
    h.readable.set('1', true);
    const gate = createPermissionGate({ http: fakeHttp(() => ok({})) });
    const out = await gate.readablePages(ACCOUNT, ['1', '1', 'x', '1/../2', '']);
    expect([...out.readable]).toEqual(['1']);
    expect(h.checked).toEqual(['1']);
    expect(await gate.readablePages(ACCOUNT, [])).toEqual({ readable: new Set(), verified: true });
  });

  it('never returns more than gateMaxPages pages: ids beyond the cap are not readable', async () => {
    const ids = Array.from({ length: LIMITS.gateMaxPages + 10 }, (_, i) => String(i + 1));
    for (const id of ids) h.readable.set(id, true);
    const out = await createPermissionGate({ http: fakeHttp(() => ok({})) }).readablePages(ACCOUNT, ids);
    expect(out.readable.size).toBe(LIMITS.gateMaxPages);
    expect(h.checked).toHaveLength(LIMITS.gateMaxPages);
    expect(out.readable.has(String(LIMITS.gateMaxPages + 1))).toBe(false);
    expect(out.verified).toBe(true);
  });

  it('a page the viewer cannot read is never returned, even if the page is listed by the fallback for other ids', async () => {
    h.readable.set('1', false);
    h.readable.set('2', 'throw');
    const http = fakeHttp(() => ok({ results: [{ id: '2' }] }));
    const out = await createPermissionGate({ http }).readablePages(ACCOUNT, ['1', '2']);
    expect([...out.readable]).toEqual(['2']);
    expect(path(http.calls[0]!)).toContain('id=2&'); // only the doubtful page goes to the fallback
  });
});

describe('PermissionGate.readablePages: fallback and fail closed', () => {
  it('falls back to asUser pages?id= for pages whose check errored, and only listed pages are readable', async () => {
    h.readable.set('1', 'throw');
    h.readable.set('2', 'garbage');
    h.readable.set('3', true);
    const http = fakeHttp(() => ok({ results: [{ id: '1' }, { id: 99 }] }));
    const out = await createPermissionGate({ http }).readablePages(ACCOUNT, ['1', '2', '3']);
    expect([...out.readable].sort()).toEqual(['1', '3']);
    expect(out.verified).toBe(true);
    expect(http.calls[0]).toMatchObject({ as: 'user', product: 'confluence' });
    expect(path(http.calls[0]!)).toBe('/wiki/api/v2/pages?id=1,2&status=current&limit=250');
  });

  it('when authorize() itself throws, every page goes through the fallback', async () => {
    h.authorizeThrows = true;
    const http = fakeHttp(() => ok({ results: [{ id: '5' }] }));
    const out = await createPermissionGate({ http }).readablePages(ACCOUNT, ['5', '6']);
    expect([...out.readable]).toEqual(['5']);
    expect(out.verified).toBe(true);
  });

  it('a hanging check times out and counts as doubt', async () => {
    h.readable.set('1', 'hang');
    const http = fakeHttp(() => ok({ results: [] }));
    const out = await createPermissionGate({ http, checkTimeoutMs: 20 }).readablePages(ACCOUNT, ['1']);
    expect(out.readable.size).toBe(0);
    expect(out.verified).toBe(true); // the fallback answered: not listed means not readable
  });

  it('both routes failing gives verified:false and nothing unconfirmed', async () => {
    h.readable.set('1', true);
    h.readable.set('2', 'throw');
    const http = fakeHttp(() => {
      throw new Error('confluence down');
    });
    const out = await createPermissionGate({ http }).readablePages(ACCOUNT, ['1', '2']);
    expect(out.verified).toBe(false);
    expect([...out.readable]).toEqual(['1']); // only what the primary route confirmed
  });

  it('all checks failing and fallback failing returns an empty, unverified result', async () => {
    h.authorizeThrows = true;
    const http = fakeHttp(() => {
      throw new Error('down');
    });
    expect(await createPermissionGate({ http }).readablePages(ACCOUNT, ['1', '2'])).toEqual({ readable: new Set(), verified: false });
  });

  it('never throws, even for hostile input', async () => {
    const gate = createPermissionGate({ http: fakeHttp(() => ok({})) });
    await expect(gate.readablePages(ACCOUNT, null as unknown as string[])).resolves.toEqual({ readable: new Set(), verified: false });
    await expect(gate.readablePages(undefined as unknown as string, ['1'])).resolves.toEqual({ readable: new Set(), verified: false });
    await expect(gate.readablePages('', ['1'])).resolves.toMatchObject({ verified: false });
  });

  it('refuses to verify when the platform says another user is invoking', async () => {
    h.readable.set('1', true);
    h.runtime.aaid = 'someone-else';
    const http = fakeHttp(() => ok({ results: [{ id: '1' }] }));
    const out = await createPermissionGate({ http }).readablePages(ACCOUNT, ['1']);
    expect(out).toEqual({ readable: new Set(), verified: false });
    expect(h.checked).toHaveLength(0);
    expect(http.calls).toHaveLength(0);
  });

  it('proceeds when the runtime does not report an invoking user', async () => {
    h.runtime.aaid = undefined;
    h.readable.set('1', true);
    const out = await createPermissionGate({ http: fakeHttp(() => ok({})) }).readablePages(ACCOUNT, ['1']);
    expect([...out.readable]).toEqual(['1']);
  });
});

describe('PermissionGate.canViewIssue', () => {
  it('is true only for a 200 from asUser GET issue?fields=summary', async () => {
    const http = fakeHttp(() => ok({ key: 'MC-53' }));
    const gate = createPermissionGate({ http });
    expect(await gate.canViewIssue(ACCOUNT, 'MC-53')).toBe(true);
    expect(http.calls[0]).toMatchObject({ as: 'user', product: 'jira' });
    expect(path(http.calls[0]!)).toBe('/rest/api/3/issue/MC-53?fields=summary');
  });

  it.each([401, 403, 404])('is false on %i', async (status) => {
    const gate = createPermissionGate({ http: fakeHttp(() => ({ status, json: {} })) });
    expect(await gate.canViewIssue(ACCOUNT, 'MC-53')).toBe(false);
  });

  it('is false on errors, timeouts, bad keys, bad accounts and a different invoker', async () => {
    const down = createPermissionGate({
      http: fakeHttp(() => {
        throw new Error('down');
      }),
    });
    expect(await down.canViewIssue(ACCOUNT, 'MC-53')).toBe(false);

    const http = fakeHttp(() => ok({}));
    const gate = createPermissionGate({ http });
    for (const key of ['', 'mc-53', 'MC-53/../x', 'MC-53?x=1']) expect(await gate.canViewIssue(ACCOUNT, key)).toBe(false);
    expect(await gate.canViewIssue('', 'MC-53')).toBe(false);
    h.runtime.aaid = 'someone-else';
    expect(await gate.canViewIssue(ACCOUNT, 'MC-53')).toBe(false);
    expect(http.calls).toHaveLength(0);
  });
});

describe('PermissionGate: consent (NEEDS_AUTHENTICATION_ERR)', () => {
  const consent = () => Object.assign(new Error('consent'), { name: 'NEEDS_AUTHENTICATION_ERR' });

  it('readablePages rethrows it from the Authorize API instead of failing closed', async () => {
    h.readable.set('1', true);
    h.readable.set('2', 'needsAuth');
    const gate = createPermissionGate({ http: fakeHttp(() => ok({ results: [] })) });
    await expect(gate.readablePages(ACCOUNT, ['1', '2'])).rejects.toMatchObject({ code: 'NEEDS_AUTHENTICATION_ERR' });
  });

  it('readablePages rethrows it from the asUser fallback', async () => {
    h.readable.set('1', 'throw'); // doubt -> fallback
    const err = consent();
    const http = fakeHttp(() => {
      throw err;
    });
    await expect(createPermissionGate({ http }).readablePages(ACCOUNT, ['1'])).rejects.toBe(err);
  });

  it('canViewIssue rethrows it', async () => {
    const err = consent();
    const http = fakeHttp(() => {
      throw err;
    });
    await expect(createPermissionGate({ http }).canViewIssue(ACCOUNT, 'MC-5')).rejects.toBe(err);
  });

  it('every other error still fails closed', async () => {
    h.readable.set('1', 'throw');
    const http = fakeHttp(() => {
      throw new Error('fallback down');
    });
    const gate = createPermissionGate({ http });
    expect(await gate.readablePages(ACCOUNT, ['1'])).toEqual({ readable: new Set(), verified: false });
    expect(await gate.canViewIssue(ACCOUNT, 'MC-5')).toBe(false);
  });
});
