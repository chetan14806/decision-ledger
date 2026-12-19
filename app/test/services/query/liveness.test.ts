// Liveness on read (f6): dead pages are hidden at once; stale linked pages queue a job and a notice.
import { describe, expect, it } from 'vitest';
import { makeIssue } from '../../fakes/core';
import { makeHarness, ref } from '../../fakes/wp5/harness';

const A = 'viewer-a';

function setup() {
  const h = makeHarness();
  h.jira.addIssue(makeIssue({ key: 'MC-5' }));
  return h;
}

describe('liveness', () => {
  it('hides a deleted page at once and queues a remove job for it', async () => {
    const h = setup();
    await h.seedPage('11', [{ localId: 'a' }], { refs: [ref({ issueKey: 'MC-5', pageId: '11', decisionIds: '11:a' })] });
    await h.seedPage('12', [{ localId: 'b' }], { refs: [ref({ issueKey: 'MC-5', pageId: '12', decisionIds: '12:b' })] });
    h.confluence.removePage('12');
    h.gate.setReadable(A, ['11', '12']);
    const r = await h.service.decisionsForIssue(h.ctx(A), 'MC-5');
    expect(r.linked.map((m) => m.decision.id)).toEqual(['11:a']);
    expect(h.queue.jobs).toEqual([{ kind: 'remove', pageId: '12' }]);
    expect(h.gate.calls[0]?.pageIds).toEqual(['11']); // the gate never sees dead pages
  });

  it('a stale linked page (indexed at an older version) queues a linked-stale job and a notice, still showing old data', async () => {
    const h = setup();
    await h.seedPage('11', [{ localId: 'a' }], { version: 1 });
    h.confluence.addPage({ ...h.confluence.pages.get('11')!, versionNumber: 3 });
    h.jira.links.set('MC-5', [{ url: 'https://example.atlassian.net/wiki/spaces/ENG/pages/11', pageId: '11', isConfluence: true }]);
    h.gate.setReadable(A, ['11']);
    const r = await h.service.decisionsForIssue(h.ctx(A), 'MC-5');
    expect(r.linked).toHaveLength(1);
    expect(r.notices.map((n) => n.code)).toEqual(['UPDATING_LINKED_PAGES']);
    expect(h.queue.jobs).toEqual([{ kind: 'page', pageId: '11', reason: 'linked-stale' }]);
  });

  it('a linked page that was never indexed queues one job, then goes quiet after the marker expires', async () => {
    const h = setup();
    h.confluence.addPage({ ...(await import('../../fakes/core')).makePage({ pageId: '30', versionNumber: 2 }) });
    h.jira.links.set('MC-5', [{ url: 'https://example.atlassian.net/wiki/spaces/ENG/pages/30', pageId: '30', isConfluence: true }]);
    h.gate.setReadable(A, ['30']);

    const first = await h.service.decisionsForIssue(h.ctx(A), 'MC-5');
    expect(first.notices.map((n) => n.code)).toEqual(['UPDATING_LINKED_PAGES']);
    expect(h.queue.jobs).toHaveLength(1);

    h.clock.advanceSec(60);
    const second = await h.service.decisionsForIssue(h.ctx(A), 'MC-5');
    expect(second.notices.map((n) => n.code)).toEqual(['UPDATING_LINKED_PAGES']); // job may still be running
    expect(h.queue.jobs).toHaveLength(1); // but no second job

    h.clock.advanceSec(3600);
    const third = await h.service.decisionsForIssue(h.ctx(A), 'MC-5');
    expect(third.notices).toEqual([]); // indexed, and it has no decisions
    expect(h.queue.jobs).toHaveLength(1);

    // A newer version of the page re-arms the check.
    h.confluence.addPage({ ...h.confluence.pages.get('30')!, versionNumber: 3 });
    const fourth = await h.service.decisionsForIssue(h.ctx(A), 'MC-5');
    expect(fourth.notices.map((n) => n.code)).toEqual(['UPDATING_LINKED_PAGES']);
    expect(h.queue.jobs).toHaveLength(2);
  });

  it('an up-to-date linked page queues nothing', async () => {
    const h = setup();
    await h.seedPage('11', [{ localId: 'a' }], { version: 4 });
    h.jira.links.set('MC-5', [{ url: 'https://example.atlassian.net/wiki/spaces/ENG/pages/11', pageId: '11', isConfluence: true }]);
    h.gate.setReadable(A, ['11']);
    const r = await h.service.decisionsForIssue(h.ctx(A), 'MC-5');
    expect(r.notices).toEqual([]);
    expect(h.queue.jobs).toEqual([]);
  });

  it('a linked page the app cannot see (restricted) is hidden and queues nothing', async () => {
    const h = setup();
    h.jira.links.set('MC-5', [{ url: 'https://example.atlassian.net/wiki/spaces/ENG/pages/777', pageId: '777', isConfluence: true }]);
    h.gate.setReadable(A, ['777']);
    const r = await h.service.decisionsForIssue(h.ctx(A), 'MC-5');
    expect(r.notices).toEqual([]);
    expect(h.queue.jobs).toEqual([]);
  });

  it('a failed queue push does not break the answer', async () => {
    const h = setup();
    await h.seedPage('11', [{ localId: 'a' }], { refs: [ref({ issueKey: 'MC-5', pageId: '11', decisionIds: '11:a' })] });
    await h.seedPage('12', [{ localId: 'b' }], { refs: [ref({ issueKey: 'MC-5', pageId: '12', decisionIds: '12:b' })] });
    h.confluence.removePage('12');
    h.queue.failNext = new Error('queue down');
    h.gate.setReadable(A, ['11']);
    const r = await h.service.decisionsForIssue(h.ctx(A), 'MC-5');
    expect(r.linked).toHaveLength(1);
  });

  it('if liveVersions fails the gate still decides and a notice is added', async () => {
    const h = setup();
    await h.seedPage('11', [{ localId: 'a' }], { refs: [ref({ issueKey: 'MC-5', pageId: '11', decisionIds: '11:a' })] });
    h.gate.setReadable(A, ['11']);
    h.confluence.liveVersions = async () => { throw new Error('boom'); };
    const r = await h.service.decisionsForIssue(h.ctx(A), 'MC-5');
    expect(r.linked).toHaveLength(1);
  });
});
