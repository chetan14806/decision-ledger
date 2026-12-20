// PermissionGate behaviour: filtering, fail closed, and the two-viewer leak test (design f8, M8).
import { describe, expect, it } from 'vitest';
import type { PermissionGate } from '../../../src/contracts/ports';
import { makeIssue } from '../../fakes/core';
import { makeHarness, ref } from '../../fakes/wp5/harness';

const A = 'viewer-a';
const B = 'viewer-b';

async function financeScenario() {
  const h = makeHarness();
  h.confluence.addSpace({ id: '100', key: 'ENG', name: 'Engineering' });
  h.confluence.addSpace({ id: '200', key: 'FIN', name: 'Finance Secrets' });
  h.jira.addIssue(makeIssue({ key: 'MC-5', parentKey: 'MC-1' }));
  h.jira.addIssue(makeIssue({ key: 'MC-1' }));
  // Open page in ENG: linked by remote link. Finance page: names the issue, mentions the parent, is suggested.
  await h.seedPage('11', [{ localId: 'open', text: 'Use row level security' }], { spaceId: '100' });
  await h.seedPage('22', [{ localId: 'fin1', text: 'Budget cut for tenants', pageTitle: 'Finance Secrets Q4', spaceKey: 'FIN' },
    { localId: 'fin2', text: 'Second finance decision', pageTitle: 'Finance Secrets Q4', spaceKey: 'FIN' }], {
    spaceId: '200',
    refs: [
      ref({ issueKey: 'MC-5', pageId: '22', spaceId: '200', decisionIds: '22:fin1' }),
      ref({ issueKey: 'MC-1', pageId: '22', spaceId: '200', pageScope: 1 }),
    ],
  });
  h.jira.links.set('MC-5', [{ url: 'https://example.atlassian.net/wiki/spaces/ENG/pages/11', pageId: '11', isConfluence: true }]);
  h.corpus.entries = [{ id: '22:fin2', pageId: '22', decidedAt: 1, text: [], context: [] }];
  h.scorer.issueHits = [{ id: '22:fin2', score: 0.7, sharedTerms: ['budget', 'tenant'] }];
  h.gate.setReadable(A, ['11', '22']).setReadable(B, ['11']);
  return h;
}

describe('PermissionGate', () => {
  it('leak test: viewer B never sees decisions, titles, space names or ids from pages B cannot read', async () => {
    const h = await financeScenario();

    const a = await h.service.decisionsForIssue(h.ctx(A), 'MC-5');
    expect([...a.linked, ...a.related, ...a.suggested].map((m) => m.decision.id).sort()).toEqual(['11:open', '22:fin1', '22:fin2']);

    const b = await h.service.decisionsForIssue(h.ctx(B), 'MC-5');
    expect(b.linked.map((m) => m.decision.id)).toEqual(['11:open']);
    expect(b.related).toEqual([]);
    expect(b.suggested).toEqual([]);
    const json = JSON.stringify(b);
    for (const secret of ['Finance', 'FIN', 'Budget', 'finance', '22:', '"22"', 'fin1', 'fin2']) expect(json).not.toContain(secret);
    // B gets the same notices as a viewer with nothing hidden: no hint that something was filtered.
    expect(b.notices).toEqual([]);
    expect(a.notices).toEqual([]);

    // Space keys are only looked up for pages the viewer can read.
    const spaceKeyCalls = h.confluence.calls.filter((c) => c === 'spaceKeys').length;
    expect(spaceKeyCalls).toBeLessThanOrEqual(2);

    // The same holds for the conflict candidates and for topic search.
    const c = await h.service.conflictCandidates(h.ctx(B, { surface: 'action' }), 'MC-5');
    expect(JSON.stringify(c)).not.toContain('Finance');
    h.scorer.topicHits = [{ id: '22:fin2', score: 0.9, sharedTerms: ['budget'] }];
    h.corpus.entries.push({ id: '11:open', pageId: '11', decidedAt: 1, text: [], context: [] });
    const f = await h.service.findDecisions(h.ctx(B), { topic: 'budget', limit: 5 });
    expect(f.decisions).toEqual([]);
    expect(JSON.stringify(f)).not.toContain('Finance');
  });

  it('asks the gate for the context account only, and only for live candidate pages', async () => {
    const h = await financeScenario();
    await h.service.decisionsForIssue(h.ctx(B), 'MC-5');
    expect(h.gate.calls.length).toBe(1);
    expect(h.gate.calls[0]?.accountId).toBe(B);
    expect(new Set(h.gate.calls[0]?.pageIds)).toEqual(new Set(['11', '22']));
  });

  it('gate down: nothing gated is shown and the notice says why', async () => {
    const h = await financeScenario();
    h.gate.down = true;
    const r = await h.service.decisionsForIssue(h.ctx(A), 'MC-5');
    expect(r.linked).toEqual([]);
    expect(r.related).toEqual([]);
    expect(r.suggested).toEqual([]);
    expect(r.notices.map((n) => n.code)).toEqual(['PERMISSION_UNVERIFIED']);
  });

  it('unverified wins even if the gate also returned readable pages', async () => {
    const h = await financeScenario();
    const odd: PermissionGate = {
      readablePages: async (_a, ids) => ({ readable: new Set(ids), verified: false }),
      canViewIssue: async () => true,
    };
    const { createQueryService } = await import('../../../src/services/query');
    const svc = createQueryService({ ...h.deps(), gate: odd });
    const r = await svc.decisionsForIssue(h.ctx(A), 'MC-5');
    expect([...r.linked, ...r.related, ...r.suggested]).toEqual([]);
    expect(r.notices.map((n) => n.code)).toContain('PERMISSION_UNVERIFIED');
  });

  it('a gate that throws or returns junk fails closed', async () => {
    const h = await financeScenario();
    const { createQueryService } = await import('../../../src/services/query');
    const thrower: PermissionGate = { readablePages: async () => { throw new Error('boom'); }, canViewIssue: async () => true };
    const r = await createQueryService({ ...h.deps(), gate: thrower }).decisionsForIssue(h.ctx(A), 'MC-5');
    expect(r.linked).toEqual([]);
    expect(r.notices.map((n) => n.code)).toEqual(['PERMISSION_UNVERIFIED']);
    expect(JSON.stringify(r)).not.toContain('boom');
  });

  it('a store that returns rows from unreadable pages cannot leak them', async () => {
    const h = await financeScenario();
    const all = await h.store.decisions.byPage('22');
    h.store.decisions.byPage = async (p) => (p === '11' ? await h.store.decisions.byIds(['11:open']) : all);
    h.store.decisions.byIds = async () => all;
    h.gate.setReadable(B, ['11']);
    const r = await h.service.decisionsForIssue(h.ctx(B), 'MC-5');
    expect(JSON.stringify(r)).not.toContain('Finance');
  });

  it('a viewer unknown to the gate sees nothing', async () => {
    const h = await financeScenario();
    const r = await h.service.decisionsForIssue(h.ctx('stranger'), 'MC-5');
    expect([...r.linked, ...r.related, ...r.suggested]).toEqual([]);
  });

  it('never calls the gate with more than the page cap', async () => {
    const h = makeHarness();
    h.jira.addIssue(makeIssue({ key: 'MC-5' }));
    const ids: string[] = [];
    for (let i = 0; i < 60; i++) {
      const id = String(300 + i);
      ids.push(id);
      await h.seedPage(id, [{ localId: 'a' }], { refs: [ref({ issueKey: 'MC-5', pageId: id, decisionIds: `${id}:a` })] });
    }
    await h.seedPage('999', [{ localId: 'a', text: 'Unrelated rule' }]);
    h.scorer.issueHits = [{ id: '999:a', score: 0.9, sharedTerms: ['rule'] }];
    h.gate.setReadable(A, [...ids, '999']);
    const r = await h.service.decisionsForIssue(h.ctx(A), 'MC-5');
    // Judge round 2: pages past the first 40 are checked in a second batch, not dropped.
    expect(h.gate.calls.map((c) => c.pageIds.length)).toEqual([40, 21]);
    expect(r.linked.length).toBe(20);
    expect(r.suggested.map((m) => m.decision.id)).toEqual(['999:a']);
  });

  it('fails closed when any batch is unverified', async () => {
    const h = makeHarness();
    h.jira.addIssue(makeIssue({ key: 'MC-5' }));
    const ids: string[] = [];
    for (let i = 0; i < 50; i++) {
      const id = String(300 + i);
      ids.push(id);
      await h.seedPage(id, [{ localId: 'a' }], { refs: [ref({ issueKey: 'MC-5', pageId: id, decisionIds: `${id}:a` })] });
    }
    h.gate.setReadable(A, ids);
    const real = h.gate.readablePages.bind(h.gate);
    let n = 0;
    h.gate.readablePages = async (acc: string, pageIds: string[]) => (n++ === 1 ? { readable: new Set<string>(), verified: false } : real(acc, pageIds));
    const r = await h.service.decisionsForIssue(h.ctx(A), 'MC-5');
    expect([...r.linked, ...r.related, ...r.suggested]).toEqual([]);
    expect(r.notices.map((x) => x.code)).toContain('PERMISSION_UNVERIFIED');
  });
});
