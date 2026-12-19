import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DecisionRecord, IssueRefRecord, PageState } from '../../src/contracts/types';
import { FakeKvs, Sort } from './fakeKvs';

const h = vi.hoisted(() => ({ kvs: undefined as unknown }));
vi.mock('@forge/kvs', async () => {
  const fake = await import('./fakeKvs');
  return {
    get kvs() {
      return h.kvs;
    },
    Sort: fake.Sort,
  };
});

import { createKvsStore, decisionKey, ENTITY_QUERY_PAGE_SIZE, issueRefKey } from '../../src/platform/kvsStore';

let kvs: FakeKvs;
beforeEach(() => {
  kvs = new FakeKvs();
  h.kvs = kvs;
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

function dec(pageId: string, localId: string, over: Partial<DecisionRecord> = {}): DecisionRecord {
  return {
    id: `${pageId}:${localId}`,
    pageId,
    spaceId: '100',
    localId,
    ordinal: Number(localId.replace(/\D/g, '')) || 0,
    state: 'DECIDED',
    text: `Decision ${localId}`,
    textHash: 'h',
    pageTitle: 'Page',
    pageUrl: 'https://x/wiki/pages/1',
    decidedAt: 1_700_000_000,
    dateSource: 'page',
    updatedAt: 1_700_000_000,
    pageVersion: 1,
    indexedAt: 1_700_000_100,
    ...over,
  };
}
function ref(issueKey: string, pageId: string, over: Partial<IssueRefRecord> = {}): IssueRefRecord {
  return { issueKey, pageId, spaceId: '100', pageScope: 0, seenAt: 1_700_000_000, ...over };
}

describe('decisions', () => {
  it('stores rows under d:<pageId>:<localId> without the id attribute, and reads them back with id', async () => {
    const store = createKvsStore();
    await store.decisions.replaceForPage('1', [dec('1', 'a1'), dec('1', 'a2')]);
    expect([...kvs.entities.get('decision')!.keys()].sort()).toEqual(['d:1:a1', 'd:1:a2']);
    expect(kvs.entities.get('decision')!.get('d:1:a1')).not.toHaveProperty('id');
    const back = await store.decisions.byPage('1');
    expect(back).toEqual([dec('1', 'a1'), dec('1', 'a2')]);
  });

  it('byPage returns rows in ordinal order and only that page', async () => {
    const store = createKvsStore();
    await store.decisions.replaceForPage('1', [dec('1', 'b', { ordinal: 2 }), dec('1', 'a', { ordinal: 1 })]);
    await store.decisions.replaceForPage('2', [dec('2', 'c')]);
    expect((await store.decisions.byPage('1')).map((d) => d.localId)).toEqual(['a', 'b']);
    expect(await store.decisions.byPage('3')).toEqual([]);
  });

  it('replaceForPage deletes rows that are not in the new set and updates the rest', async () => {
    const store = createKvsStore();
    await store.decisions.replaceForPage('1', [dec('1', 'a1'), dec('1', 'a2'), dec('1', 'a3')]);
    await store.decisions.replaceForPage('2', [dec('2', 'z1')]);
    await store.decisions.replaceForPage('1', [dec('1', 'a2', { text: 'changed' }), dec('1', 'a4')]);
    const rows = await store.decisions.byPage('1');
    expect(rows.map((d) => d.localId).sort()).toEqual(['a2', 'a4']);
    expect(rows.find((d) => d.localId === 'a2')?.text).toBe('changed');
    expect((await store.decisions.byPage('2')).map((d) => d.localId)).toEqual(['z1']);
    await store.decisions.replaceForPage('1', []);
    expect(await store.decisions.byPage('1')).toEqual([]);
  });

  it('writes nothing for rows that did not change', async () => {
    const store = createKvsStore();
    await store.decisions.replaceForPage('1', [dec('1', 'a1'), dec('1', 'a2')]);
    kvs.txSizes.length = 0;
    await store.decisions.replaceForPage('1', [dec('1', 'a1'), dec('1', 'a2')]);
    expect(kvs.txSizes).toEqual([]);
    await store.decisions.replaceForPage('1', [dec('1', 'a1'), dec('1', 'a2', { text: 'new' })]);
    expect(kvs.txSizes).toEqual([1]);
  });

  it('splits big replacements into transactions of at most 25 operations, and loops over query pages', async () => {
    kvs.pageCap = 7; // smaller than ENTITY_QUERY_PAGE_SIZE: the cursor loop must cope
    const store = createKvsStore();
    const first = Array.from({ length: 60 }, (_, i) => dec('1', `a${i}`, { ordinal: i }));
    await store.decisions.replaceForPage('1', first);
    expect(kvs.txSizes).toEqual([25, 25, 10]);
    kvs.txSizes.length = 0;
    // 30 rows kept (unchanged), 30 removed, 5 added
    const next = [...first.slice(0, 30), ...Array.from({ length: 5 }, (_, i) => dec('1', `n${i}`, { ordinal: 100 + i }))];
    await store.decisions.replaceForPage('1', next);
    expect(kvs.txSizes.reduce((a, b) => a + b, 0)).toBe(35);
    expect(Math.max(...kvs.txSizes)).toBeLessThanOrEqual(25);
    expect(await store.decisions.byPage('1')).toHaveLength(35);
  });

  it('sets go before deletes (a failure in the middle leaves extra rows, not missing ones)', async () => {
    const store = createKvsStore();
    await store.decisions.replaceForPage('1', [dec('1', 'old')]);
    const order: string[] = [];
    const realTx = kvs.transact;
    kvs.transact = () => {
      const tx = realTx();
      const set = tx.set;
      const del = tx.delete;
      tx.set = (...a: Parameters<typeof set>) => (order.push('set'), set(...a));
      tx.delete = (...a: Parameters<typeof del>) => (order.push('del'), del(...a));
      return tx;
    };
    await store.decisions.replaceForPage('1', [dec('1', 'new')]);
    expect(order).toEqual(['set', 'del']);
  });

  it('omits empty and undefined optional strings (KVS would reject them)', async () => {
    const store = createKvsStore();
    const rec = dec('1', 'a1', { sectionPath: '', spaceKey: undefined, pageAuthorId: 'u1' });
    await expect(store.decisions.replaceForPage('1', [rec])).resolves.toBeUndefined();
    const stored = kvs.entities.get('decision')!.get('d:1:a1')!;
    expect(stored).not.toHaveProperty('sectionPath');
    expect(stored).not.toHaveProperty('spaceKey');
    expect(stored.pageAuthorId).toBe('u1');
  });

  it('refuses a record that belongs to another page', async () => {
    const store = createKvsStore();
    await expect(store.decisions.replaceForPage('1', [dec('2', 'a')])).rejects.toMatchObject({ code: 'BAD_INPUT' });
    expect(kvs.txSizes).toEqual([]);
  });

  it('maps unsafe key characters to underscores so a write cannot fail on them', () => {
    expect(decisionKey('12:x y/z#1')).toBe('d:12:x_y_z_1');
    expect(issueRefKey('MC-1', '12')).toBe('r:MC-1:12');
    expect(decisionKey('a'.repeat(900)).length).toBe(500);
  });

  it('byIds fetches each id once and skips missing ones', async () => {
    const store = createKvsStore();
    await store.decisions.replaceForPage('1', [dec('1', 'a1'), dec('1', 'a2')]);
    const got = await store.decisions.byIds(['1:a2', '1:missing', '1:a1', '1:a2']);
    expect(got.map((d) => d.id)).toEqual(['1:a2', '1:a1']);
    expect(await store.decisions.byIds([])).toEqual([]);
  });

  describe('list', () => {
    async function seed() {
      const store = createKvsStore();
      await store.decisions.replaceForPage('1', [
        dec('1', 'a', { decidedAt: 100, spaceId: 'S1', ordinal: 1 }),
        dec('1', 'b', { decidedAt: 300, spaceId: 'S2', ordinal: 2 }),
      ]);
      await store.decisions.replaceForPage('2', [
        dec('2', 'c', { decidedAt: 200, spaceId: 'S1', ordinal: 1 }),
        dec('2', 'd', { decidedAt: 400, spaceId: 'S2', ordinal: 2 }),
      ]);
      return store;
    }

    it('by-date returns newest first across spaces', async () => {
      const store = await seed();
      const out = await store.decisions.list({ index: 'by-date', limit: 10 });
      expect(out.items.map((d) => d.localId)).toEqual(['d', 'b', 'c', 'a']);
      expect(out.cursor).toBeUndefined();
      const q = kvs.queries.at(-1);
      expect(q).toMatchObject({ index: 'by-date', sort: Sort.DESC });
      expect(q).not.toHaveProperty('partition');
    });

    it('by-space needs and uses the space id as partition', async () => {
      const store = await seed();
      const out = await store.decisions.list({ index: 'by-space', partition: 'S1', limit: 10 });
      expect(out.items.map((d) => d.localId)).toEqual(['c', 'a']);
      await expect(store.decisions.list({ index: 'by-space', limit: 10 })).rejects.toMatchObject({ code: 'BAD_INPUT' });
    });

    it('pages with a cursor and never repeats or skips rows', async () => {
      const store = await seed();
      const p1 = await store.decisions.list({ index: 'by-date', limit: 3 });
      expect(p1.items.map((d) => d.localId)).toEqual(['d', 'b', 'c']);
      expect(p1.cursor).toBeTruthy();
      const p2 = await store.decisions.list({ index: 'by-date', limit: 3, ...(p1.cursor ? { cursor: p1.cursor } : {}) });
      expect(p2.items.map((d) => d.localId)).toEqual(['a']);
      expect(p2.cursor).toBeUndefined();
    });

    it('collects across query pages when the service caps the page below the requested limit', async () => {
      kvs.pageCap = 2;
      const store = await seed();
      const out = await store.decisions.list({ index: 'by-date', limit: 3 });
      expect(out.items).toHaveLength(3);
      expect(out.cursor).toBeTruthy();
    });

    it('asks for at most ENTITY_QUERY_PAGE_SIZE rows per call', async () => {
      const store = await seed();
      kvs.queries.length = 0;
      await store.decisions.list({ index: 'by-date', limit: 5000 });
      expect(Math.max(...kvs.queries.map((q) => q.limit ?? 0))).toBe(ENTITY_QUERY_PAGE_SIZE);
    });
  });

  it('wraps storage failures in a retryable AppError without the raw message', async () => {
    const store = createKvsStore();
    kvs.failNext = { op: 'query', error: Object.assign(new Error('responseText: {"secret":1}'), { code: 'KVS_DOWN' }) };
    const err = await store.decisions.byPage('1').catch((e) => e);
    expect(err).toMatchObject({ name: 'AppError', code: 'UPSTREAM_ERROR', retryable: true });
    expect(err.message).not.toContain('secret');
  });
});

describe('refs', () => {
  it('stores under r:<issueKey>:<pageId> and finds rows by issue, newest first', async () => {
    const store = createKvsStore();
    await store.refs.replaceForPage('1', [ref('MC-1', '1', { seenAt: 10 }), ref('MC-2', '1', { seenAt: 10 })]);
    await store.refs.replaceForPage('2', [ref('MC-1', '2', { seenAt: 20, decisionIds: '2:a', pageScope: 1 })]);
    expect([...kvs.entities.get('issueref')!.keys()].sort()).toEqual(['r:MC-1:1', 'r:MC-1:2', 'r:MC-2:1']);
    const rows = await store.refs.byIssue('MC-1');
    expect(rows.map((r) => r.pageId)).toEqual(['2', '1']);
    expect(rows[0]).toEqual(ref('MC-1', '2', { seenAt: 20, decisionIds: '2:a', pageScope: 1 }));
    expect(await store.refs.byIssue('MC-9')).toEqual([]);
  });

  it('replaceForPage removes refs the page no longer has, and leaves other pages alone', async () => {
    const store = createKvsStore();
    await store.refs.replaceForPage('1', [ref('MC-1', '1'), ref('MC-2', '1')]);
    await store.refs.replaceForPage('2', [ref('MC-1', '2')]);
    await store.refs.replaceForPage('1', [ref('MC-2', '1')]);
    expect((await store.refs.byIssue('MC-1')).map((r) => r.pageId)).toEqual(['2']);
    expect((await store.refs.byIssue('MC-2')).map((r) => r.pageId)).toEqual(['1']);
    await store.refs.replaceForPage('1', []);
    expect(await store.refs.byIssue('MC-2')).toEqual([]);
  });

  it('drops empty optional strings and refuses another page\'s ref', async () => {
    const store = createKvsStore();
    await store.refs.replaceForPage('1', [ref('MC-1', '1', { decisionIds: '' })]);
    expect(kvs.entities.get('issueref')!.get('r:MC-1:1')).not.toHaveProperty('decisionIds');
    await expect(store.refs.replaceForPage('1', [ref('MC-1', '2')])).rejects.toMatchObject({ code: 'BAD_INPUT' });
  });
});

describe('pages and kv', () => {
  const state: PageState = { pageId: '7', spaceId: '100', version: 3, decisionIds: ['7:a'], issueKeys: ['MC-1'], indexedAt: 5 };

  it('puts, gets and deletes page state under p:<id>', async () => {
    const store = createKvsStore();
    expect(await store.pages.get('7')).toBeUndefined();
    await store.pages.put(state);
    expect(kvs.plain.has('p:7')).toBe(true);
    expect(await store.pages.get('7')).toEqual(state);
    await store.pages.delete('7');
    expect(await store.pages.get('7')).toBeUndefined();
  });

  it('kv reads and writes plain keys and validates key characters', async () => {
    const store = createKvsStore();
    expect(await store.kv.get('scan:state')).toBeUndefined();
    await store.kv.set('scan:state', { n: 1 });
    expect(await store.kv.get<{ n: number }>('scan:state')).toEqual({ n: 1 });
    await expect(store.kv.set('bad key', 1)).rejects.toMatchObject({ code: 'BAD_INPUT' });
    await expect(store.kv.get('a/b')).rejects.toMatchObject({ code: 'BAD_INPUT' });
    await expect(store.kv.get('')).rejects.toMatchObject({ code: 'BAD_INPUT' });
    await expect(store.kv.get('k'.repeat(501))).rejects.toMatchObject({ code: 'BAD_INPUT' });
  });

  it('wraps failures', async () => {
    const store = createKvsStore();
    kvs.failNext = { op: 'set', error: new Error('boom') };
    await expect(store.kv.set('k', 1)).rejects.toMatchObject({ code: 'UPSTREAM_ERROR', retryable: true });
    kvs.failNext = { op: 'get', error: new Error('boom') };
    await expect(store.pages.get('7')).rejects.toMatchObject({ code: 'UPSTREAM_ERROR' });
  });
});
