// QueuePort on Forge Queues (design h): one queue `index`, one job at a time per installation.
import { Queue } from '@forge/events';
import { AppError } from '../contracts/errors';
import type { IndexJob, QueuePort } from '../contracts/ports';
import { log } from '../lib/log';

export const QUEUE_NAME = 'index';
/** Platform limit: events per push call (design c). */
const MAX_EVENTS_PER_PUSH = 50;
/** Platform limit: `delayInSeconds` (design c). */
const MAX_DELAY_SEC = 900;

export function createQueuePort(queue: Pick<Queue, 'push'> = new Queue({ key: QUEUE_NAME })): QueuePort {
  return {
    async push(jobs: IndexJob[], delaySec?: number) {
      if (jobs.length === 0) return;
      const delay =
        delaySec !== undefined && Number.isFinite(delaySec) && delaySec > 0
          ? Math.min(MAX_DELAY_SEC, Math.ceil(delaySec))
          : undefined;
      for (let i = 0; i < jobs.length; i += MAX_EVENTS_PER_PUSH) {
        const events = jobs.slice(i, i + MAX_EVENTS_PER_PUSH).map((job) => ({
          body: { ...job } as Record<string, unknown>,
          // The same key on every push is what serialises the jobs (limit 1).
          concurrency: { key: QUEUE_NAME, limit: 1 },
          ...(delay !== undefined ? { delayInSeconds: delay } : {}),
        }));
        try {
          await queue.push(events);
        } catch (e) {
          const name = e instanceof Error ? e.name : 'unknown';
          log('queue_push_fail', { code: name.slice(0, 40), n: events.length });
          const limited = name === 'RateLimitError';
          throw new AppError(limited ? 'RATE_LIMITED' : 'UPSTREAM_ERROR', 'queue push failed', true);
        }
      }
    },
  };
}
