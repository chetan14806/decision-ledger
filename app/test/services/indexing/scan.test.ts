// ScanService: start/supersede, budgeted batches, heartbeat, cap, restart on a bad cursor, duplicates.
import { describe, expect, it } from 'vitest';
import { AppError } from '../../../src/contracts/errors';
import { Indexer } from '../../../src/services/indexer';
import { SCAN_STATE_KEY, Scanner, type ScanState } from '../../../src/services/scan';
import { FakeClock, FakeConfluence, FakeQueue, FakeStore } from '../../fakes/core';
import { bodyPage, stubExtract } from '../../fakes/wp4';

function setup(opts: { max?: number; listLimit?: number } = {}) {
  const store = new FakeStore();
  const confluence = new FakeConfluence();
  const queue = new FakeQueue();
  const clock = new FakeClock();
  const indexer = new Indexer({ store, confluence, clock, extract: stubExtract });
  let n = 0;
  const scan = new Scanner({
    store, confluence, queue, indexer, clock, newRunId: () => `run${++n}`,
    limits: { backfillMaxPages: opts.max ?? 5000, scanListLimit: opts.listLimit ?? 10, scanStaleMin: 15 },
  });
  const addPages = (count: number, withDecision = true) => {
    for (let i = 1; i <= count; i++) {
      confluence.addPage(bodyPage(String(i), withDecision ? { decisions: [{ localId: 'a', text: `decision ${i}` }] } : {}));
    }
  };
  /** Runs queued scan jobs until the chain ends. */
  const drain = async (budgetMs = 240_000, guard = 100) => {
    for (let i = 0; i < guard; i++) {
      const jobs = queue.drain();
      if (jobs.length === 0) return i;
      for (const j of jobs) if (j.kind === 'scan') await scan.runJob(j, budgetMs);
    }
    throw new Error('scan did not end');
  };
  const state = () => store.kv.get<ScanState>(SCAN_STATE_KEY);
  return { store, confluence, queue, clock, scan, addPages, drain, state };
}

describe('ScanService.start', () => {
  it('writes a running state and queues the first job', async () => {
    const { scan, queue, state } = setup();
    expect(await scan.start('install')).toEqual({ started: true });
    expect(queue.jobs).toEqual([{ kind: 'scan', runId: 'run1', batchNo: 0 }]);
    expect(await state()).toMatchObject({ runId: 'run1', state: 'running', pagesSeen: 0 });
    expect(await scan.status()).toMatchObject({ state: 'running', runId: 'run1' });
  });

  it('answers ALREADY_RUNNING while the heartbeat is fresh, for every trigger', async () => {
    const { scan, queue, clock } = setup();
    await scan.start('install');
    clock.advanceSec(14 * 60);
    for (const t of ['install', 'manual', 'resume'] as const) {
      expect(await scan.start(t)).toEqual({ started: false, reason: 'ALREADY_RUNNING' });
    }
    expect(queue.jobs).toHaveLength(1);
  });

  it('supersedes a run whose heartbeat is stale (15 min), and the old chain exits', async () => {
    const { scan, queue, clock, state, addPages, store } = setup();
    addPages(3);
    await scan.start('install');
    const oldJob = queue.drain()[0]!;
    clock.advanceSec(15 * 60);
    expect(await scan.start('manual')).toEqual({ started: true });
    const [newJob] = queue.drain();
    expect((await state())?.runId).toBe('run2');
    await scan.runJob(oldJob as Extract<typeof oldJob, { kind: 'scan' }>, 240_000);
    expect(store.decisionCount).toBe(0); // the superseded job did nothing
    expect((await state())?.runId).toBe('run2');
    await scan.runJob(newJob as Extract<typeof newJob, { kind: 'scan' }>, 240_000);
    expect(store.decisionCount).toBe(3);
  });

  it('starts again after a finished or failed scan', async () => {
    const { scan, drain, addPages } = setup();
    addPages(2);
    await scan.start('install');
    await drain();
    expect((await scan.status()).state).toBe('done');
    expect(await scan.start('manual')).toEqual({ started: true });
  });

  it('marks the state as error and rethrows when the queue push fails', async () => {
    const { scan, queue, state } = setup();
    queue.failNext = new Error('queue down');
    await expect(scan.start('install')).rejects.toThrow('queue down');
    expect((await state())?.state).toBe('error');
    expect(await scan.start('manual')).toEqual({ started: true }); // not blocked for 15 minutes
  });

  it('resume continues from the saved cursor', async () => {
    const { scan, queue, clock, addPages, state } = setup({ listLimit: 2 });
    addPages(6);
    await scan.start('install');
    const first = queue.drain()[0] as Extract<ReturnType<typeof queue.drain>[number], { kind: 'scan' }>;
    await scan.runJob(first, 0); // one batch, then yield
    const yielded = queue.drain();
    expect(yielded).toHaveLength(1);
    clock.advanceSec(16 * 60);
    await scan.start('resume');
    const resumed = queue.jobs[0] as { cursor?: string };
    expect(resumed.cursor).toBe('2');
    expect((await state())?.pagesSeen).toBe(2);
  });
});

describe('ScanService.runJob', () => {
  it('indexes every page in batches of scanListLimit, heartbeating, and finishes with done', async () => {
    const { scan, addPages, drain, store, state, clock } = setup({ listLimit: 10 });
    addPages(25);
    await scan.start('install');
    clock.advanceSec(5);
    await drain(); // plenty of budget: one job covers all three list calls
    expect(store.decisionCount).toBe(25);
    const s = await state();
    expect(s).toMatchObject({ state: 'done', pagesSeen: 25, decisions: 25, capped: false });
    expect(s?.cursor).toBeUndefined();
    expect(s?.heartbeatAt).toBeGreaterThan(s!.startedAt - 1);
    expect(s?.finishedAt).toBeDefined();
    expect(await scan.status()).toMatchObject({ state: 'done', pagesSeen: 25, decisions: 25, capped: false });
  });

  it('yields when the budget is used up and the chain continues until done', async () => {
    const { scan, addPages, queue, clock, confluence, store, state } = setup({ listLimit: 10 });
    addPages(35);
    // Each list call "takes" 100 s of fake time.
    const realList = confluence.listPages.bind(confluence);
    confluence.listPages = async (q) => {
      clock.advanceMs(100_000);
      return realList(q);
    };
    await scan.start('install');
    let jobs = 0;
    for (let guard = 0; guard < 20; guard++) {
      const batch = queue.drain();
      if (batch.length === 0) break;
      for (const j of batch) {
        if (j.kind !== 'scan') continue;
        jobs++;
        await scan.runJob(j, 240_000);
      }
    }
    // 240 s budget with 100 s per list: 3 lists in the first job (0,100,200 < 240), then 1 more job.
    expect(jobs).toBe(2);
    expect(store.decisionCount).toBe(35);
    expect(await state()).toMatchObject({ state: 'done', batchNo: 2 });
  });

  it('always does at least one batch even with a zero budget', async () => {
    const { scan, addPages, queue, store } = setup({ listLimit: 5 });
    addPages(12);
    await scan.start('install');
    await scan.runJob(queue.drain()[0] as never, 0);
    expect(store.decisionCount).toBe(5);
    const next = queue.drain()[0];
    expect(next).toMatchObject({ kind: 'scan', batchNo: 1, cursor: '5' });
  });

  it('caps at backfillMaxPages and says so', async () => {
    const { scan, addPages, drain, store, state } = setup({ max: 15, listLimit: 10 });
    addPages(40);
    await scan.start('install');
    await drain();
    expect(store.decisionCount).toBe(15);
    expect(await state()).toMatchObject({ state: 'done', pagesSeen: 15, capped: true });
    expect((await scan.status()).capped).toBe(true);
  });

  it('is not capped when the list ends exactly at the limit', async () => {
    const { scan, addPages, drain, state } = setup({ max: 20, listLimit: 10 });
    addPages(20);
    await scan.start('install');
    await drain();
    expect(await state()).toMatchObject({ state: 'done', pagesSeen: 20, capped: false });
  });

  it('exits when the runId is not the current one (superseded) or there is no state', async () => {
    const { scan, addPages, store } = setup();
    addPages(3);
    await scan.runJob({ kind: 'scan', runId: 'ghost', batchNo: 0 }, 1000);
    await scan.start('install');
    await scan.runJob({ kind: 'scan', runId: 'other', batchNo: 0 }, 1000);
    expect(store.decisionCount).toBe(0);
  });

  it('ignores a duplicate of a finished batch, and a delivery after the scan is done', async () => {
    const { scan, addPages, queue, store, state } = setup({ listLimit: 5 });
    addPages(12);
    await scan.start('install');
    const first = queue.drain()[0] as never;
    await scan.runJob(first, 0);
    const writes = store.writes.decisions;
    queue.drain();
    await scan.runJob(first, 0); // the same batch 0 delivered again
    expect(store.writes.decisions).toBe(writes);
    expect(queue.jobs).toHaveLength(0);
    expect((await state())?.batchNo).toBe(1);
  });

  it('a duplicate job after done does nothing', async () => {
    const { scan, addPages, queue, drain, store } = setup();
    addPages(2);
    await scan.start('install');
    const first = queue.jobs[0] as never;
    await drain();
    const writes = { ...store.writes };
    await scan.runJob(first, 1000);
    expect(store.writes).toEqual(writes);
  });

  it('restarts from the top once when the cursor is rejected', async () => {
    const { scan, addPages, store, state, confluence, queue } = setup({ listLimit: 5 });
    addPages(8);
    await scan.start('install');
    queue.drain();
    const realList = confluence.listPages.bind(confluence);
    let rejected = 0;
    confluence.listPages = async (q) => {
      if (q.cursor === 'stale') {
        rejected++;
        throw new AppError('UPSTREAM_ERROR', 'list failed (400)', false); // how the adapter reports a 400
      }
      return realList(q);
    };
    await scan.runJob({ kind: 'scan', runId: 'run1', batchNo: 0, cursor: 'stale' }, 240_000);
    expect(rejected).toBe(1);
    expect(store.decisionCount).toBe(8);
    expect(await state()).toMatchObject({ state: 'done', pagesSeen: 8 });
  });

  it('does not restart on an auth failure with a cursor: the scan ends in error', async () => {
    const { scan, addPages, queue, confluence, state } = setup({ listLimit: 5 });
    addPages(8);
    await scan.start('install');
    queue.drain();
    confluence.listPages = async () => {
      throw new AppError('FORBIDDEN', 'refused', false);
    };
    await scan.runJob({ kind: 'scan', runId: 'run1', batchNo: 0, cursor: 'c' }, 1000);
    expect(await state()).toMatchObject({ state: 'error', lastError: 'FORBIDDEN' });
  });

  it('retryable errors are recorded and rethrown; the state stays running for the retry', async () => {
    const { scan, addPages, queue, confluence, state } = setup();
    addPages(3);
    await scan.start('install');
    const job = queue.drain()[0] as never;
    confluence.failNext = new AppError('RATE_LIMITED', 'slow down', true, 30);
    await expect(scan.runJob(job, 1000)).rejects.toThrow('slow down');
    expect(await state()).toMatchObject({ state: 'running', lastError: 'RATE_LIMITED' });
    await scan.runJob(job, 1000); // the platform retries the same job
    expect(await state()).toMatchObject({ state: 'done' });
    expect((await state())?.lastError).toBeUndefined();
  });

  it('non-retryable errors end the scan with state error and do not throw', async () => {
    const { scan, addPages, queue, confluence, state } = setup();
    addPages(3);
    await scan.start('install');
    confluence.failNext = new AppError('FORBIDDEN', 'no');
    await scan.runJob(queue.drain()[0] as never, 1000);
    expect(await state()).toMatchObject({ state: 'error', lastError: 'FORBIDDEN' });
    expect((await scan.status()).lastError).toBe('FORBIDDEN');
  });

  it('does not overwrite a newer run when superseded mid-job', async () => {
    const { scan, addPages, queue, confluence, state, store } = setup({ listLimit: 5 });
    addPages(10);
    await scan.start('install');
    const job = queue.drain()[0] as never;
    const realList = confluence.listPages.bind(confluence);
    confluence.listPages = async (q) => {
      // A rescan lands while this job is fetching.
      await store.kv.set(SCAN_STATE_KEY, { runId: 'newer', state: 'running', startedAt: 1, heartbeatAt: 1, batchNo: 0, pagesSeen: 0, decisions: 0, capped: false });
      return realList(q);
    };
    await scan.runJob(job, 1000);
    expect((await state())?.runId).toBe('newer');
    expect(queue.jobs).toHaveLength(0);
  });

  it('falls back to getPage when the list carries no body', async () => {
    const { scan, queue, confluence, store } = setup();
    confluence.addPage(bodyPage('1', { decisions: [{ localId: 'a', text: 'one' }] }));
    const realList = confluence.listPages.bind(confluence);
    confluence.listPages = async (q) => realList({ ...q, withBody: false });
    await scan.start('install');
    await scan.runJob(queue.drain()[0] as never, 1000);
    expect(store.decisionCount).toBe(1);
  });

  it('skips a page deleted between list and fetch', async () => {
    const { scan, queue, confluence, store, state } = setup();
    confluence.addPage(bodyPage('1', {}));
    const realList = confluence.listPages.bind(confluence);
    confluence.listPages = async (q) => {
      const r = await realList({ ...q, withBody: false });
      confluence.removePage('1');
      return r;
    };
    await scan.start('install');
    await scan.runJob(queue.drain()[0] as never, 1000);
    expect(store.decisionCount).toBe(0);
    expect(await state()).toMatchObject({ state: 'done', pagesSeen: 1 });
  });

  it('is idle before any scan', async () => {
    const { scan } = setup();
    expect(await scan.status()).toEqual({ state: 'idle', pagesSeen: 0, decisions: 0, capped: false });
  });
});
