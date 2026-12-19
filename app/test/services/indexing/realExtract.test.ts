// The indexer with WP1's real extractor on the spike fixture and the synthetic fixtures (no stub).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { extract } from '../../../src/handlers/indexConsumer';
import { Indexer } from '../../../src/services/indexer';
import { FakeClock, FakeConfluence, FakeStore, makePage } from '../../fakes/core';

const fixture = (name: string) => JSON.parse(readFileSync(join(__dirname, '..', '..', 'fixtures', 'adf', name), 'utf8')) as unknown;

describe('Indexer with the real extractor', () => {
  it('indexes the spike page: one decision naming MC-53 and a page ref', async () => {
    const store = new FakeStore();
    const indexer = new Indexer({ store, confluence: new FakeConfluence(), clock: new FakeClock(), extract });
    const r = await indexer.indexPage(makePage({ pageId: '4718593', adf: fixture('spike-decision.json'), versionNumber: 1 }), 'event');
    expect(r).toEqual({ decisions: 1, changed: true });
    const [d] = await store.decisions.byPage('4718593');
    expect(d).toMatchObject({ localId: 'di-test-1', state: 'DECIDED', issueKeys: 'MC-53' });
    expect(d?.pageKeys).toBeUndefined(); // the decision names it itself, so it is not an "outside" key
    // ...but the page text outside the decision names it too, so the ref is both decision- and page-scope.
    expect(await store.refs.byIssue('MC-53')).toMatchObject([{ pageScope: 1, decisionIds: '4718593:di-test-1' }]);
  });

  it('stores nothing hostile: every synthetic fixture indexes without throwing and passes the fake store checks', async () => {
    const store = new FakeStore();
    const indexer = new Indexer({ store, confluence: new FakeConfluence(), clock: new FakeClock(), extract });
    let id = 100;
    for (const name of ['synthetic-containers.json', 'synthetic-inline.json', 'synthetic-refs.json']) {
      await expect(indexer.indexPage(makePage({ pageId: String(id++), adf: fixture(name) }), 'scan')).resolves.toBeDefined();
    }
    expect(store.decisionCount).toBeGreaterThan(0);
  });
});
