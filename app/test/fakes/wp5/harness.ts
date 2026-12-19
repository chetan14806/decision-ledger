// Test harness for the QueryService: fakes from WP0 plus a stub scorer and corpus.
import type { CorpusEntry, CorpusProvider } from '../../../src/contracts/services';
import type { DecisionRecord, IssueRefRecord, IssueSnapshot } from '../../../src/contracts/types';
import { createQueryService } from '../../../src/services/query';
import type { SuggestHit } from '../../../src/core/match';
import type { QueryDeps, SuggestionScorer } from '../../../src/services/query';
import { FakeClock, FakeConfluence, FakeJira, FakePermissionGate, FakeQueue, FakeStore, makeIssue, makePage } from '../core';

/** What a test pins about a hit; the stub fills in the page id (from the decision id) and display words. */
export interface HitSpec { id: string; score: number; sharedTerms: string[] }

const fill = (h: HitSpec): SuggestHit => ({
  id: h.id, pageId: h.id.split(':')[0] ?? '', decidedAt: 1, score: h.score,
  sharedTerms: h.sharedTerms, displayTerms: h.sharedTerms,
});

export class StubScorer implements SuggestionScorer {
  issueHits: HitSpec[] = [];
  topicHits: HitSpec[] = [];
  suggestForIssue = (_e: readonly CorpusEntry[], _i: IssueSnapshot, _l: number): SuggestHit[] => this.issueHits.map(fill);
  findForTopic = (_e: readonly CorpusEntry[], _t: string, _l: number): SuggestHit[] => this.topicHits.map(fill);
}

export class StubCorpus implements CorpusProvider {
  entries: CorpusEntry[] = [];
  fail: Error | null = null;
  async get() {
    if (this.fail) throw this.fail;
    return { version: '1', entries: this.entries, capped: false };
  }
}

export function decision(over: Partial<DecisionRecord> & { pageId: string; localId: string }): DecisionRecord {
  return {
    id: `${over.pageId}:${over.localId}`,
    spaceId: '100',
    ordinal: 0,
    state: 'DECIDED',
    text: `Decision ${over.localId} on ${over.pageId}`,
    textHash: 'h',
    pageTitle: `Title of page ${over.pageId}`,
    pageUrl: `https://example.atlassian.net/wiki/spaces/ENG/pages/${over.pageId}`,
    decidedAt: 1_760_000_000,
    dateSource: 'inline-date',
    updatedAt: 1_760_000_000,
    pageVersion: 1,
    indexedAt: 1_760_000_000,
    ...over,
  };
}

export function ref(over: Partial<IssueRefRecord> & { issueKey: string; pageId: string }): IssueRefRecord {
  return { spaceId: '100', pageScope: 0, seenAt: 1, ...over };
}

export function makeHarness(opts: { callTimeoutMs?: number } = {}) {
  const clock = new FakeClock();
  const confluence = new FakeConfluence();
  const jira = new FakeJira();
  const store = new FakeStore();
  const gate = new FakePermissionGate();
  const queue = new FakeQueue();
  const corpus = new StubCorpus();
  const scorer = new StubScorer();
  const logs: string[] = [];
  const deps: QueryDeps = {
    confluence, jira, store, gate, queue, clock, corpus, scorer,
    log: (evt, fields) => logs.push(JSON.stringify({ evt, ...fields })),
    ...(opts.callTimeoutMs !== undefined ? { callTimeoutMs: opts.callTimeoutMs } : {}),
  };
  const service = createQueryService(deps);

  /** Adds a live page with its decisions and ref rows to the fakes and the store. */
  async function seedPage(
    pageId: string,
    decisions: Array<Partial<DecisionRecord> & { localId: string }>,
    o: { spaceId?: string; version?: number; refs?: IssueRefRecord[]; state?: boolean } = {},
  ) {
    const spaceId = o.spaceId ?? '100';
    const version = o.version ?? 1;
    confluence.addPage(makePage({ pageId, spaceId, versionNumber: version }));
    const refs = o.refs ?? [];
    // The real indexer writes the key CSVs on the records next to the ref rows; mirror that here.
    const recs = decisions.map((d, i) => {
      const named = refs.filter((r) => (r.decisionIds ?? '').split(',').includes(`${pageId}:${d.localId}`)).map((r) => r.issueKey);
      const page = refs.filter((r) => r.pageScope === 1).map((r) => r.issueKey);
      return decision({
        pageId, spaceId, ordinal: i, pageVersion: version,
        ...(named.length ? { issueKeys: named.join(',') } : {}),
        ...(page.length ? { pageKeys: page.join(',') } : {}),
        ...d,
      });
    });
    await store.decisions.replaceForPage(pageId, recs);
    await store.refs.replaceForPage(pageId, refs);
    if (o.state !== false) {
      await store.pages.put({
        pageId, spaceId, version, decisionIds: recs.map((r) => r.id),
        issueKeys: refs.map((r) => r.issueKey), indexedAt: 1,
      });
    }
    return recs;
  }

  const ctx = (accountId = 'viewer-a', over: Partial<{ surface: 'jira-resolver' | 'action'; deadlineMs: number }> = {}) => ({
    accountId,
    surface: over.surface ?? ('jira-resolver' as const),
    deadlineAt: clock.nowMs() + (over.deadlineMs ?? 20_000),
  });

  const depsOf = () => deps;

  return { deps: depsOf, clock, confluence, jira, store, gate, queue, corpus, scorer, logs, service, seedPage, ctx, makeIssue };
}
