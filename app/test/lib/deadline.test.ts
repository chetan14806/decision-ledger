import { describe, expect, it, vi } from 'vitest';
import { Deadline, withTimeout } from '../../src/lib/deadline';
import { FakeClock } from '../fakes/core';

describe('Deadline', () => {
  it('counts down with the injected clock', () => {
    const clock = new FakeClock(1000);
    const d = new Deadline(20_000, () => clock.nowMs());
    expect(d.at).toBe(21_000);
    expect(d.remainingMs()).toBe(20_000);
    clock.advanceMs(15_000);
    expect(d.remainingMs()).toBe(5_000);
    expect(d.expired()).toBe(false);
    clock.advanceMs(6_000);
    expect(d.remainingMs()).toBe(0);
    expect(d.expired()).toBe(true);
  });
  it('callBudgetMs is capped by the call cap and by what is left', () => {
    const clock = new FakeClock(0);
    const d = new Deadline(10_000, () => clock.nowMs());
    expect(d.callBudgetMs(8_000)).toBe(8_000);
    clock.advanceMs(5_000);
    expect(d.callBudgetMs(8_000)).toBe(4_500);
    clock.advanceMs(5_000);
    expect(d.callBudgetMs(8_000)).toBe(0);
  });
});

describe('withTimeout', () => {
  it('returns the value when it settles in time', async () => {
    await expect(withTimeout(Promise.resolve(7), 50)).resolves.toBe(7);
  });
  it('passes the original error through', async () => {
    await expect(withTimeout(Promise.reject(new Error('boom')), 50)).rejects.toThrow('boom');
  });
  it('rejects with a retryable UPSTREAM_TIMEOUT when too slow', async () => {
    vi.useFakeTimers();
    try {
      const p = withTimeout(new Promise<number>(() => {}), 1000, 'jira');
      const assertion = expect(p).rejects.toMatchObject({ code: 'UPSTREAM_TIMEOUT', retryable: true, message: 'jira timed out' });
      await vi.advanceTimersByTimeAsync(1000);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });
  it('clears its timer when the call wins', async () => {
    vi.useFakeTimers();
    try {
      await withTimeout(Promise.resolve(1), 1000);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
