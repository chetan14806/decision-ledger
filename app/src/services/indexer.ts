// Indexer: turns one fetched page into decision records, issue refs and a PageState (design f5).
// Pure service code: it only talks to ports, so it runs the same with the fakes in tests.
import type { Clock, ConfluencePort, IndexJob, Store } from '../contracts/ports';
import type { IndexerService, ScanService } from '../contracts/services';
import type {
  DecisionRecord,
  ExtractedDecision,
  IssueRefRecord,
  PageExtraction,
  PageMeta,
  PageState,
  PageWithBody,
} from '../contracts/types';
import { LIMITS } from '../config/limits';
import { resolveDecidedAt } from '../core/dates';
import type { LogFields } from '../lib/log';

/** KVS key bumped (to nowMs, as a string) on every change to the decisions. The corpus cache keys on it. */
export const INDEX_VERSION_KEY = 'index:version';
/**
 * Bump when extraction output changes (2 = trailing date dropped from quotes; 3 = template placeholders; 4 = no mention names or author ids, 20 Dec
 * ignored; both 19 Dec), so pages indexed
 * by an older extractor are re-read by the next scan or reconcile even if the page itself is unchanged.
 */
export const EXTRACTOR_VERSION = 4;

export type LogFn = (evt: string, fields?: LogFields) => void;
export const noopLog: LogFn = () => {};

/** WP1's `extractPage`, bound to the limits by the caller. Must not throw, but we guard anyway. */
export type ExtractFn = (adf: unknown, meta: PageMeta) => PageExtraction;

export interface IndexerDeps {
  store: Store;
  confluence: Pick<ConfluencePort, 'getPage'>;
  clock: Clock;
  extract: ExtractFn;
  log?: LogFn;
}

const csv = (items: Iterable<string>): string | undefined => {
  const list = [...new Set(items)].sort();
  return list.length > 0 ? list.join(',') : undefined;
};

/** The fields that make two records "the same decision" for change detection (not times or versions). */
function contentKey(r: DecisionRecord): string {
  return JSON.stringify([
    r.id, r.spaceId, r.ordinal, r.state, r.text, r.textHash, r.sectionPath ?? null, r.pageTitle,
    r.pageUrl, r.pageAuthorId ?? null, r.issueKeys ?? null, r.pageKeys ?? null, r.decidedAt, r.dateSource,
  ]);
}

function parseAdf(adf: unknown): { ok: true; value: unknown } | { ok: false } {
  if (adf === null || adf === undefined) return { ok: false };
  if (typeof adf === 'string') {
    try {
      return { ok: true, value: JSON.parse(adf) as unknown };
    } catch {
      return { ok: false };
    }
  }
  return { ok: true, value: adf };
}

export class Indexer implements IndexerService {
  private readonly log: LogFn;

  constructor(private readonly deps: IndexerDeps) {
    this.log = deps.log ?? noopLog;
  }

  async indexPage(
    p: PageWithBody,
    mode: 'event' | 'scan' | 'sample',
  ): Promise<{ decisions: number; changed: boolean }> {
    const { store, clock } = this.deps;
    const stored = await store.pages.get(p.pageId);

    // f5.3: never go backwards. Samples are written by us and always re-index.
    if (mode !== 'sample' && stored && stored.version >= p.versionNumber && (stored.ext ?? 1) >= EXTRACTOR_VERSION) {
      return { decisions: stored.decisionIds.length, changed: false };
    }

    // f5.2: oversized or unreadable bodies are skipped, and anything we held for the page is dropped.
    if (p.bodyBytes > LIMITS.maxBodyBytes) return this.skip(p, stored, 'TOO_LARGE');
    // The adapter reports `adf: null` with `bodyBytes: 0` for an empty page and `null` with bytes for a JSON parse error.
    const parsed = p.adf === null && p.bodyBytes === 0 ? ({ ok: true, value: { type: 'doc', content: [] } } as const) : parseAdf(p.adf);
    if (!parsed.ok) return this.skip(p, stored, 'PARSE_ERROR');

    let extraction: PageExtraction;
    try {
      extraction = this.deps.extract(parsed.value, p);
    } catch {
      return this.skip(p, stored, 'PARSE_ERROR');
    }

    const hasWork = extraction.decisions.length > 0 || extraction.pageIssueRefs.length > 0;
    if (!hasWork && !stored) return { decisions: 0, changed: false }; // the common case: nothing to store

    const nowSec = clock.now();
    const existing = (stored || extraction.decisions.length > 0) ? await store.decisions.byPage(p.pageId) : [];
    const records = this.buildRecords(p, extraction, existing, nowSec);

    const before = new Map(existing.map((r) => [r.id, contentKey(r)] as const));
    const changed =
      before.size !== records.length || records.some((r) => before.get(r.id) !== contentKey(r));

    // Order matters for crash safety: decisions, version bump, refs, and the PageState last.
    // A retry after a crash then redoes the work, because the version guard only passes after the state is saved.
    await store.decisions.replaceForPage(p.pageId, records);
    if (changed) await this.bumpIndexVersion();

    const pageKeys = this.pageScopeKeys(extraction);
    const refs = this.buildRefs(p, records, extraction.decisions, pageKeys, nowSec);
    await store.refs.replaceForPage(p.pageId, refs);

    if (records.length > 0 || refs.length > 0) {
      const state: PageState = {
        pageId: p.pageId,
        spaceId: p.spaceId,
        version: p.versionNumber,
        decisionIds: records.map((r) => r.id),
        issueKeys: [...new Set(refs.map((r) => r.issueKey))].sort(),
        indexedAt: nowSec,
        ext: EXTRACTOR_VERSION,
      };
      if (extraction.warnings.length > 0) state.warnings = [...new Set(extraction.warnings)];
      await store.pages.put(state);
    } else {
      await store.pages.delete(p.pageId);
    }

    this.log('page_indexed', { pageId: p.pageId, mode, decisions: records.length, refs: refs.length, changed });
    return { decisions: records.length, changed };
  }

  async removePage(pageId: string): Promise<void> {
    const { store, confluence } = this.deps;
    // The remove job may be stale (the page was restored, or the liveness check was wrong): look again.
    const page = await confluence.getPage(pageId, false);
    if (page && page.status === 'current') {
      this.log('remove_skipped_alive', { pageId });
      return;
    }
    const [stored, existing] = await Promise.all([store.pages.get(pageId), store.decisions.byPage(pageId)]);
    if (!stored && existing.length === 0) return;
    await store.decisions.replaceForPage(pageId, []);
    if (existing.length > 0) await this.bumpIndexVersion();
    await store.refs.replaceForPage(pageId, []);
    await store.pages.delete(pageId);
    this.log('page_removed', { pageId, decisions: existing.length });
  }

  /** Records a skipped page so the version guard holds, and clears what we knew about it. */
  private async skip(
    p: PageWithBody,
    stored: PageState | undefined,
    why: 'TOO_LARGE' | 'PARSE_ERROR',
  ): Promise<{ decisions: number; changed: boolean }> {
    const { store, clock } = this.deps;
    const existing = stored ? await store.decisions.byPage(p.pageId) : [];
    if (stored) {
      await store.decisions.replaceForPage(p.pageId, []);
      if (existing.length > 0) await this.bumpIndexVersion();
      await store.refs.replaceForPage(p.pageId, []);
    }
    await store.pages.put({
      pageId: p.pageId,
      spaceId: p.spaceId,
      version: p.versionNumber,
      decisionIds: [],
      issueKeys: [],
      indexedAt: clock.now(),
      ext: EXTRACTOR_VERSION,
      skipped: why,
    });
    this.log('page_skipped', { pageId: p.pageId, code: why });
    return { decisions: 0, changed: existing.length > 0 };
  }

  private async bumpIndexVersion(): Promise<void> {
    await this.deps.store.kv.set(INDEX_VERSION_KEY, String(this.deps.clock.nowMs()));
  }

  private pageScopeKeys(extraction: PageExtraction): string[] {
    return [...new Set(extraction.pageIssueRefs.filter((r) => r.scope === 'page').map((r) => r.key))].sort();
  }

  private buildRecords(
    p: PageWithBody,
    extraction: PageExtraction,
    existing: DecisionRecord[],
    nowSec: number,
  ): DecisionRecord[] {
    const known = new Map(existing.map((r) => [r.id, r] as const));
    const pageKeys = this.pageScopeKeys(extraction);
    const out: DecisionRecord[] = [];
    const seen = new Set<string>();

    for (const d of extraction.decisions.slice(0, LIMITS.maxDecisionsPerPage)) {
      const id = `${p.pageId}:${d.localId}`;
      if (seen.has(id)) continue; // a duplicate id would overwrite its twin
      seen.add(id);
      const prev = known.get(id);

      // f4: inline date wins; else the page date of the version that first held the decision.
      const { decidedAt, dateSource } = resolveDecidedAt(
        {
          inlineDates: d.inlineDates,
          pageVersionCreatedAt: p.versionCreatedAt,
          ...(prev ? { previous: { decidedAt: prev.decidedAt, dateSource: prev.dateSource } } : {}),
        },
        nowSec,
      );

      const own = new Set(d.issueKeys);
      const rec: DecisionRecord = {
        id,
        pageId: p.pageId,
        spaceId: p.spaceId,
        localId: d.localId,
        ordinal: d.ordinal,
        state: d.state,
        text: d.text,
        textHash: d.textHash,
        pageTitle: p.title,
        pageUrl: p.webUrl,
        decidedAt,
        dateSource,
        updatedAt: nowSec,
        pageVersion: p.versionNumber,
        indexedAt: nowSec,
      };
      const section = d.sectionPath.join(' > ');
      if (section) rec.sectionPath = section;
      // The page author's account id is not stored: the app keeps no personal data (20 Dec).
      const own1 = csv(own);
      if (own1) rec.issueKeys = own1;
      const outside = csv(pageKeys.filter((k) => !own.has(k)));
      if (outside) rec.pageKeys = outside;

      // updatedAt only moves when the decision itself changed.
      if (prev && contentKey(prev) === contentKey(rec)) rec.updatedAt = prev.updatedAt;
      out.push(rec);
    }
    return out;
  }

  private buildRefs(
    p: PageWithBody,
    records: DecisionRecord[],
    decisions: ExtractedDecision[],
    pageKeys: string[],
    nowSec: number,
  ): IssueRefRecord[] {
    const keptIds = new Set(records.map((r) => r.localId));
    const byKey = new Map<string, Set<string>>();
    for (const d of decisions) {
      if (!keptIds.has(d.localId)) continue;
      for (const k of d.issueKeys) {
        let ids = byKey.get(k);
        if (!ids) byKey.set(k, (ids = new Set()));
        ids.add(`${p.pageId}:${d.localId}`);
      }
    }
    const pageScope = new Set(pageKeys);
    const allKeys = [...new Set([...byKey.keys(), ...pageScope])].sort();
    return allKeys.map((issueKey) => {
      const ref: IssueRefRecord = {
        issueKey,
        pageId: p.pageId,
        spaceId: p.spaceId,
        pageScope: pageScope.has(issueKey) ? 1 : 0,
        seenAt: nowSec,
      };
      const ids = csv(byKey.get(issueKey) ?? []);
      if (ids) ref.decisionIds = ids;
      return ref;
    });
  }
}

const PAGE_REASONS: ReadonlySet<string> = new Set(['created', 'updated', 'reconcile', 'linked-stale']);
const ID_RE = /^\d{1,19}$/;
const RUN_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** Validates a queue payload. Anything else returns null so a bad job is dropped, not retried forever. */
export function parseIndexJob(raw: unknown): IndexJob | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const j = raw as Record<string, unknown>;
  if (j.kind === 'page') {
    if (typeof j.pageId !== 'string' || !ID_RE.test(j.pageId)) return null;
    if (typeof j.reason !== 'string' || !PAGE_REASONS.has(j.reason)) return null;
    const job: Extract<IndexJob, { kind: 'page' }> = { kind: 'page', pageId: j.pageId, reason: j.reason as 'created' };
    if (j.eventVersion !== undefined) {
      if (typeof j.eventVersion !== 'number' || !Number.isInteger(j.eventVersion) || j.eventVersion < 0) return null;
      job.eventVersion = j.eventVersion;
    }
    return job;
  }
  if (j.kind === 'remove') {
    if (typeof j.pageId !== 'string' || !ID_RE.test(j.pageId)) return null;
    return { kind: 'remove', pageId: j.pageId };
  }
  if (j.kind === 'scan') {
    if (typeof j.runId !== 'string' || !RUN_ID_RE.test(j.runId)) return null;
    if (typeof j.batchNo !== 'number' || !Number.isInteger(j.batchNo) || j.batchNo < 0) return null;
    const job: Extract<IndexJob, { kind: 'scan' }> = { kind: 'scan', runId: j.runId, batchNo: j.batchNo };
    if (j.cursor !== undefined) {
      if (typeof j.cursor !== 'string' || j.cursor.length === 0 || j.cursor.length > 4000) return null;
      job.cursor = j.cursor;
    }
    return job;
  }
  return null;
}

export interface JobRunnerDeps {
  store: Store;
  confluence: Pick<ConfluencePort, 'getPage'>;
  indexer: IndexerService;
  scan: Pick<ScanService, 'runJob'>;
  scanBudgetMs?: number;
  log?: LogFn;
}

/** Runs one queue job. Jobs are idempotent, so duplicates and retries are safe. */
export function createJobRunner(deps: JobRunnerDeps): { run(job: IndexJob): Promise<void> } {
  const log = deps.log ?? noopLog;
  return {
    async run(job: IndexJob): Promise<void> {
      switch (job.kind) {
        case 'scan':
          await deps.scan.runJob(job, deps.scanBudgetMs ?? LIMITS.scanJobBudgetMs);
          return;
        case 'remove':
          await deps.indexer.removePage(job.pageId);
          return;
        case 'page': {
          // f5.1: an event for a version we already hold needs no fetch.
          if (job.eventVersion !== undefined) {
            const stored = await deps.store.pages.get(job.pageId);
            if (stored && job.eventVersion <= stored.version) {
              log('page_job_skipped', { pageId: job.pageId, reason: job.reason });
              return;
            }
          }
          const page = await deps.confluence.getPage(job.pageId, true);
          if (!page || page.status !== 'current') {
            await deps.indexer.removePage(job.pageId); // gone, trashed or no longer readable
            return;
          }
          await deps.indexer.indexPage(page, 'event');
        }
      }
    },
  };
}
