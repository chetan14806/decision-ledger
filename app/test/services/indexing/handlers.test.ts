// Handlers for the indexing pipeline: event parsing, version skip, retry mapping, no-throw triggers.
import { InvocationErrorCode } from '@forge/events';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '../../../src/contracts/errors';
import { createIndexConsumer, retryFor, handler as consumerHandler } from '../../../src/handlers/indexConsumer';
import { createInstalledHandler } from '../../../src/handlers/installed';
import { createPageEventsHandler } from '../../../src/handlers/pageEvents';
import { createReconcileHandler } from '../../../src/handlers/reconcile';
import { createIndexingServices } from '../../../src/services/reconcile';
import { FakeClock, FakeConfluence, FakeJira, FakeQueue, FakeStore } from '../../fakes/core';
import { bodyPage, stubExtract } from '../../fakes/wp4';

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

function runtime() {
  const store = new FakeStore();
  const confluence = new FakeConfluence();
  const queue = new FakeQueue();
  const clock = new FakeClock();
  const ports = { store, confluence, queue, clock, extract: stubExtract, jira: new FakeJira() };
  const rt = { ports, ...createIndexingServices(ports) };
  return { store, confluence, queue, clock, rt, get: async () => rt };
}

const event = (id: unknown, version: unknown, eventType = 'avi:confluence:updated:page', type: unknown = 'page') => ({
  eventType, content: { id, type, version },
});

describe('on-page-event', () => {
  it('queues a page job with the event version and records the last event time', async () => {
    const { get, queue, store, clock } = runtime();
    await createPageEventsHandler(get)(event('4718593', 2, 'avi:confluence:created:page'), {});
    expect(queue.jobs).toEqual([{ kind: 'page', pageId: '4718593', reason: 'created', eventVersion: 2 }]);
    expect(await store.kv.get('status:lastEventAt')).toBe(clock.nowMs());
  });

  it('uses reason "updated" for update events and accepts version as { number }', async () => {
    const { get, queue } = runtime();
    await createPageEventsHandler(get)(event('5', { number: 7 }), {});
    expect(queue.jobs).toEqual([{ kind: 'page', pageId: '5', reason: 'updated', eventVersion: 7 }]);
  });

  it('skips an event whose version is not newer than the stored one', async () => {
    const { get, queue, store } = runtime();
    await store.pages.put({ pageId: '5', spaceId: '1', version: 4, decisionIds: [], issueKeys: [], indexedAt: 1 });
    await createPageEventsHandler(get)(event('5', 4), {});
    await createPageEventsHandler(get)(event('5', 3), {});
    expect(queue.jobs).toEqual([]);
    await createPageEventsHandler(get)(event('5', 5), {});
    expect(queue.jobs).toHaveLength(1);
  });

  it('queues without a version when the event has none', async () => {
    const { get, queue } = runtime();
    await createPageEventsHandler(get)(event('5', undefined), {});
    expect(queue.jobs).toEqual([{ kind: 'page', pageId: '5', reason: 'updated' }]);
  });

  it('ignores hostile or incomplete events without throwing', async () => {
    const { get, queue } = runtime();
    const h = createPageEventsHandler(get);
    for (const e of [undefined, null, {}, { content: {} }, event('../etc', 1), event({ x: 1 }, 1), event('', 1), event('5', 1, 'avi:confluence:updated:page', 'blogpost')]) {
      await expect(h(e, {})).resolves.toBeUndefined();
    }
    expect(queue.jobs).toEqual([]);
  });

  it('does not throw when the queue is down (reconcile catches up)', async () => {
    const { get, queue } = runtime();
    queue.failNext = new Error('down');
    await expect(createPageEventsHandler(get)(event('5', 1), {})).resolves.toBeUndefined();
  });

  it('does not throw when the runtime cannot be built', async () => {
    await expect(createPageEventsHandler(async () => { throw new Error('unwired'); })(event('5', 1), {})).resolves.toBeUndefined();
  });
});

describe('on-installed', () => {
  it('starts the first scan', async () => {
    const { get, queue } = runtime();
    await createInstalledHandler(get)({}, {});
    expect(queue.jobs).toHaveLength(1);
    expect(queue.jobs[0]).toMatchObject({ kind: 'scan', batchNo: 0 });
  });

  it('a second installed event does not start a second scan', async () => {
    const { get, queue } = runtime();
    await createInstalledHandler(get)({}, {});
    await createInstalledHandler(get)({}, {});
    expect(queue.jobs).toHaveLength(1);
  });

  it('never throws', async () => {
    await expect(createInstalledHandler(async () => { throw new Error('x'); })({}, {})).resolves.toBeUndefined();
  });
});

describe('reconcile handler', () => {
  it('runs the reconcile service', async () => {
    const { get, queue } = runtime();
    await createReconcileHandler(get)({}, {});
    expect(queue.jobs.some((j) => j.kind === 'scan')).toBe(true); // scan:state absent
  });

  it('never throws', async () => {
    const h = createReconcileHandler(async () => ({ reconcile: { run: async () => { throw new Error('x'); } } }) as never);
    await expect(h({}, {})).resolves.toBeUndefined();
  });
});

describe('index-worker (consumer)', () => {
  it('runs a page job from event.body', async () => {
    const { get, confluence, store } = runtime();
    confluence.addPage(bodyPage('10', { decisions: [{ localId: 'a', text: 'one' }] }));
    const r = await createIndexConsumer(get)({ body: { kind: 'page', pageId: '10', reason: 'created', eventVersion: 1 } });
    expect(r).toBeUndefined();
    expect(await store.decisions.byPage('10')).toHaveLength(1);
  });

  it('still reads event.payload from older runtimes', async () => {
    const run = vi.fn();
    await createIndexConsumer(async () => ({ runner: { run } }))({ payload: { kind: 'remove', pageId: '1' } });
    expect(run).toHaveBeenCalledWith({ kind: 'remove', pageId: '1' });
  });

  it('drops invalid payloads without retrying', async () => {
    const run = vi.fn();
    const c = createIndexConsumer(async () => ({ runner: { run } }));
    for (const e of [undefined, {}, { body: null }, { body: { kind: 'page', pageId: 'x', reason: 'created' } }, { payload: { kind: 'bogus' } }]) {
      expect(await c(e)).toBeUndefined();
    }
    expect(run).not.toHaveBeenCalled();
  });

  it('asks for a retry with Retry-After on a rate limit', async () => {
    const c = createIndexConsumer(async () => ({ runner: { run: async () => { throw new AppError('RATE_LIMITED', 'x', true, 42); } } }));
    const r = await c({ body: { kind: 'remove', pageId: '1' } });
    expect(r).toMatchObject({ _retry: true, retryOptions: { retryAfter: 42, retryReason: InvocationErrorCode.FUNCTION_UPSTREAM_RATE_LIMITED } });
  });

  it('retries 5xx-style and unknown errors after 60 s, but not non-retryable ones', async () => {
    const mk = (e: unknown) => createIndexConsumer(async () => ({ runner: { run: async () => { throw e; } } }));
    const payload = { body: { kind: 'remove', pageId: '1' } };
    expect(await mk(new AppError('UPSTREAM_ERROR', 'x', true))(payload)).toMatchObject({ retryOptions: { retryAfter: 60, retryReason: InvocationErrorCode.FUNCTION_RETRY_REQUEST } });
    expect(await mk(new AppError('UPSTREAM_TIMEOUT', 'x', true))(payload)).toMatchObject({ _retry: true });
    expect(await mk(new Error('kvs'))(payload)).toMatchObject({ _retry: true });
    expect(await mk(new AppError('FORBIDDEN', 'x', false))(payload)).toBeUndefined();
    expect(await mk(new AppError('BAD_INPUT', 'x'))(payload)).toBeUndefined();
  });

  it('retryFor clamps the wait to 1..900 s', () => {
    expect(retryFor(new AppError('RATE_LIMITED', 'x', true, 5000))).toMatchObject({ retryOptions: { retryAfter: 900 } });
    expect(retryFor(new AppError('RATE_LIMITED', 'x', true, 0.2))).toMatchObject({ retryOptions: { retryAfter: 1 } });
    expect(retryFor(new AppError('RATE_LIMITED', 'x', true))).toMatchObject({ retryOptions: { retryAfter: 60 } });
  });

  it('logs no content on failure', async () => {
    const spy = vi.spyOn(console, 'log');
    const c = createIndexConsumer(async () => ({ runner: { run: async () => { throw new AppError('UPSTREAM_ERROR', 'secret body text', true); } } }));
    await c({ body: { kind: 'remove', pageId: '1' } });
    const lines = spy.mock.calls.map((a) => String(a[0]));
    expect(lines.join('\n')).not.toContain('secret body text');
    expect(lines.some((l) => l.includes('index_job_failed') && l.includes('UPSTREAM_ERROR'))).toBe(true);
  });

  it('the exported handlers resolve without throwing for empty events (unwired platform is logged, not thrown)', async () => {
    await expect(consumerHandler({}, {})).resolves.toBeUndefined();
  });
});
