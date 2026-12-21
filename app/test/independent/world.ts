// Independent tester helpers: a whole fake installation wired from the project's WP0 fakes.
// Written from the design (docs/01-design.md) and public signatures only.
import { FakeClock, FakeConfluence, FakeJira, FakePermissionGate, FakeQueue, FakeStore, makeIssue, makePage } from '../fakes/core';
import { LIMITS } from '../../src/config/limits';
import { extractPage } from '../../src/core/adf';
import { createIndexingServices } from '../../src/services/reconcile';
import { createQueryService } from '../../src/services/query';
import { createRegisterService } from '../../src/services/register';
import { Corpus } from '../../src/services/corpus';
import type { IndexJob } from '../../src/contracts/ports';
import type { PageWithBody } from '../../src/contracts/types';

export { makeIssue, makePage };

// ---------- ADF builders ----------
export const text = (t: string, marks?: unknown[]) => (marks ? { type: 'text', text: t, marks } : { type: 'text', text: t });
export const para = (...content: unknown[]) => ({ type: 'paragraph', content: content.map((c) => (typeof c === 'string' ? text(c) : c)) });
export const heading = (level: number, t: string) => ({ type: 'heading', attrs: { level }, content: [text(t)] });
export const dateNode = (isoDate: string) => ({ type: 'date', attrs: { timestamp: String(Date.parse(`${isoDate}T00:00:00Z`)) } });
export const item = (localId: string | undefined, ...content: unknown[]) => ({
  type: 'decisionItem',
  attrs: localId === undefined ? { state: 'DECIDED' } : { localId, state: 'DECIDED' },
  content: content.map((c) => (typeof c === 'string' ? text(c) : c)),
});
export const decisions = (...items: unknown[]) => ({ type: 'decisionList', attrs: { localId: `dl-${Math.random().toString(16).slice(2, 8)}` }, content: items });
export const doc = (...content: unknown[]) => ({ type: 'doc', version: 1, content });
export const table = (...cellContent: unknown[]) => ({
  type: 'table',
  content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: cellContent }] }],
});
export const panel = (...content: unknown[]) => ({ type: 'panel', attrs: { panelType: 'info' }, content });
export const expand = (...content: unknown[]) => ({ type: 'expand', attrs: { title: 'More' }, content });
export const codeBlock = (t: string) => ({ type: 'codeBlock', content: [text(t)] });

export const SITE = 'example.atlassian.net';
export const pageUrl = (id: string) => `https://${SITE}/wiki/spaces/ENG/pages/${id}`;

export const ACCOUNT_A = 'user-a';
export const ACCOUNT_B = 'user-b';

export function page(pageId: string, adf: unknown, over: Partial<PageWithBody> = {}): PageWithBody {
  return makePage({ pageId, adf, title: `Page ${pageId}`, ...over });
}

export function makeWorld() {
  const clock = new FakeClock();
  const confluence = new FakeConfluence();
  const jira = new FakeJira();
  const store = new FakeStore();
  const queue = new FakeQueue();
  const gate = new FakePermissionGate();
  confluence.addSpace({ id: '100', key: 'ENG', name: 'Engineering' });
  confluence.addSpace({ id: '200', key: 'FIN', name: 'Finance Secret Space' });
  jira.addProject('PROJ', 'Project');
  const services = createIndexingServices({
    store,
    confluence,
    queue,
    jira,
    clock,
    extract: (adf, meta) => extractPage(adf, meta, LIMITS),
  });
  const corpus = new Corpus({ store });
  const query = createQueryService({ confluence, jira, store, gate, queue, clock, corpus });
  const register = createRegisterService({ confluence, jira, store, gate, queue, clock, corpus });

  /** Runs every queued job (and jobs they queue) until the queue is empty. */
  async function drain(max = 500): Promise<IndexJob[]> {
    const ran: IndexJob[] = [];
    for (let i = 0; i < max; i++) {
      const jobs = queue.drain();
      if (jobs.length === 0) return ran;
      for (const j of jobs) {
        ran.push(j);
        await services.runner.run(j);
      }
    }
    throw new Error('queue never drained');
  }

  /** Adds a page and indexes it like a page event would. */
  async function publish(p: PageWithBody): Promise<void> {
    confluence.addPage(p);
    await services.indexer.indexPage(p, 'event');
  }

  const viewer = (accountId: string, surface: 'jira-resolver' | 'confluence-resolver' | 'action' = 'jira-resolver') => ({
    accountId,
    surface,
    deadlineAt: clock.nowMs() + LIMITS.resolverDeadlineMs,
  });

  return { clock, confluence, jira, store, queue, gate, services, corpus, query, register, drain, publish, viewer };
}

export type World = ReturnType<typeof makeWorld>;

/** All decision texts in an IssueDecisionsResult, by tier. */
export function textsByTier(r: { linked: { decision: { text: string } }[]; related: { decision: { text: string } }[]; suggested: { decision: { text: string } }[] }) {
  return {
    linked: r.linked.map((m) => m.decision.text),
    related: r.related.map((m) => m.decision.text),
    suggested: r.suggested.map((m) => m.decision.text),
  };
}

export const allText = (r: unknown) => JSON.stringify(r);
