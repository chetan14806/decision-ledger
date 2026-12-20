// findDecisions (topic search for the agent): corpus scoring, liveness, gate, space filter, limit.
import { describe, expect, it } from 'vitest';
import { makeHarness } from '../../fakes/wp5/harness';

const A = 'viewer-a';

async function setup() {
  const h = makeHarness();
  h.confluence.addSpace({ id: '100', key: 'ENG', name: 'Engineering' });
  h.confluence.addSpace({ id: '200', key: 'OPS', name: 'Operations' });
  await h.seedPage('11', [{ localId: 'a', text: 'Cache rates for 24 hours' }, { localId: 'b', text: 'Use Redis' }], { spaceId: '100' });
  await h.seedPage('12', [{ localId: 'c', text: 'Cache invoices' }], { spaceId: '200' });
  h.corpus.entries = ['11:a', '11:b', '12:c'].map((id) => ({ id, pageId: id.split(':')[0]!, decidedAt: 1, text: [], context: [] }));
  h.scorer.topicHits = [
    { id: '11:a', score: 0.9, sharedTerms: ['cach', 'rate'] },
    { id: '12:c', score: 0.5, sharedTerms: ['cach'] },
    { id: '11:b', score: 0.3, sharedTerms: ['redi'] },
  ];
  h.gate.setReadable(A, ['11', '12']);
  return h;
}

describe('findDecisions', () => {
  it('returns scored decisions best first with space keys', async () => {
    const h = await setup();
    const r = await h.service.findDecisions(h.ctx(A, { surface: 'action' }), { topic: 'caching', limit: 5 });
    expect(r.decisions.map((m) => m.decision.id)).toEqual(['11:a', '12:c', '11:b']);
    expect(r.decisions.map((m) => m.decision.spaceKey)).toEqual(['ENG', 'OPS', 'ENG']);
    expect(r.decisions[0]?.tier).toBe('suggested');
    expect(r.decisions[0]?.explanation).toContain('cach, rate');
    expect(r.notices).toEqual([]);
  });

  it('applies the limit and the space filter after the gate', async () => {
    const h = await setup();
    const lim = await h.service.findDecisions(h.ctx(A, { surface: 'action' }), { topic: 'caching', limit: 1 });
    expect(lim.decisions.map((m) => m.decision.id)).toEqual(['11:a']);
    const ops = await h.service.findDecisions(h.ctx(A, { surface: 'action' }), { topic: 'caching', spaceKey: 'ops', limit: 5 });
    expect(ops.decisions.map((m) => m.decision.id)).toEqual(['12:c']);
  });

  it('hides unreadable pages and dead pages', async () => {
    const h = await setup();
    h.gate.setReadable(A, ['11']);
    const r = await h.service.findDecisions(h.ctx(A, { surface: 'action' }), { topic: 'caching', limit: 5 });
    expect(r.decisions.map((m) => m.decision.id)).toEqual(['11:a', '11:b']);
    h.confluence.removePage('11');
    const r2 = await h.service.findDecisions(h.ctx(A, { surface: 'action' }), { topic: 'caching', limit: 5 });
    expect(r2.decisions).toEqual([]);
    expect(h.queue.jobs).toEqual([{ kind: 'remove', pageId: '11' }]);
  });

  it('fails closed when the gate is down', async () => {
    const h = await setup();
    h.gate.down = true;
    const r = await h.service.findDecisions(h.ctx(A, { surface: 'action' }), { topic: 'caching', limit: 5 });
    expect(r.decisions).toEqual([]);
    expect(r.notices.map((n) => n.code)).toEqual(['PERMISSION_UNVERIFIED']);
  });

  it('ignores scorer hits that are not in the corpus and survives a scorer error', async () => {
    const h = await setup();
    h.scorer.topicHits = [{ id: '99:zz', score: 1, sharedTerms: ['x'] }];
    expect((await h.service.findDecisions(h.ctx(A), { topic: 'x y', limit: 5 })).decisions).toEqual([]);
    h.scorer.findForTopic = () => { throw new Error('boom'); };
    expect((await h.service.findDecisions(h.ctx(A), { topic: 'x y', limit: 5 })).decisions).toEqual([]);
  });

  it('with a space filter, scores only that space, so other spaces cannot use up the top hits (judge round 2)', async () => {
    const h = makeHarness();
    h.confluence.addSpace({ id: '100', key: 'ENG', name: 'Engineering' });
    h.confluence.addSpace({ id: '200', key: 'OPS', name: 'Operations' });
    const eng: string[] = [];
    for (let i = 0; i < 35; i++) {
      const pageId = String(1000 + i);
      await h.seedPage(pageId, [{ localId: 'x', text: `Cache rule ${i}` }], { spaceId: '100' });
      eng.push(pageId);
    }
    await h.seedPage('12', [{ localId: 'c', text: 'Cache invoices' }], { spaceId: '200' });
    h.corpus.entries = [
      ...eng.map((p) => ({ id: `${p}:x`, pageId: p, spaceId: '100', decidedAt: 1, text: [], context: [] })),
      { id: '12:c', pageId: '12', spaceId: '200', decidedAt: 1, text: [], context: [] },
    ];
    // A scorer that ranks every ENG decision above the OPS one and returns at most `limit` hits.
    h.scorer.findForTopic = (entries, _t, limit) =>
      entries.slice(0, limit).map((e, i) => ({ id: e.id, pageId: e.pageId, decidedAt: 1, score: 0.9 - i / 100, sharedTerms: ['cach'], displayTerms: ['cach'] }));
    h.gate.setReadable(A, [...eng, '12']);
    const ops = await h.service.findDecisions(h.ctx(A, { surface: 'action' }), { topic: 'cache', spaceKey: 'OPS', limit: 5 });
    expect(ops.decisions.map((m) => m.decision.id)).toEqual(['12:c']);
    const all = await h.service.findDecisions(h.ctx(A, { surface: 'action' }), { topic: 'cache', limit: 5 });
    expect(all.decisions.map((m) => m.decision.id)).not.toContain('12:c');
  });
});
