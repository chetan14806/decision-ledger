// Daily reconcile: the safety net behind page events and the backfill (design f6).
//  1. Start a scan if none ever ran (the installed event may have been missed), one stalled, or the last finished
//     scan used an older extractor (pages unchanged since then would otherwise keep their old records).
//  2. Queue page jobs for pages modified since the watermark.
//  3. Queue remove jobs for stored decisions whose page no longer exists.
//  4. Warm the Jira project-key cache.
// No locks: every job it queues is idempotent, and a scheduled trigger may fire twice.
import type { Clock, ConfluencePort, IndexJob, JiraPort, QueuePort, Store } from '../contracts/ports';
import type { IndexerService, ScanService } from '../contracts/services';
import { isAppError } from '../contracts/errors';
import { LIMITS } from '../config/limits';
import { Corpus } from './corpus';
import { createJobRunner, EXTRACTOR_VERSION, Indexer, noopLog, type ExtractFn, type LogFn } from './indexer';
import { SCAN_STATE_KEY, Scanner, type ScanState } from './scan';

export const RECONCILE_KEY = 'reconcile:watermark';

/** Stored at `reconcile:watermark`. `ranAtMs` feeds the admin page's "last reconcile". */
export interface ReconcileState {
  watermarkMs: number;
  ranAtMs: number;
}

export const RECONCILE_LIST_LIMIT = 50;
export const RECONCILE_MAX_PAGES = 250;
export const WATERMARK_OVERLAP_MS = 60 * 60_000; // re-look at the last hour: events and clocks are not exact
export const SCAN_RESUME_AFTER_MIN = 30; // f6: a scan with a heartbeat older than this is restarted
const LIVENESS_CHUNK = 250; // `id` filter limit of GET /pages
const PUSH_CHUNK = 50; // queue limit per push

export interface ReconcileResult {
  scanStarted: boolean;
  queued: number;
  removed: number;
  capped: boolean;
}

export interface ReconcileDeps {
  store: Store;
  confluence: Pick<ConfluencePort, 'listPages' | 'liveVersions'>;
  queue: QueuePort;
  scan: Pick<ScanService, 'start'>;
  clock: Clock;
  /** `refreshProjectKeys` (the real adapter) re-reads Jira now; plain `projectKeys` may serve a cached list. */
  jira?: Pick<JiraPort, 'projectKeys'> & { refreshProjectKeys?: () => Promise<string[]> };
  log?: LogFn;
}

export class Reconciler {
  private readonly log: LogFn;

  constructor(private readonly deps: ReconcileDeps) {
    this.log = deps.log ?? noopLog;
  }

  async run(): Promise<ReconcileResult> {
    const result: ReconcileResult = { scanStarted: false, queued: 0, removed: 0, capped: false };
    const { store, clock } = this.deps;
    const nowMs = clock.nowMs();

    // The scan state as it was before this run may start a new scan (read here so a seed is never taken from it).
    let finishedScanStartMs: number | undefined;

    await this.step('scan_check', async () => {
      const s = await store.kv.get<ScanState>(SCAN_STATE_KEY);
      if (s && s.state === 'done' && s.startedAt > 0) finishedScanStartMs = s.startedAt;
      const stalled = s && s.state === 'running' && nowMs - s.heartbeatAt > SCAN_RESUME_AFTER_MIN * 60_000;
      if (!s || stalled) {
        const r = await this.deps.scan.start(s ? 'resume' : 'install');
        result.scanStarted = r.started;
      } else if (s.state === 'done' && (s.extractorVersion ?? 0) < EXTRACTOR_VERSION) {
        // The version guard re-reads every page indexed by an older extractor; current pages are skipped cheaply.
        const r = await this.deps.scan.start('upgrade');
        result.scanStarted = r.started;
      }
    });

    const prev = await store.kv.get<ReconcileState>(RECONCILE_KEY).catch(() => undefined);
    // The first reconcile after a completed scan has no watermark. Everything modified before that scan started was
    // indexed by it, so the scan's start time is the watermark. Without this the first run lists up to 250 pages
    // with no cutoff, looks "capped" on a bigger site, and restarts a full scan for nothing (design f6).
    // Pages changed since then are still listed (plus the one-hour overlap), so genuinely missed pages are caught.
    const seedMs = prev?.watermarkMs === undefined ? finishedScanStartMs : undefined;
    const startMs = prev?.watermarkMs ?? seedMs;
    let watermarkMs = startMs ?? 0;

    await this.step('recent_pages', async () => {
      const r = await this.queueRecentPages(startMs);
      result.queued = r.queued;
      result.capped = r.capped;
      if (r.newest > watermarkMs) watermarkMs = r.newest;
      // More changed pages than one run handles: let a full scan catch up (the version guard keeps it cheap).
      if (r.capped && !result.scanStarted) {
        const s = await this.deps.scan.start('resume');
        result.scanStarted = s.started;
      }
      await store.kv.set<ReconcileState>(RECONCILE_KEY, { watermarkMs, ranAtMs: nowMs });
    });

    await this.step('liveness', async () => {
      result.removed = await this.queueDeadPages();
    });

    await this.step('project_keys', async () => {
      const jira = this.deps.jira;
      if (jira) await (jira.refreshProjectKeys ? jira.refreshProjectKeys() : jira.projectKeys());
    });

    this.log('reconcile_done', {
      scan: result.scanStarted,
      queued: result.queued,
      removed: result.removed,
      capped: result.capped,
    });
    return result;
  }

  /** One failing step must not stop the others; a scheduled trigger has no retry. */
  private async step(name: string, fn: () => Promise<void>): Promise<void> {
    try {
      await fn();
    } catch (e) {
      this.log('reconcile_step_failed', { step: name, code: isAppError(e) ? e.code : 'INTERNAL' });
    }
  }

  private async queueRecentPages(watermarkMs: number | undefined) {
    const { confluence, store, queue } = this.deps;
    const cutoff = watermarkMs === undefined ? undefined : watermarkMs - WATERMARK_OVERLAP_MS;
    const wanted: { pageId: string; version: number }[] = [];
    let newest = 0;
    let cursor: string | undefined;
    let reachedBoundary = false;
    let seen = 0;

    scan: for (;;) {
      const q: { cursor?: string; limit: number; withBody: boolean } = { limit: RECONCILE_LIST_LIMIT, withBody: false };
      if (cursor !== undefined) q.cursor = cursor;
      const res = await confluence.listPages(q);
      for (const p of res.pages) {
        const t = Date.parse(p.versionCreatedAt);
        if (Number.isFinite(t)) {
          if (t > newest) newest = t;
          // Newest first: the first old page ends the pass.
          if (cutoff !== undefined && t < cutoff) {
            reachedBoundary = true;
            break scan;
          }
        }
        if (seen >= RECONCILE_MAX_PAGES) break scan;
        seen++;
        wanted.push({ pageId: p.pageId, version: p.versionNumber });
      }
      if (res.next === undefined) {
        reachedBoundary = true;
        break;
      }
      cursor = res.next;
    }
    const capped = !reachedBoundary;

    // Skip pages whose current version we already hold (one cheap read instead of fetching a body).
    const jobs: IndexJob[] = [];
    for (let i = 0; i < wanted.length; i += 10) {
      const chunk = wanted.slice(i, i + 10);
      const states = await Promise.all(chunk.map((w) => store.pages.get(w.pageId)));
      chunk.forEach((w, j) => {
        const st = states[j];
        if (!st || st.version < w.version) jobs.push({ kind: 'page', pageId: w.pageId, reason: 'reconcile' });
      });
    }
    await this.pushAll(queue, jobs);
    return { queued: jobs.length, capped, newest };
  }

  /** Stored decisions whose page is gone from Confluence become `remove` jobs (removePage re-checks). */
  private async queueDeadPages(): Promise<number> {
    const { store, confluence, queue } = this.deps;
    const pageIds = new Set<string>();
    let cursor: string | undefined;
    let fetched = 0;
    while (fetched < LIMITS.corpusCap) {
      const q: { index: 'by-date'; cursor?: string; limit: number } = { index: 'by-date', limit: 100 };
      if (cursor !== undefined) q.cursor = cursor;
      const res = await store.decisions.list(q);
      for (const d of res.items) pageIds.add(d.pageId);
      fetched += res.items.length;
      if (res.cursor === undefined || res.items.length === 0) break;
      cursor = res.cursor;
    }
    const ids = [...pageIds];
    const jobs: IndexJob[] = [];
    for (let i = 0; i < ids.length; i += LIVENESS_CHUNK) {
      const chunk = ids.slice(i, i + LIVENESS_CHUNK);
      // If this call throws we stop: an error must never look like "everything is dead".
      const live = await confluence.liveVersions(chunk);
      for (const id of chunk) if (!live.has(id)) jobs.push({ kind: 'remove', pageId: id });
    }
    await this.pushAll(queue, jobs);
    return jobs.length;
  }

  private async pushAll(queue: QueuePort, jobs: IndexJob[]): Promise<void> {
    for (let i = 0; i < jobs.length; i += PUSH_CHUNK) await queue.push(jobs.slice(i, i + PUSH_CHUNK));
  }
}

/** Everything the handlers need, wired from ports. The handlers call this once per warm function. */
export interface IndexingPorts {
  store: Store;
  confluence: ConfluencePort;
  queue: QueuePort;
  jira?: ReconcileDeps['jira'];
  clock: Clock;
  /** WP1's extractor, bound to the limits. */
  extract: ExtractFn;
  log?: LogFn;
}

export function createIndexingServices(p: IndexingPorts) {
  const log = p.log ?? noopLog;
  const indexer: IndexerService = new Indexer({ store: p.store, confluence: p.confluence, clock: p.clock, extract: p.extract, log });
  const scan = new Scanner({ store: p.store, confluence: p.confluence, queue: p.queue, indexer, clock: p.clock, log });
  const reconcile = new Reconciler({
    store: p.store,
    confluence: p.confluence,
    queue: p.queue,
    scan,
    clock: p.clock,
    ...(p.jira ? { jira: p.jira } : {}),
    log,
  });
  const corpus = new Corpus({ store: p.store });
  const runner = createJobRunner({ store: p.store, confluence: p.confluence, indexer, scan, log });
  return { indexer, scan, reconcile, corpus, runner };
}
