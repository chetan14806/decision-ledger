// End to end with WP2's real matcher (no stub scorer): the demo scenarios 1 to 3 of design section b.
import { describe, expect, it } from 'vitest';
import { toCorpusEntry } from '../../../src/core/match';
import { createQueryService, matcherScorer } from '../../../src/services/query';
import { makeIssue } from '../../fakes/core';
import { makeHarness, ref } from '../../fakes/wp5/harness';

const A = 'viewer-a';

describe('QueryService with the real matcher', () => {
  it('Linked, Related (via parent) and Suggested for the sample data', async () => {
    const h = makeHarness();
    const day = 24 * 3600;
    const created = 1_765_000_000;
    h.jira.addIssue(makeIssue({ key: 'MC-1', summary: '[Sample] Multi-tenant reporting' }));
    h.jira.addIssue(makeIssue({ key: 'MC-2', summary: '[Sample] Add tenant_id filter to the reports query', parentKey: 'MC-1', created }));
    h.jira.addIssue(makeIssue({ key: 'MC-3', summary: '[Sample] Cache currency exchange rates for invoices', created }));

    // Page 11 is linked from MC-2 and mentions the epic MC-1 outside the decision.
    const arch = await h.seedPage('11', [
      { localId: 'rls', text: 'Use Postgres row-level security for tenant isolation; no tenant filters in application code.', decidedAt: created - 21 * day },
      { localId: 'other', text: 'Reports are generated nightly.', decidedAt: created - 20 * day },
    ], { refs: [ref({ issueKey: 'MC-1', pageId: '11', pageScope: 1 })] });
    // Page 12: meeting notes, no keys at all.
    const notes = await h.seedPage('12', [
      { localId: 'cache', text: 'Cache exchange rates from the rates provider for 24 hours; invoices read only cached rates.', decidedAt: created - 21 * day },
    ], { state: true });
    h.corpus.entries = [...arch, ...notes].map(toCorpusEntry);
    h.jira.links.set('MC-2', [{ url: 'https://example.atlassian.net/wiki/spaces/ENG/pages/11', pageId: '11', isConfluence: true }]);
    h.gate.setReadable(A, ['11', '12']);
    const svc = createQueryService({ ...h.deps(), scorer: matcherScorer });

    const a = await svc.decisionsForIssue(h.ctx(A), 'MC-2');
    expect(a.linked.map((m) => m.decision.id)).toEqual(['11:other', '11:rls']); // same reasons: newer first
    expect(a.linked[1]?.explanation).toBe('This work item links the page; Via parent MC-1: page mentions MC-1');
    expect(a.linked[1]?.newerThanIssue).toBe(false);
    expect(a.related).toEqual([]);

    const b = await svc.decisionsForIssue(h.ctx(A), 'MC-3');
    expect(b.linked).toEqual([]);
    expect(b.suggested.map((m) => m.decision.id)).toEqual(['12:cache']);
    expect(b.suggested[0]?.sharedTerms).toEqual(expect.arrayContaining(['cach', 'exchang']));
    expect(b.suggested[0]?.explanation).toMatch(/^Shares: .*(cache|exchange)/);
    expect(b.notices).toEqual([]);
  });

  it('findDecisions ranks by text and respects the gate', async () => {
    const h = makeHarness();
    const recs = [
      ...(await h.seedPage('11', [{ localId: 'a', text: 'Cache exchange rates for 24 hours' }])),
      ...(await h.seedPage('12', [{ localId: 'b', text: 'Cache exchange rates in Redis, secret finance plan' }])),
    ];
    h.corpus.entries = recs.map(toCorpusEntry);
    h.gate.setReadable(A, ['11']);
    const svc = createQueryService({ ...h.deps(), scorer: matcherScorer });
    const r = await svc.findDecisions(h.ctx(A, { surface: 'action' }), { topic: 'caching exchange rates', limit: 5 });
    expect(r.decisions.map((m) => m.decision.id)).toEqual(['11:a']);
    expect(JSON.stringify(r)).not.toContain('secret');
  });
});
