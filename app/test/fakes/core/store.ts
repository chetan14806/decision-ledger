// Fake Store with the semantics the real KVS entities must have:
//  - replaceForPage deletes the page's old rows that are not in `next`, then upserts `next`.
//  - optional strings are omitted, never '' (a '' or undefined value throws, so tests catch it).
//  - list(by-date) returns newest first; by-space needs a partition (the spaceId).
//    Cursors are opaque strings.
//  - kv keys use [A-Za-z0-9:_.-] only.
import type { Store } from '../../../src/contracts/ports';
import type { DecisionRecord, IssueRefRecord, PageState } from '../../../src/contracts/types';

const KEY_RE = /^[A-Za-z0-9:_.-]+$/;

function assertNoEmptyValues(rec: object, what: string): void {
  for (const [k, v] of Object.entries(rec)) {
    if (v === '') throw new Error(`${what}: attribute ${k} is an empty string (omit it instead)`);
    if (v === undefined) throw new Error(`${what}: attribute ${k} is undefined (omit it instead)`);
  }
}

function assertKey(key: string): void {
  if (!KEY_RE.test(key)) throw new Error(`invalid storage key characters: ${key}`);
}

export class FakeStore implements Store {
  private readonly decisionRows = new Map<string, DecisionRecord>();
  private readonly refRows = new Map<string, IssueRefRecord>();
  private readonly pageStates = new Map<string, PageState>();
  private readonly kvRows = new Map<string, unknown>();
  /** Counts of write calls, for "an unchanged page writes nothing" style assertions. */
  readonly writes = { decisions: 0, refs: 0, pages: 0, kv: 0 };

  decisions: Store['decisions'] = {
    replaceForPage: async (pageId, next) => {
      assertKey(pageId);
      const ids = new Set<string>();
      for (const rec of next) {
        if (rec.pageId !== pageId) throw new Error('replaceForPage: record belongs to another page');
        if (rec.id !== `${rec.pageId}:${rec.localId}`) throw new Error('replaceForPage: bad record id');
        if (ids.has(rec.id)) throw new Error('replaceForPage: duplicate record id');
        assertNoEmptyValues(rec, 'decision');
        ids.add(rec.id);
      }
      for (const [id, rec] of this.decisionRows) {
        if (rec.pageId === pageId && !ids.has(id)) this.decisionRows.delete(id);
      }
      for (const rec of next) this.decisionRows.set(rec.id, structuredClone(rec));
      this.writes.decisions++;
    },
    byPage: async (pageId) =>
      [...this.decisionRows.values()]
        .filter((r) => r.pageId === pageId)
        .sort((a, b) => a.ordinal - b.ordinal)
        .map((r) => structuredClone(r)),
    byIds: async (ids) =>
      ids.flatMap((id) => {
        const r = this.decisionRows.get(id);
        return r ? [structuredClone(r)] : [];
      }),
    list: async (q) => {
      if (q.index === 'by-space' && !q.partition) throw new Error('list(by-space) needs a partition');
      const rows = [...this.decisionRows.values()]
        .filter((r) => q.index === 'by-date' || r.spaceId === q.partition)
        .sort((a, b) => b.decidedAt - a.decidedAt || a.id.localeCompare(b.id));
      const start = q.cursor ? Number(q.cursor) : 0;
      if (!Number.isInteger(start) || start < 0) throw new Error('bad cursor');
      const items = rows.slice(start, start + q.limit).map((r) => structuredClone(r));
      const end = start + items.length;
      return end < rows.length ? { items, cursor: String(end) } : { items };
    },
  };

  refs: Store['refs'] = {
    replaceForPage: async (pageId, next) => {
      assertKey(pageId);
      const keys = new Set<string>();
      for (const rec of next) {
        if (rec.pageId !== pageId) throw new Error('replaceForPage: ref belongs to another page');
        assertNoEmptyValues(rec, 'issueref');
        keys.add(`${rec.issueKey}:${rec.pageId}`);
      }
      for (const [k, rec] of this.refRows) {
        if (rec.pageId === pageId && !keys.has(k)) this.refRows.delete(k);
      }
      for (const rec of next) this.refRows.set(`${rec.issueKey}:${rec.pageId}`, structuredClone(rec));
      this.writes.refs++;
    },
    byIssue: async (issueKey) =>
      [...this.refRows.values()]
        .filter((r) => r.issueKey === issueKey)
        .sort((a, b) => b.seenAt - a.seenAt || a.pageId.localeCompare(b.pageId))
        .map((r) => structuredClone(r)),
  };

  pages: Store['pages'] = {
    get: async (id) => {
      const s = this.pageStates.get(id);
      return s ? structuredClone(s) : undefined;
    },
    put: async (s) => {
      assertKey(`p:${s.pageId}`);
      this.pageStates.set(s.pageId, structuredClone(s));
      this.writes.pages++;
    },
    delete: async (id) => {
      this.pageStates.delete(id);
      this.writes.pages++;
    },
  };

  kv: Store['kv'] = {
    get: async <T>(key: string) => {
      assertKey(key);
      const v = this.kvRows.get(key);
      return v === undefined ? undefined : (structuredClone(v) as T);
    },
    set: async <T>(key: string, v: T) => {
      assertKey(key);
      this.kvRows.set(key, structuredClone(v));
      this.writes.kv++;
    },
  };

  /** Test helpers: counts without going through the port. */
  get decisionCount(): number {
    return this.decisionRows.size;
  }

  get refCount(): number {
    return this.refRows.size;
  }
}
