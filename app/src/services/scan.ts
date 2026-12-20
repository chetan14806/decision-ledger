// ScanService: the backfill that indexes every page the app can read (design f6, h).
// A scan is a chain of queue jobs. Each job works for at most `budgetMs`, saves its progress in
// `scan:state`, then pushes the next job. There are no locks: a newer runId supersedes an older run.
import type { Clock, ConfluencePort, QueuePort, Store } from '../contracts/ports';
import type { IndexerService, ScanService } from '../contracts/services';
import type { AdminStatus } from '../contracts/types';
import { isAppError } from '../contracts/errors';
import { LIMITS } from '../config/limits';
import { EXTRACTOR_VERSION, noopLog, type LogFn } from './indexer';

export const SCAN_STATE_KEY = 'scan:state';

/** Stored at `scan:state`. All times are epoch milliseconds. */
export interface ScanState {
  runId: string;
  state: 'running' | 'done' | 'error';
  startedAt: number;
  heartbeatAt: number;
  finishedAt?: number;
  /** Number of the next job expected. Jobs with a lower number are duplicates of finished work. */
  batchNo: number;
  cursor?: string;
  pagesSeen: number;
  decisions: number;
  capped: boolean;
  lastError?: string;
  /** EXTRACTOR_VERSION the scan ran with; reconcile rescans when the code's version is newer (judge round 2). */
  extractorVersion?: number;
}

export interface ScanDeps {
  store: Store;
  confluence: Pick<ConfluencePort, 'listPages' | 'getPage'>;
  queue: QueuePort;
  indexer: IndexerService;
  clock: Clock;
  log?: LogFn;
  /** Overridable in tests; the default is a random UUID. */
  newRunId?: () => string;
  limits?: { backfillMaxPages: number; scanListLimit: number; scanStaleMin: number };
}

type ScanJob = { kind: 'scan'; runId: string; cursor?: string; batchNo: number };

/** Thrown inside runJob when `scan:state` now belongs to another run. */
class Superseded extends Error {}

export class Scanner implements ScanService {
  private readonly log: LogFn;
  private readonly limits: NonNullable<ScanDeps['limits']>;

  constructor(private readonly deps: ScanDeps) {
    this.log = deps.log ?? noopLog;
    this.limits = deps.limits ?? LIMITS;
  }

  async start(trigger: 'install' | 'manual' | 'resume' | 'upgrade') {
    const { store, queue, clock } = this.deps;
    const now = clock.nowMs();
    const cur = await store.kv.get<ScanState>(SCAN_STATE_KEY);
    if (cur && cur.state === 'running' && now - cur.heartbeatAt < this.limits.scanStaleMin * 60_000) {
      return { started: false, reason: 'ALREADY_RUNNING' as const };
    }

    const runId = this.deps.newRunId ? this.deps.newRunId() : globalThis.crypto.randomUUID();
    // "resume" continues where an abandoned run stopped; the other triggers start from the newest page.
    const carry = trigger === 'resume' && cur?.cursor ? cur : undefined;
    const state: ScanState = {
      runId,
      state: 'running',
      startedAt: now,
      heartbeatAt: now,
      batchNo: 0,
      pagesSeen: carry?.pagesSeen ?? 0,
      decisions: carry?.decisions ?? 0,
      capped: false,
      extractorVersion: EXTRACTOR_VERSION,
    };
    if (carry?.cursor) state.cursor = carry.cursor;
    await store.kv.set(SCAN_STATE_KEY, state);

    const job: ScanJob = { kind: 'scan', runId, batchNo: 0 };
    if (carry?.cursor) job.cursor = carry.cursor;
    try {
      await queue.push([job]);
    } catch (e) {
      // Do not leave a "running" scan that blocks Rescan for 15 minutes.
      await store.kv.set(SCAN_STATE_KEY, { ...state, state: 'error', lastError: 'QUEUE_PUSH_FAILED' });
      throw e;
    }
    this.log('scan_started', { runId, trigger });
    return { started: true };
  }

  async runJob(job: ScanJob, budgetMs: number): Promise<void> {
    const { store, confluence, queue, indexer, clock } = this.deps;
    const state = await store.kv.get<ScanState>(SCAN_STATE_KEY);
    if (!state || state.runId !== job.runId) {
      this.log('scan_superseded', { runId: job.runId });
      return;
    }
    if (state.state !== 'running') return; // a duplicate delivery after the scan finished
    if (job.batchNo < state.batchNo) {
      this.log('scan_duplicate_job', { runId: job.runId, batchNo: job.batchNo });
      return;
    }

    const startedAt = clock.nowMs();
    let cursor = job.cursor;
    let pagesSeen = state.pagesSeen;
    let decisions = state.decisions;
    let restarted = false;
    let batches = 0;
    let finished = false;
    let capped = false;

    try {
      for (;;) {
        if (pagesSeen >= this.limits.backfillMaxPages) {
          capped = true; // only reached while there was still a next cursor
          break;
        }
        // Always do one batch per job so a tiny budget cannot loop without progress.
        if (batches > 0 && clock.nowMs() - startedAt >= budgetMs) break;

        let res: Awaited<ReturnType<ConfluencePort['listPages']>>;
        try {
          const q: { cursor?: string; limit: number; withBody: boolean } = {
            limit: Math.min(this.limits.scanListLimit, this.limits.backfillMaxPages - pagesSeen),
            withBody: true,
          };
          if (cursor !== undefined) q.cursor = cursor;
          res = await confluence.listPages(q);
        } catch (e) {
          // A cursor the API no longer accepts (a 400/404, so a non-retryable error that is not an auth failure):
          // start again from the newest page. The version guard keeps the second pass cheap.
          if (cursor !== undefined && !restarted && isAppError(e) && !e.retryable && e.code !== 'FORBIDDEN') {
            restarted = true;
            cursor = undefined;
            pagesSeen = 0;
            decisions = 0;
            this.log('scan_cursor_restart', { runId: job.runId });
            continue;
          }
          throw e;
        }

        for (const listed of res.pages) {
          let page = listed;
          if (page.adf === null && page.bodyBytes === 0) {
            // The list carried no body (fallback path), or the page is empty: fetch it on its own.
            const full = await confluence.getPage(page.pageId, true);
            if (!full) {
              pagesSeen++;
              continue; // deleted while we were scanning
            }
            page = full;
          }
          const r = await indexer.indexPage(page, 'scan');
          decisions += r.decisions;
          pagesSeen++;
        }
        cursor = res.next;
        batches++;
        await this.saveProgress(job.runId, { cursor, pagesSeen, decisions, lastError: undefined });
        if (cursor === undefined) {
          finished = true;
          break;
        }
      }

      if (finished || capped) {
        await this.saveProgress(job.runId, {
          cursor: undefined,
          pagesSeen,
          decisions,
          capped,
          state: 'done',
          lastError: undefined,
          finishedAt: clock.nowMs(),
          batchNo: job.batchNo + 1,
        });
        this.log('scan_done', { runId: job.runId, pages: pagesSeen, decisions, capped });
        return;
      }

      // Budget used up: hand over to the next job. Push first, then record it; if the record fails
      // the retry of this job pushes a twin, and the twin is rejected by the batch number.
      await queue.push([{ kind: 'scan', runId: job.runId, batchNo: job.batchNo + 1, ...(cursor !== undefined ? { cursor } : {}) }]);
      await this.saveProgress(job.runId, { cursor, pagesSeen, decisions, batchNo: job.batchNo + 1 });
      this.log('scan_yield', { runId: job.runId, batchNo: job.batchNo + 1, pages: pagesSeen });
    } catch (e) {
      if (e instanceof Superseded) {
        this.log('scan_superseded', { runId: job.runId });
        return;
      }
      const code = isAppError(e) ? e.code : 'INTERNAL';
      const retryable = !isAppError(e) || e.retryable;
      try {
        await this.saveProgress(job.runId, {
          lastError: code,
          ...(retryable ? {} : { state: 'error' as const, finishedAt: clock.nowMs() }),
        });
      } catch {
        // Best effort: the original error matters more.
      }
      this.log('scan_error', { runId: job.runId, code });
      // Non-retryable failures end the scan here (the admin page shows the error); the rest is retried by the platform.
      if (!retryable) return;
      throw e;
    }
  }

  async status(): Promise<AdminStatus['scan']> {
    const s = await this.deps.store.kv.get<ScanState>(SCAN_STATE_KEY);
    if (!s) return { state: 'idle', pagesSeen: 0, decisions: 0, capped: false };
    const out: AdminStatus['scan'] = {
      state: s.state,
      runId: s.runId,
      pagesSeen: s.pagesSeen,
      decisions: s.decisions,
      heartbeatAt: s.heartbeatAt,
      capped: s.capped,
    };
    if (s.finishedAt !== undefined) out.finishedAt = s.finishedAt;
    if (s.lastError !== undefined) out.lastError = s.lastError;
    return out;
  }

  /** Re-reads the state so a rescan started meanwhile is never overwritten; refreshes the heartbeat. */
  private async saveProgress(
    runId: string,
    patch: Partial<Omit<ScanState, 'runId' | 'startedAt' | 'heartbeatAt'>>,
  ): Promise<void> {
    const { store, clock } = this.deps;
    const cur = await store.kv.get<ScanState>(SCAN_STATE_KEY);
    if (!cur || cur.runId !== runId) throw new Superseded();
    const next: ScanState = { ...cur, heartbeatAt: clock.nowMs() };
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) delete (next as unknown as Record<string, unknown>)[k];
      else (next as unknown as Record<string, unknown>)[k] = v;
    }
    await store.kv.set(SCAN_STATE_KEY, next);
  }
}
