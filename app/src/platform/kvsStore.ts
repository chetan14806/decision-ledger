// Store over Forge KVS (design e7): custom entities `decision` and `issueref`, plus plain keys.
// Backend only. Optional strings are omitted, never '' (KVS rejects empty strings).
import { kvs, Sort } from '@forge/kvs';
import { AppError } from '../contracts/errors';
import type { Store } from '../contracts/ports';
import type { DecisionRecord, IssueRefRecord, PageState } from '../contracts/types';
import { log } from '../lib/log';

/**
 * Rows asked for per entity query call. UNVERIFIED (U16): Forge documents small default pages for entity
 * queries and the real maximum on the target site has not been measured. Everything here loops on the
 * cursor, so a smaller real limit costs calls, not correctness. Change this one constant if dev shows otherwise.
 */
export const ENTITY_QUERY_PAGE_SIZE = 100;
/** Operations per transaction (platform limit, design c). */
export const TRANSACTION_MAX_OPS = 25;
/** Safety cap for "all rows of one page / one issue" reads; real values are far smaller (maxDecisionsPerPage 200). */
const MAX_ROWS_PER_PARTITION = 1000;
/** Parallel `get` calls for byIds. */
const GET_CONCURRENCY = 10;

const DECISION = 'decision';
const ISSUEREF = 'issueref';
const KEY_RE = /^[A-Za-z0-9:_.-]+$/;
const KEY_MAX = 500;

/** Keys allow only [A-Za-z0-9:_.-]; anything else (never seen in real ids) maps to '_' so a write cannot fail on it. */
function safe(part: string): string {
  return part.replace(/[^A-Za-z0-9:_.-]/g, '_');
}
export const decisionKey = (id: string): string => `d:${safe(id)}`.slice(0, KEY_MAX);
export const issueRefKey = (issueKey: string, pageId: string): string => `r:${safe(issueKey)}:${safe(pageId)}`.slice(0, KEY_MAX);
const pageKey = (id: string): string => `p:${safe(id)}`;

function assertPlainKey(key: string): void {
  if (!KEY_RE.test(key) || key.length > KEY_MAX) throw new AppError('BAD_INPUT', 'storage key has invalid characters');
}

/** Drops undefined and '' values; KVS refuses both. */
function clean<T extends object>(rec: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rec)) {
    if (v === undefined || v === '') continue;
    out[k] = v;
  }
  return out;
}

/** Stable text of a record, for "did this row change" checks. */
function fingerprint(rec: Record<string, unknown>): string {
  return JSON.stringify(Object.keys(rec).sort().map((k) => [k, rec[k]]));
}

function chunks<T>(xs: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
}

/** KVS errors can carry response text; only a fixed message leaves this file. */
async function guard<T>(op: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof AppError) throw e;
    const code = typeof e === 'object' && e !== null && 'code' in e ? String((e as { code: unknown }).code).slice(0, 40) : 'unknown';
    log('kvs_fail', { op, code });
    throw new AppError('UPSTREAM_ERROR', `storage ${op} failed`, true);
  }
}

type Row = Record<string, unknown>;

/** Reads rows of one index, following the cursor until `limit` rows or the end. */
async function queryRows(
  entityName: string,
  index: string,
  partition: unknown[] | undefined,
  sort: Sort,
  limit: number,
  cursor?: string,
): Promise<{ rows: { key: string; value: Row }[]; cursor?: string }> {
  const rows: { key: string; value: Row }[] = [];
  let next = cursor;
  for (;;) {
    const want = Math.min(ENTITY_QUERY_PAGE_SIZE, limit - rows.length);
    let q = kvs
      .entity<Row>(entityName)
      .query()
      .index(index, partition ? { partition } : undefined)
      .sort(sort)
      .limit(want);
    if (next) q = q.cursor(next);
    const res = await q.getMany();
    for (const r of res.results) rows.push({ key: r.key, value: r.value });
    next = res.nextCursor || undefined;
    if (!next || rows.length >= limit || res.results.length === 0) break;
  }
  return next ? { rows, cursor: next } : { rows };
}

/**
 * Makes the stored rows of one partition equal `next`: upserts changed rows, deletes the rest.
 * Sets go before deletes, so a failure half way leaves extra rows rather than missing ones.
 */
async function replaceRows(
  entityName: string,
  index: string,
  partitionValue: string,
  next: { key: string; value: Row }[],
): Promise<void> {
  const existing = await queryRows(entityName, index, [partitionValue], Sort.ASC, MAX_ROWS_PER_PARTITION);
  const old = new Map(existing.rows.map((r) => [r.key, fingerprint(r.value)] as const));
  const wanted = new Set(next.map((r) => r.key));

  type Op = { kind: 'set'; key: string; value: Row } | { kind: 'del'; key: string };
  const ops: Op[] = [];
  for (const r of next) {
    if (old.get(r.key) !== fingerprint(r.value)) ops.push({ kind: 'set', key: r.key, value: r.value });
  }
  for (const key of old.keys()) if (!wanted.has(key)) ops.push({ kind: 'del', key });

  for (const group of chunks(ops, TRANSACTION_MAX_OPS)) {
    const tx = kvs.transact();
    for (const op of group) {
      if (op.kind === 'set') tx.set(op.key, op.value, { entityName });
      else tx.delete(op.key, { entityName });
    }
    await tx.execute();
  }
}

function toDecision(value: Row): DecisionRecord {
  return { ...value, id: `${String(value.pageId)}:${String(value.localId)}` } as unknown as DecisionRecord;
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

export function createKvsStore(): Store {
  return {
    decisions: {
      async replaceForPage(pageId, next) {
        const rows = next.map((rec) => {
          if (rec.pageId !== pageId) throw new AppError('BAD_INPUT', 'decision belongs to another page');
          const { id: _id, ...value } = rec; // `id` is derived from pageId + localId, not stored
          return { key: decisionKey(`${rec.pageId}:${rec.localId}`), value: clean(value) };
        });
        await guard('decisions.replace', () => replaceRows(DECISION, 'by-page', pageId, rows));
      },

      async byPage(pageId) {
        return guard('decisions.byPage', async () => {
          const { rows } = await queryRows(DECISION, 'by-page', [pageId], Sort.ASC, MAX_ROWS_PER_PARTITION);
          return rows.map((r) => toDecision(r.value));
        });
      },

      async byIds(ids) {
        return guard('decisions.byIds', async () => {
          const unique = [...new Set(ids)];
          const found = await mapLimit(unique, GET_CONCURRENCY, (id) => kvs.entity<Row>(DECISION).get(decisionKey(id)));
          return found.flatMap((v) => (v ? [toDecision(v)] : []));
        });
      },

      async list(q) {
        if (q.index === 'by-space' && !q.partition) throw new AppError('BAD_INPUT', 'list by-space needs a space id');
        const limit = Math.max(1, Math.floor(q.limit));
        return guard('decisions.list', async () => {
          // Newest first, like the fake store (integration note 4). by-date has no partition.
          const partition = q.index === 'by-space' ? [q.partition as string] : undefined;
          const { rows, cursor } = await queryRows(DECISION, q.index, partition, Sort.DESC, limit, q.cursor);
          const items = rows.map((r) => toDecision(r.value));
          return cursor ? { items, cursor } : { items };
        });
      },
    },

    refs: {
      async replaceForPage(pageId, next) {
        const rows = next.map((rec) => {
          if (rec.pageId !== pageId) throw new AppError('BAD_INPUT', 'ref belongs to another page');
          return { key: issueRefKey(rec.issueKey, rec.pageId), value: clean(rec) };
        });
        await guard('refs.replace', () => replaceRows(ISSUEREF, 'by-page', pageId, rows));
      },

      async byIssue(issueKey) {
        return guard('refs.byIssue', async () => {
          const { rows } = await queryRows(ISSUEREF, 'by-issue', [issueKey], Sort.DESC, MAX_ROWS_PER_PARTITION);
          return rows.map((r) => r.value as unknown as IssueRefRecord);
        });
      },
    },

    pages: {
      async get(id) {
        return guard('pages.get', async () => (await kvs.get<PageState>(pageKey(id))) ?? undefined);
      },
      async put(s) {
        await guard('pages.put', () => kvs.set(pageKey(s.pageId), s));
      },
      async delete(id) {
        await guard('pages.delete', () => kvs.delete(pageKey(id)));
      },
    },

    kv: {
      async get<T>(key: string) {
        assertPlainKey(key);
        return guard('kv.get', async () => (await kvs.get<T>(key)) ?? undefined);
      },
      async set<T>(key: string, v: T) {
        assertPlainKey(key);
        await guard('kv.set', () => kvs.set(key, v));
      },
    },
  };
}
