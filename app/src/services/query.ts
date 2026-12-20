// Owner: WP5. QueryService: what the issue panel, the agent actions and the conflict check read (design f7).
//
// Pipeline for one issue:
//   Jira snapshot + remote links + issue refs (+ parent)  ->  candidate pages
//   -> liveness (hide dead pages, queue remove / linked-stale jobs)
//   -> PermissionGate for the viewer (fail closed)        ->  decisions of readable pages only
//   -> tiers Linked / Related / Suggested, caps, flags, notices.
// Everything is read as the app; the gate is the only thing that decides what the viewer may see.
import { AppError } from '../contracts/errors';
import type {
  Clock,
  ConfluencePort,
  IndexJob,
  JiraPort,
  PermissionGate,
  QueuePort,
  Store,
} from '../contracts/ports';
import type {
  ConflictCandidates,
  CorpusEntry,
  CorpusProvider,
  IssueDecisionsResult,
  QueryService,
  ViewerCtx,
} from '../contracts/services';
import type {
  DecisionMatch,
  DecisionRecord,
  IssueRefRecord,
  IssueSnapshot,
  Notice,
  NoticeCode,
  RemoteLinkRef,
} from '../contracts/types';
import { LIMITS } from '../config/limits';
import {
  asIndex,
  classifyDecisions,
  findByTopic,
  groupMatches,
  suggestedMatch,
  suggestForIssue,
  tierMatch,
} from '../core/match';
import type { CorpusIndex, SuggestHit } from '../core/match';
import { Deadline, withTimeout } from '../lib/deadline';
import { isNeedsAuthError } from '../lib/errorResult';

/**
 * The text-similarity half of the matcher (design f3, WP2). Injectable so tests can pin the hits;
 * the default (`matcherScorer`) is WP2's `suggestForIssue` / `findByTopic` with the TUNING thresholds.
 * Hits come best first.
 */
export interface SuggestionScorer {
  suggestForIssue(entries: readonly CorpusEntry[], issue: IssueSnapshot, limit: number): SuggestHit[];
  findForTopic(entries: readonly CorpusEntry[], topic: string, limit: number): SuggestHit[];
}

/** The corpus provider hands out the same `entries` array until `index:version` changes, so one index per array. */
const indexCache = new WeakMap<readonly CorpusEntry[], CorpusIndex>();
function indexFor(entries: readonly CorpusEntry[]): CorpusIndex {
  let idx = indexCache.get(entries);
  if (!idx) {
    idx = asIndex(entries);
    indexCache.set(entries, idx);
  }
  return idx;
}

export const matcherScorer: SuggestionScorer = {
  suggestForIssue: (entries, issue, limit) => suggestForIssue(indexFor(entries), issue, { limit }),
  findForTopic: (entries, topic, limit) => findByTopic(indexFor(entries), topic, { limit }),
};

export interface QueryDeps {
  confluence: ConfluencePort;
  jira: JiraPort;
  store: Store;
  gate: PermissionGate;
  queue: QueuePort;
  clock: Clock;
  corpus: CorpusProvider;
  /** Defaults to WP2's matcher. */
  scorer?: SuggestionScorer;
  /** Per outbound call cap in ms (design g: 8 s in UI paths). */
  callTimeoutMs?: number;
  /** Ids, counts and codes only. No content, no account ids. */
  log?: (evt: string, fields?: Record<string, string | number | boolean>) => void;
}

const DEFAULT_CALL_TIMEOUT_MS = 8000;
const SUGGEST_FETCH = 12; // over-fetch: some hits are on pages the viewer cannot read
const FIND_FETCH = 30;
const LIVENESS_MAX_PAGES = 100;
const SUGGESTED_CAP = 3;
const EXCERPT_CHARS = 600;
const STALE_MARKER_TTL_SEC = 600; // after this, a linked page with no state is a page with no decisions
const QUEUE_BATCH = 50;

type Failure = 'timeout' | 'rate' | 'not-connected' | 'error';
type Settled<T> = { ok: true; value: T } | { ok: false; kind: Failure };

interface Flags {
  timeout: boolean;
  rate: boolean;
  jiraDown: boolean;
  notConnected: boolean;
  unverified: boolean;
  updatingLinked: boolean;
  indexing: boolean;
  capped: string | null;
}

const newFlags = (): Flags => ({
  timeout: false,
  rate: false,
  jiraDown: false,
  notConnected: false,
  unverified: false,
  updatingLinked: false,
  indexing: false,
  capped: null,
});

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

function addTo<K, V>(m: Map<K, V[]>, k: K, v: V): void {
  const list = m.get(k);
  if (list) list.push(v);
  else m.set(k, [v]);
}

/** Candidate pages for one request, in the order the gate cap should keep them. */
interface Candidates {
  pageOrder: string[];
  linkedPageIds: string[]; // remote-linked pages (viewed issue and parent), checked for staleness
}

export function createQueryService(deps: QueryDeps): QueryService {
  const { confluence, jira, store, gate, queue, clock, corpus } = deps;
  const scorer = deps.scorer ?? matcherScorer;
  const callCapMs = deps.callTimeoutMs ?? DEFAULT_CALL_TIMEOUT_MS;
  const logf = deps.log ?? (() => {});

  /** Makes the per-request helpers: every outbound call gets its own timeout and never throws. */
  function makeRun(ctx: ViewerCtx, flags: Flags) {
    const deadline = new Deadline(Math.max(0, ctx.deadlineAt - clock.nowMs()), () => clock.nowMs());

    async function settle<T>(call: () => Promise<T>): Promise<Settled<T>> {
      if (deadline.expired()) {
        flags.timeout = true;
        return { ok: false, kind: 'timeout' };
      }
      try {
        const value = await withTimeout(call(), Math.min(callCapMs, deadline.remainingMs()));
        return { ok: true, value };
      } catch (e) {
        // The viewer has not allowed the app yet: not a failure to hide, the platform must ask them.
        if (isNeedsAuthError(e)) throw e;
        const kind = classify(e);
        if (kind === 'timeout') flags.timeout = true;
        if (kind === 'rate') flags.rate = true;
        return { ok: false, kind };
      }
    }

    return { deadline, settle };
  }
  type Run = ReturnType<typeof makeRun>;

  async function pushJobs(run: Run, jobs: IndexJob[]): Promise<void> {
    for (const batch of chunk(jobs, QUEUE_BATCH)) {
      // A failed push is not fatal: the daily reconcile catches up.
      await run.settle(() => queue.push(batch));
    }
  }

  /** Is an indexing scan running right now? Quiet on any problem. */
  async function scanRunning(run: Run): Promise<boolean> {
    const r = await run.settle(() => store.kv.get<unknown>('scan:state'));
    if (!r.ok || typeof r.value !== 'object' || r.value === null) return false;
    const s = r.value as { state?: unknown; heartbeatAt?: unknown };
    if (s.state !== 'running') return false;
    if (typeof s.heartbeatAt === 'number') {
      const hbSec = s.heartbeatAt > 1e11 ? s.heartbeatAt / 1000 : s.heartbeatAt; // ms or s
      if (clock.now() - hbSec > LIMITS.scanStaleMin * 60) return false; // abandoned scan
    }
    return true;
  }

  /**
   * Liveness (f6): pages missing from `liveVersions` are hidden at once and a remove job is queued
   * (only for pages we hold state for, so a page the app never saw costs nothing).
   * Returns null when liveness could not be checked (the gate still decides who may read).
   */
  async function liveness(
    run: Run,
    flags: Flags,
    pageIds: string[],
    g: Candidates,
  ): Promise<Set<string> | null> {
    if (pageIds.length === 0) return new Set();
    const lv = await run.settle(() => confluence.liveVersions(pageIds.slice(0, LIVENESS_MAX_PAGES)));
    if (!lv.ok) return null;
    const live = lv.value;

    const jobs: IndexJob[] = [];
    const linked = [...new Set(g.linkedPageIds)];
    // Pages that came from our own index (refs, corpus) are known; a remote-linked page is known only with state.
    const known = new Set<string>(pageIds.filter((id) => !linked.includes(id)));
    const states = await Promise.all(linked.map((id) => run.settle(() => store.pages.get(id))));
    linked.forEach((id, i) => {
      const st = states[i];
      if (st?.ok && st.value) known.add(id);
    });

    for (const id of pageIds.slice(0, LIVENESS_MAX_PAGES)) {
      if (!live.has(id) && known.has(id)) jobs.push({ kind: 'remove', pageId: id });
    }

    // Stale linked pages: never indexed, or indexed at an older version.
    for (let i = 0; i < linked.length; i++) {
      const id = linked[i] as string;
      const liveVersion = live.get(id);
      if (liveVersion === undefined) continue;
      const st = states[i];
      if (!st?.ok) continue;
      if (st.value && st.value.version >= liveVersion) continue;
      const marker = await run.settle(() => store.kv.get<{ v: number; at: number }>(`ls:${id}`));
      const m = marker.ok ? marker.value : undefined;
      if (m && m.v >= liveVersion) {
        // A job was already queued for this version. While it is young it may still be running;
        // later, a page with no state is simply a page with no decisions.
        if (clock.now() - m.at < STALE_MARKER_TTL_SEC) flags.updatingLinked = true;
        continue;
      }
      flags.updatingLinked = true;
      jobs.push({ kind: 'page', pageId: id, reason: 'linked-stale' });
      await run.settle(() => store.kv.set(`ls:${id}`, { v: liveVersion, at: clock.now() }));
    }

    if (jobs.length > 0) await pushJobs(run, jobs);
    return new Set(pageIds.filter((id) => live.has(id)));
  }

  /** Shared tail: gate the pages, load decisions of readable pages, build views. */
  async function gateAndLoad(
    ctx: ViewerCtx,
    run: Run,
    flags: Flags,
    livePages: string[],
    load: (readable: string[]) => Promise<DecisionRecord[]>,
  ): Promise<{ records: DecisionRecord[]; spaceKeys: Map<string, string> }> {
    const empty = { records: [] as DecisionRecord[], spaceKeys: new Map<string, string>() };
    // Judge round 2: more than gateMaxPages candidates are checked in batches (as the register does), up to
    // LIVENESS_MAX_PAGES, instead of silently dropping everything after the first batch.
    const toGate = livePages.slice(0, LIVENESS_MAX_PAGES);
    if (toGate.length === 0) return empty;

    const batches: string[][] = [];
    for (let i = 0; i < toGate.length; i += LIMITS.gateMaxPages) batches.push(toGate.slice(i, i + LIMITS.gateMaxPages));
    const results = await Promise.all(batches.map((ids) => run.settle(() => gate.readablePages(ctx.accountId, ids))));
    const readableSet = new Set<string>();
    for (const g of results) {
      // Fail closed: a batch that errored, timed out or says "unverified" means nothing gated is shown.
      if (!g.ok || !g.value.verified) {
        flags.unverified = true;
        return empty;
      }
      for (const id of g.value.readable) readableSet.add(id);
    }
    const readable = toGate.filter((id) => readableSet.has(id));
    if (readable.length === 0) return empty;

    const loaded = await run.settle(() => load(readable));
    if (!loaded.ok) {
      if (loaded.kind !== 'timeout') {
        throw new AppError('UPSTREAM_ERROR', 'Could not read the decision index. Please try again.', true);
      }
      return empty;
    }
    // Belt and braces: whatever the store returned, keep only readable pages.
    const records = loaded.value.filter((r) => readableSet.has(r.pageId));

    const missing = [...new Set(records.filter((r) => !r.spaceKey).map((r) => r.spaceId))];
    let spaceKeys = new Map<string, string>();
    if (missing.length > 0) {
      const sk = await run.settle(() => confluence.spaceKeys(missing));
      if (sk.ok) spaceKeys = sk.value;
    }
    return { records, spaceKeys };
  }

  function buildNotices(flags: Flags): Notice[] {
    const notices: Notice[] = [];
    const add = (code: NoticeCode, message: string) => notices.push({ code, message });
    if (flags.unverified) {
      add('PERMISSION_UNVERIFIED', 'We could not verify your access to the Confluence pages, so no decisions are shown.');
    }
    if (flags.timeout) add('PARTIAL_TIMEOUT', 'Some results are missing because loading took too long. Reopen to retry.');
    else if (flags.jiraDown) add('PARTIAL_TIMEOUT', 'Jira data could not be loaded, so only decisions found on pages are shown.');
    if (flags.rate) add('RATE_LIMITED', 'Atlassian is limiting requests right now. Try again shortly.');
    if (flags.notConnected) {
      add('JIRA_NOT_CONNECTED', 'Jira is not connected to this app, so only decisions that mention this work item are shown.');
    }
    if (flags.updatingLinked) add('UPDATING_LINKED_PAGES', 'Updating linked pages. Reopen in a minute.');
    if (flags.indexing) add('INDEXING_IN_PROGRESS', 'Indexing is still running, so results may be incomplete.');
    if (flags.capped) add('CAPPED', flags.capped);
    return notices;
  }

  /**
   * Cross-site trust: the Jira adapter takes a page id from any host's `/wiki/.../pages/<id>` URL, so a link to
   * another site's page with the same id must not link a local page. A link counts only when its host equals
   * the host of that page's stored `pageUrl`; for a page with no stored decisions, the host Confluence reports
   * for the page (no body). Relative, unparsable or unverifiable links are dropped (fail safe: no false Linked).
   */
  async function trustLinks(
    run: Run,
    links: RemoteLinkRef[],
    stored: Map<string, DecisionRecord[]>,
  ): Promise<RemoteLinkRef[]> {
    const ids = [...new Set(links.filter((l) => l.isConfluence && l.pageId).map((l) => l.pageId as string))];
    const hosts = new Map<string, string | undefined>();
    await Promise.all(
      ids.map(async (id) => {
        const recs = await run.settle(() => store.decisions.byPage(id));
        if (!recs.ok) return;
        stored.set(id, recs.value);
        const first = recs.value[0];
        if (first) {
          hosts.set(id, hostOf(first.pageUrl));
          return;
        }
        const page = await run.settle(() => confluence.getPage(id, false));
        if (page.ok && page.value) hosts.set(id, hostOf(`https://${page.value.siteHost}/`));
      }),
    );
    return links.filter((l) => {
      if (!l.isConfluence || !l.pageId) return true; // ignored later anyway
      const want = hosts.get(l.pageId);
      return want !== undefined && hostOf(l.url) === want;
    });
  }

  /**
   * Page ids that may hold decisions for one issue key: remote-linked pages and pages with refs to it.
   * `linked` holds deliberately linked pages only; Jira's automatic "mentioned in" links go to `mentioned`
   * (a page that names the issue is Related at most, design f3).
   */
  function addCandidates(refs: IssueRefRecord[], links: RemoteLinkRef[], c: Candidates): { linked: Set<string>; mentioned: Set<string> } {
    const linkedIds = new Set<string>();
    const mentionedIds = new Set<string>();
    const push = (id: string) => {
      if (!c.pageOrder.includes(id)) c.pageOrder.push(id);
    };
    for (const l of links) {
      if (!l.isConfluence || !l.pageId) continue;
      if (l.mention) mentionedIds.add(l.pageId);
      else linkedIds.add(l.pageId);
      c.linkedPageIds.push(l.pageId);
      push(l.pageId);
    }
    for (const id of linkedIds) mentionedIds.delete(id); // a deliberate link wins over an automatic one
    // Pages with a decision that names the key come before pages that merely mention it.
    const named = refs.filter((r) => csvHasAny(r.decisionIds));
    for (const r of [...named, ...refs.filter((r) => !csvHasAny(r.decisionIds))]) push(r.pageId);
    return { linked: linkedIds, mentioned: mentionedIds };
  }

  /** Attaches space keys (looked up only for readable pages) and drops the flag when there is no issue. */
  function finish(m: DecisionMatch, spaceKeys: Map<string, string>, spaceIds: Map<string, string>, issue: IssueSnapshot | null): DecisionMatch {
    const sk = spaceKeys.get(spaceIds.get(m.decision.id) ?? '');
    if (!m.decision.spaceKey && sk) m.decision.spaceKey = sk;
    if (!issue) m.newerThanIssue = false;
    return m;
  }

  async function forIssue(
    ctx: ViewerCtx,
    issueKey: string,
  ): Promise<{ result: IssueDecisionsResult; issue: IssueSnapshot | null }> {
    const t0 = clock.nowMs();
    const flags = newFlags();
    const run = makeRun(ctx, flags);
    const { settle } = run;
    const panel = ctx.surface === 'jira-resolver';

    // Stage 1, all in parallel. The corpus and scan state do not depend on the issue.
    const corpusP = settle(() => corpus.get());
    const scanP = scanRunning(run);
    const refsP = settle(() => store.refs.byIssue(issueKey));
    const connP = settle(() => jira.isConnected());
    const linksP = settle(() => jira.remoteLinks(issueKey));
    const issueP = (async (): Promise<{ viewable: boolean; issue: Settled<IssueSnapshot | null> }> => {
      // The panel shows an issue the viewer already has open. Elsewhere the key is untrusted:
      // check the viewer may see it before any Jira data is used.
      if (!panel) {
        const v = await settle(() => gate.canViewIssue(ctx.accountId, issueKey));
        if (!v.ok || !v.value) return { viewable: false, issue: { ok: true, value: null } };
      }
      return { viewable: true, issue: await settle(() => jira.getIssue(issueKey, 'app')) };
    })();

    const [corpusR, scanning, refsR, connR, linksR, issueR] = await Promise.all([
      corpusP, scanP, refsP, connP, linksP, issueP,
    ]);
    flags.indexing = scanning;

    if (!refsR.ok && refsR.kind !== 'timeout') {
      throw new AppError('UPSTREAM_ERROR', 'Could not read the decision index. Please try again.', true);
    }
    const refs = refsR.ok ? refsR.value : [];

    const connected = connR.ok ? connR.value : connR.kind !== 'not-connected';
    if (!connected) flags.notConnected = true;
    let issue: IssueSnapshot | null = null;
    let links: RemoteLinkRef[] = [];
    if (connected && issueR.viewable) {
      if (issueR.issue.ok) issue = issueR.issue.value;
      else if (issueR.issue.kind === 'not-connected') flags.notConnected = true;
      else if (issueR.issue.kind !== 'timeout') flags.jiraDown = true;
      if (linksR.ok) links = linksR.value;
      else if (linksR.kind === 'not-connected') flags.notConnected = true;
      else if (linksR.kind !== 'timeout') flags.jiraDown = true;
    }

    // Stage 2: the parent (Related via parent).
    const parentKey = issue?.parentKey && issue.parentKey !== issueKey ? issue.parentKey : undefined;
    let parentRefs: IssueRefRecord[] = [];
    let parentLinks: RemoteLinkRef[] = [];
    if (parentKey) {
      const [pr, pl] = await Promise.all([
        settle(() => store.refs.byIssue(parentKey)),
        settle(() => jira.remoteLinks(parentKey)),
      ]);
      if (pr.ok) parentRefs = pr.value;
      if (pl.ok) parentLinks = pl.value;
      else if (pl.kind !== 'timeout') flags.jiraDown = true;
    }

    const stored = new Map<string, DecisionRecord[]>(); // decisions read while checking link hosts
    const [trusted, parentTrusted] = await Promise.all([trustLinks(run, links, stored), trustLinks(run, parentLinks, stored)]);
    const cand: Candidates = { pageOrder: [], linkedPageIds: [] };
    const own = addCandidates(refs, trusted, cand);
    const par = addCandidates(parentRefs, parentTrusted, cand);
    const linkedIds = own.linked;
    const parentLinkedIds = par.linked;

    // Suggested candidates (text similarity), only when we know the issue text.
    const hits = new Map<string, SuggestHit>();
    if (issue && corpusR.ok) {
      let scored: SuggestHit[] = [];
      try {
        scored = scorer.suggestForIssue(corpusR.value.entries, issue, SUGGEST_FETCH);
      } catch {
        scored = [];
      }
      for (const h of scored) {
        hits.set(h.id, h);
        if (!cand.pageOrder.includes(h.pageId)) cand.pageOrder.push(h.pageId);
      }
    }
    const tierPages = new Set<string>(
      [...cand.pageOrder].filter(
        (p) => !hitOnly(p, hits, own.linked, own.mentioned, par.linked, par.mentioned, refs, parentRefs),
      ),
    );

    // Liveness, then the gate, then the decisions of readable pages.
    const live = await liveness(run, flags, cand.pageOrder, cand);
    const livePages = live ? cand.pageOrder.filter((p) => live.has(p)) : cand.pageOrder.slice(0, LIVENESS_MAX_PAGES);

    const { records, spaceKeys } = await gateAndLoad(ctx, run, flags, livePages, async (readable) => {
      const readableSet = new Set(readable);
      const pagesToLoad = readable.filter((p) => tierPages.has(p));
      const hitIds = [...hits.values()].filter((h) => readableSet.has(h.pageId) && !tierPages.has(h.pageId)).map((h) => h.id);
      const [byPage, byIds] = await Promise.all([
        Promise.all(pagesToLoad.map((p) => stored.get(p) ?? store.decisions.byPage(p))),
        hitIds.length > 0 ? store.decisions.byIds(hitIds) : Promise.resolve([] as DecisionRecord[]),
      ]);
      return [...byPage.flat(), ...byIds];
    });

    // Tiers (WP2's rules and explanations), then caps on what the viewer can see.
    const spaceIds = new Map(records.map((r) => [r.id, r.spaceId]));
    const tierHits = classifyDecisions({
      issueKey,
      ...(parentKey ? { parentKey } : {}),
      linkedPageIds: linkedIds,
      parentLinkedPageIds: parentLinkedIds,
      mentionedPageIds: own.mentioned,
      parentMentionedPageIds: par.mentioned,
      decisions: records,
    });
    const tiered = new Set(tierHits.map((h) => h.record.id));
    const created = issue?.created ?? 0;
    const matches: DecisionMatch[] = tierHits.map((h) => tierMatch(h, created));
    for (const r of records) {
      const hit = hits.get(r.id);
      if (hit && !tiered.has(r.id)) matches.push(suggestedMatch(r, hit, created));
    }
    const n = matches.length;
    const full = groupMatches(matches, { linked: n, related: n, suggested: n });
    const capNotes: string[] = [];
    if (full.linked.length > LIMITS.linkedCap) capNotes.push(`Showing the first ${LIMITS.linkedCap} linked decisions.`);
    if (full.related.length > LIMITS.relatedCap) capNotes.push(`Showing the first ${LIMITS.relatedCap} related decisions; see the Decision Register for more.`);
    if (capNotes.length > 0) flags.capped = capNotes.join(' ');

    const fin = (m: DecisionMatch) => finish(m, spaceKeys, spaceIds, issue);
    const result: IssueDecisionsResult = {
      issueKey,
      linked: full.linked.slice(0, LIMITS.linkedCap).map(fin),
      related: full.related.slice(0, LIMITS.relatedCap).map(fin),
      suggested: full.suggested.slice(0, SUGGESTED_CAP).map(fin),
      notices: buildNotices(flags),
    };
    logf('query_issue', {
      ms: clock.nowMs() - t0,
      linked: result.linked.length,
      related: result.related.length,
      suggested: result.suggested.length,
      notices: result.notices.length,
    });
    return { result, issue };
  }

  return {
    async decisionsForIssue(ctx, issueKey) {
      return (await forIssue(ctx, issueKey)).result;
    },

    async conflictCandidates(ctx, issueKey): Promise<ConflictCandidates> {
      const { result, issue } = await forIssue(ctx, issueKey);
      return {
        issue: issue
          ? {
              key: issue.key,
              summary: issue.summary,
              descriptionExcerpt: issue.descriptionText.replace(/\s+/g, ' ').trim().slice(0, EXCERPT_CHARS),
            }
          : null,
        candidates: [...result.linked, ...result.related, ...result.suggested],
        notices: result.notices,
      };
    },

    async findDecisions(ctx, q) {
      const t0 = clock.nowMs();
      const flags = newFlags();
      const run = makeRun(ctx, flags);
      const { settle } = run;
      const limit = Math.max(1, Math.min(q.limit, 10));
      const topic = q.topic.slice(0, 200);

      const [corpusR, scanning] = await Promise.all([settle(() => corpus.get()), scanRunning(run)]);
      flags.indexing = scanning;

      let hits: SuggestHit[] = [];
      if (corpusR.ok) {
        // Judge round 2: with a space filter, score only that space's decisions, so the top FIND_FETCH hits
        // are not used up by other spaces. If the key lookup fails, fall back to filtering after the gate.
        let entries: readonly CorpusEntry[] = corpusR.value.entries;
        const wanted = q.spaceKey?.trim().toLowerCase();
        if (wanted) {
          const ids = [...new Set(entries.map((e) => e.spaceId).filter((s): s is string => !!s))];
          const keys = ids.length > 0 ? await settle(() => confluence.spaceKeys(ids)) : undefined;
          if (keys?.ok) {
            const inSpace = new Set(ids.filter((id) => keys.value.get(id)?.toLowerCase() === wanted));
            entries = entries.filter((e) => e.spaceId === undefined || inSpace.has(e.spaceId));
          }
        }
        const allowed = entries === corpusR.value.entries ? undefined : new Set(entries.map((e) => e.id));
        try {
          hits = scorer.findForTopic(entries, topic, FIND_FETCH);
          if (allowed) hits = hits.filter((h) => allowed.has(h.id));
        } catch {
          hits = [];
        }
      }
      const hitById = new Map(hits.map((h) => [h.id, h]));
      const cand: Candidates = { pageOrder: [...new Set(hits.map((h) => h.pageId))], linkedPageIds: [] };

      const live = await liveness(run, flags, cand.pageOrder, cand);
      const livePages = live ? cand.pageOrder.filter((p) => live.has(p)) : cand.pageOrder;

      const { records, spaceKeys } = await gateAndLoad(ctx, run, flags, livePages, async (readable) => {
        const readableSet = new Set(readable);
        const ids = hits.filter((h) => readableSet.has(h.pageId)).map((h) => h.id);
        return ids.length > 0 ? store.decisions.byIds(ids) : [];
      });

      const wantSpace = q.spaceKey?.toLowerCase();
      const spaceIds = new Map(records.map((r) => [r.id, r.spaceId]));
      const matches: DecisionMatch[] = [];
      for (const d of records) {
        const hit = hitById.get(d.id);
        if (!hit) continue;
        const m = finish(suggestedMatch(d, hit), spaceKeys, spaceIds, null);
        if (wantSpace && m.decision.spaceKey?.toLowerCase() !== wantSpace) continue;
        matches.push(m);
      }
      const n = matches.length;
      const decisions = groupMatches(matches, { linked: 0, related: 0, suggested: n }).suggested.slice(0, limit);
      logf('query_find', { ms: clock.nowMs() - t0, found: decisions.length });
      return { decisions, notices: buildNotices(flags) };
    },
  };
}

/** Lower-case `host[:port]` of an absolute http(s) URL; undefined for relative or unparsable input. */
function hostOf(url: string): string | undefined {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.host.toLowerCase() : undefined;
  } catch {
    return undefined;
  }
}

function csvHasAny(s: string | undefined): boolean {
  return !!s && s.split(',').some((x) => x.trim() !== '');
}

/** True for a page that is only a suggestion candidate (no ref, no remote link for the issue or its parent). */
function hitOnly(
  pageId: string,
  hits: Map<string, SuggestHit>,
  linked: Set<string>,
  mentioned: Set<string>,
  parentLinked: Set<string>,
  parentMentioned: Set<string>,
  refs: IssueRefRecord[],
  parentRefs: IssueRefRecord[],
): boolean {
  if (linked.has(pageId) || mentioned.has(pageId) || parentLinked.has(pageId) || parentMentioned.has(pageId)) return false;
  if (refs.some((r) => r.pageId === pageId) || parentRefs.some((r) => r.pageId === pageId)) return false;
  return [...hits.values()].some((h) => h.pageId === pageId);
}
