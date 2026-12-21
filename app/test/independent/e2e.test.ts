// Independent end-to-end: every manifest handler wired to the WP0 fakes, driving design b scenarios 1-6 and the
// judge steps (l) in order: install -> backfill -> sample data -> panel -> register -> agent -> freshness -> permissions.
import { describe, expect, it } from 'vitest';
import { createInstalledHandler } from '../../src/handlers/installed';
import { createPageEventsHandler } from '../../src/handlers/pageEvents';
import { createIndexConsumer } from '../../src/handlers/indexConsumer';
import { createReconcileHandler } from '../../src/handlers/reconcile';
import { createAdminResolver } from '../../src/handlers/adminResolver';
import { createIssueResolver } from '../../src/handlers/issueResolver';
import { createRegisterResolver } from '../../src/handlers/registerResolver';
import { createActionHandlers } from '../../src/handlers/actions';
import { isIndexing } from '../../src/services/register';
import { SampleService } from '../../src/services/sample';
import type { IssueDecisionsResult, RegisterPage } from '../../src/contracts/services';
import type { AdminStatus, SampleState } from '../../src/contracts/types';
import { ACCOUNT_A, ACCOUNT_B, allText, decisions, doc, item, makeWorld, page, SITE } from './world';

type Handler = (a: unknown, b?: unknown) => Promise<unknown>;
const invoke = (h: unknown, functionKey: string, payload: unknown, context: Record<string, unknown>, accountId: string) =>
  (h as Handler)({ call: { functionKey, payload }, context }, { principal: { accountId } });

function app() {
  const w = makeWorld();
  const runtime = async () => ({ ports: { store: w.store, confluence: w.confluence, queue: w.queue, clock: w.clock, extract: () => ({ decisions: [], pageIssueRefs: [], warnings: [] }) }, ...w.services });
  const consumer = createIndexConsumer(runtime as never);
  const sample = new SampleService({ store: w.store, confluence: w.confluence, jira: w.jira, indexer: w.services.indexer, clock: w.clock });
  const h = {
    installed: createInstalledHandler(runtime as never),
    pageEvent: createPageEventsHandler(runtime as never),
    reconcile: createReconcileHandler(runtime as never),
    admin: createAdminResolver(() => ({ scan: w.services.scan, store: w.store, jira: w.jira, sample }), async () => true),
    issue: createIssueResolver(() => w.query),
    register: createRegisterResolver(() => ({ service: w.register, indexing: () => isIndexing(w.store, w.clock) })),
    actions: createActionHandlers({ service: () => w.query, siteHost: () => SITE, nowMs: () => w.clock.nowMs() }),
  };
  /** The Forge queue: delivers each pushed body to the consumer until nothing is left. */
  async function deliver() {
    for (let i = 0; i < 200; i++) {
      const jobs = w.queue.drain();
      if (!jobs.length) return;
      for (const j of jobs) {
        const r = await consumer({ body: j }, {});
        expect(r).toBeUndefined();
      }
    }
  }
  return { w, h, deliver };
}

describe('E2E: judge steps and demo scenarios on fakes', () => {
  it('runs the whole flow', async () => {
    const { w, h, deliver } = app();
    // Existing content on the judge site, incl. a Finance space user B cannot open.
    w.confluence.addPage(page('500', doc(decisions(item('f', 'Finance: freeze vendor payments in Q1'))), { spaceId: '200', title: 'Finance plan' }));
    w.confluence.addPage(page('501', doc(decisions(item('g', 'Feature flags are removed within 30 days of full rollout'))), { title: 'Eng practices' }));

    // 1. Install -> installed event -> backfill scan through the queue.
    await h.installed({}, {});
    const indexingWhileQueued = (await invoke(h.register, 'getIndexState', {}, {}, ACCOUNT_A)) as { indexing: boolean };
    expect(indexingWhileQueued).toEqual({ indexing: true });
    await deliver();
    expect(await invoke(h.register, 'getIndexState', {}, {}, ACCOUNT_A)).toEqual({ indexing: false });

    // 3. Admin page: Index done, Jira connected; then sample data.
    const st = (await invoke(h.admin, 'getAdminStatus', {}, {}, ACCOUNT_A)) as AdminStatus;
    expect(st.scan.state).toBe('done');
    expect(st.scan.decisions).toBe(2);
    expect(st.jiraConnected).toBe(true);
    const targets = (await invoke(h.admin, 'listSampleTargets', {}, {}, ACCOUNT_A)) as { spaces: { id: string }[]; projects: { key: string }[] };
    expect(targets.spaces.map((s) => s.id)).toContain('100');
    expect(targets.projects.map((p) => p.key)).toContain('PROJ');
    const sample = (await invoke(h.admin, 'createSampleData', { spaceId: '100', projectKey: 'PROJ' }, {}, ACCOUNT_A)) as SampleState;
    expect(sample.status).toBe('done');
    // Real Jira adapter resolves pageId from the remote link URL (toRemoteLink); the WP0 fake does not.
    for (const [k, list] of w.jira.links) w.jira.links.set(k, list.map((l) => ({ ...l, pageId: /\/pages\/(\d+)/.exec(l.url)?.[1] })));

    // The WP0 fake stamps created issues with a fixed 2025 date; real Jira stamps "now".
    for (const i of w.jira.createdIssues) w.jira.issues.get(i.key)!.created = w.clock.now();
    const keyOf = (s: string) => w.jira.createdIssues.find((i) => i.summary.includes(s))!.key;
    const A = keyOf('tenant_id');
    const B = keyOf('exchange');
    const C = keyOf('Rotate');
    const sampleIds = w.confluence.created.map((c) => c.id);
    w.gate.setReadable(ACCOUNT_A, ['500', '501', ...sampleIds]);
    w.gate.setReadable(ACCOUNT_B, ['501', ...sampleIds]);
    w.gate.setViewableIssues(ACCOUNT_A, [A, B, C]);
    w.gate.setViewableIssues(ACCOUNT_B, [A, B, C]);

    // 5. Story A panel: Linked (links the page) + Related via epic.
    const pa = (await invoke(h.issue, 'getIssueDecisions', {}, { extension: { issue: { key: A } } }, ACCOUNT_A)) as IssueDecisionsResult;
    expect(pa.linked.map((m) => m.decision.text).join(' ')).toMatch(/row-level security/);
    expect(pa.linked.every((m) => m.newerThanIssue === false)).toBe(true);
    expect(pa.related.length).toBeGreaterThan(0);
    expect(pa.related.length).toBeLessThanOrEqual(5);
    // Story B: Suggested, labelled.
    const pb = (await invoke(h.issue, 'getIssueDecisions', {}, { extension: { issue: { key: B } } }, ACCOUNT_A)) as IssueDecisionsResult;
    expect(pb.suggested.map((m) => m.decision.text).join(' ')).toMatch(/exchange rates/);

    // 4. Register: rows, filters, gaps tab.
    const reg = (await invoke(h.register, 'listDecisions', { tab: 'all', pageSize: 50 }, {}, ACCOUNT_A)) as RegisterPage;
    expect(reg.rows.map((r) => r.text)).toContain('Finance: freeze vendor payments in Q1');
    const gaps = (await invoke(h.register, 'listDecisions', { tab: 'gaps', pageSize: 50 }, {}, ACCOUNT_A)) as RegisterPage;
    expect(gaps.rows.map((r) => r.text)).toContain('Feature flags are removed within 30 days of full rollout');

    // 6. Agent: check-conflicts on Story A quotes the decision with its link on the site host.
    const conflict = await h.actions.checkConflicts({ issueKey: A }, { principal: { accountId: ACCOUNT_A } });
    expect(conflict.status).toBe('ok');
    const rls = conflict.decisions.find((d) => /row-level security/.test(d.quote))!;
    expect(rls).toBeDefined();
    expect(new URL(rls.page.url).host).toBe(SITE);
    const caching = await h.actions.findDecisions({ topic: 'caching' }, { principal: { accountId: ACCOUNT_A } });
    expect(caching.decisions.map((d) => d.quote).join(' ')).toMatch(/exchange rates/);

    // 7. Freshness: a new page naming Story C arrives as an event and shows under Linked.
    w.confluence.addPage(page('600', doc(decisions(item('n', `Tokens for ${C} are rotated by the vault job`))), { versionNumber: 1 }));
    w.gate.setReadable(ACCOUNT_A, ['500', '501', '600', ...sampleIds]);
    await h.pageEvent({ eventType: 'avi:confluence:created:page', content: { id: '600', type: 'page', version: 1 } }, {});
    await deliver();
    const pc = (await invoke(h.issue, 'getIssueDecisions', {}, { extension: { issue: { key: C } } }, ACCOUNT_A)) as IssueDecisionsResult;
    expect(pc.linked.map((m) => m.decision.text)).toContain(`Tokens for ${C} are rotated by the vault job`);

    // Scenario 5: user B sees no Finance decision anywhere: panel, register rows, space filter, agent.
    w.confluence.visibleSpaceIds = new Set(['100']);
    const surfaces = [
      await invoke(h.issue, 'getIssueDecisions', {}, { extension: { issue: { key: A } } }, ACCOUNT_B),
      await invoke(h.register, 'listDecisions', { tab: 'all', pageSize: 50 }, {}, ACCOUNT_B),
      await invoke(h.register, 'listDecisions', { tab: 'gaps', pageSize: 50 }, {}, ACCOUNT_B),
      await invoke(h.register, 'listDecisions', { tab: 'all', pageSize: 50, text: 'vendor payments' }, {}, ACCOUNT_B),
      await invoke(h.register, 'listDecisions', { tab: 'all', pageSize: 50, spaceId: '200' }, {}, ACCOUNT_B),
      await invoke(h.register, 'getIndexState', {}, {}, ACCOUNT_B),
      await h.actions.findDecisions({ topic: 'vendor payments freeze' }, { principal: { accountId: ACCOUNT_B } }),
      await h.actions.findDecisions({ topic: 'vendor payments freeze', spaceKey: 'FIN' }, { principal: { accountId: ACCOUNT_B } }),
    ];
    for (const s of surfaces) {
      const t = allText(s);
      expect(t).not.toContain('Finance');
      expect(t).not.toContain('vendor payments in Q1');
      expect(t).not.toContain('"200"');
    }

    // Deleting a page: reconcile/liveness removes it.
    w.confluence.removePage('501');
    await h.reconcile({}, {});
    await deliver();
    const after = (await invoke(h.register, 'listDecisions', { tab: 'all', pageSize: 50 }, {}, ACCOUNT_A)) as RegisterPage;
    expect(after.rows.map((r) => r.text)).not.toContain('Feature flags are removed within 30 days of full rollout');
  });
});
