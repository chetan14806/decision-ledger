// Indexer: f5 (version guard, replace semantics, skips) and removePage.
import { describe, expect, it } from 'vitest';
import { Indexer } from '../../../src/services/indexer';
import { LIMITS } from '../../../src/config/limits';
import { FakeClock, FakeConfluence, FakeStore } from '../../fakes/core';
import { bodyPage, stubExtract } from '../../fakes/wp4';

function setup() {
  const store = new FakeStore();
  const confluence = new FakeConfluence();
  const clock = new FakeClock();
  const indexer = new Indexer({ store, confluence, clock, extract: stubExtract });
  return { store, confluence, clock, indexer };
}

describe('Indexer.indexPage', () => {
  it('stores decisions, issue refs and a PageState, and bumps index:version', async () => {
    const { store, clock, indexer } = setup();
    const p = bodyPage('10', {
      decisions: [
        { localId: 'a', text: 'Use Redis for cache', issueKeys: ['DL-1'], sectionPath: ['Arch', 'Cache'] },
        { localId: 'b', text: 'Ship on Friday' },
      ],
      pageKeys: ['DL-2', 'DL-1'],
    }, { authorId: 'u1' });
    const r = await indexer.indexPage(p, 'event');
    expect(r).toEqual({ decisions: 2, changed: true });

    const recs = await store.decisions.byPage('10');
    expect(recs.map((x) => x.id)).toEqual(['10:a', '10:b']);
    expect(recs[0]).toMatchObject({
      sectionPath: 'Arch > Cache', issueKeys: 'DL-1', pageKeys: 'DL-2', dateSource: 'page', pageVersion: 1,
    });
    expect(recs[0]?.pageAuthorId).toBeUndefined(); // no personal data at rest
    expect(recs[1]?.issueKeys).toBeUndefined(); // optional strings are omitted, never ''
    expect(recs[1]?.sectionPath).toBeUndefined();
    expect(recs[1]?.pageKeys).toBe('DL-1,DL-2');

    const refs1 = await store.refs.byIssue('DL-1');
    expect(refs1).toHaveLength(1);
    expect(refs1[0]).toMatchObject({ pageScope: 1, decisionIds: '10:a' });
    expect((await store.refs.byIssue('DL-2'))[0]).toMatchObject({ pageScope: 1 });
    expect((await store.refs.byIssue('DL-2'))[0]?.decisionIds).toBeUndefined();

    const state = await store.pages.get('10');
    expect(state).toMatchObject({ version: 1, decisionIds: ['10:a', '10:b'], issueKeys: ['DL-1', 'DL-2'] });
    expect(await store.kv.get('index:version')).toBe(String(clock.nowMs()));
  });

  it('a decision-scope key that is not on the page elsewhere has pageScope 0', async () => {
    const { store, indexer } = setup();
    await indexer.indexPage(bodyPage('10', { decisions: [{ localId: 'a', text: 'x y', issueKeys: ['DL-9'] }] }), 'event');
    expect((await store.refs.byIssue('DL-9'))[0]).toMatchObject({ pageScope: 0, decisionIds: '10:a' });
  });

  it('version guard: the same or an older version writes nothing', async () => {
    const { store, indexer } = setup();
    await indexer.indexPage(bodyPage('10', { decisions: [{ localId: 'a', text: 'one' }] }, { versionNumber: 3 }), 'event');
    const writes = { ...store.writes };
    const r = await indexer.indexPage(bodyPage('10', { decisions: [{ localId: 'a', text: 'changed' }] }, { versionNumber: 3 }), 'scan');
    expect(r).toEqual({ decisions: 1, changed: false });
    await indexer.indexPage(bodyPage('10', { decisions: [] }, { versionNumber: 2 }), 'event');
    expect(store.writes).toEqual(writes);
    expect((await store.decisions.byPage('10'))[0]?.text).toBe('one');
  });

  it('mode sample bypasses the version guard', async () => {
    const { store, indexer } = setup();
    await indexer.indexPage(bodyPage('10', { decisions: [{ localId: 'a', text: 'one' }] }, { versionNumber: 3 }), 'event');
    await indexer.indexPage(bodyPage('10', { decisions: [{ localId: 'a', text: 'two' }] }, { versionNumber: 3 }), 'sample');
    expect((await store.decisions.byPage('10'))[0]?.text).toBe('two');
  });

  it('replace semantics: removed decisions and refs disappear, kept ones update', async () => {
    const { store, indexer } = setup();
    await indexer.indexPage(bodyPage('10', {
      decisions: [{ localId: 'a', text: 'one', issueKeys: ['DL-1'] }, { localId: 'b', text: 'two' }],
    }), 'event');
    await indexer.indexPage(bodyPage('10', { decisions: [{ localId: 'b', text: 'two edited' }] }, { versionNumber: 2 }), 'event');
    expect((await store.decisions.byPage('10')).map((r) => [r.id, r.text])).toEqual([['10:b', 'two edited']]);
    expect(await store.refs.byIssue('DL-1')).toEqual([]);
    expect((await store.pages.get('10'))?.decisionIds).toEqual(['10:b']);
  });

  it('a page that loses all decisions and refs loses its PageState and bumps the version', async () => {
    const { store, clock, indexer } = setup();
    await indexer.indexPage(bodyPage('10', { decisions: [{ localId: 'a', text: 'one' }] }), 'event');
    clock.advanceSec(60);
    const r = await indexer.indexPage(bodyPage('10', { decisions: [] }, { versionNumber: 2 }), 'event');
    expect(r).toEqual({ decisions: 0, changed: true });
    expect(await store.pages.get('10')).toBeUndefined();
    expect(await store.decisions.byPage('10')).toEqual([]);
    expect(await store.kv.get('index:version')).toBe(String(clock.nowMs()));
  });

  it('a page with no decisions and no refs writes nothing at all', async () => {
    const { store, indexer } = setup();
    const r = await indexer.indexPage(bodyPage('10', {}), 'scan');
    expect(r).toEqual({ decisions: 0, changed: false });
    expect(store.writes).toEqual({ decisions: 0, refs: 0, pages: 0, kv: 0 });
  });

  it('a page with refs but no decisions keeps a PageState', async () => {
    const { store, indexer } = setup();
    await indexer.indexPage(bodyPage('10', { pageKeys: ['DL-5'] }), 'event');
    expect(await store.pages.get('10')).toMatchObject({ decisionIds: [], issueKeys: ['DL-5'] });
    expect(await store.kv.get('index:version')).toBeUndefined(); // no decision changed
  });

  it('a new version with identical decisions refreshes records but does not bump index:version', async () => {
    const { store, clock, indexer } = setup();
    const body = { decisions: [{ localId: 'a', text: 'one' }] };
    await indexer.indexPage(bodyPage('10', body), 'event');
    const v = await store.kv.get('index:version');
    clock.advanceSec(120);
    const r = await indexer.indexPage(bodyPage('10', body, { versionNumber: 2 }), 'event');
    expect(r.changed).toBe(false);
    expect(await store.kv.get('index:version')).toBe(v);
    expect((await store.decisions.byPage('10'))[0]).toMatchObject({ pageVersion: 2 });
    expect((await store.pages.get('10'))?.version).toBe(2);
  });

  it('keeps the first-indexed page date on later edits (f4) and prefers an inline date', async () => {
    const { store, indexer } = setup();
    await indexer.indexPage(bodyPage('10', { decisions: [{ localId: 'a', text: 'one' }] }, { versionCreatedAt: '2026-11-01T00:00:00.000Z' }), 'event');
    const first = (await store.decisions.byPage('10'))[0]!;
    expect(first.decidedAt).toBe(Date.UTC(2026, 10, 1) / 1000);
    await indexer.indexPage(bodyPage('10', { decisions: [{ localId: 'a', text: 'one edited' }] }, { versionNumber: 2, versionCreatedAt: '2026-12-10T00:00:00.000Z' }), 'event');
    expect((await store.decisions.byPage('10'))[0]?.decidedAt).toBe(first.decidedAt);
    await indexer.indexPage(bodyPage('10', { decisions: [{ localId: 'a', text: 'one edited', inlineDates: ['2026-10-05', '2026-10-01'] }] }, { versionNumber: 3 }), 'event');
    expect((await store.decisions.byPage('10'))[0]).toMatchObject({ dateSource: 'inline-date', decidedAt: Date.UTC(2026, 9, 1) / 1000 });
  });

  it('skips TOO_LARGE pages, drops their old decisions and stores the version', async () => {
    const { store, indexer } = setup();
    await indexer.indexPage(bodyPage('10', { decisions: [{ localId: 'a', text: 'one' }] }), 'event');
    const r = await indexer.indexPage(bodyPage('10', {}, { versionNumber: 2, bodyBytes: LIMITS.maxBodyBytes + 1 }), 'event');
    expect(r).toEqual({ decisions: 0, changed: true });
    expect(await store.decisions.byPage('10')).toEqual([]);
    expect(await store.pages.get('10')).toMatchObject({ skipped: 'TOO_LARGE', version: 2 });
    // the guard holds, so a rescan does not re-fetch or re-process it
    const again = await indexer.indexPage(bodyPage('10', { decisions: [{ localId: 'z', text: 'z' }] }, { versionNumber: 2 }), 'scan');
    expect(again.decisions).toBe(0);
  });

  it('records PARSE_ERROR for a null body, an invalid JSON string and a throwing extractor', async () => {
    const { store, indexer } = setup();
    await indexer.indexPage(bodyPage('11', {}, { adf: null, bodyBytes: 50 }), 'scan');
    expect((await store.pages.get('11'))?.skipped).toBe('PARSE_ERROR');
    await indexer.indexPage(bodyPage('12', {}, { adf: '{not json' }), 'scan');
    expect((await store.pages.get('12'))?.skipped).toBe('PARSE_ERROR');
    await indexer.indexPage(bodyPage('13', { throwOnExtract: true }), 'scan');
    expect((await store.pages.get('13'))?.skipped).toBe('PARSE_ERROR');
  });

  it('treats adf null with bodyBytes 0 as an empty page, not a parse error', async () => {
    const { store, indexer } = setup();
    await indexer.indexPage(bodyPage('10', { decisions: [{ localId: 'a', text: 'one' }] }), 'event');
    await indexer.indexPage(bodyPage('10', {}, { adf: null, bodyBytes: 0, versionNumber: 2 }), 'event');
    expect(await store.decisions.byPage('10')).toEqual([]);
    expect(await store.pages.get('10')).toBeUndefined();
  });

  it('parses a JSON string body', async () => {
    const { store, indexer } = setup();
    await indexer.indexPage(bodyPage('10', {}, { adf: JSON.stringify({ decisions: [{ localId: 'a', text: 'one' }] }) }), 'event');
    expect(await store.decisions.byPage('10')).toHaveLength(1);
  });

  it('caps decisions per page and ignores duplicate ids', async () => {
    const { store, indexer } = setup();
    const decisions = Array.from({ length: LIMITS.maxDecisionsPerPage + 20 }, (_, i) => ({ localId: `d${i}`, text: `t${i}` }));
    await indexer.indexPage(bodyPage('10', { decisions }), 'event');
    expect(await store.decisions.byPage('10')).toHaveLength(LIMITS.maxDecisionsPerPage);
    await indexer.indexPage(bodyPage('11', { decisions: [{ localId: 'a', text: 'x' }, { localId: 'a', text: 'y' }] }), 'event');
    expect(await store.decisions.byPage('11')).toHaveLength(1);
  });

  it('is idempotent for duplicate jobs', async () => {
    const { store, indexer } = setup();
    const p = bodyPage('10', { decisions: [{ localId: 'a', text: 'one', issueKeys: ['DL-1'] }] });
    await indexer.indexPage(p, 'event');
    const snap = JSON.stringify([await store.decisions.byPage('10'), await store.refs.byIssue('DL-1'), await store.pages.get('10')]);
    await indexer.indexPage(p, 'event');
    expect(JSON.stringify([await store.decisions.byPage('10'), await store.refs.byIssue('DL-1'), await store.pages.get('10')])).toBe(snap);
  });

  it('propagates store failures (so the job is retried) and leaves no PageState behind', async () => {
    const { store, indexer } = setup();
    store.refs.replaceForPage = async () => {
      throw new Error('kvs down');
    };
    await expect(indexer.indexPage(bodyPage('10', { decisions: [{ localId: 'a', text: 'one' }] }), 'event')).rejects.toThrow('kvs down');
    expect(await store.pages.get('10')).toBeUndefined(); // the guard will not block the retry
  });
});

describe('Indexer.removePage', () => {
  it('does not delete when the page is still readable (re-check)', async () => {
    const { store, confluence, indexer } = setup();
    const p = bodyPage('10', { decisions: [{ localId: 'a', text: 'one' }] });
    confluence.addPage(p);
    await indexer.indexPage(p, 'event');
    await indexer.removePage('10');
    expect(await store.decisions.byPage('10')).toHaveLength(1);
    expect(await store.pages.get('10')).toBeDefined();
  });

  it('deletes decisions, refs and state when getPage returns null, and bumps index:version', async () => {
    const { store, confluence, clock, indexer } = setup();
    await indexer.indexPage(bodyPage('10', { decisions: [{ localId: 'a', text: 'one', issueKeys: ['DL-1'] }] }), 'event');
    clock.advanceSec(30);
    expect(confluence.pages.has('10')).toBe(false);
    await indexer.removePage('10');
    expect(await store.decisions.byPage('10')).toEqual([]);
    expect(await store.refs.byIssue('DL-1')).toEqual([]);
    expect(await store.pages.get('10')).toBeUndefined();
    expect(await store.kv.get('index:version')).toBe(String(clock.nowMs()));
  });

  it('treats a trashed page as gone', async () => {
    const { store, confluence, indexer } = setup();
    const p = bodyPage('10', { decisions: [{ localId: 'a', text: 'one' }] });
    await indexer.indexPage(p, 'event');
    confluence.addPage({ ...p, status: 'trashed' });
    await indexer.removePage('10');
    expect(await store.decisions.byPage('10')).toEqual([]);
  });

  it('is a no-op for an unknown page (no writes)', async () => {
    const { store, indexer } = setup();
    await indexer.removePage('999');
    expect(store.writes).toEqual({ decisions: 0, refs: 0, pages: 0, kv: 0 });
  });

  it('does nothing and throws when the re-check call fails (never delete on an error)', async () => {
    const { store, confluence, indexer } = setup();
    await indexer.indexPage(bodyPage('10', { decisions: [{ localId: 'a', text: 'one' }] }), 'event');
    confluence.failNext = new Error('503');
    await expect(indexer.removePage('10')).rejects.toThrow('503');
    expect(await store.decisions.byPage('10')).toHaveLength(1);
  });
});
