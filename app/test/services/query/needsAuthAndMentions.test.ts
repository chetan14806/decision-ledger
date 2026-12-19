// Judge round 1 (MAJOR-1, MAJOR-2): the consent error escapes the resolvers, and Jira's automatic
// "mentioned in" remote links never make a page Linked.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '../../../src/contracts/errors';
import { createActionHandlers } from '../../../src/handlers/actions';
import { createIssueResolver } from '../../../src/handlers/issueResolver';
import { createRegisterResolver } from '../../../src/handlers/registerResolver';
import { isNeedsAuthError, toResolverError } from '../../../src/lib/errorResult';
import { toRemoteLink } from '../../../src/platform/jira';
import { createRegisterService } from '../../../src/services/register';
import { makeIssue } from '../../fakes/core';
import { makeHarness, ref } from '../../fakes/wp5/harness';

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

const HOST = 'example.atlassian.net';
const VIEWER = 'viewer-a';

/** The error Forge throws from asUser() when the user has not allowed the app yet. */
function needsAuth(shape: 'code' | 'name' | 'message' = 'code'): Error {
  const e = new Error(shape === 'message' ? 'Error: NEEDS_AUTHENTICATION_ERR for https://secret.example/x' : 'consent');
  if (shape === 'code') (e as Error & { code: string }).code = 'NEEDS_AUTHENTICATION_ERR';
  if (shape === 'name') e.name = 'NEEDS_AUTHENTICATION_ERR';
  return e;
}

type Invoke = (
  req: { call: { functionKey: string; payload?: unknown }; context: Record<string, unknown> },
  runtime?: { principal?: { accountId?: unknown } },
) => Promise<unknown>;
const invoke = (h: unknown, fn: string, payload: unknown, context: Record<string, unknown> = {}) =>
  (h as Invoke)({ call: { functionKey: fn, payload }, context }, { principal: { accountId: VIEWER } });

describe('isNeedsAuthError', () => {
  it('recognises code, name and message, and nothing else', () => {
    for (const s of ['code', 'name', 'message'] as const) expect(isNeedsAuthError(needsAuth(s))).toBe(true);
    expect(isNeedsAuthError('NEEDS_AUTHENTICATION_ERR')).toBe(true);
    for (const v of [new Error('boom'), new AppError('FORBIDDEN', 'no'), null, undefined, 42, {}, { code: 'OTHER' }]) {
      expect(isNeedsAuthError(v)).toBe(false);
    }
  });
});

describe('consent error passes through the services', () => {
  it('QueryService.decisionsForIssue rejects with it when the gate needs consent', async () => {
    const h = makeHarness();
    h.jira.addIssue(makeIssue({ key: 'MC-5' }));
    await h.seedPage('11', [{ localId: 'a' }], { refs: [ref({ issueKey: 'MC-5', pageId: '11', decisionIds: '11:a' })] });
    const err = needsAuth();
    h.gate.readablePages = async () => {
      throw err;
    };
    await expect(h.service.decisionsForIssue(h.ctx(), 'MC-5')).rejects.toBe(err);
    await expect(h.service.conflictCandidates(h.ctx(VIEWER, { surface: 'action' }), 'MC-5')).rejects.toBe(err);
  });

  it('QueryService rejects with it when canViewIssue needs consent (action surface)', async () => {
    const h = makeHarness();
    const err = needsAuth('name');
    h.gate.canViewIssue = async () => {
      throw err;
    };
    await expect(h.service.decisionsForIssue(h.ctx(VIEWER, { surface: 'action' }), 'MC-5')).rejects.toBe(err);
  });

  it('QueryService.findDecisions rejects with it', async () => {
    const h = makeHarness();
    await h.seedPage('11', [{ localId: 'a', text: 'Use Redis' }]);
    h.corpus.entries = [{ id: '11:a', pageId: '11', decidedAt: 1, text: [], context: [] }];
    h.scorer.topicHits = [{ id: '11:a', score: 0.9, sharedTerms: ['redis'] }];
    const err = needsAuth();
    h.gate.readablePages = async () => {
      throw err;
    };
    await expect(h.service.findDecisions(h.ctx(), { topic: 'redis', limit: 5 })).rejects.toBe(err);
  });

  it('any other gate failure still fails closed with PERMISSION_UNVERIFIED', async () => {
    const h = makeHarness();
    h.jira.addIssue(makeIssue({ key: 'MC-5' }));
    await h.seedPage('11', [{ localId: 'a' }], { refs: [ref({ issueKey: 'MC-5', pageId: '11', decisionIds: '11:a' })] });
    h.gate.readablePages = async () => {
      throw new Error('permission service down');
    };
    const r = await h.service.decisionsForIssue(h.ctx(), 'MC-5');
    expect([...r.linked, ...r.related, ...r.suggested]).toEqual([]);
    expect(r.notices.map((n) => n.code)).toContain('PERMISSION_UNVERIFIED');
  });

  it('RegisterService.list rejects with it', async () => {
    const h = makeHarness();
    await h.seedPage('11', [{ localId: 'a' }]);
    const err = needsAuth();
    h.gate.readablePages = async () => {
      throw err;
    };
    const svc = createRegisterService({ ...h.deps(), log: undefined });
    const ctx = { accountId: VIEWER, surface: 'confluence-resolver' as const, deadlineAt: h.clock.nowMs() + 20_000 };
    await expect(svc.list(ctx, { tab: 'all', pageSize: 10 })).rejects.toBe(err);
  });
});

describe('consent error escapes the handlers', () => {
  it('issue resolver rejects with it; other errors still become result objects', async () => {
    const err = needsAuth();
    const boom = createIssueResolver(() => ({ decisionsForIssue: async () => { throw err; } }));
    await expect(invoke(boom, 'getIssueDecisions', {}, { extension: { issue: { key: 'MC-5' } } })).rejects.toBe(err);

    const other = createIssueResolver(() => ({ decisionsForIssue: async () => { throw new Error('upstream body secret'); } }));
    const r = (await invoke(other, 'getIssueDecisions', {}, { extension: { issue: { key: 'MC-5' } } })) as { error: { code: string; message: string } };
    expect(r.error.code).toBe('INTERNAL');
    expect(JSON.stringify(r)).not.toContain('secret');
  });

  it('register resolver rejects with it for listDecisions; other errors still become result objects', async () => {
    const err = needsAuth('message');
    const list = createRegisterResolver(() => ({ service: { list: async () => { throw err; } }, indexing: async () => false }));
    await expect(invoke(list, 'listDecisions', { tab: 'all', pageSize: 10 })).rejects.toBe(err);

    const other = createRegisterResolver(() => ({ service: { list: async () => { throw new AppError('UPSTREAM_ERROR', 'x', true); } }, indexing: async () => false }));
    const r = (await invoke(other, 'listDecisions', { tab: 'all', pageSize: 10 })) as { error: { code: string } };
    expect(r.error.code).toBe('UPSTREAM_ERROR');
  });

  it('register resolver rejects with it when building the backend needs consent (getIndexState)', async () => {
    const err = needsAuth();
    const h = createRegisterResolver(() => { throw err; });
    await expect(invoke(h, 'getIndexState', {})).rejects.toBe(err);
  });

  it('logs a fixed event without the error message', async () => {
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((l: string) => void lines.push(l));
    const h = createIssueResolver(() => ({ decisionsForIssue: async () => { throw needsAuth('message'); } }));
    await invoke(h, 'getIssueDecisions', {}, { extension: { issue: { key: 'MC-5' } } }).catch(() => {});
    expect(lines.join('\n')).toContain('NEEDS_AUTHENTICATION');
    expect(lines.join('\n')).not.toContain('secret.example');
  });

  it('Rovo actions let it escape; other failures stay plain error results', async () => {
    const err = needsAuth();
    const a = createActionHandlers({
      service: () => ({
        findDecisions: async () => { throw err; },
        decisionsForIssue: async () => { throw err; },
        conflictCandidates: async () => { throw err; },
      }),
      siteHost: () => HOST,
    });
    const ctx = { principal: { accountId: VIEWER } };
    await expect(a.findDecisions({ topic: 'caching' }, ctx)).rejects.toBe(err);
    await expect(a.decisionsForIssue({ issueKey: 'MC-5' }, ctx)).rejects.toBe(err);
    await expect(a.checkConflicts({ issueKey: 'MC-5' }, ctx)).rejects.toBe(err);

    const plain = createActionHandlers({
      service: () => ({
        findDecisions: async () => { throw new Error('x'); },
        decisionsForIssue: async () => { throw new Error('x'); },
        conflictCandidates: async () => { throw new Error('x'); },
      }),
      siteHost: () => HOST,
    });
    expect((await plain.findDecisions({ topic: 'caching' }, ctx)).status).toBe('error');
  });

  it('toResolverError is unchanged for ordinary errors', () => {
    expect(toResolverError(new Error('x')).error.code).toBe('INTERNAL');
  });
});

describe('toRemoteLink: relationship', () => {
  const url = `https://${HOST}/wiki/spaces/ENG/pages/123/Notes`;
  it('flags only "mentioned in" on a Confluence page, ignoring case and spaces', () => {
    for (const rel of ['mentioned in', 'Mentioned In', '  mentioned in  ']) {
      expect(toRemoteLink({ relationship: rel, object: { url }, application: { type: 'com.atlassian.confluence' } })).toEqual({
        url, pageId: '123', isConfluence: true, mention: true,
      });
    }
    expect(toRemoteLink({ relationship: 'mentioned in', object: { url } })?.mention).toBe(true); // URL path says Confluence
  });

  it('does not flag deliberate links or links without a relationship', () => {
    for (const rel of ['Wiki Page', 'relates to', '', undefined, 5]) {
      const l = toRemoteLink({ relationship: rel, object: { url }, application: { type: 'com.atlassian.confluence' } });
      expect(l).toEqual({ url, pageId: '123', isConfluence: true });
    }
  });

  it('does not flag a non-Confluence link even when the relationship says "mentioned in"', () => {
    expect(toRemoteLink({ relationship: 'mentioned in', object: { url: 'https://x.example/a' } })).toEqual({ url: 'https://x.example/a', isConfluence: false });
  });
});

describe('"mentioned in" remote links never make a page Linked', () => {
  const link = (pageId: string, mention: boolean) => ({
    url: `https://${HOST}/wiki/spaces/ENG/pages/${pageId}`, pageId, isConfluence: true, ...(mention ? { mention: true } : {}),
  });

  async function world() {
    const h = makeHarness();
    h.jira.addIssue(makeIssue({ key: 'MC-5', parentKey: 'MC-1' }));
    h.jira.addIssue(makeIssue({ key: 'MC-1' }));
    // 11: deliberate link. 22: mention link, its decision names MC-5. 33: mention link, decisions do not name it.
    await h.seedPage('11', [{ localId: 'a', text: 'Use Redis for caching' }]);
    await h.seedPage('22', [{ localId: 'b', text: 'MC-5 uses a short TTL' }], {
      refs: [ref({ issueKey: 'MC-5', pageId: '22', decisionIds: '22:b' })],
    });
    await h.seedPage('33', [{ localId: 'c', text: 'Move the sync to Tuesday' }], {
      refs: [ref({ issueKey: 'MC-5', pageId: '33', pageScope: 1 })],
    });
    h.gate.setReadable(VIEWER, ['11', '22', '33']);
    return h;
  }

  it('deliberate link -> Linked; mention link + decision names key -> Linked; mention link only -> Related', async () => {
    const h = await world();
    h.jira.links.set('MC-5', [link('11', false), link('22', true), link('33', true)]);
    const r = await h.service.decisionsForIssue(h.ctx(), 'MC-5');
    expect(r.linked.map((m) => m.decision.id).sort()).toEqual(['11:a', '22:b']);
    expect(r.related.map((m) => m.decision.id)).toEqual(['33:c']);
    expect(r.related[0]?.reasons.map((x) => x.code)).toEqual(['PAGE_MENTIONS_ISSUE']);
    // 22:b is Linked because the decision names the key, not because of the link.
    expect(r.linked.find((m) => m.decision.id === '22:b')?.reasons.map((x) => x.code)).toEqual(['DECISION_NAMES_ISSUE', 'PAGE_MENTIONS_ISSUE']);
    expect(r.linked.find((m) => m.decision.id === '11:a')?.reasons.map((x) => x.code)).toEqual(['ISSUE_LINKS_PAGE']);
  });

  it('a mention link counts as page evidence even when the index has no page keys yet', async () => {
    const h = makeHarness();
    h.jira.addIssue(makeIssue({ key: 'MC-5' }));
    await h.seedPage('33', [{ localId: 'c', text: 'Move the sync to Tuesday' }]); // no refs, no pageKeys
    h.gate.setReadable(VIEWER, ['33']);
    h.jira.links.set('MC-5', [link('33', true)]);
    const r = await h.service.decisionsForIssue(h.ctx(), 'MC-5');
    expect(r.linked).toEqual([]);
    expect(r.related.map((m) => m.decision.id)).toEqual(['33:c']);
  });

  it('a deliberate link wins when a page has both kinds', async () => {
    const h = await world();
    h.jira.links.set('MC-5', [link('33', true), link('33', false)]);
    const r = await h.service.decisionsForIssue(h.ctx(), 'MC-5');
    expect(r.linked.map((m) => m.decision.id).sort()).toEqual(['22:b', '33:c']); // 22:b names the key itself
  });

  it('the parent path behaves the same: mention link -> Related (via parent), deliberate link -> Linked via parent', async () => {
    const h = await world();
    h.jira.links.set('MC-5', []);
    h.jira.links.set('MC-1', [link('11', false), link('33', true)]);
    const r = await h.service.decisionsForIssue(h.ctx(), 'MC-5');
    const by = (id: string) => [...r.linked, ...r.related].find((m) => m.decision.id === id);
    expect(by('11:a')).toBeDefined();
    expect(by('11:a')?.reasons[0]).toMatchObject({ code: 'VIA_PARENT', inner: 'ISSUE_LINKS_PAGE' });
    expect(by('33:c')?.reasons.some((x) => x.code === 'VIA_PARENT' && x.inner === 'PAGE_MENTIONS_ISSUE')).toBe(true);
    expect(r.linked.map((m) => m.decision.id)).not.toContain('33:c');
  });

  it('a meeting-notes page with 20 mention links does not flood Linked', async () => {
    const h = makeHarness();
    const keys = Array.from({ length: 20 }, (_, i) => `MT-${i + 1}`);
    for (const k of keys) h.jira.addIssue(makeIssue({ key: k }));
    await h.seedPage('44', [{ localId: 'move', text: 'Move the sync to Tuesday' }, { localId: 'rota', text: 'MT-7 gets a bug triage rota' }], {
      refs: [
        ...keys.map((k) => ref({ issueKey: k, pageId: '44', pageScope: 1 })),
        ref({ issueKey: 'MT-7', pageId: '44', decisionIds: '44:rota' }),
      ],
    });
    h.gate.setReadable(VIEWER, ['44']);
    for (const k of keys) h.jira.links.set(k, [{ url: `https://${HOST}/wiki/spaces/ENG/pages/44`, pageId: '44', isConfluence: true, mention: true }]);
    for (const k of keys) {
      const r = await h.service.decisionsForIssue(h.ctx(), k);
      expect(r.linked.map((m) => m.decision.id)).toEqual(k === 'MT-7' ? ['44:rota'] : []);
    }
  });

  it('keeps the host check: a mention link to another site stays dropped', async () => {
    const h = await world();
    h.jira.links.set('MC-5', [{ url: 'https://other.atlassian.net/wiki/spaces/ENG/pages/33', pageId: '33', isConfluence: true, mention: true }]);
    const r = await h.service.decisionsForIssue(h.ctx(), 'MC-5');
    expect(r.related.map((m) => m.decision.id)).toContain('33:c'); // still found through the page's own ref, not the link
    const h2 = makeHarness();
    h2.jira.addIssue(makeIssue({ key: 'MC-5' }));
    await h2.seedPage('33', [{ localId: 'c' }]);
    h2.gate.setReadable(VIEWER, ['33']);
    h2.jira.links.set('MC-5', [{ url: 'https://other.atlassian.net/wiki/spaces/ENG/pages/33', pageId: '33', isConfluence: true, mention: true }]);
    const r2 = await h2.service.decisionsForIssue(h2.ctx(), 'MC-5');
    expect([...r2.linked, ...r2.related]).toEqual([]);
  });
});
