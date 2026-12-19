// Deadlines and partial results (design h, g): a slow dependency costs its own timeout, not the answer.
import { describe, expect, it } from 'vitest';
import { makeIssue } from '../../fakes/core';
import { makeHarness, ref } from '../../fakes/wp5/harness';

const A = 'viewer-a';
const never = <T>() => new Promise<T>(() => {});

async function setup(callTimeoutMs = 40) {
  const h = makeHarness({ callTimeoutMs });
  h.jira.addIssue(makeIssue({ key: 'MC-5' }));
  await h.seedPage('11', [{ localId: 'a' }], { refs: [ref({ issueKey: 'MC-5', pageId: '11', decisionIds: '11:a' })] });
  h.gate.setReadable(A, ['11']);
  return h;
}

describe('deadline', () => {
  it('Jira hangs: page-side tiers come back with PARTIAL_TIMEOUT', async () => {
    const h = await setup();
    h.jira.getIssue = () => never();
    h.jira.remoteLinks = () => never();
    const r = await h.service.decisionsForIssue(h.ctx(A), 'MC-5');
    expect(r.linked.map((m) => m.decision.id)).toEqual(['11:a']);
    expect(r.notices.map((n) => n.code)).toEqual(['PARTIAL_TIMEOUT']);
  });

  it('the gate hangs: nothing gated is shown, PERMISSION_UNVERIFIED and PARTIAL_TIMEOUT', async () => {
    const h = await setup();
    h.gate.readablePages = () => never();
    const r = await h.service.decisionsForIssue(h.ctx(A), 'MC-5');
    expect([...r.linked, ...r.related, ...r.suggested]).toEqual([]);
    expect(r.notices.map((n) => n.code)).toEqual(['PERMISSION_UNVERIFIED', 'PARTIAL_TIMEOUT']);
  });

  it('the corpus hangs: Linked still shows, Suggested is empty', async () => {
    const h = await setup();
    h.corpus.get = () => never();
    const r = await h.service.decisionsForIssue(h.ctx(A), 'MC-5');
    expect(r.linked).toHaveLength(1);
    expect(r.notices.map((n) => n.code)).toEqual(['PARTIAL_TIMEOUT']);
  });

  it('the deadline is already past: no calls, an empty partial result', async () => {
    const h = await setup(8000);
    const r = await h.service.decisionsForIssue({ ...h.ctx(A), deadlineAt: h.clock.nowMs() - 1 }, 'MC-5');
    expect([...r.linked, ...r.related, ...r.suggested]).toEqual([]);
    expect(r.notices.map((n) => n.code)).toContain('PARTIAL_TIMEOUT');
    expect(h.gate.calls).toEqual([]);
  });

  it('the overall deadline caps a slow call even when the per-call cap is larger', async () => {
    const h = await setup(8000);
    h.jira.remoteLinks = () => never();
    h.jira.getIssue = () => never();
    const started = Date.now();
    const r = await h.service.decisionsForIssue(h.ctx(A, { deadlineMs: 60 }), 'MC-5');
    expect(Date.now() - started).toBeLessThan(2000);
    expect(r.notices.map((n) => n.code)).toContain('PARTIAL_TIMEOUT');
  });

  it('rate limiting from Jira shows RATE_LIMITED and keeps page-side results', async () => {
    const h = await setup();
    const { AppError } = await import('../../../src/contracts/errors');
    h.jira.getIssue = async () => { throw new AppError('RATE_LIMITED', 'slow down', true, 5); };
    const r = await h.service.decisionsForIssue(h.ctx(A), 'MC-5');
    expect(r.linked).toHaveLength(1);
    expect(r.notices.map((n) => n.code)).toContain('RATE_LIMITED');
  });
});
