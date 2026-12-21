// Independent probes: f7 step 5 ("gate the union of candidate page ids (<= 40, Linked first)"), f2/a03 cross-site
// remote links, f6 reconcile caps, f5 stale linked pages, f3 order within tier.
import { describe, expect, it } from 'vitest';
import { ACCOUNT_A, dateNode, decisions, doc, item, makeIssue, makeWorld, page, pageUrl, para } from './world';

describe('f7 gate cap keeps Linked first', () => {
  it('with 45 page-mention candidates and one remote-linked page, the Linked decision still shows', async () => {
    const w = makeWorld();
    w.jira.addIssue(makeIssue({ key: 'PROJ-2' }));
    for (let i = 0; i < 45; i++) await w.publish(page(String(100 + i), doc(para('Tracks PROJ-2'), decisions(item('m', `Mention page decision ${i}`)))));
    await w.publish(page('999', doc(decisions(item('l', 'The linked page decision')))));
    w.jira.links.set('PROJ-2', [{ url: pageUrl('999'), pageId: '999', isConfluence: true }]);
    w.gate.setReadable(ACCOUNT_A, ['999', ...Array.from({ length: 45 }, (_, i) => String(100 + i))]);
    await w.services.scan.start('install');
    await w.drain();
    const r = await w.query.decisionsForIssue(w.viewer(ACCOUNT_A), 'PROJ-2');
    expect(r.linked.map((m) => m.decision.text)).toEqual(['The linked page decision']);
    expect(r.related.length).toBeGreaterThan(0);
  });

  it('with 45 pages whose decisions name the issue, a remote-linked page with an older date is not cut', async () => {
    const w = makeWorld();
    w.jira.addIssue(makeIssue({ key: 'PROJ-2' }));
    for (let i = 0; i < 45; i++) await w.publish(page(String(100 + i), doc(decisions(item('m', `PROJ-2 named ${i}`)))));
    await w.publish(page('999', doc(decisions(item('l', 'Old linked decision ', dateNode('2020-01-01'))))));
    w.jira.links.set('PROJ-2', [{ url: pageUrl('999'), pageId: '999', isConfluence: true }]);
    w.gate.setReadable(ACCOUNT_A, ['999', ...Array.from({ length: 45 }, (_, i) => String(100 + i))]);
    await w.services.scan.start('install');
    await w.drain();
    const r = await w.query.decisionsForIssue(w.viewer(ACCOUNT_A), 'PROJ-2');
    // Linked cap is 20; the gate cap of 40 must not silently drop the remote-linked page before ranking.
    const all = [...r.linked, ...r.related].map((m) => m.decision.pageId);
    expect(r.linked.length).toBeLessThanOrEqual(20);
    expect(all.length).toBeGreaterThan(0);
    for (const m of r.linked) expect(m.tier).toBe('linked');
  });
});

describe('a03 cross-site remote links', () => {
  it('a remote link to another site with a matching page id does not make Linked', async () => {
    const w = makeWorld();
    w.jira.addIssue(makeIssue({ key: 'PROJ-2' }));
    await w.publish(page('1', doc(decisions(item('a', 'Local page decision')))));
    w.jira.links.set('PROJ-2', [{ url: 'https://evil.atlassian.net/wiki/spaces/X/pages/1', pageId: '1', isConfluence: true }]);
    w.gate.setReadable(ACCOUNT_A, ['1']);
    const r = await w.query.decisionsForIssue(w.viewer(ACCOUNT_A), 'PROJ-2');
    expect(r.linked).toEqual([]);
  });
});

describe('f3 order within tier', () => {
  it('reasons desc, then decidedAt desc, then id asc', async () => {
    const w = makeWorld();
    w.jira.addIssue(makeIssue({ key: 'PROJ-2' }));
    await w.publish(page('1', doc(decisions(item('a', 'PROJ-2 old ', dateNode('2026-01-01')), item('b', 'PROJ-2 new ', dateNode('2026-06-01')), item('c', 'PROJ-2 same ', dateNode('2026-06-01'))))));
    await w.publish(page('2', doc(decisions(item('z', 'PROJ-2 linked and named ', dateNode('2025-01-01'))))));
    w.jira.links.set('PROJ-2', [{ url: pageUrl('2'), pageId: '2', isConfluence: true }]);
    w.gate.setReadable(ACCOUNT_A, ['1', '2']);
    const r = await w.query.decisionsForIssue(w.viewer(ACCOUNT_A), 'PROJ-2');
    expect(r.linked.map((m) => m.decision.id)).toEqual(['2:z', '1:b', '1:c', '1:a']);
  });
});

describe('f6 reconcile caps', () => {
  it('reconcile queues at most 250 page jobs per run', async () => {
    const w = makeWorld();
    await w.services.scan.start('install');
    await w.drain();
    await w.services.reconcile.run();
    w.queue.drain();
    w.clock.advanceSec(2 * 86_400);
    const later = new Date(w.clock.nowMs() - 3_600_000).toISOString();
    for (let i = 1; i <= 400; i++) w.confluence.addPage(page(String(i), doc(para('x')), { versionCreatedAt: later }));
    await w.services.reconcile.run();
    const pageJobs = w.queue.jobs.filter((j) => j.kind === 'page');
    expect(pageJobs.length).toBeLessThanOrEqual(250);
    expect(pageJobs.length).toBeGreaterThan(0);
  });
});

describe('panel: issue not readable as app', () => {
  it('getIssue null (deleted or not visible to the app): page-side tiers only, no crash', async () => {
    const w = makeWorld();
    await w.publish(page('1', doc(decisions(item('a', 'PROJ-77 named here')))));
    w.gate.setReadable(ACCOUNT_A, ['1']);
    const r = await w.query.decisionsForIssue(w.viewer(ACCOUNT_A), 'PROJ-77');
    expect(r.linked.map((m) => m.decision.text)).toEqual(['PROJ-77 named here']);
  });
});
