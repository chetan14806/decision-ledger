// Owner: WP7. RegisterService: the Decision Register page (design f7 "Register", f8, i/H3).
//
// Pipeline for one page of rows:
//   candidates (store list by date / by space, or the in-memory corpus for text + gaps)
//   -> cheap filters (space, "no linked work item")
//   -> liveness (hide dead pages, queue remove jobs)
//   -> PermissionGate for the viewer (fail closed)
//   -> rows. Refill up to 4 rounds when the gate or a filter dropped too much.
// Everything is read as the app; the gate decides what the viewer may see. No totals anywhere.
import { AppError } from '../contracts/errors';
import type { Clock, ConfluencePort, IndexJob, JiraPort, PermissionGate, QueuePort, Store } from '../contracts/ports';
import type {
  CorpusEntry,
  CorpusProvider,
  RegisterPage,
  RegisterQuery,
  RegisterRow,
  RegisterService,
  ViewerCtx,
} from '../contracts/services';
import type { DecisionRecord, Notice, NoticeCode } from '../contracts/types';
import { REGISTER_PAGE_SIZE_MAX } from '../contracts/resolverApi';
import { LIMITS } from '../config/limits';
import { toDecisionView } from '../core/match';
import { tokenize } from '../core/text';
import { Deadline, withTimeout } from '../lib/deadline';
import { isNeedsAuthError } from '../lib/errorResult';
import { ISSUE_KEY_RE } from '../lib/validate';

export interface RegisterDeps {
  confluence: ConfluencePort;
  jira: JiraPort;
  store: Store;
  gate: PermissionGate;
  queue: QueuePort;
  clock: Clock;
  corpus: CorpusProvider;
  /** Per outbound call cap in ms (design g: 8 s in UI paths). */
  callTimeoutMs?: number;
  /** Ids, counts and codes only. No content, no account ids. */
  log?: (evt: string, fields?: Record<string, string | number | boolean>) => void;
}

const DEFAULT_CALL_TIMEOUT_MS = 8000;
const MAX_ROUNDS = 4; // refill rounds (design f7)
const WINDOW = 50; // corpus candidates read per round
const MAX_LINKED_KEYS = 10;
const SPACE_SCAN_PAGE = 100;
const QUEUE_BATCH = 50;

type Failure = 'timeout' | 'rate' | 'not-connected' | 'error';
type Settled<T> = { ok: true; value: T } | { ok: false; kind: Failure };

interface Flags {
  timeout: boolean;
  rate: boolean;
  unverified: boolean;
  keysFailed: boolean;
  notConnected: boolean;
  capped: boolean;
}

function classify(e: unknown): Failure {
  if (e instanceof AppError) {
    if (e.code === 'UPSTREAM_TIMEOUT') return 'timeout';
    if (e.code === 'RATE_LIMITED') return 'rate';
    if (e.code === 'JIRA_NOT_CONNECTED') return 'not-connected';
  }
  return 'error';
}

function chunk<T>(xs: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
}

/** Is an indexing scan running right now? Quiet (false) on any problem. Shared with the resolver's getIndexState. */
export async function isIndexing(store: Pick<Store, 'kv'>, clock: Clock): Promise<boolean> {
  try {
    const v = await store.kv.get<unknown>('scan:state');
    if (typeof v !== 'object' || v === null) return false;
    const s = v as { state?: unknown; heartbeatAt?: unknown };
    if (s.state !== 'running') return false;
    if (typeof s.heartbeatAt === 'number') {
      const hbSec = s.heartbeatAt > 1e11 ? s.heartbeatAt / 1000 : s.heartbeatAt; // ms or s
      if (clock.now() - hbSec > LIMITS.scanStaleMin * 60) return false; // abandoned scan
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Issue keys of a decision that name a real Jira project. The stored keys are only syntactically
 * valid (H4), so they are checked against the project keys now, at read time. Decision-scope keys
 * come first, then keys the page mentions. Order and duplicates are cleaned.
 */
export function validatedKeys(r: Pick<DecisionRecord, 'issueKeys' | 'pageKeys'>, projects: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (const csv of [r.issueKeys, r.pageKeys]) {
    if (!csv) continue;
    for (const raw of csv.split(',')) {
      const key = raw.trim();
      if (!ISSUE_KEY_RE.test(key) || out.includes(key)) continue;
      if (!projects.has(key.slice(0, key.lastIndexOf('-')))) continue;
      out.push(key);
      if (out.length >= MAX_LINKED_KEYS) return out;
    }
  }
  return out;
}

/** Corpus cursor: the sort position of the last row shown ("decidedAt|id"), stable while the index changes. */
function encodePos(e: Pick<CorpusEntry, 'decidedAt' | 'id'>): string {
  return `${e.decidedAt}|${e.id}`;
}

function decodePos(c: string): { decidedAt: number; id: string } {
  const i = c.indexOf('|');
  const decidedAt = Number(c.slice(0, i));
  if (i < 1 || !Number.isFinite(decidedAt) || i === c.length - 1) {
    throw new AppError('BAD_INPUT', 'cursor is invalid', false);
  }
  return { decidedAt, id: c.slice(i + 1) };
}

/** Newest first, then id: the same order everywhere so a cursor means one position. */
function byNewest(a: Pick<CorpusEntry, 'decidedAt' | 'id'>, b: Pick<CorpusEntry, 'decidedAt' | 'id'>): number {
  return b.decidedAt - a.decidedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/**
 * Text filter: every query term (stemmed, stop words dropped) must match a term of the decision, its
 * title or section. A term also matches as a prefix of a longer term, so half-typed words work.
 */
export function matchesText(entry: Pick<CorpusEntry, 'text' | 'context'>, terms: readonly string[]): boolean {
  if (terms.length === 0) return false;
  const have = [...entry.text, ...entry.context];
  return terms.every((t) => have.some((h) => h === t || h.startsWith(t)));
}

type Keys = { state: 'ok'; projects: Set<string> } | { state: 'not-connected' } | { state: 'failed' };

/** One candidate decision with the cursor that means "continue right after it". */
interface Item {
  rec: DecisionRecord;
  after: string | undefined;
}

export function createRegisterService(deps: RegisterDeps): RegisterService {
  const { confluence, jira, store, gate, queue, clock, corpus } = deps;
  const callCapMs = deps.callTimeoutMs ?? DEFAULT_CALL_TIMEOUT_MS;
  const logf = deps.log ?? (() => {});

  // Distinct space ids that hold decisions, rebuilt when `index:version` changes (module-level per instance).
  let spaceCache: { version: string; ids: string[] } | undefined;

  return {
    async list(ctx: ViewerCtx, q: RegisterQuery): Promise<RegisterPage> {
      const t0 = clock.nowMs();
      const flags: Flags = { timeout: false, rate: false, unverified: false, keysFailed: false, notConnected: false, capped: false };
      const deadline = new Deadline(Math.max(0, ctx.deadlineAt - clock.nowMs()), () => clock.nowMs());
      const pageSize = Math.max(1, Math.min(Math.floor(q.pageSize) || 1, REGISTER_PAGE_SIZE_MAX));

      /** Every outbound call gets its own timeout and never throws. */
      async function settle<T>(call: () => Promise<T>): Promise<Settled<T>> {
        if (deadline.expired()) {
          flags.timeout = true;
          return { ok: false, kind: 'timeout' };
        }
        try {
          return { ok: true, value: await withTimeout(call(), Math.min(callCapMs, deadline.remainingMs())) };
        } catch (e) {
          if (isNeedsAuthError(e)) throw e; // the viewer must be asked to allow the app, not shown "hidden"
          const kind = classify(e);
          if (kind === 'timeout') flags.timeout = true;
          if (kind === 'rate') flags.rate = true;
          return { ok: false, kind };
        }
      }

      const textTerms = q.text ? tokenize(q.text) : [];
      const corpusMode = q.tab === 'gaps' || !!q.text;

      // ---- Jira project keys (read time validation, H4) -------------------------------------
      async function loadKeys(): Promise<Keys> {
        const c = await settle(() => jira.isConnected());
        if (!c.ok) return c.kind === 'not-connected' ? { state: 'not-connected' } : { state: 'failed' };
        if (!c.value) return { state: 'not-connected' };
        const k = await settle(() => jira.projectKeys());
        if (!k.ok) return k.kind === 'not-connected' ? { state: 'not-connected' } : { state: 'failed' };
        return { state: 'ok', projects: new Set(k.value) };
      }

      // ---- Space list for the filter: asUser, so only spaces the viewer can see (H3) --------
      async function indexedSpaceIds(): Promise<string[] | null> {
        const v = await settle(() => store.kv.get<string | number>('index:version'));
        const version = v.ok && v.value !== undefined ? String(v.value) : '0';
        if (spaceCache && spaceCache.version === version) return spaceCache.ids;
        const ids = new Set<string>();
        let cursor: string | undefined;
        let seen = 0;
        while (seen < LIMITS.corpusCap) {
          const res = await settle(() =>
            store.decisions.list({ index: 'by-date', limit: SPACE_SCAN_PAGE, ...(cursor ? { cursor } : {}) }),
          );
          if (!res.ok) return null;
          for (const r of res.value.items) ids.add(r.spaceId);
          seen += res.value.items.length;
          cursor = res.value.cursor;
          if (!cursor || res.value.items.length === 0) break;
        }
        const list = [...ids];
        if (v.ok) spaceCache = { version, ids: list }; // a failed version read must not pin a stale list
        return list;
      }

      async function visibleSpaceList(): Promise<{ id: string; key: string; name: string }[] | null> {
        const ids = await indexedSpaceIds();
        if (!ids) return null;
        if (ids.length === 0) return [];
        const r = await settle(() => confluence.visibleSpaces(ids));
        if (!r.ok) return null;
        return r.value.map((s) => ({ id: s.id, key: s.key, name: s.name })).sort((a, b) => a.name.localeCompare(b.name));
      }

      const keysP = loadKeys();
      const spacesP = visibleSpaceList();

      // ---- Candidate source ------------------------------------------------------------------
      let candidates: CorpusEntry[] = [];
      if (corpusMode) {
        const c = await settle(() => corpus.get());
        if (!c.ok) {
          if (c.kind !== 'timeout') throw new AppError('UPSTREAM_ERROR', 'Could not read the decision index. Please try again.', true);
        } else {
          flags.capped = c.value.capped;
          candidates = [...c.value.entries].filter((e) => !q.text || matchesText(e, textTerms)).sort(byNewest);
        }
      }
      let pos = 0; // first candidate not yet consumed (corpus mode)
      if (corpusMode && q.cursor) {
        const p = decodePos(q.cursor);
        pos = candidates.findIndex((e) => byNewest(e, p) > 0);
        if (pos < 0) pos = candidates.length;
      }

      const keys = await keysP;
      if (keys.state === 'not-connected') flags.notConnected = true;
      if (keys.state === 'failed') flags.keysFailed = true;
      const projects = keys.state === 'ok' ? keys.projects : new Set<string>();
      // The gaps tab cannot be answered without the project keys: show nothing rather than guess.
      const cannotJudgeGaps = q.tab === 'gaps' && keys.state !== 'ok';

      // ---- Rounds ---------------------------------------------------------------------------
      const rows: DecisionRecord[] = [];
      const linked = new Map<string, string[]>();
      let cursorOut: string | undefined;
      let listCursor = corpusMode ? undefined : q.cursor;
      let rounds = 0;

      while (!cannotJudgeGaps && rows.length < pageSize && rounds < MAX_ROUNDS) {
        rounds++;
        // 1. Fetch a batch of candidates.
        let items: Item[] = [];
        let batchEnd: string | undefined;
        if (corpusMode) {
          const win = candidates.slice(pos, pos + WINDOW);
          if (win.length === 0) break;
          const got = await settle(() => store.decisions.byIds(win.map((e) => e.id)));
          if (!got.ok) {
            if (got.kind !== 'timeout' && rounds === 1) {
              throw new AppError('UPSTREAM_ERROR', 'Could not read the decision index. Please try again.', true);
            }
            break;
          }
          const byId = new Map(got.value.map((r) => [r.id, r] as const));
          win.forEach((e, i) => {
            const rec = byId.get(e.id); // a decision removed since the corpus was built is simply skipped
            const last = pos + i === candidates.length - 1;
            if (rec) items.push({ rec, after: last ? undefined : encodePos(e) });
          });
          const lastIdx = pos + win.length - 1;
          batchEnd = lastIdx >= candidates.length - 1 ? undefined : encodePos(candidates[lastIdx] as CorpusEntry);
          pos += win.length;
        } else {
          const want = pageSize - rows.length;
          const res = await settle(() =>
            q.spaceId
              ? store.decisions.list({ index: 'by-space', partition: q.spaceId, limit: want, ...(listCursor ? { cursor: listCursor } : {}) })
              : store.decisions.list({ index: 'by-date', limit: want, ...(listCursor ? { cursor: listCursor } : {}) }),
          );
          if (!res.ok) {
            if (res.kind !== 'timeout' && rounds === 1) {
              throw new AppError('UPSTREAM_ERROR', 'Could not read the decision index. Please try again.', true);
            }
            break;
          }
          batchEnd = res.value.cursor;
          items = res.value.items.map((rec) => ({ rec, after: batchEnd }));
          listCursor = batchEnd;
        }

        // 2. Cheap filters first, so the gate sees as few pages as possible.
        if (corpusMode && q.spaceId) items = items.filter((i) => i.rec.spaceId === q.spaceId);
        const keyed = new Map(items.map((i) => [i.rec.id, validatedKeys(i.rec, projects)] as const));
        if (q.tab === 'gaps') items = items.filter((i) => (keyed.get(i.rec.id) ?? []).length === 0);

        // 3. Liveness, then the gate (fail closed).
        const pageIds = [...new Set(items.map((i) => i.rec.pageId))];
        let alive = pageIds;
        if (pageIds.length > 0) {
          const lv = await settle(() => confluence.liveVersions(pageIds));
          if (lv.ok) {
            const dead = pageIds.filter((id) => !lv.value.has(id));
            alive = pageIds.filter((id) => lv.value.has(id));
            if (dead.length > 0) {
              const jobs: IndexJob[] = dead.map((pageId) => ({ kind: 'remove', pageId }));
              for (const b of chunk(jobs, QUEUE_BATCH)) await settle(() => queue.push(b)); // a failed push: reconcile catches up
            }
          }
        }
        let readable = new Set<string>();
        let verified = true;
        if (alive.length > 0) {
          const results = await Promise.all(
            chunk(alive, LIMITS.gateMaxPages).map((ids) => settle(() => gate.readablePages(ctx.accountId, ids))),
          );
          for (const g of results) {
            if (!g.ok || !g.value.verified) verified = false;
            else for (const id of g.value.readable) readable.add(id);
          }
        }
        if (!verified) {
          // Nothing from an unverified batch is shown; rows from earlier verified rounds stay.
          flags.unverified = true;
          readable = new Set<string>();
          break;
        }

        // 4. Accept in order until the page is full. The cursor continues after the last row shown.
        let consumedAll = true;
        let lastAfter: string | undefined = batchEnd;
        for (const it of items) {
          if (!readable.has(it.rec.pageId)) continue;
          if (rows.length >= pageSize) {
            consumedAll = false;
            break;
          }
          rows.push(it.rec);
          linked.set(it.rec.id, keyed.get(it.rec.id) ?? []);
          lastAfter = it.after;
        }
        cursorOut = consumedAll ? batchEnd : lastAfter;
        if (batchEnd === undefined && consumedAll) {
          cursorOut = undefined;
          break; // end of the source
        }
      }

      // ---- Space keys for display, only for rows that passed the gate ------------------------
      const shown = rows;
      const missing = [...new Set(shown.filter((r) => !r.spaceKey).map((r) => r.spaceId))];
      let spaceKeys = new Map<string, string>();
      if (missing.length > 0) {
        const sk = await settle(() => confluence.spaceKeys(missing));
        if (sk.ok) spaceKeys = sk.value;
      }
      const out: RegisterRow[] = shown.map((r) => {
        const view = toDecisionView(r);
        const sk = r.spaceKey ?? spaceKeys.get(r.spaceId);
        if (sk) view.spaceKey = sk;
        return { ...view, linkedKeys: linked.get(r.id) ?? [] };
      });

      // ---- Spaces the viewer can see; fallback: spaces of the rows on screen -----------------
      let spaces = await spacesP;
      if (!spaces) {
        const seen = new Map<string, string>();
        for (const r of shown) {
          const key = r.spaceKey ?? spaceKeys.get(r.spaceId);
          if (key) seen.set(r.spaceId, key);
        }
        spaces = [...seen].map(([id, key]) => ({ id, key, name: key }));
      }

      const notices: Notice[] = [];
      const add = (code: NoticeCode, message: string) => notices.push({ code, message });
      if (flags.unverified) add('PERMISSION_UNVERIFIED', 'We could not verify your access to the Confluence pages, so some decisions are not shown.');
      if (flags.timeout) add('PARTIAL_TIMEOUT', 'Some results are missing because loading took too long. Try again.');
      if (flags.rate) add('RATE_LIMITED', 'Atlassian is limiting requests right now. Try again shortly.');
      if (flags.notConnected) {
        add(
          'JIRA_NOT_CONNECTED',
          q.tab === 'gaps' ? 'Connect Jira to check work-item links.' : 'Jira is not connected, so work-item links are not shown.',
        );
      }
      if (flags.keysFailed) add('PARTIAL_TIMEOUT', 'Work items could not be checked just now, so links are not shown.');
      if (flags.capped && corpusMode) add('CAPPED', 'Search covers the most recent decisions only.');

      logf('register_list', {
        ms: clock.nowMs() - t0,
        rows: out.length,
        rounds,
        more: cursorOut !== undefined,
        notices: notices.length,
      });
      const page: RegisterPage = { rows: out, notices, spaces };
      if (cursorOut !== undefined) page.cursor = cursorOut;
      return page;
    },
  };
}
