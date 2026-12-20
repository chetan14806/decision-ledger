// Reconciler: watermark, scan start/resume, liveness -> remove jobs, error isolation.
import { describe, expect, it } from 'vitest';
import { AppError } from '../../../src/contracts/errors';
import { EXTRACTOR_VERSION, Indexer } from '../../../src/services/indexer';
import { RECONCILE_KEY, Reconciler, type ReconcileState } from '../../../src/services/reconcile';
import { SCAN_STATE_KEY, Scanner, type ScanState } from '../../../src/services/scan';
import { FakeClock, FakeConfluence, FakeQueue, FakeStore, makePage } from '../../fakes/core';
import { bodyPage, stubExtract } from '../../fakes/wp4';

const HOUR = 3_600_000;

function setup() {
  const store = new FakeStore();
  const confluence = new FakeConfluence();
  const queue = new FakeQueue();
  const clock = new FakeClock();
  const indexer = new Indexer({ store, confluence, clock, extract: stubExtract });
  const scan = new Scanner({ store, confluence, queue, indexer, clock, newRunId: () => 'r1' });
  const projectKeyCalls: number[] = [];
  const reconciler = new Reconciler({
    store, confluence, queue, scan, clock,
    jira: { projectKeys: async () => (projectKeyCalls.push(1), ['DL']) },
  });
  /** The fake lists by ascending page id, so give the newest page the smallest id. */
  const addAt = (pageId: string, hoursAgo: number, version = 1) =>
    confluence.addPage(makePage({ pageId, versionNumber: version, versionCreatedAt: new Date(clock.nowMs() - hoursAgo * HOUR).toISOString() }));
  const pageJobs = () => queue.jobs.filter((j) => j.kind === 'page').map((j) => (j as { pageId: string }).pageId);
  return { store, confluence, queue, clock, scan, reconciler, addAt, pageJobs, projectKeyCalls };
}

describe('Reconciler: scan', () => {
  it('starts a scan when scan:state is absent (the installed event was missed)', async () => {
    const { reconciler, queue } = setup();
    const r = await reconciler.run();
    expect(r.scanStarted).toBe(true);
    expect(queue.jobs.filter((j) => j.kind === 'scan')).toHaveLength(1);
  });

  it('leaves a healthy or finished scan alone', async () => {
    const { reconciler, store, queue, clock } = setup();
    const base: ScanState = { runId: 'x', state: 'running', startedAt: 0, heartbeatAt: clock.nowMs() - 20 * 60_000, batchNo: 0, pagesSeen: 0, decisions: 0, capped: false, extractorVersion: EXTRACTOR_VERSION };
    await store.kv.set(SCAN_STATE_KEY, base); // 20 min old: stale for Rescan, not yet for reconcile (30)
    expect((await reconciler.run()).scanStarted).toBe(false);
    await store.kv.set(SCAN_STATE_KEY, { ...base, state: 'done' });
    expect((await reconciler.run()).scanStarted).toBe(false);
    expect(queue.jobs.filter((j) => j.kind === 'scan')).toHaveLength(0);
  });

  it('rescans once when the last finished scan used an older extractor (judge round 2)', async () => {
    const { reconciler, store, queue } = setup();
    const done: ScanState = { runId: 'x', state: 'done', startedAt: 0, heartbeatAt: 0, batchNo: 1, pagesSeen: 0, decisions: 0, capped: false };
    await store.kv.set(SCAN_STATE_KEY, done); // no version: written before versions were recorded
    expect((await reconciler.run()).scanStarted).toBe(true);
    const st = await store.kv.get<ScanState>(SCAN_STATE_KEY);
    expect(st?.extractorVersion).toBe(EXTRACTOR_VERSION);
    expect(queue.jobs.filter((j) => j.kind === 'scan')).toHaveLength(1);
    // Once a scan with the current extractor has finished, nothing more starts.
    await store.kv.set(SCAN_STATE_KEY, { ...done, extractorVersion: EXTRACTOR_VERSION - 1 });
    expect((await reconciler.run()).scanStarted).toBe(true);
    await store.kv.set(SCAN_STATE_KEY, { ...done, extractorVersion: EXTRACTOR_VERSION });
    expect((await reconciler.run()).scanStarted).toBe(false);
  });

  it('resumes a scan whose heartbeat is older than 30 minutes', async () => {
    const { reconciler, store, queue, clock } = setup();
    await store.kv.set(SCAN_STATE_KEY, { runId: 'x', state: 'running', startedAt: 0, heartbeatAt: clock.nowMs() - 31 * 60_000, batchNo: 3, cursor: '40', pagesSeen: 40, decisions: 5, capped: false, extractorVersion: EXTRACTOR_VERSION } satisfies ScanState);
    const r = await reconciler.run();
    expect(r.scanStarted).toBe(true);
    expect(queue.jobs.find((j) => j.kind === 'scan')).toMatchObject({ runId: 'r1', cursor: '40', batchNo: 0 });
  });
});

describe('Reconciler: recent pages and the watermark', () => {
  it('first run queues recent pages and sets the watermark to the newest page', async () => {
    const { reconciler, addAt, pageJobs, store, clock } = setup();
    addAt('1', 1);
    addAt('2', 5);
    await reconciler.run();
    expect(pageJobs()).toEqual(['1', '2']);
    const w = await store.kv.get<ReconcileState>(RECONCILE_KEY);
    expect(w?.watermarkMs).toBe(clock.nowMs() - HOUR);
    expect(w?.ranAtMs).toBe(clock.nowMs());
  });

  it('stops at the page older than watermark minus one hour', async () => {
    const { reconciler, addAt, pageJobs, store, clock, queue } = setup();
    await store.kv.set(RECONCILE_KEY, { watermarkMs: clock.nowMs() - 10 * HOUR, ranAtMs: 0 } satisfies ReconcileState);
    await store.kv.set(SCAN_STATE_KEY, { runId: 'x', state: 'done', startedAt: 0, heartbeatAt: 0, batchNo: 1, pagesSeen: 0, decisions: 0, capped: false, extractorVersion: EXTRACTOR_VERSION } satisfies ScanState);
    addAt('1', 2);
    addAt('2', 10.5); // within the 1 h overlap
    addAt('3', 11.5); // older than watermark - 1 h
    addAt('4', 30);
    await reconciler.run();
    expect(pageJobs()).toEqual(['1', '2']);
    expect(queue.pushes.every((p) => p.jobs.length <= 50)).toBe(true);
  });

  it('moves the watermark forward; a later run re-reads only the one-hour overlap, not older pages', async () => {
    const { reconciler, addAt, pageJobs, store, clock, queue } = setup();
    addAt('5', 1);
    await reconciler.run();
    const t0 = clock.nowMs();
    expect((await store.kv.get<ReconcileState>(RECONCILE_KEY))?.watermarkMs).toBe(t0 - HOUR);
    queue.drain();
    clock.advanceSec(24 * 3600);
    addAt('1', 0.5); // new since the last run
    addAt('9', 40); // modified before the last run: already covered
    await reconciler.run();
    expect(pageJobs()).toEqual(['1', '5']); // '5' is inside the overlap, '9' is not
    expect((await store.kv.get<ReconcileState>(RECONCILE_KEY))?.watermarkMs).toBe(clock.nowMs() - HOUR / 2);
  });

  it('skips pages whose current version is already stored', async () => {
    const { reconciler, confluence, addAt, pageJobs, store, clock } = setup();
    await store.kv.set(SCAN_STATE_KEY, { runId: 'x', state: 'done', startedAt: 0, heartbeatAt: 0, batchNo: 1, pagesSeen: 0, decisions: 0, capped: false, extractorVersion: EXTRACTOR_VERSION } satisfies ScanState);
    addAt('1', 1, 4);
    addAt('2', 1, 2);
    addAt('3', 1, 1);
    await store.pages.put({ pageId: '1', spaceId: '100', version: 4, decisionIds: [], issueKeys: [], indexedAt: 1 });
    await store.pages.put({ pageId: '2', spaceId: '100', version: 1, decisionIds: [], issueKeys: [], indexedAt: 1 });
    void confluence; void clock;
    await reconciler.run();
    expect(pageJobs()).toEqual(['2', '3']);
  });

  it('caps at 250 pages, starts a scan to catch up, and still moves the watermark', async () => {
    const { reconciler, confluence, store, queue, clock } = setup();
    await store.kv.set(SCAN_STATE_KEY, { runId: 'x', state: 'done', startedAt: 0, heartbeatAt: 0, batchNo: 1, pagesSeen: 0, decisions: 0, capped: false, extractorVersion: EXTRACTOR_VERSION } satisfies ScanState);
    await store.kv.set(RECONCILE_KEY, { watermarkMs: clock.nowMs() - 100 * HOUR, ranAtMs: 0 } satisfies ReconcileState);
    for (let i = 1; i <= 300; i++) {
      confluence.addPage(makePage({ pageId: String(i), versionCreatedAt: new Date(clock.nowMs() - HOUR).toISOString() }));
    }
    const r = await reconciler.run();
    expect(r).toMatchObject({ queued: 250, capped: true, scanStarted: true });
    expect(queue.jobs.filter((j) => j.kind === 'page')).toHaveLength(250);
    expect(queue.pushes.every((p) => p.jobs.length <= 50)).toBe(true);
    expect((await store.kv.get<ReconcileState>(RECONCILE_KEY))?.watermarkMs).toBe(clock.nowMs() - HOUR);
  });

  it('first reconcile after a finished scan on a big site starts no second full scan (the scan start seeds the watermark)', async () => {
    const { reconciler, confluence, store, queue, clock } = setup();
    const scanStart = clock.nowMs() - 2 * HOUR; // the scan began 2 h ago and indexed every page then
    await store.kv.set(SCAN_STATE_KEY, { runId: 'x', state: 'done', startedAt: scanStart, heartbeatAt: scanStart, finishedAt: scanStart + HOUR, batchNo: 9, pagesSeen: 400, decisions: 0, capped: false, extractorVersion: EXTRACTOR_VERSION } satisfies ScanState);
    for (let i = 1; i <= 300; i++) {
      // 295 pages untouched for days (the scan has them), 5 changed after the scan began
      const ageH = i <= 5 ? 0.5 : 48 + i;
      confluence.addPage(makePage({ pageId: String(i), versionCreatedAt: new Date(clock.nowMs() - ageH * HOUR).toISOString() }));
    }
    const r = await reconciler.run();
    expect(r).toMatchObject({ queued: 5, capped: false, scanStarted: false });
    expect(queue.jobs.filter((j) => j.kind === 'scan')).toHaveLength(0);
    expect(queue.jobs.filter((j) => j.kind === 'page').map((j) => (j as { pageId: string }).pageId)).toEqual(['1', '2', '3', '4', '5']);
    expect((await store.kv.get<ReconcileState>(RECONCILE_KEY))?.watermarkMs).toBe(clock.nowMs() - HOUR / 2); // the newest page; never before the seed
  });

  it('the seeded watermark still catches a page changed after the scan began (a genuinely missed page)', async () => {
    const { reconciler, store, addAt, pageJobs, clock } = setup();
    const scanStart = clock.nowMs() - 3 * HOUR;
    await store.kv.set(SCAN_STATE_KEY, { runId: 'x', state: 'done', startedAt: scanStart, heartbeatAt: scanStart, batchNo: 2, pagesSeen: 3, decisions: 0, capped: false, extractorVersion: EXTRACTOR_VERSION } satisfies ScanState);
    addAt('1', 1); // changed after the scan began, event missed
    addAt('2', 3.5); // inside the one-hour overlap before the scan start
    addAt('3', 30); // long before the scan: the scan indexed it
    await reconciler.run();
    expect(pageJobs()).toEqual(['1', '2']);
  });

  it('a stored watermark wins over the finished scan', async () => {
    const { reconciler, store, addAt, pageJobs, clock } = setup();
    await store.kv.set(RECONCILE_KEY, { watermarkMs: clock.nowMs() - 10 * HOUR, ranAtMs: 0 } satisfies ReconcileState);
    await store.kv.set(SCAN_STATE_KEY, { runId: 'x', state: 'done', startedAt: clock.nowMs() - 2 * HOUR, heartbeatAt: 0, batchNo: 1, pagesSeen: 0, decisions: 0, capped: false, extractorVersion: EXTRACTOR_VERSION } satisfies ScanState);
    addAt('1', 6); // before the scan, after the old watermark: still looked at
    await reconciler.run();
    expect(pageJobs()).toEqual(['1']);
  });

  it('does not seed from a scan that has not finished or that failed', async () => {
    for (const state of ['running', 'error'] as const) {
      const { reconciler, store, addAt, pageJobs, clock } = setup();
      const t = clock.nowMs() - 2 * HOUR;
      await store.kv.set(SCAN_STATE_KEY, { runId: 'x', state, startedAt: t, heartbeatAt: clock.nowMs(), batchNo: 1, pagesSeen: 0, decisions: 0, capped: false, extractorVersion: EXTRACTOR_VERSION } satisfies ScanState);
      addAt('1', 40); // older than that scan's start: it may not have reached it
      await reconciler.run();
      expect(pageJobs()).toEqual(['1']);
    }
  });

  it('still catches up with a scan when more than 250 pages changed since the finished scan', async () => {
    const { reconciler, confluence, store, queue, clock } = setup();
    const scanStart = clock.nowMs() - 48 * HOUR;
    await store.kv.set(SCAN_STATE_KEY, { runId: 'x', state: 'done', startedAt: scanStart, heartbeatAt: scanStart, batchNo: 9, pagesSeen: 400, decisions: 0, capped: false, extractorVersion: EXTRACTOR_VERSION } satisfies ScanState);
    for (let i = 1; i <= 300; i++) confluence.addPage(makePage({ pageId: String(i), versionCreatedAt: new Date(clock.nowMs() - HOUR).toISOString() }));
    const r = await reconciler.run();
    expect(r).toMatchObject({ queued: 250, capped: true, scanStarted: true });
    expect(queue.jobs.filter((j) => j.kind === 'scan')).toHaveLength(1);
  });

  it('keeps the old watermark when listing fails, and still runs the other steps', async () => {
    const { reconciler, confluence, store, clock, projectKeyCalls } = setup();
    const w: ReconcileState = { watermarkMs: clock.nowMs() - 5 * HOUR, ranAtMs: 7 };
    await store.kv.set(RECONCILE_KEY, w);
    await store.kv.set(SCAN_STATE_KEY, { runId: 'x', state: 'done', startedAt: 0, heartbeatAt: 0, batchNo: 1, pagesSeen: 0, decisions: 0, capped: false, extractorVersion: EXTRACTOR_VERSION } satisfies ScanState);
    confluence.listPages = async () => {
      throw new AppError('UPSTREAM_ERROR', 'down', true);
    };
    await expect(reconciler.run()).resolves.toBeDefined();
    expect(await store.kv.get(RECONCILE_KEY)).toEqual(w);
    expect(projectKeyCalls).toHaveLength(1);
  });
});

describe('Reconciler: project keys', () => {
  it('prefers refreshProjectKeys over the cached projectKeys', async () => {
    const { store, confluence, queue, clock, scan } = setup();
    const calls: string[] = [];
    const r = new Reconciler({
      store, confluence, queue, scan, clock,
      jira: { projectKeys: async () => (calls.push('cached'), []), refreshProjectKeys: async () => (calls.push('refresh'), []) },
    });
    await r.run();
    expect(calls).toEqual(['refresh']);
  });
});

describe('Reconciler: liveness', () => {
  async function seed(ctx: ReturnType<typeof setup>, ids: string[]) {
    const indexer = new Indexer({ store: ctx.store, confluence: ctx.confluence, clock: ctx.clock, extract: stubExtract });
    for (const id of ids) {
      const p = bodyPage(id, { decisions: [{ localId: 'a', text: `d${id}` }] });
      await indexer.indexPage(p, 'event');
    }
    await ctx.store.kv.set(SCAN_STATE_KEY, { runId: 'x', state: 'done', startedAt: 0, heartbeatAt: 0, batchNo: 1, pagesSeen: 0, decisions: 0, capped: false, extractorVersion: EXTRACTOR_VERSION } satisfies ScanState);
  }

  it('queues remove jobs only for pages liveVersions does not return', async () => {
    const ctx = setup();
    await seed(ctx, ['1', '2', '3']);
    ctx.confluence.addPage(bodyPage('1', {})).addPage(bodyPage('3', {}));
    const r = await ctx.reconciler.run();
    expect(r.removed).toBe(1);
    expect(ctx.queue.jobs.filter((j) => j.kind === 'remove')).toEqual([{ kind: 'remove', pageId: '2' }]);
  });

  it('queues nothing when the liveness call fails (an error is not "everything is dead")', async () => {
    const ctx = setup();
    await seed(ctx, ['1', '2']);
    ctx.confluence.liveVersions = async () => {
      throw new AppError('UPSTREAM_TIMEOUT', 'slow', true);
    };
    const r = await ctx.reconciler.run();
    expect(r.removed).toBe(0);
    expect(ctx.queue.jobs.filter((j) => j.kind === 'remove')).toHaveLength(0);
  });

  it('remove jobs for a page that is actually alive are harmless (removePage re-checks)', async () => {
    const ctx = setup();
    await seed(ctx, ['1']);
    ctx.confluence.addPage(bodyPage('1', { decisions: [{ localId: 'a', text: 'd1' }] }));
    const indexer = new Indexer({ store: ctx.store, confluence: ctx.confluence, clock: ctx.clock, extract: stubExtract });
    await indexer.removePage('1');
    expect(await ctx.store.decisions.byPage('1')).toHaveLength(1);
  });
});
