// Deadlines for resolver and action calls: partial results beat a platform timeout.
import { AppError } from '../contracts/errors';

export type NowMs = () => number;

export class Deadline {
  readonly at: number; // epoch ms
  private readonly nowMs: NowMs;

  constructor(budgetMs: number, nowMs: NowMs = Date.now) {
    this.nowMs = nowMs;
    this.at = nowMs() + budgetMs;
  }

  remainingMs(): number {
    return Math.max(0, this.at - this.nowMs());
  }

  expired(): boolean {
    return this.remainingMs() <= 0;
  }

  /** Budget for one outbound call: the smaller of `capMs` and what is left, minus a safety margin. */
  callBudgetMs(capMs: number, marginMs = 500): number {
    return Math.max(0, Math.min(capMs, this.remainingMs() - marginMs));
  }
}

/** Rejects with UPSTREAM_TIMEOUT when `p` does not settle within `ms`. The timer is always cleared. */
export function withTimeout<T>(p: Promise<T>, ms: number, label = 'call'): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new AppError('UPSTREAM_TIMEOUT', `${label} timed out`, true)),
      Math.max(0, ms),
    );
  });
  return Promise.race([p, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}
