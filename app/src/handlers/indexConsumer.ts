// Manifest function `index-worker` (queue `index`, 900 s). Owner: WP4 (indexing pipeline).
// Runs page, remove and scan jobs one at a time (the queue has concurrency 1 per install).
import { InvocationError, InvocationErrorCode } from '@forge/events';
import { isAppError } from '../contracts/errors';
import { LIMITS } from '../config/limits';
import { extractPage } from '../core/adf';
import { log } from '../lib/log';
import { createIndexingServices, type IndexingPorts } from '../services/reconcile';
import { parseIndexJob, type ExtractFn } from '../services/indexer';

/** WP1's extractor bound to the project limits; `loadPorts` passes this as `extract`. */
export const extract: ExtractFn = (adf, meta) => extractPage(adf, meta, LIMITS);

export type IndexingRuntime = { ports: IndexingPorts } & ReturnType<typeof createIndexingServices>;

/** Real adapters for background work: 20 s calls, no in-process retries (the queue retries via InvocationError). */
async function loadPorts(): Promise<IndexingPorts> {
  const { createPlatform } = await import('../platform'); // loaded on first use, not at import time
  const p = createPlatform('job');
  return { store: p.store, confluence: p.confluence, queue: p.queue, jira: p.jira, clock: p.clock, extract };
}

let runtime: Promise<IndexingRuntime> | undefined;

/** One runtime per warm function instance, so the corpus cache and the adapters are reused. */
export function getIndexingRuntime(): Promise<IndexingRuntime> {
  runtime ??= loadPorts().then(
    (ports) => ({ ports, ...createIndexingServices({ ...ports, log: ports.log ?? log }) }),
    (e: unknown) => {
      runtime = undefined; // allow a later invocation to try again
      throw e;
    },
  );
  return runtime;
}

const DEFAULT_RETRY_SEC = 60;
const MAX_RETRY_SEC = 900;

/** Maps a failure to a platform retry request, or undefined when retrying cannot help. */
export function retryFor(e: unknown): InvocationError | undefined {
  if (isAppError(e) && !e.retryable) return undefined;
  const sec = Math.min(MAX_RETRY_SEC, Math.max(1, Math.ceil(isAppError(e) && e.retryAfterSec ? e.retryAfterSec : DEFAULT_RETRY_SEC)));
  const reason =
    isAppError(e) && e.code === 'RATE_LIMITED'
      ? InvocationErrorCode.FUNCTION_UPSTREAM_RATE_LIMITED
      : InvocationErrorCode.FUNCTION_RETRY_REQUEST;
  return new InvocationError({ retryAfter: sec, retryReason: reason });
}

export function createIndexConsumer(getRuntime: () => Promise<Pick<IndexingRuntime, 'runner'>> = getIndexingRuntime) {
  return async (event: unknown, _context?: unknown): Promise<InvocationError | undefined> => {
    // Forge delivers the pushed job as `event.body` (`payload` in older runtimes).
    const e = event as { body?: unknown; payload?: unknown } | null | undefined;
    const job = parseIndexJob(e?.body ?? e?.payload);
    if (!job) {
      log('index_job_invalid'); // retrying a malformed job can never succeed
      return undefined;
    }
    const started = Date.now();
    try {
      const { runner } = await getRuntime();
      await runner.run(job);
      log('index_job_done', { kind: job.kind, ms: Date.now() - started });
      return undefined;
    } catch (e) {
      const retry = retryFor(e);
      log('index_job_failed', {
        kind: job.kind,
        code: isAppError(e) ? e.code : 'INTERNAL',
        retry: retry !== undefined,
        ms: Date.now() - started,
      });
      return retry;
    }
  };
}

export const handler = createIndexConsumer();
