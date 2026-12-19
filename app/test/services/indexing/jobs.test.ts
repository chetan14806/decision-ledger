// Job parsing and dispatch (page / remove / scan), including the event-version skip and idempotent duplicates.
import { describe, expect, it } from 'vitest';
import { createIndexingServices } from '../../../src/services/reconcile';
import { createJobRunner, Indexer, parseIndexJob } from '../../../src/services/indexer';
import { SCAN_STATE_KEY, type ScanState } from '../../../src/services/scan';
import { FakeClock, FakeConfluence, FakeJira, FakeQueue, FakeStore } from '../../fakes/core';
import { bodyPage, stubExtract } from '../../fakes/wp4';

describe('parseIndexJob', () => {
  it('accepts well-formed jobs', () => {
    expect(parseIndexJob({ kind: 'page', pageId: '123', reason: 'updated', eventVersion: 4 })).toEqual({ kind: 'page', pageId: '123', reason: 'updated', eventVersion: 4 });
    expect(parseIndexJob({ kind: 'page', pageId: '1', reason: 'linked-stale' })).toEqual({ kind: 'page', pageId: '1', reason: 'linked-stale' });
    expect(parseIndexJob({ kind: 'remove', pageId: '9' })).toEqual({ kind: 'remove', pageId: '9' });
    expect(parseIndexJob({ kind: 'scan', runId: 'a-b_1', batchNo: 0 })).toEqual({ kind: 'scan', runId: 'a-b_1', batchNo: 0 });
    expect(parseIndexJob({ kind: 'scan', runId: 'r', batchNo: 2, cursor: 'abc' })).toMatchObject({ cursor: 'abc' });
  });

  it('rejects hostile or malformed payloads', () => {
    const bad: unknown[] = [
      null, undefined, 'x', 5, [], {}, { kind: 'nope' },
      { kind: 'page', pageId: '../1', reason: 'updated' },
      { kind: 'page', pageId: '1', reason: 'evil' },
      { kind: 'page', pageId: '1', reason: 'updated', eventVersion: -1 },
      { kind: 'page', pageId: '1', reason: 'updated', eventVersion: '3' },
      { kind: 'page', pageId: 12, reason: 'updated' },
      { kind: 'remove', pageId: '' },
      { kind: 'scan', runId: '', batchNo: 0 },
      { kind: 'scan', runId: 'a b', batchNo: 0 },
      { kind: 'scan', runId: 'r', batchNo: 1.5 },
      { kind: 'scan', runId: 'r', batchNo: 0, cursor: '' },
      { kind: 'scan', runId: 'r', batchNo: 0, cursor: 5 },
      { kind: 'scan', runId: 'r', batchNo: 0, cursor: 'x'.repeat(5000) },
    ];
    for (const b of bad) expect(parseIndexJob(b), JSON.stringify(b)).toBeNull();
  });

  it('drops unknown extra fields', () => {
    expect(parseIndexJob({ kind: 'remove', pageId: '9', extra: 1 })).toEqual({ kind: 'remove', pageId: '9' });
  });
});

function setup() {
  const store = new FakeStore();
  const confluence = new FakeConfluence();
  const queue = new FakeQueue();
  const clock = new FakeClock();
  const svc = createIndexingServices({ store, confluence, queue, clock, extract: stubExtract, jira: new FakeJira() });
  return { store, confluence, queue, clock, ...svc };
}

describe('job runner', () => {
  it('page job: fetches and indexes the page', async () => {
    const { runner, confluence, store } = setup();
    confluence.addPage(bodyPage('10', { decisions: [{ localId: 'a', text: 'one' }] }));
    await runner.run({ kind: 'page', pageId: '10', reason: 'created', eventVersion: 1 });
    expect(await store.decisions.byPage('10')).toHaveLength(1);
  });

  it('page job: an event version we already hold is skipped without fetching', async () => {
    const { runner, confluence, store } = setup();
    confluence.addPage(bodyPage('10', { decisions: [{ localId: 'a', text: 'one' }] }, { versionNumber: 3 }));
    await runner.run({ kind: 'page', pageId: '10', reason: 'updated', eventVersion: 3 });
    confluence.calls.length = 0;
    await runner.run({ kind: 'page', pageId: '10', reason: 'updated', eventVersion: 3 });
    await runner.run({ kind: 'page', pageId: '10', reason: 'updated', eventVersion: 2 });
    expect(confluence.calls).toEqual([]);
    expect((await store.pages.get('10'))?.version).toBe(3);
    // a newer event does fetch
    await runner.run({ kind: 'page', pageId: '10', reason: 'updated', eventVersion: 4 });
    expect(confluence.calls).toEqual(['getPage']);
  });

  it('page job without an event version always fetches (reconcile, linked-stale)', async () => {
    const { runner, confluence } = setup();
    confluence.addPage(bodyPage('10', {}));
    await runner.run({ kind: 'page', pageId: '10', reason: 'reconcile' });
    expect(confluence.calls).toEqual(['getPage']);
  });

  it('page job: a missing page removes its records (after the re-check inside removePage)', async () => {
    const { runner, confluence, store } = setup();
    const p = bodyPage('10', { decisions: [{ localId: 'a', text: 'one' }] });
    await new Indexer({ store, confluence, clock: new FakeClock(), extract: stubExtract }).indexPage(p, 'event');
    await runner.run({ kind: 'page', pageId: '10', reason: 'updated' });
    expect(await store.decisions.byPage('10')).toEqual([]);
  });

  it('page job: a trashed page is removed', async () => {
    const { runner, confluence, store } = setup();
    const p = bodyPage('10', { decisions: [{ localId: 'a', text: 'one' }] });
    await runner.run({ kind: 'page', pageId: '10', reason: 'created' }); // page not in confluence: no-op
    confluence.addPage(p);
    await runner.run({ kind: 'page', pageId: '10', reason: 'created' });
    expect(await store.decisions.byPage('10')).toHaveLength(1);
    confluence.addPage({ ...p, status: 'trashed', versionNumber: 2 });
    await runner.run({ kind: 'page', pageId: '10', reason: 'updated' });
    expect(await store.decisions.byPage('10')).toEqual([]);
  });

  it('duplicate page jobs are idempotent', async () => {
    const { runner, confluence, store } = setup();
    confluence.addPage(bodyPage('10', { decisions: [{ localId: 'a', text: 'one', issueKeys: ['DL-1'] }] }));
    await runner.run({ kind: 'page', pageId: '10', reason: 'created' });
    const writes = { ...store.writes };
    await runner.run({ kind: 'page', pageId: '10', reason: 'created' });
    expect(store.writes).toEqual(writes);
  });

  it('remove job: does not delete a page that is still there', async () => {
    const { runner, confluence, store } = setup();
    confluence.addPage(bodyPage('10', { decisions: [{ localId: 'a', text: 'one' }] }));
    await runner.run({ kind: 'page', pageId: '10', reason: 'created' });
    await runner.run({ kind: 'remove', pageId: '10' });
    expect(await store.decisions.byPage('10')).toHaveLength(1);
    confluence.removePage('10');
    await runner.run({ kind: 'remove', pageId: '10' });
    expect(await store.decisions.byPage('10')).toEqual([]);
  });

  it('scan job: runs with the budget it is given', async () => {
    const store = new FakeStore();
    const budgets: number[] = [];
    const runner = createJobRunner({
      store,
      confluence: new FakeConfluence(),
      indexer: new Indexer({ store, confluence: new FakeConfluence(), clock: new FakeClock(), extract: stubExtract }),
      scan: { runJob: async (_j, b) => void budgets.push(b) },
    });
    await runner.run({ kind: 'scan', runId: 'r', batchNo: 0 });
    expect(budgets).toEqual([240_000]);
  });

  it('end to end: install -> scan -> page event -> remove, through the queue', async () => {
    const { scan, runner, queue, confluence, store, reconcile } = setup();
    for (let i = 1; i <= 12; i++) confluence.addPage(bodyPage(String(i), { decisions: [{ localId: 'a', text: `decision ${i}` }] }));
    await scan.start('install');
    for (let g = 0; g < 10; g++) {
      const jobs = queue.drain();
      if (jobs.length === 0) break;
      for (const j of jobs) await runner.run(j);
    }
    expect(store.decisionCount).toBe(12);
    expect((await store.kv.get<ScanState>(SCAN_STATE_KEY))?.state).toBe('done');

    confluence.removePage('3');
    await reconcile.run();
    for (const j of queue.drain()) await runner.run(j);
    expect(store.decisionCount).toBe(11);
    expect(await store.pages.get('3')).toBeUndefined();
  });
});
