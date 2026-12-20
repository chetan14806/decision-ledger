// Per-installation caches: two installations must never share a cached value (judge m3).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '../../src/contracts/errors';
import type { DecisionRecord } from '../../src/contracts/types';
import { createActionHandlers } from '../../src/handlers/actions';
import { createIssueResolver } from '../../src/handlers/issueResolver';
import { createRegisterResolver, type RegisterBackend } from '../../src/handlers/registerResolver';
import { createInstallCache, installKey } from '../../src/lib/installCache';
import { createCorpusProvider } from '../../src/services/corpus';
import { FakeStore } from '../fakes/core';

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

describe('installKey', () => {
  it('uses installContext, then cloudId, then installation, then siteUrl', () => {
    expect(installKey({ installContext: 'ari:cloud:confluence::site/a', cloudId: 'c' })).toBe('installContext:ari:cloud:confluence::site/a');
    expect(installKey({ cloudId: 'c1' })).toBe('cloudId:c1');
    expect(installKey({ installation: 'inst-1' })).toBe('installation:inst-1');
    expect(installKey({ installation: { id: 'inst-2' } })).toBe('installation:inst-2');
    expect(installKey({ siteUrl: 'https://a.atlassian.net' })).toBe('siteUrl:https://a.atlassian.net');
  });

  it('gives different keys to different installations and to different fields with the same text', () => {
    expect(installKey({ installContext: 'x' })).not.toBe(installKey({ installContext: 'y' }));
    expect(installKey({ installContext: 'x' })).not.toBe(installKey({ cloudId: 'x' }));
  });

  it('returns undefined for missing, empty, oversized or non-string identities', () => {
    for (const c of [undefined, null, 'str', 7, {}, { installContext: '' }, { installContext: 5 }, { cloudId: {} }, { installation: [] }, { installContext: 'x'.repeat(501) }]) {
      expect(installKey(c)).toBeUndefined();
    }
  });
});

describe('createInstallCache', () => {
  it('builds once per installation and gives each its own value', async () => {
    let n = 0;
    const get = createInstallCache(async () => ({ id: ++n }));
    const a1 = await get({ installContext: 'A' });
    const b1 = await get({ installContext: 'B' });
    const a2 = await get({ installContext: 'A' });
    const b2 = await get({ installContext: 'B' });
    expect(a1).not.toBe(b1);
    expect(a2).toBe(a1);
    expect(b2).toBe(b1);
    expect(n).toBe(2);
  });

  it('shares one build between concurrent calls of the same installation', async () => {
    let n = 0;
    const get = createInstallCache(async () => ({ id: ++n }));
    const [x, y] = await Promise.all([get({ cloudId: 'A' }), get({ cloudId: 'A' })]);
    expect(x).toBe(y);
    expect(n).toBe(1);
  });

  it('caches nothing when the context names no installation (safe, if slower)', async () => {
    let n = 0;
    const get = createInstallCache(async () => ({ id: ++n }));
    const x = await get({});
    const y = await get(undefined);
    expect(x).not.toBe(y);
    expect(n).toBe(2);
  });

  it('forgets a failed build so a later call tries again, without touching other installations', async () => {
    let fail = true;
    let n = 0;
    const get = createInstallCache(async () => {
      if (fail) throw new AppError('UPSTREAM_ERROR', 'down', true);
      return { id: ++n };
    });
    await expect(get({ cloudId: 'A' })).rejects.toThrow('down');
    fail = false;
    const ok = await get({ cloudId: 'A' });
    expect(ok.id).toBe(1);
    expect(await get({ cloudId: 'A' })).toBe(ok);
  });

  it('keeps only the most recent installations', async () => {
    let n = 0;
    const get = createInstallCache(async () => ({ id: ++n }), 2);
    const a = await get({ cloudId: 'A' });
    await get({ cloudId: 'B' });
    await get({ cloudId: 'C' }); // evicts A
    expect(await get({ cloudId: 'A' })).not.toBe(a);
  });
});

// ---- The handlers pass the platform context to the cache, so caches really are per installation ----------------------

const PAGE_OF: Record<string, string> = { 'site-a': '11', 'site-b': '22' };

function rec(site: string): DecisionRecord {
  const pageId = PAGE_OF[site]!;
  return {
    id: `${pageId}:a`, pageId, spaceId: '100', localId: 'a', ordinal: 0, state: 'DECIDED',
    text: `Decision of ${site}`, textHash: `h-${site}`, pageTitle: `Page of ${site}`, pageUrl: `https://${site}.atlassian.net/wiki/x`,
    decidedAt: 1_000, dateSource: 'page', updatedAt: 1, pageVersion: 1, indexedAt: 1,
  };
}

/** What a real wiring holds per installation: its own store, a corpus cache over it, and a site host. */
async function wiring(site: string) {
  const store = new FakeStore();
  await store.decisions.replaceForPage(PAGE_OF[site]!, [rec(site)]);
  await store.kv.set('index:version', '1'); // the SAME version in every installation: keying by version alone would collide
  return { site, host: `${site}.atlassian.net`, corpus: createCorpusProvider({ store }) };
}

type Invoke = (
  req: { call: { functionKey: string; payload?: unknown }; context: Record<string, unknown> },
  runtime?: { principal?: { accountId?: unknown }; installContext?: unknown },
) => Promise<unknown>;

describe('handlers key their wiring by installation', () => {
  it('actions: two installContexts get their own corpus and site host, and a repeat reuses its own', async () => {
    const built: string[] = [];
    const sites = ['site-a', 'site-b'];
    const get = createInstallCache(async () => {
      const site = sites[built.length]!;
      built.push(site);
      return wiring(site);
    });
    const seen: { site: string; host: string; entry: string }[] = [];
    const a = createActionHandlers({
      service: async (context) => {
        const w = await get(context);
        const c = await w.corpus.get();
        seen.push({ site: w.site, host: w.host, entry: c.entries.map((e) => e.id).join(',') });
        return { findDecisions: async () => ({ decisions: [], notices: [] }), decisionsForIssue: async () => { throw new Error('unused'); }, conflictCandidates: async () => { throw new Error('unused'); } };
      },
      siteHost: async (context) => (await get(context)).host,
    });
    const asA = { principal: { accountId: 'u1' }, installContext: 'ari:cloud:confluence::site/aaa' };
    const asB = { principal: { accountId: 'u1' }, installContext: 'ari:cloud:confluence::site/bbb' };
    await a.findDecisions({ topic: 'caching rates' }, asA);
    await a.findDecisions({ topic: 'caching rates' }, asB);
    await a.findDecisions({ topic: 'caching rates' }, asA);
    expect(built).toEqual(['site-a', 'site-b']); // B did not reuse A's wiring; the second A call reused A's
    expect(seen.map((s) => [s.site, s.host, s.entry])).toEqual([
      ['site-a', 'site-a.atlassian.net', '11:a'],
      ['site-b', 'site-b.atlassian.net', '22:a'], // same index:version in both stores, still B's own entry
      ['site-a', 'site-a.atlassian.net', '11:a'],
    ]);
    expect((await get(asA)).corpus).not.toBe((await get(asB)).corpus);
  });

  it('actions: a wiring without an installation identity is built per call (nothing shared)', async () => {
    let n = 0;
    const get = createInstallCache(async () => ({ id: ++n }));
    const a = createActionHandlers({
      service: async (context) => {
        await get(context);
        return { findDecisions: async () => ({ decisions: [], notices: [] }), decisionsForIssue: async () => { throw new Error('unused'); }, conflictCandidates: async () => { throw new Error('unused'); } };
      },
      siteHost: () => 'x.atlassian.net',
    });
    await a.findDecisions({ topic: 'caching rates' }, { principal: { accountId: 'u1' } });
    await a.findDecisions({ topic: 'caching rates' }, { principal: { accountId: 'u1' } });
    expect(n).toBe(2);
  });

  it('issue resolver: the platform installContext reaches the provider, and each site gets its own service', async () => {
    let n = 0;
    const get = createInstallCache(async () => {
      const id = ++n;
      return { decisionsForIssue: async (_ctx: unknown, key: string) => ({ issueKey: `${key}#${id}`, linked: [], related: [], suggested: [], notices: [] }) };
    });
    const h = createIssueResolver(get) as unknown as Invoke;
    const call = (installContext: unknown) =>
      h({ call: { functionKey: 'getIssueDecisions', payload: {} }, context: { extension: { issue: { key: 'MC-53' } } } }, { principal: { accountId: 'u1' }, installContext });
    expect(await call('site-a')).toMatchObject({ issueKey: 'MC-53#1' });
    expect(await call('site-b')).toMatchObject({ issueKey: 'MC-53#2' });
    expect(await call('site-a')).toMatchObject({ issueKey: 'MC-53#1' });
    expect(n).toBe(2);
  });

  it('register resolver: each installation gets its own backend (and so its own space-list cache)', async () => {
    let n = 0;
    const get = createInstallCache(async (): Promise<RegisterBackend> => {
      const id = ++n;
      return {
        service: { list: async () => ({ items: [], spaces: [{ key: `S${id}`, name: `Space ${id}` }] }) } as unknown as RegisterBackend['service'],
        indexing: async () => id === 2,
      };
    });
    const h = createRegisterResolver(get) as unknown as Invoke;
    const state = (installContext: unknown) =>
      h({ call: { functionKey: 'getIndexState', payload: {} }, context: {} }, { principal: { accountId: 'u1' }, installContext });
    expect(await state('site-a')).toEqual({ indexing: false });
    expect(await state('site-b')).toEqual({ indexing: true });
    expect(await state('site-a')).toEqual({ indexing: false });
    expect(n).toBe(2);
  });
});
