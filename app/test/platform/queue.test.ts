import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IndexJob } from '../../src/contracts/ports';
import { createQueuePort } from '../../src/platform/queue';
import { systemClock } from '../../src/platform/clock';

const job = (n: number): IndexJob => ({ kind: 'page', pageId: String(n), reason: 'updated', eventVersion: n });

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

describe('QueuePort', () => {
  it('pushes one event per job with concurrency key index / limit 1', async () => {
    const push = vi.fn().mockResolvedValue({ jobId: 'j' });
    await createQueuePort({ push }).push([job(1), { kind: 'remove', pageId: '2' }]);
    expect(push).toHaveBeenCalledTimes(1);
    expect(push.mock.calls[0]?.[0]).toEqual([
      { body: job(1), concurrency: { key: 'index', limit: 1 } },
      { body: { kind: 'remove', pageId: '2' }, concurrency: { key: 'index', limit: 1 } },
    ]);
  });

  it('adds delayInSeconds, rounded up and capped at 900', async () => {
    const push = vi.fn().mockResolvedValue({ jobId: 'j' });
    const q = createQueuePort({ push });
    await q.push([job(1)], 12.2);
    await q.push([job(1)], 5000);
    await q.push([job(1)], 0);
    await q.push([job(1)], Number.NaN);
    const delays = push.mock.calls.map((c) => c[0][0].delayInSeconds);
    expect(delays).toEqual([13, 900, undefined, undefined]);
  });

  it('splits more than 50 jobs into several pushes, in order', async () => {
    const push = vi.fn().mockResolvedValue({ jobId: 'j' });
    await createQueuePort({ push }).push(Array.from({ length: 120 }, (_, i) => job(i)));
    expect(push.mock.calls.map((c) => c[0].length)).toEqual([50, 50, 20]);
    expect(push.mock.calls[2]?.[0][19].body.pageId).toBe('119');
  });

  it('does nothing for no jobs', async () => {
    const push = vi.fn();
    await createQueuePort({ push }).push([]);
    expect(push).not.toHaveBeenCalled();
  });

  it('turns a failed push into a retryable AppError without the raw message', async () => {
    const push = vi.fn().mockRejectedValue(new Error('internal queue address 10.0.0.1'));
    const err = await createQueuePort({ push }).push([job(1)]).catch((e) => e);
    expect(err).toMatchObject({ name: 'AppError', code: 'UPSTREAM_ERROR', retryable: true });
    expect(err.message).not.toContain('10.0.0.1');
  });

  it('maps RateLimitError to RATE_LIMITED', async () => {
    const e = new Error('slow down');
    e.name = 'RateLimitError';
    const err = await createQueuePort({ push: vi.fn().mockRejectedValue(e) }).push([job(1)]).catch((x) => x);
    expect(err).toMatchObject({ code: 'RATE_LIMITED' });
  });
});

describe('systemClock', () => {
  it('reports epoch seconds and milliseconds', () => {
    const before = Date.now();
    const ms = systemClock.nowMs();
    expect(ms).toBeGreaterThanOrEqual(before);
    expect(Number.isInteger(systemClock.now())).toBe(true);
    expect(Math.abs(systemClock.now() - ms / 1000)).toBeLessThan(2);
  });
});
