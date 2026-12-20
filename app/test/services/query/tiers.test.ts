// Tier paths of QueryService.decisionsForIssue: Linked, Related (page mention, via parent), Suggested.
import { describe, expect, it } from 'vitest';
import { AppError } from '../../../src/contracts/errors';
import { makeIssue } from '../../fakes/core';
import { makeHarness, ref } from '../../fakes/wp5/harness';

const A = 'viewer-a';

function setup() {
  const h = makeHarness();
  h.jira.addIssue(makeIssue({ key: 'MC-5', created: 1_765_000_000, parentKey: 'MC-1' }));
  h.jira.addIssue(makeIssue({ key: 'MC-1' }));
  return h;
}

describe('Linked tier', () => {
  it('lists a decision that names the issue (DECISION_NAMES_ISSUE)', async () => {
    const h = setup();
    await h.seedPage('11', [{ localId: 'd1' }, { localId: 'd2' }], {
      refs: [ref({ issueKey: 'MC-5', pageId: '11', decisionIds: '11:d1' })],
    });
    h.gate.setReadable(A, ['11']);
    const r = await h.service.decisionsForIssue(h.ctx(A), 'MC-5');
    expect(r.issueKey).toBe('MC-5');
    expect(r.linked.map((m) => m.decision.id)).toEqual(['11:d1']);
    expect(r.linked[0]?.reasons).toEqual([{ code: 'DECISION_NAMES_ISSUE', issueKey: 'MC-5' }]);
    expect(r.linked[0]?.tier).toBe('linked');
    expect(r.linked[0]?.explanation).toBe('Decision names MC-5');
    expect(r.related).toEqual([]);
    expect(r.notices).toEqual([]);
  });

  it('a ref row only finds the page: the record\'s own keys decide the tier', async () => {
    const h = setup();
    // The ref says d1 names MC-5, but the stored record no longer does (a stale ref): not Linked.
    await h.seedPage('11', [{ localId: 'd1', issueKeys: 'ZZ-9' }]);
    await h.store.refs.replaceForPage('11', [ref({ issueKey: 'MC-5', pageId: '11', decisionIds: '11:d1' })]);
    h.gate.setReadable(A, ['11']);
    const r = await h.service.decisionsForIssue(h.ctx(A), 'MC-5');
    expect([...r.linked, ...r.related]).toEqual([]);
  });

  it('lists every decision on a page the issue links to (ISSUE_LINKS_PAGE)', async () => {
    const h = setup();
    await h.seedPage('12', [{ localId: 'a', decidedAt: 1_760_000_100 }, { localId: 'b', decidedAt: 1_760_000_200 }]);
    h.jira.links.set('MC-5', [{ url: 'https://example.atlassian.net/wiki/spaces/ENG/pages/12', pageId: '12', isConfluence: true }]);
    h.gate.setReadable(A, ['12']);
    const r = await h.service.decisionsForIssue(h.ctx(A), 'MC-5');
    expect(r.linked.map((m) => m.decision.id)).toEqual(['12:b', '12:a']); // same reasons: newer first
    expect(r.linked[0]?.reasons).toEqual([{ code: 'ISSUE_LINKS_PAGE', issueKey: 'MC-5' }]);
    expect(r.linked[0]?.explanation).toBe('This work item links the page');
  });

  it('keeps all reasons, and orders by number of reasons, then date, then id', async () => {
    const h = setup();
    await h.seedPage('13', [{ localId: 'x', decidedAt: 1_700_000_000 }, { localId: 'y', decidedAt: 1_760_000_000 }], {
      refs: [ref({ issueKey: 'MC-5', pageId: '13', decisionIds: '13:x', pageScope: 1 })],
    });
    h.jira.links.set('MC-5', [{ url: 'https://example.atlassian.net/wiki/spaces/ENG/pages/13', pageId: '13', isConfluence: true }]);
    h.gate.setReadable(A, ['13']);
    const r = await h.service.decisionsForIssue(h.ctx(A), 'MC-5');
    expect(r.linked.map((m) => m.decision.id)).toEqual(['13:x', '13:y']); // x has 3 reasons, y has 2
    expect(r.linked[0]?.reasons.map((x) => x.code)).toEqual(['DECISION_NAMES_ISSUE', 'ISSUE_LINKS_PAGE', 'PAGE_MENTIONS_ISSUE']);
    expect(r.related).toEqual([]); // best tier only
  });

  it('ignores remote links that are not Confluence pages', async () => {
    const h = setup();
    await h.seedPage('12', [{ localId: 'a' }]);
    h.jira.links.set('MC-5', [{ url: 'https://other.example/x', isConfluence: false }, { url: 'u', isConfluence: true }]);
    h.gate.setReadable(A, ['12']);
    const r = await h.service.decisionsForIssue(h.ctx(A), 'MC-5');
    expect(r.linked).toEqual([]);
  });
});

describe('Related tier', () => {
  it('shows other decisions on a page that mentions the issue (PAGE_MENTIONS_ISSUE)', async () => {
    const h = setup();
    await h.seedPage('21', [{ localId: 'a' }], { refs: [ref({ issueKey: 'MC-5', pageId: '21', pageScope: 1 })] });
    h.gate.setReadable(A, ['21']);
    const r = await h.service.decisionsForIssue(h.ctx(A), 'MC-5');
    expect(r.linked).toEqual([]);
    expect(r.related.map((m) => m.tier)).toEqual(['related']);
    expect(r.related[0]?.reasons).toEqual([{ code: 'PAGE_MENTIONS_ISSUE', issueKey: 'MC-5' }]);
    expect(r.related[0]?.explanation).toBe('On a related page: page mentions MC-5');
  });

  it('shows decisions of the parent via VIA_PARENT with the inner reason', async () => {
    const h = setup();
    await h.seedPage('22', [{ localId: 'a' }], { refs: [ref({ issueKey: 'MC-1', pageId: '22', decisionIds: '22:a' })] });
    await h.seedPage('23', [{ localId: 'b' }], { refs: [ref({ issueKey: 'MC-1', pageId: '23', pageScope: 1 })] });
    await h.seedPage('24', [{ localId: 'c' }]);
    h.jira.links.set('MC-1', [{ url: 'https://example.atlassian.net/wiki/spaces/ENG/pages/24', pageId: '24', isConfluence: true }]);
    h.gate.setReadable(A, ['22', '23', '24']);
    const r = await h.service.decisionsForIssue(h.ctx(A), 'MC-5');
    expect(r.linked).toEqual([]); // via parent is never Linked
    const byId = new Map(r.related.map((m) => [m.decision.id, m]));
    expect(byId.get('22:a')?.reasons).toEqual([{ code: 'VIA_PARENT', issueKey: 'MC-1', inner: 'DECISION_NAMES_ISSUE' }]);
    expect(byId.get('23:b')?.reasons).toEqual([{ code: 'VIA_PARENT', issueKey: 'MC-1', inner: 'PAGE_MENTIONS_ISSUE' }]);
    expect(byId.get('24:c')?.reasons).toEqual([{ code: 'VIA_PARENT', issueKey: 'MC-1', inner: 'ISSUE_LINKS_PAGE' }]);
    expect(byId.get('23:b')?.explanation).toBe('Via parent MC-1: page mentions MC-1');
  });

  it('caps Related at 5 and says so without counting hidden decisions', async () => {
    const h = setup();
    const ds = Array.from({ length: 8 }, (_, i) => ({ localId: `d${i}`, decidedAt: 1_760_000_000 + i }));
    await h.seedPage('25', ds, { refs: [ref({ issueKey: 'MC-5', pageId: '25', pageScope: 1 })] });
    h.gate.setReadable(A, ['25']);
    const r = await h.service.decisionsForIssue(h.ctx(A), 'MC-5');
    expect(r.related).toHaveLength(5);
    expect(r.related[0]?.decision.id).toBe('25:d7');
    expect(r.notices.map((n) => n.code)).toEqual(['CAPPED']);
    expect(r.notices[0]?.message).not.toMatch(/\b8\b|\b3\b/);
  });

  it('caps Linked at 20', async () => {
    const h = setup();
    const ds = Array.from({ length: 25 }, (_, i) => ({ localId: `d${i}`, decidedAt: 1_760_000_000 + i }));
    await h.seedPage('26', ds);
    h.jira.links.set('MC-5', [{ url: 'https://example.atlassian.net/wiki/spaces/ENG/pages/26', pageId: '26', isConfluence: true }]);
    h.gate.setReadable(A, ['26']);
    const r = await h.service.decisionsForIssue(h.ctx(A), 'MC-5');
    expect(r.linked).toHaveLength(20);
    expect(r.notices.map((n) => n.code)).toEqual(['CAPPED']);
  });
});

describe('Suggested tier', () => {
  it('lists scorer hits with score, shared terms and an explanation', async () => {
    const h = setup();
    await h.seedPage('31', [{ localId: 'a' }, { localId: 'b' }]);
    h.corpus.entries = [{ id: '31:a', pageId: '31', decidedAt: 1, text: [], context: [] }];
    h.scorer.issueHits = [{ id: '31:a', score: 0.4321, sharedTerms: ['cach', 'rate'] }];
    h.gate.setReadable(A, ['31']);
    const r = await h.service.decisionsForIssue(h.ctx(A), 'MC-5');
    expect(r.suggested).toHaveLength(1);
    const m = r.suggested[0]!;
    expect(m.tier).toBe('suggested');
    expect(m.reasons).toEqual([]);
    expect(m.score).toBe(0.4321);
    expect(m.sharedTerms).toEqual(['cach', 'rate']);
    expect(m.explanation).toBe('Shares: cach, rate (score 0.43)');
  });

  it('puts a decision in its best tier only (no duplicate in Suggested)', async () => {
    const h = setup();
    await h.seedPage('32', [{ localId: 'a' }], { refs: [ref({ issueKey: 'MC-5', pageId: '32', decisionIds: '32:a' })] });
    h.corpus.entries = [{ id: '32:a', pageId: '32', decidedAt: 1, text: [], context: [] }];
    h.scorer.issueHits = [{ id: '32:a', score: 0.9, sharedTerms: ['x', 'y'] }];
    h.gate.setReadable(A, ['32']);
    const r = await h.service.decisionsForIssue(h.ctx(A), 'MC-5');
    expect(r.linked).toHaveLength(1);
    expect(r.suggested).toEqual([]);
  });

  it('shows the top 3 by score, then date, then id, and keeps Linked when the corpus is down', async () => {
    const h = setup();
    await h.seedPage('33', ['a', 'b', 'c', 'd', 'e'].map((l) => ({ localId: l })));
    h.corpus.entries = ['a', 'b', 'c', 'd', 'e'].map((l) => ({ id: `33:${l}`, pageId: '33', decidedAt: 1, text: [], context: [] }));
    h.scorer.issueHits = [
      { id: '33:e', score: 0.2, sharedTerms: ['p', 'q'] },
      { id: '33:b', score: 0.5, sharedTerms: ['p', 'q'] },
      { id: '33:a', score: 0.5, sharedTerms: ['p', 'q'] },
      { id: '33:d', score: 0.3, sharedTerms: ['p', 'q'] },
      { id: '33:c', score: 0.4, sharedTerms: ['p', 'q'] },
    ];
    h.gate.setReadable(A, ['33']);
    const r = await h.service.decisionsForIssue(h.ctx(A), 'MC-5');
    expect(r.suggested.map((m) => m.decision.id)).toEqual(['33:a', '33:b', '33:c']);

    h.corpus.fail = new Error('kv down');
    const r2 = await h.service.decisionsForIssue(h.ctx(A), 'MC-5');
    expect(r2.suggested).toEqual([]);
  });

  it('survives a scorer that throws', async () => {
    const h = setup();
    await h.seedPage('34', [{ localId: 'a' }], { refs: [ref({ issueKey: 'MC-5', pageId: '34', decisionIds: '34:a' })] });
    h.scorer.suggestForIssue = () => { throw new Error('boom'); };
    h.corpus.entries = [{ id: '34:a', pageId: '34', decidedAt: 1, text: [], context: [] }];
    h.gate.setReadable(A, ['34']);
    const r = await h.service.decisionsForIssue(h.ctx(A), 'MC-5');
    expect(r.linked).toHaveLength(1);
  });
});

describe('newerThanIssue (f4)', () => {
  it('compares an exact inline date with the issue creation date', async () => {
    const h = setup(); // issue created 1_765_000_000
    await h.seedPage('41', [
      { localId: 'older', decidedAt: 1_764_000_000, dateSource: 'inline-date' },
      { localId: 'newer', decidedAt: 1_766_000_000, dateSource: 'inline-date' },
      { localId: 'pg-old', decidedAt: 1_764_000_000, dateSource: 'page' },
      { localId: 'pg-new', decidedAt: 1_766_000_000, dateSource: 'page' },
    ]);
    h.jira.links.set('MC-5', [{ url: 'https://example.atlassian.net/wiki/spaces/ENG/pages/41', pageId: '41', isConfluence: true }]);
    h.gate.setReadable(A, ['41']);
    const r = await h.service.decisionsForIssue(h.ctx(A), 'MC-5');
    const flag = (id: string) => r.linked.find((m) => m.decision.id === `41:${id}`)?.newerThanIssue;
    expect(flag('older')).toBe(false);
    expect(flag('newer')).toBe(true);
    expect(flag('pg-old')).toBe(false);
    expect(flag('pg-new')).toBe('maybe');
  });
});

describe('Jira data missing', () => {
  it('Jira not connected: page-side tiers still work, with a notice and no maybe-flags', async () => {
    const h = setup();
    h.jira.connected = false;
    await h.seedPage('51', [{ localId: 'a' }], { refs: [ref({ issueKey: 'MC-5', pageId: '51', decisionIds: '51:a' })] });
    h.gate.setReadable(A, ['51']);
    const r = await h.service.decisionsForIssue(h.ctx(A), 'MC-5');
    expect(r.linked).toHaveLength(1);
    expect(r.linked[0]?.newerThanIssue).toBe(false);
    expect(r.suggested).toEqual([]);
    expect(r.notices.map((n) => n.code)).toEqual(['JIRA_NOT_CONNECTED']);
  });

  it('an unknown connection state (probe failed or timed out) is not "Jira is not connected": Jira data is still used', async () => {
    const link = [{ url: 'https://example.atlassian.net/wiki/spaces/ENG/pages/53', pageId: '53', isConfluence: true }];
    for (const failure of [
      new AppError('UPSTREAM_TIMEOUT', 'jira.probe timed out', true),
      new AppError('UPSTREAM_ERROR', 'jira.probe failed (503)', true),
      new AppError('RATE_LIMITED', 'jira.probe was rate limited', true),
      new Error('socket hang up'),
    ]) {
      const h = setup();
      await h.seedPage('53', [{ localId: 'a', decidedAt: 1_764_000_000 }]);
      h.jira.links.set('MC-5', link);
      h.gate.setReadable(A, ['53']);
      h.jira.isConnected = async () => { throw failure; };
      const r = await h.service.decisionsForIssue(h.ctx(A), 'MC-5');
      expect(r.linked.map((m) => m.decision.id)).toEqual(['53:a']); // found through the remote link, so Jira was used
      expect(r.notices.map((n) => n.code)).not.toContain('JIRA_NOT_CONNECTED');
      expect(r.notices.map((n) => n.message).join(' ')).not.toMatch(/not connected/i);
    }
  });

  it('a hanging probe is cut off at the call timeout and still counts as unknown, not "not connected"', async () => {
    const h = makeHarness({ callTimeoutMs: 20 });
    h.jira.addIssue(makeIssue({ key: 'MC-5' }));
    await h.seedPage('54', [{ localId: 'a' }]);
    h.jira.links.set('MC-5', [{ url: 'https://example.atlassian.net/wiki/spaces/ENG/pages/54', pageId: '54', isConfluence: true }]);
    h.gate.setReadable(A, ['54']);
    h.jira.isConnected = () => new Promise<boolean>(() => {});
    const r = await h.service.decisionsForIssue(h.ctx(A), 'MC-5');
    expect(r.linked.map((m) => m.decision.id)).toEqual(['54:a']);
    expect(r.notices.map((n) => n.code)).not.toContain('JIRA_NOT_CONNECTED');
    expect(r.notices.map((n) => n.code)).toContain('PARTIAL_TIMEOUT'); // the existing, non-alarming notice
  });

  it('a definite "not connected" (the platform says so) still shows the notice', async () => {
    const h = setup();
    h.jira.connected = false;
    h.gate.setReadable(A, []);
    const r = await h.service.decisionsForIssue(h.ctx(A), 'MC-5');
    expect(r.notices.map((n) => n.code)).toEqual(['JIRA_NOT_CONNECTED']);
  });

  it('Jira erroring: degrades to page-side tiers with a notice', async () => {
    const h = setup();
    await h.seedPage('52', [{ localId: 'a' }], { refs: [ref({ issueKey: 'MC-5', pageId: '52', decisionIds: '52:a' })] });
    h.gate.setReadable(A, ['52']);
    h.jira.getIssue = async () => { throw new Error('500 upstream body with secret'); };
    const r = await h.service.decisionsForIssue(h.ctx(A), 'MC-5');
    expect(r.linked).toHaveLength(1);
    expect(r.notices.map((n) => n.code)).toEqual(['PARTIAL_TIMEOUT']);
    expect(JSON.stringify(r)).not.toContain('secret');
  });

  it('shows INDEXING_IN_PROGRESS while a scan is running, but not for an abandoned scan', async () => {
    const h = setup();
    await h.store.kv.set('scan:state', { state: 'running', heartbeatAt: h.clock.nowMs() - 1000 });
    expect((await h.service.decisionsForIssue(h.ctx(A), 'MC-5')).notices.map((n) => n.code)).toEqual(['INDEXING_IN_PROGRESS']);
    await h.store.kv.set('scan:state', { state: 'running', heartbeatAt: h.clock.nowMs() - 3_600_000 });
    expect((await h.service.decisionsForIssue(h.ctx(A), 'MC-5')).notices).toEqual([]);
  });

  it('a store failure is an error, not an empty answer', async () => {
    const h = setup();
    h.store.refs.byIssue = async () => { throw new Error('kvs down'); };
    await expect(h.service.decisionsForIssue(h.ctx(A), 'MC-5')).rejects.toMatchObject({ code: 'UPSTREAM_ERROR' });
  });
});

describe('conflictCandidates', () => {
  it('returns the issue summary, a trimmed excerpt and candidates of all tiers', async () => {
    const h = setup();
    h.jira.addIssue(makeIssue({ key: 'MC-5', summary: 'Add tenant filter', descriptionText: 'x '.repeat(600), created: 1_765_000_000 }));
    await h.seedPage('61', [{ localId: 'a' }], { refs: [ref({ issueKey: 'MC-5', pageId: '61', decisionIds: '61:a' })] });
    await h.seedPage('62', [{ localId: 'b' }]);
    h.corpus.entries = [{ id: '62:b', pageId: '62', decidedAt: 1, text: [], context: [] }];
    h.scorer.issueHits = [{ id: '62:b', score: 0.3, sharedTerms: ['t', 'u'] }];
    h.gate.setReadable(A, ['61', '62']);
    const c = await h.service.conflictCandidates(h.ctx(A), 'MC-5');
    expect(c.issue?.summary).toBe('Add tenant filter');
    expect(c.issue?.descriptionExcerpt.length).toBeLessThanOrEqual(600);
    expect(c.candidates.map((m) => m.tier)).toEqual(['linked', 'suggested']);
  });

  it('on the action surface an issue the viewer cannot see yields no Jira data', async () => {
    const h = setup();
    await h.seedPage('63', [{ localId: 'a' }], { refs: [ref({ issueKey: 'MC-5', pageId: '63', decisionIds: '63:a' })] });
    h.gate.setReadable(A, ['63']);
    h.jira.links.set('MC-5', [{ url: 'https://example.atlassian.net/wiki/spaces/ENG/pages/63', pageId: '63', isConfluence: true }]);
    const c = await h.service.conflictCandidates(h.ctx(A, { surface: 'action' }), 'MC-5');
    expect(c.issue).toBeNull();
    expect(c.candidates).toHaveLength(1); // the page-side ref still works

    h.gate.setViewableIssues(A, ['MC-5']);
    const c2 = await h.service.conflictCandidates(h.ctx(A, { surface: 'action' }), 'MC-5');
    expect(c2.issue?.key).toBe('MC-5');
  });
});

describe('cross-site remote links', () => {
  const link = (url: string, pageId = '12') => [{ url, pageId, isConfluence: true }];

  it('a link on the same host as the page counts as Linked', async () => {
    const h = setup();
    await h.seedPage('12', [{ localId: 'a' }]);
    h.jira.links.set('MC-5', link('https://EXAMPLE.atlassian.net/wiki/spaces/ENG/pages/12'));
    h.gate.setReadable(A, ['12']);
    const r = await h.service.decisionsForIssue(h.ctx(A), 'MC-5');
    expect(r.linked.map((m) => m.decision.id)).toEqual(['12:a']);
  });

  it('a link to another site with the same page id is not Linked and queues nothing', async () => {
    const h = setup();
    await h.seedPage('12', [{ localId: 'a' }], { version: 1 });
    h.confluence.addPage({ ...h.confluence.pages.get('12')!, versionNumber: 5 }); // would be "stale" if trusted
    h.jira.links.set('MC-5', link('https://other.atlassian.net/wiki/spaces/ENG/pages/12'));
    h.gate.setReadable(A, ['12']);
    const r = await h.service.decisionsForIssue(h.ctx(A), 'MC-5');
    expect([...r.linked, ...r.related, ...r.suggested]).toEqual([]);
    expect(r.notices).toEqual([]);
    expect(h.queue.jobs).toEqual([]);
    expect(h.gate.calls).toEqual([]); // the page was never even a candidate
  });

  it('relative and unparsable link URLs are not trusted', async () => {
    const h = setup();
    await h.seedPage('12', [{ localId: 'a' }]);
    h.gate.setReadable(A, ['12']);
    for (const url of ['/wiki/spaces/ENG/pages/12', 'not a url', 'javascript:alert(1)', '']) {
      h.jira.links.set('MC-5', link(url));
      const r = await h.service.decisionsForIssue(h.ctx(A), 'MC-5');
      expect(r.linked, url).toEqual([]);
    }
    expect(h.queue.jobs).toEqual([]);
  });

  it('a foreign link also does not make the parent path Related', async () => {
    const h = setup();
    await h.seedPage('12', [{ localId: 'a' }]);
    h.jira.links.set('MC-1', link('https://other.atlassian.net/wiki/spaces/ENG/pages/12'));
    h.gate.setReadable(A, ['12']);
    const r = await h.service.decisionsForIssue(h.ctx(A), 'MC-5');
    expect([...r.linked, ...r.related]).toEqual([]);
  });

  it('a linked page with no stored decisions is checked against the host Confluence reports', async () => {
    const h = setup();
    h.confluence.addPage((await import('../../fakes/core')).makePage({ pageId: '30', versionNumber: 2 }));
    h.gate.setReadable(A, ['30']);
    h.jira.links.set('MC-5', link('https://other.atlassian.net/wiki/spaces/ENG/pages/30', '30'));
    expect((await h.service.decisionsForIssue(h.ctx(A), 'MC-5')).notices).toEqual([]);
    expect(h.queue.jobs).toEqual([]);
    h.jira.links.set('MC-5', link('https://example.atlassian.net/wiki/spaces/ENG/pages/30', '30'));
    const r = await h.service.decisionsForIssue(h.ctx(A), 'MC-5');
    expect(r.notices.map((n) => n.code)).toEqual(['UPDATING_LINKED_PAGES']);
    expect(h.queue.jobs).toHaveLength(1);
  });
});
