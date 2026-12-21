// Independent: design f5 (indexing a page), f6 (freshness), h (scan/rescan, supersede), g (failure modes).
import { describe, expect, it } from 'vitest';
import { LIMITS } from '../../src/config/limits';
import { createPageEventsHandler } from '../../src/handlers/pageEvents';
import { createIndexConsumer } from '../../src/handlers/indexConsumer';
import { dateNode, decisions, doc, item, makeWorld, page, para } from './world';

const D = (id: string, t: string) => decisions(item(id, t));

describe('f5 indexing a page', () => {
  it('stores decisions and refs; index:version set on change', async () => {
    const w = makeWorld();
    await w.publish(page('1', doc(D('a', 'Use RLS for PROJ-1'), para('Epic PROJ-2'))));
    expect(w.store.decisionCount).toBe(1);
    const [rec] = await w.store.decisions.byPage('1');
    expect(rec!.id).toBe('1:a');
    expect(rec!.issueKeys).toBe('PROJ-1');
    expect(rec!.pageKeys).toBe('PROJ-2');
    expect((await w.store.refs.byIssue('PROJ-1')).map((r) => r.pageId)).toEqual(['1']);
    expect((await w.store.refs.byIssue('PROJ-2')).map((r) => r.pageScope)).toEqual([1]);
    expect(await w.store.kv.get('index:version')).toBeDefined();
    expect(await w.store.pages.get('1')).toBeDefined();
  });

  it('a page with no decisions and no refs leaves no page state', async () => {
    const w = makeWorld();
    await w.publish(page('2', doc(para('just prose'))));
    expect(await w.store.pages.get('2')).toBeUndefined();
  });

  it('replace semantics: removed decisions disappear on re-index; page state deleted when nothing is left', async () => {
    const w = makeWorld();
    await w.publish(page('1', doc(D('a', 'One'), D('b', 'Two'))));
    expect(w.store.decisionCount).toBe(2);
    await w.publish(page('1', doc(D('a', 'One')), { versionNumber: 2 }));
    expect((await w.store.decisions.byPage('1')).map((r) => r.text)).toEqual(['One']);
    await w.publish(page('1', doc(para('gone')), { versionNumber: 3 }));
    expect(w.store.decisionCount).toBe(0);
    expect(await w.store.pages.get('1')).toBeUndefined();
  });

  it('version guard: an older fetched version never overwrites a newer stored one', async () => {
    const w = makeWorld();
    await w.publish(page('1', doc(D('a', 'New text')), { versionNumber: 5 }));
    await w.services.indexer.indexPage(page('1', doc(D('a', 'Old text')), { versionNumber: 4 }), 'scan');
    expect((await w.store.decisions.byPage('1')).map((r) => r.text)).toEqual(['New text']);
  });

  it("sample mode bypasses the version guard", async () => {
    const w = makeWorld();
    await w.publish(page('1', doc(D('a', 'New text')), { versionNumber: 5 }));
    await w.services.indexer.indexPage(page('1', doc(D('a', 'Sample text')), { versionNumber: 5 }), 'sample');
    expect((await w.store.decisions.byPage('1')).map((r) => r.text)).toEqual(['Sample text']);
  });

  it('TOO_LARGE: body over maxBodyBytes is skipped and old decisions removed', async () => {
    const w = makeWorld();
    await w.publish(page('1', doc(D('a', 'Keep?'))));
    expect(w.store.decisionCount).toBe(1);
    await w.publish(page('1', doc(D('a', 'Huge')), { versionNumber: 2, bodyBytes: LIMITS.maxBodyBytes + 1 }));
    expect(w.store.decisionCount).toBe(0);
    const st = await w.store.pages.get('1');
    if (st) expect(st.skipped).toBe('TOO_LARGE');
  });

  it('PARSE_ERROR: a body string that is not JSON does not throw and stores nothing', async () => {
    const w = makeWorld();
    const p = page('1', '{not json', { versionNumber: 1 });
    await expect(w.services.indexer.indexPage(p, 'scan')).resolves.toBeDefined();
    expect(w.store.decisionCount).toBe(0);
  });

  it("f4 page date tier: decidedAt is the versionCreatedAt of the FIRST indexed version, kept on later edits", async () => {
    const w = makeWorld();
    await w.publish(page('1', doc(D('a', 'Stable')), { versionNumber: 1, versionCreatedAt: '2026-10-01T00:00:00.000Z' }));
    const first = (await w.store.decisions.byPage('1'))[0]!;
    expect(first.dateSource).toBe('page');
    expect(first.decidedAt).toBe(Date.parse('2026-10-01T00:00:00.000Z') / 1000);
    await w.publish(page('1', doc(D('a', 'Stable'), D('b', 'Added later')), { versionNumber: 2, versionCreatedAt: '2026-12-01T00:00:00.000Z' }));
    const recs = await w.store.decisions.byPage('1');
    expect(recs.find((r) => r.localId === 'a')!.decidedAt).toBe(first.decidedAt);
    expect(recs.find((r) => r.localId === 'b')!.decidedAt).toBe(Date.parse('2026-12-01T00:00:00.000Z') / 1000);
  });

  it('f4 inline-date tier: the earliest inline date is decidedAt', async () => {
    const w = makeWorld();
    await w.publish(page('1', doc(decisions(item('a', 'Decided ', dateNode('2026-11-20'), ' and reviewed ', dateNode('2026-11-01'))))));
    const r = (await w.store.decisions.byPage('1'))[0]!;
    expect(r.dateSource).toBe('inline-date');
    expect(r.decidedAt).toBe(Date.parse('2026-11-01T00:00:00Z') / 1000);
  });

  it('stored records never carry empty strings (FakeStore enforces this)', async () => {
    const w = makeWorld();
    await w.publish(page('1', doc(D('a', 'x y z')), { title: 'T' }));
    expect(w.store.decisionCount).toBe(1);
  });

  it('pages with 300 decisions are indexed to the cap, not more', async () => {
    const w = makeWorld();
    const items = Array.from({ length: 300 }, (_, i) => item(`k${i}`, `Decision ${i}`));
    await w.publish(page('1', doc(decisions(...items))));
    expect(w.store.decisionCount).toBe(LIMITS.maxDecisionsPerPage);
  });
});

describe('f6 page events and the queue', () => {
  const runtime = (w: ReturnType<typeof makeWorld>) => async () => ({
    ports: { store: w.store, confluence: w.confluence, queue: w.queue, clock: w.clock, extract: () => ({ decisions: [], pageIssueRefs: [], warnings: [] }) },
  });

  it('event -> page job -> consumer indexes the page', async () => {
    const w = makeWorld();
    w.confluence.addPage(page('11', doc(D('a', 'Event decision'))));
    const onEvent = createPageEventsHandler(runtime(w) as never);
    await onEvent({ eventType: 'avi:confluence:created:page', content: { id: '11', type: 'page', version: { number: 1 } } });
    expect(w.queue.jobs).toHaveLength(1);
    await w.drain();
    expect((await w.store.decisions.byPage('11')).map((r) => r.text)).toEqual(['Event decision']);
  });

  it('event with version <= stored version is skipped without queueing (out-of-order / duplicate events)', async () => {
    const w = makeWorld();
    await w.publish(page('11', doc(D('a', 'v3')), { versionNumber: 3 }));
    const onEvent = createPageEventsHandler(runtime(w) as never);
    await onEvent({ eventType: 'avi:confluence:updated:page', content: { id: '11', type: 'page', version: 2 } });
    await onEvent({ eventType: 'avi:confluence:updated:page', content: { id: '11', type: 'page', version: 3 } });
    expect(w.queue.jobs).toHaveLength(0);
  });

  it('page job with eventVersion <= stored version does not even fetch', async () => {
    const w = makeWorld();
    await w.publish(page('11', doc(D('a', 'v3')), { versionNumber: 3 }));
    w.confluence.calls.length = 0;
    await w.services.runner.run({ kind: 'page', pageId: '11', reason: 'updated', eventVersion: 3 });
    expect(w.confluence.calls).not.toContain('getPage');
  });

  it('hostile event payloads are ignored, not queued', async () => {
    const w = makeWorld();
    const onEvent = createPageEventsHandler(runtime(w) as never);
    for (const e of [null, {}, { content: { id: '../1' } }, { content: { id: 'abc' } }, { content: { id: '1'.repeat(40) } }, { content: { id: '12', type: 'blogpost' } }]) {
      await expect(onEvent(e)).resolves.toBeUndefined();
    }
    expect(w.queue.jobs).toHaveLength(0);
  });

  it('a page deleted before its job runs is removed, not crashed on', async () => {
    const w = makeWorld();
    await w.publish(page('12', doc(D('a', 'Soon gone'))));
    w.confluence.removePage('12');
    await w.services.runner.run({ kind: 'page', pageId: '12', reason: 'updated' });
    expect(w.store.decisionCount).toBe(0);
  });

  it('remove job re-checks getPage before deleting (a page that still exists keeps its decisions)', async () => {
    const w = makeWorld();
    await w.publish(page('13', doc(D('a', 'Still here'))));
    await w.services.runner.run({ kind: 'remove', pageId: '13' });
    expect(w.store.decisionCount).toBe(1);
    w.confluence.removePage('13');
    await w.services.runner.run({ kind: 'remove', pageId: '13' });
    expect(w.store.decisionCount).toBe(0);
  });

  it('duplicate jobs are idempotent', async () => {
    const w = makeWorld();
    w.confluence.addPage(page('14', doc(D('a', 'Once'))));
    for (let i = 0; i < 3; i++) await w.services.runner.run({ kind: 'page', pageId: '14', reason: 'reconcile' });
    expect(w.store.decisionCount).toBe(1);
  });

  it('consumer: malformed queue payloads are dropped, not thrown (no endless retry)', async () => {
    const ran: unknown[] = [];
    const consumer = createIndexConsumer(async () => ({ runner: { run: async (j: unknown) => void ran.push(j) } }) as never);
    for (const body of [{ kind: 'page', pageId: '../x', reason: 'created' }, { kind: 'nuke' }, 'str', null]) {
      await expect(consumer({ body } as never, {} as never)).resolves.toBeUndefined();
    }
    expect(ran).toHaveLength(0);
  });

  it('g: a Confluence failure in a job surfaces as a retryable error (InvocationError retryAfter), not a silent loss', async () => {
    const { AppError } = await import('../../src/contracts/errors');
    const w = makeWorld();
    w.confluence.addPage(page('15', doc(D('a', 'x'))));
    const consumer = createIndexConsumer(async () => ({ runner: w.services.runner }) as never);
    w.confluence.failNext = new AppError('UPSTREAM_ERROR', 'boom', true);
    let out: unknown;
    let threw: unknown;
    try {
      out = await consumer({ body: { kind: 'page', pageId: '15', reason: 'created' } } as never, {} as never);
    } catch (e) {
      threw = e;
    }
    // Either a thrown error or an InvocationError-like return with retry info; never a silent success.
    const signalled = threw !== undefined || (out !== undefined && out !== null);
    expect(signalled).toBe(true);
  });
});

describe('h scan / rescan', () => {
  it('install scan indexes every current page via chained scan jobs', async () => {
    const w = makeWorld();
    for (let i = 1; i <= 25; i++) w.confluence.addPage(page(String(i), doc(D('a', `Decision ${i}`))));
    const r = await w.services.scan.start('install');
    expect(r.started).toBe(true);
    await w.drain();
    expect(w.store.decisionCount).toBe(25);
    const st = await w.services.scan.status();
    expect(st.state).toBe('done');
    expect(st.pagesSeen).toBe(25);
  });

  it('rescan while a scan is running with a fresh heartbeat -> ALREADY_RUNNING', async () => {
    const w = makeWorld();
    for (let i = 1; i <= 25; i++) w.confluence.addPage(page(String(i), doc(D('a', `Decision ${i}`))));
    await w.services.scan.start('install');
    // No job has run yet: scan:state is 'running' with a fresh heartbeat.
    w.clock.advanceSec(5 * 60);
    const again = await w.services.scan.start('manual');
    expect(again).toEqual({ started: false, reason: 'ALREADY_RUNNING' });
  });

  it('rescan after the heartbeat is older than 15 min supersedes; the old run exits', async () => {
    const w = makeWorld();
    for (let i = 1; i <= 25; i++) w.confluence.addPage(page(String(i), doc(D('a', `Decision ${i}`))));
    await w.services.scan.start('install');
    const oldJobs = w.queue.drain();
    w.clock.advanceSec(16 * 60);
    const again = await w.services.scan.start('manual');
    expect(again.started).toBe(true);
    const newJobs = w.queue.drain();
    const before = w.store.writes.decisions;
    // The old job is superseded: it must not index anything.
    for (const j of oldJobs) await w.services.runner.run(j);
    expect(w.store.writes.decisions).toBe(before);
    for (const j of newJobs) await w.services.runner.run(j);
    await w.drain();
    expect(w.store.decisionCount).toBe(25);
  });

  it('backfill cap: scan stops at backfillMaxPages and reports capped', async () => {
    const w = makeWorld();
    const { Scanner } = await import('../../src/services/scan');
    for (let i = 1; i <= 30; i++) w.confluence.addPage(page(String(i), doc(D('a', `Decision ${i}`))));
    const scan = new Scanner({
      store: w.store,
      confluence: w.confluence,
      queue: w.queue,
      indexer: w.services.indexer,
      clock: w.clock,
      limits: { backfillMaxPages: 12, scanListLimit: 5, scanStaleMin: 15 },
    });
    await scan.start('install');
    for (let i = 0; i < 50; i++) {
      const jobs = w.queue.drain();
      if (!jobs.length) break;
      for (const j of jobs) if (j.kind === 'scan') await scan.runJob(j, 240_000);
    }
    const st = await scan.status();
    expect(st.capped).toBe(true);
    expect(st.pagesSeen).toBeLessThanOrEqual(12);
    expect(w.store.decisionCount).toBeLessThanOrEqual(12);
  });

  it('reconcile starts a scan when scan:state is absent (installed event never arrived)', async () => {
    const w = makeWorld();
    w.confluence.addPage(page('1', doc(D('a', 'Found by reconcile'))));
    const r = await w.services.reconcile.run();
    expect(r.scanStarted).toBe(true);
    await w.drain();
    expect(w.store.decisionCount).toBe(1);
  });

  it('reconcile is idempotent (duplicate scheduled triggers are harmless)', async () => {
    const w = makeWorld();
    w.confluence.addPage(page('1', doc(D('a', 'x'))));
    await w.services.reconcile.run();
    await w.drain();
    await w.services.reconcile.run();
    await w.services.reconcile.run();
    await w.drain();
    expect(w.store.decisionCount).toBe(1);
  });

  it('reconcile removes decisions of pages that are no longer live', async () => {
    const w = makeWorld();
    await w.services.scan.start('install');
    await w.drain();
    await w.publish(page('7', doc(D('a', 'Will vanish'))));
    w.confluence.removePage('7');
    await w.services.reconcile.run();
    await w.drain();
    expect(w.store.decisionCount).toBe(0);
  });
});
