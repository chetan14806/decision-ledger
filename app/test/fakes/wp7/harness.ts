// Test harness for the RegisterService: fakes from WP0, a stub corpus built from the real corpus mapper.
import type { CorpusEntry, CorpusProvider } from '../../../src/contracts/services';
import type { DecisionRecord } from '../../../src/contracts/types';
import { toCorpusEntry } from '../../../src/core/match/corpus';
import { createRegisterService } from '../../../src/services/register';
import type { RegisterDeps } from '../../../src/services/register';
import { FakeClock, FakeConfluence, FakeJira, FakePermissionGate, FakeQueue, FakeStore, makePage } from '../core';

/** Corpus over the fake store, built with WP2's own mapper (as the real provider does). */
export class StoreCorpus implements CorpusProvider {
  fail: Error | null = null;
  capped = false;
  constructor(private readonly store: FakeStore) {}
  async get() {
    if (this.fail) throw this.fail;
    const entries: CorpusEntry[] = [];
    let cursor: string | undefined;
    for (;;) {
      const res = await this.store.decisions.list({ index: 'by-date', limit: 100, ...(cursor ? { cursor } : {}) });
      for (const r of res.items) entries.push(toCorpusEntry(r));
      if (!res.cursor) break;
      cursor = res.cursor;
    }
    return { version: '1', entries, capped: this.capped };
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

export function makeHarness(opts: { callTimeoutMs?: number } = {}) {
  const clock = new FakeClock();
  const confluence = new FakeConfluence();
  const jira = new FakeJira();
  const store = new FakeStore();
  const gate = new FakePermissionGate();
  const queue = new FakeQueue();
  const corpus = new StoreCorpus(store);
  const logs: string[] = [];
  const deps: RegisterDeps = {
    confluence, jira, store, gate, queue, clock, corpus,
    log: (evt, fields) => logs.push(JSON.stringify({ evt, ...fields })),
    ...(opts.callTimeoutMs !== undefined ? { callTimeoutMs: opts.callTimeoutMs } : {}),
  };
  const service = createRegisterService(deps);

  /** A live page with its decisions, in the store and in the fake Confluence. Returns the records. */
  async function seedPage(
    pageId: string,
    decisions: Array<Partial<DecisionRecord> & { localId: string }>,
    o: { spaceId?: string; title?: string; version?: number } = {},
  ) {
    const spaceId = o.spaceId ?? '100';
    const version = o.version ?? 1;
    confluence.addPage(makePage({ pageId, spaceId, versionNumber: version, ...(o.title ? { title: o.title } : {}) }));
    const recs = decisions.map((d, i) =>
      decision({ pageId, spaceId, ordinal: i, pageVersion: version, ...(o.title ? { pageTitle: o.title } : {}), ...d }),
    );
    await store.decisions.replaceForPage(pageId, recs);
    return recs;
  }

  const ctx = (accountId = 'viewer-a', over: { deadlineMs?: number } = {}) => ({
    accountId,
    surface: 'confluence-resolver' as const,
    deadlineAt: clock.nowMs() + (over.deadlineMs ?? 20_000),
  });

  return { clock, confluence, jira, store, gate, queue, corpus, logs, service, seedPage, ctx, deps };
}
