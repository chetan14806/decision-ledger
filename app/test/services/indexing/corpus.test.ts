// CorpusProvider: cached by index:version, capped, built from DecisionRecords.
import { describe, expect, it } from 'vitest';
import type { DecisionRecord } from '../../../src/contracts/types';
import { Corpus } from '../../../src/services/corpus';
import { FakeStore } from '../../fakes/core';

function rec(i: number, over: Partial<DecisionRecord> = {}): DecisionRecord {
  return {
    id: `${i}:a`, pageId: String(i), spaceId: '100', localId: 'a', ordinal: 0, state: 'DECIDED',
    text: `Cache exchange rates ${i}`, textHash: `h${i}`, pageTitle: 'Platform notes', pageUrl: 'https://example.atlassian.net/wiki/x',
    decidedAt: 1_000 + i, dateSource: 'page', updatedAt: 1, pageVersion: 1, indexedAt: 1, ...over,
  };
}

async function seed(store: FakeStore, n: number) {
  for (let i = 1; i <= n; i++) await store.decisions.replaceForPage(String(i), [rec(i)]);
}

describe('Corpus', () => {
  it('builds stemmed entries from decision records', async () => {
    const store = new FakeStore();
    await store.decisions.replaceForPage('1', [rec(1, { sectionPath: 'Rates > Caching' })]);
    await store.kv.set('index:version', '100');
    const c = await new Corpus({ store }).get();
    expect(c.version).toBe('100');
    expect(c.capped).toBe(false);
    expect(c.entries).toHaveLength(1);
    expect(c.entries[0]).toMatchObject({ id: '1:a', pageId: '1', decidedAt: 1001 });
    expect(c.entries[0]?.text).toContain('cach'); // Porter: cache -> cach
    expect(c.entries[0]?.context).toContain('platform');
  });

  it('reuses the cache while index:version is unchanged and rebuilds when it moves', async () => {
    const store = new FakeStore();
    await seed(store, 3);
    await store.kv.set('index:version', '1');
    let listCalls = 0;
    const realList = store.decisions.list;
    store.decisions.list = async (q) => (listCalls++, realList(q));
    const corpus = new Corpus({ store });
    const a = await corpus.get();
    const b = await corpus.get();
    expect(b).toBe(a);
    expect(listCalls).toBe(1);

    await store.decisions.replaceForPage('4', [rec(4)]);
    await store.kv.set('index:version', '2');
    const c = await corpus.get();
    expect(c.version).toBe('2');
    expect(c.entries).toHaveLength(4);
    expect(listCalls).toBe(2);
  });

  it('treats a missing index:version as "0" and accepts a numeric value', async () => {
    const store = new FakeStore();
    const corpus = new Corpus({ store });
    expect((await corpus.get()).version).toBe('0');
    await store.kv.set('index:version', 55);
    expect((await corpus.get()).version).toBe('55');
  });

  it('caps at corpusCap keeping the newest decisions, and reports capped', async () => {
    const store = new FakeStore();
    await seed(store, 7);
    const c = await new Corpus({ store, corpusCap: 5, pageSize: 2 }).get();
    expect(c.entries).toHaveLength(5);
    expect(c.capped).toBe(true);
    expect(c.entries.map((e) => e.id)).toEqual(['7:a', '6:a', '5:a', '4:a', '3:a']);
  });

  it('is not capped when the count equals the cap', async () => {
    const store = new FakeStore();
    await seed(store, 5);
    const c = await new Corpus({ store, corpusCap: 5, pageSize: 2 }).get();
    expect(c.entries).toHaveLength(5);
    expect(c.capped).toBe(false);
  });

  it('shares one build between concurrent callers and recovers after a failed build', async () => {
    const store = new FakeStore();
    await seed(store, 2);
    let calls = 0;
    const realList = store.decisions.list;
    let fail = true;
    store.decisions.list = async (q) => {
      calls++;
      if (fail) {
        fail = false;
        throw new Error('kvs down');
      }
      return realList(q);
    };
    const corpus = new Corpus({ store });
    const [x, y] = await Promise.allSettled([corpus.get(), corpus.get()]);
    expect(x.status).toBe('rejected');
    expect(y.status).toBe('rejected');
    expect(calls).toBe(1);
    expect((await corpus.get()).entries).toHaveLength(2);
  });

  it('is empty (not an error) with no decisions', async () => {
    const c = await new Corpus({ store: new FakeStore() }).get();
    expect(c).toEqual({ version: '0', entries: [], capped: false });
  });
});
