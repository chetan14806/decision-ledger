// Smoke tests: each fake behaves the way the services will rely on.
import { describe, expect, it } from 'vitest';
import type { DecisionRecord, IssueRefRecord } from '../../../src/contracts/types';
import { FakeClock, FakeConfluence, FakeJira, FakePermissionGate, FakeQueue, FakeStore, makeIssue, makePage } from './index';

function dec(pageId: string, localId: string, over: Partial<DecisionRecord> = {}): DecisionRecord {
  return {
    id: `${pageId}:${localId}`, pageId, spaceId: '100', localId, ordinal: 0, state: 'DECIDED',
    text: 'We will use Redis.', textHash: 'h', pageTitle: 'T', pageUrl: 'https://example.atlassian.net/wiki/x',
    decidedAt: 1000, dateSource: 'page', updatedAt: 1000, pageVersion: 1, indexedAt: 1000, ...over,
  };
}
function ref(issueKey: string, pageId: string, seenAt = 1): IssueRefRecord {
  return { issueKey, pageId, spaceId: '100', pageScope: 0, seenAt };
}

describe('FakeClock', () => {
  it('only moves when told', () => {
    const c = new FakeClock(5_000);
    expect(c.nowMs()).toBe(5_000);
    expect(c.now()).toBe(5);
    c.advanceSec(10);
    expect(c.nowMs()).toBe(15_000);
    c.advanceMs(500);
    expect(c.now()).toBe(15);
  });
});

describe('FakeQueue', () => {
  it('records pushes with delay and drains', async () => {
    const q = new FakeQueue();
    await q.push([{ kind: 'remove', pageId: '1' }]);
    await q.push([{ kind: 'page', pageId: '2', reason: 'created' }], 30);
    expect(q.jobs).toHaveLength(2);
    expect(q.pushes[1]?.delaySec).toBe(30);
    expect(q.drain()).toHaveLength(2);
    expect(q.jobs).toHaveLength(0);
  });
  it('can fail once', async () => {
    const q = new FakeQueue();
    q.failNext = new Error('down');
    await expect(q.push([])).rejects.toThrow('down');
    await expect(q.push([])).resolves.toBeUndefined();
  });
});

describe('FakeConfluence', () => {
  it('pages through the list with a cursor and strips bodies when asked', async () => {
    const c = new FakeConfluence();
    for (let i = 1; i <= 5; i++) c.addPage(makePage({ pageId: String(i) }));
    const first = await c.listPages({ limit: 2, withBody: false });
    expect(first.pages.map((p) => p.pageId)).toEqual(['1', '2']);
    expect(first.pages[0]?.adf).toBeNull();
    const second = await c.listPages({ limit: 2, withBody: true, cursor: first.next! });
    expect(second.pages.map((p) => p.pageId)).toEqual(['3', '4']);
    expect(second.pages[0]?.adf).not.toBeNull();
    const third = await c.listPages({ limit: 2, withBody: true, cursor: second.next! });
    expect(third.pages.map((p) => p.pageId)).toEqual(['5']);
    expect(third.next).toBeUndefined();
  });
  it('getPage and liveVersions skip missing and trashed pages', async () => {
    const c = new FakeConfluence();
    c.addPage(makePage({ pageId: '1', versionNumber: 3 })).addPage(makePage({ pageId: '2', status: 'trashed' }));
    expect(await c.getPage('1', true)).not.toBeNull();
    expect(await c.getPage('2', true)).toBeNull();
    expect(await c.getPage('nope', true)).toBeNull();
    expect([...(await c.liveVersions(['1', '2', '3']))]).toEqual([['1', 3]]);
  });
  it('limits visibleSpaces to what the current user can see; spaceKeys is unfiltered', async () => {
    const c = new FakeConfluence();
    c.addSpace({ id: '1', key: 'ENG', name: 'Engineering' }).addSpace({ id: '2', key: 'FIN', name: 'Finance' });
    c.visibleSpaceIds = new Set(['1']);
    expect((await c.visibleSpaces(['1', '2'])).map((s) => s.key)).toEqual(['ENG']);
    expect((await c.listSpacesForAdmin()).map((s) => s.key)).toEqual(['ENG']);
    expect([...(await c.spaceKeys(['1', '2'])).values()].sort()).toEqual(['ENG', 'FIN']);
  });
  it('creates pages and finds children by title', async () => {
    const c = new FakeConfluence();
    const parent = await c.createPage({ spaceId: '1', title: 'Parent', adf: {} });
    const child = await c.createPage({ spaceId: '1', parentId: parent.id, title: 'Child', adf: {} });
    expect((await c.findChildPageByTitle(parent.id, 'Child'))?.id).toBe(child.id);
    expect(await c.findChildPageByTitle(parent.id, 'Other')).toBeNull();
    expect(c.created).toHaveLength(2);
  });
  it('fails once on request', async () => {
    const c = new FakeConfluence();
    c.failNext = new Error('429');
    await expect(c.getPage('1', false)).rejects.toThrow('429');
    await expect(c.getPage('1', false)).resolves.toBeNull();
  });
});

describe('FakeJira', () => {
  it('returns nothing when not connected', async () => {
    const j = new FakeJira();
    j.addProject('PROJ').addIssue(makeIssue({ key: 'PROJ-1' }));
    expect((await j.getIssue('PROJ-1', 'app'))?.key).toBe('PROJ-1');
    j.connected = false;
    expect(await j.isConnected()).toBe(false);
    expect(await j.getIssue('PROJ-1', 'app')).toBeNull();
    expect(await j.projectKeys()).toEqual([]);
  });
  it('hides issues from the user but not the app', async () => {
    const j = new FakeJira();
    j.addIssue(makeIssue({ key: 'SEC-9' }));
    j.hiddenFromUser.add('SEC-9');
    expect(await j.getIssue('SEC-9', 'user')).toBeNull();
    expect(await j.getIssue('SEC-9', 'app')).not.toBeNull();
  });
  it('creates issues, finds them by label and records remote links', async () => {
    const j = new FakeJira();
    const a = await j.createIssue({ projectKey: 'DL', issueTypeId: '1', summary: '[Sample] A', descriptionAdf: {}, labels: ['decision-ledger-sample'] });
    expect(a.key).toBe('DL-1');
    expect(await j.findByLabel('DL', 'decision-ledger-sample')).toEqual([{ key: 'DL-1', summary: '[Sample] A' }]);
    await j.createRemoteLink('DL-1', { url: 'https://example.atlassian.net/wiki/x', title: 't', globalId: 'g' });
    expect(await j.remoteLinks('DL-1')).toHaveLength(1);
  });
  it('can fail createIssue once with field errors', async () => {
    const j = new FakeJira();
    j.failCreateIssue = new Error('fields: customfield_1');
    const input = { projectKey: 'DL', issueTypeId: '1', summary: 's', descriptionAdf: {}, labels: [] };
    await expect(j.createIssue(input)).rejects.toThrow('customfield_1');
    await expect(j.createIssue(input)).resolves.toBeTruthy();
  });
});

describe('FakePermissionGate', () => {
  it('answers per viewer and unknown viewers read nothing', async () => {
    const g = new FakePermissionGate().setReadable('a', ['1', '2']).setReadable('b', ['1']);
    expect([...(await g.readablePages('a', ['1', '2', '3'])).readable].sort()).toEqual(['1', '2']);
    expect([...(await g.readablePages('b', ['1', '2'])).readable]).toEqual(['1']);
    expect(await g.readablePages('c', ['1'])).toEqual({ readable: new Set(), verified: true });
  });
  it('fails closed when down', async () => {
    const g = new FakePermissionGate().setReadable('a', ['1']).setViewableIssues('a', ['P-1']);
    g.down = true;
    expect(await g.readablePages('a', ['1'])).toEqual({ readable: new Set(), verified: false });
    expect(await g.canViewIssue('a', 'P-1')).toBe(false);
  });
  it('checks issue visibility per viewer', async () => {
    const g = new FakePermissionGate().setViewableIssues('a', ['P-1']);
    expect(await g.canViewIssue('a', 'P-1')).toBe(true);
    expect(await g.canViewIssue('a', 'P-2')).toBe(false);
    expect(await g.canViewIssue('b', 'P-1')).toBe(false);
  });
});

describe('FakeStore', () => {
  it('replaceForPage removes rows that are gone and updates the rest', async () => {
    const s = new FakeStore();
    await s.decisions.replaceForPage('1', [dec('1', 'a', { ordinal: 0 }), dec('1', 'b', { ordinal: 1 })]);
    await s.decisions.replaceForPage('2', [dec('2', 'x')]);
    await s.decisions.replaceForPage('1', [dec('1', 'b', { ordinal: 0, text: 'changed' })]);
    const rows = await s.decisions.byPage('1');
    expect(rows.map((r) => r.id)).toEqual(['1:b']);
    expect(rows[0]?.text).toBe('changed');
    expect(await s.decisions.byPage('2')).toHaveLength(1);
    await s.decisions.replaceForPage('1', []);
    expect(await s.decisions.byPage('1')).toEqual([]);
    expect(s.decisionCount).toBe(1);
  });
  it('byPage is ordered by ordinal and byIds skips unknown ids', async () => {
    const s = new FakeStore();
    await s.decisions.replaceForPage('1', [dec('1', 'b', { ordinal: 1 }), dec('1', 'a', { ordinal: 0 })]);
    expect((await s.decisions.byPage('1')).map((r) => r.localId)).toEqual(['a', 'b']);
    expect((await s.decisions.byIds(['1:b', '9:z'])).map((r) => r.id)).toEqual(['1:b']);
  });
  it('returns copies, not live references', async () => {
    const s = new FakeStore();
    await s.decisions.replaceForPage('1', [dec('1', 'a')]);
    const [r] = await s.decisions.byPage('1');
    r!.text = 'mutated';
    expect((await s.decisions.byPage('1'))[0]?.text).toBe('We will use Redis.');
  });
  it('rejects empty-string attributes, foreign rows and duplicate ids, and writes nothing', async () => {
    const s = new FakeStore();
    await expect(s.decisions.replaceForPage('1', [dec('1', 'a', { sectionPath: '' })])).rejects.toThrow(/empty string/);
    await expect(s.decisions.replaceForPage('1', [dec('2', 'a')])).rejects.toThrow(/another page/);
    await expect(s.decisions.replaceForPage('1', [dec('1', 'a'), dec('1', 'a')])).rejects.toThrow(/duplicate/);
    expect(s.decisionCount).toBe(0);
  });
  it('lists by date newest first with a cursor, and by space with a partition', async () => {
    const s = new FakeStore();
    await s.decisions.replaceForPage('1', [dec('1', 'a', { decidedAt: 10, spaceId: '100' }), dec('1', 'b', { decidedAt: 30, spaceId: '100' })]);
    await s.decisions.replaceForPage('2', [dec('2', 'c', { decidedAt: 20, spaceId: '200' })]);
    const p1 = await s.decisions.list({ index: 'by-date', limit: 2 });
    expect(p1.items.map((r) => r.id)).toEqual(['1:b', '2:c']);
    const p2 = await s.decisions.list({ index: 'by-date', limit: 2, cursor: p1.cursor! });
    expect(p2.items.map((r) => r.id)).toEqual(['1:a']);
    expect(p2.cursor).toBeUndefined();
    expect((await s.decisions.list({ index: 'by-space', partition: '200', limit: 10 })).items.map((r) => r.id)).toEqual(['2:c']);
    await expect(s.decisions.list({ index: 'by-space', limit: 10 })).rejects.toThrow(/partition/);
  });
  it('replaces refs per page and queries by issue', async () => {
    const s = new FakeStore();
    await s.refs.replaceForPage('1', [ref('P-1', '1', 5), ref('P-2', '1', 6)]);
    await s.refs.replaceForPage('2', [ref('P-1', '2', 9)]);
    expect((await s.refs.byIssue('P-1')).map((r) => r.pageId)).toEqual(['2', '1']);
    await s.refs.replaceForPage('1', [ref('P-2', '1', 7)]);
    expect((await s.refs.byIssue('P-1')).map((r) => r.pageId)).toEqual(['2']);
    expect(s.refCount).toBe(2);
  });
  it('stores page state and kv values, and enforces key characters', async () => {
    const s = new FakeStore();
    await s.pages.put({ pageId: '1', spaceId: '100', version: 2, decisionIds: [], issueKeys: [], indexedAt: 1 });
    expect((await s.pages.get('1'))?.version).toBe(2);
    await s.pages.delete('1');
    expect(await s.pages.get('1')).toBeUndefined();
    await s.kv.set('index:version', '123');
    expect(await s.kv.get<string>('index:version')).toBe('123');
    expect(await s.kv.get('missing')).toBeUndefined();
    await expect(s.kv.set('bad key!', 1)).rejects.toThrow(/invalid storage key/);
  });
});
