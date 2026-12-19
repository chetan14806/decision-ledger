// RegisterService: filters, gaps by read-time validation, visibleSpaces, gate, paging, refill, no totals, errors.
import { describe, expect, it } from 'vitest';
import { AppError } from '../../src/contracts/errors';
import type { RegisterPage, RegisterQuery } from '../../src/contracts/services';
import { isIndexing, matchesText, validatedKeys } from '../../src/services/register';
import { makeHarness } from '../fakes/wp7/harness';

const q = (over: Partial<RegisterQuery> = {}): RegisterQuery => ({ tab: 'all', pageSize: 10, ...over });
const ids = (p: RegisterPage) => p.rows.map((r) => r.id);

/** Two spaces, three pages. Viewer A reads everything; viewer B only page 2. */
async function twoSpaceSite() {
  const h = makeHarness();
  h.confluence.addSpace({ id: '100', key: 'ENG', name: 'Engineering' });
  h.confluence.addSpace({ id: '200', key: 'SEC', name: 'Secret Security Space' });
  await h.seedPage('1', [{ localId: 'a', text: 'Use PostgreSQL for the billing ledger', decidedAt: 300 }], { title: 'Billing design' });
  await h.seedPage('2', [{ localId: 'b', text: 'Cache invalidation uses events', decidedAt: 200 }], { title: 'Caching notes' });
  await h.seedPage('3', [{ localId: 'c', text: 'Rotate the signing keys quarterly', decidedAt: 100 }], { spaceId: '200', title: 'Key rotation plan (restricted)' });
  h.gate.setReadable('viewer-a', ['1', '2', '3']).setReadable('viewer-b', ['2']);
  h.confluence.visibleSpaceIds = null;
  h.jira.addProject('MC');
  return h;
}

describe('register: all tab', () => {
  it('lists readable decisions newest first, with page, state, date and space key', async () => {
    const h = await twoSpaceSite();
    const p = await h.service.list(h.ctx(), q());
    expect(ids(p)).toEqual(['1:a', '2:b', '3:c']);
    expect(p.rows[0]).toMatchObject({ pageTitle: 'Billing design', state: 'DECIDED', spaceKey: 'ENG', linkedKeys: [] });
    expect(p.rows[2]?.spaceKey).toBe('SEC');
    expect(p.cursor).toBeUndefined();
    expect(p.notices).toEqual([]);
  });

  it('filters by space with the by-space index', async () => {
    const h = await twoSpaceSite();
    const p = await h.service.list(h.ctx(), q({ spaceId: '200' }));
    expect(ids(p)).toEqual(['3:c']);
  });

  it('pages with a cursor and never repeats a row', async () => {
    const h = await twoSpaceSite();
    const first = await h.service.list(h.ctx(), q({ pageSize: 2 }));
    expect(ids(first)).toEqual(['1:a', '2:b']);
    expect(first.cursor).toBeDefined();
    const second = await h.service.list(h.ctx(), q({ pageSize: 2, cursor: first.cursor as string }));
    expect(ids(second)).toEqual(['3:c']);
    expect(second.cursor).toBeUndefined();
  });

  it('shows no keys on rows that have none', async () => {
    const h = await twoSpaceSite();
    const p = await h.service.list(h.ctx(), q());
    expect(p.rows.every((r) => r.linkedKeys.length === 0)).toBe(true);
  });

  it('hides a page that no longer exists and queues a remove job for it', async () => {
    const h = await twoSpaceSite();
    h.confluence.removePage('2');
    const p = await h.service.list(h.ctx(), q());
    expect(ids(p)).toEqual(['1:a', '3:c']);
    expect(h.queue.jobs).toEqual([{ kind: 'remove', pageId: '2' }]);
  });

  it('keeps going when the liveness check fails (the gate still decides who may read)', async () => {
    const h = await twoSpaceSite();
    const live = h.confluence.liveVersions.bind(h.confluence);
    h.confluence.liveVersions = async () => { throw new Error('boom'); };
    const p = await h.service.list(h.ctx(), q());
    expect(ids(p)).toEqual(['1:a', '2:b', '3:c']);
    h.confluence.liveVersions = live;
  });
});

describe('register: text filter (corpus)', () => {
  it('matches stemmed words and ranks by date', async () => {
    const h = await twoSpaceSite();
    expect(ids(await h.service.list(h.ctx(), q({ text: 'caching' })))).toEqual(['2:b']); // "Cache" in the text
    expect(ids(await h.service.list(h.ctx(), q({ text: 'billing' })))).toEqual(['1:a']);
  });

  it('matches the page title, and half-typed words by prefix', async () => {
    const h = await twoSpaceSite();
    expect(ids(await h.service.list(h.ctx(), q({ text: 'rotation' })))).toEqual(['3:c']);
    expect(ids(await h.service.list(h.ctx(), q({ text: 'postgre' })))).toEqual(['1:a']);
  });

  it('needs every word to match', async () => {
    const h = await twoSpaceSite();
    expect(ids(await h.service.list(h.ctx(), q({ text: 'billing ledger' })))).toEqual(['1:a']);
    expect(ids(await h.service.list(h.ctx(), q({ text: 'billing events' })))).toEqual([]);
  });

  it('a search with no usable words matches nothing (no crash)', async () => {
    const h = await twoSpaceSite();
    expect(ids(await h.service.list(h.ctx(), q({ text: 'of the' })))).toEqual([]);
  });

  it('combines with the space filter', async () => {
    const h = await twoSpaceSite();
    expect(ids(await h.service.list(h.ctx(), q({ text: 'keys', spaceId: '100' })))).toEqual([]);
    expect(ids(await h.service.list(h.ctx(), q({ text: 'keys', spaceId: '200' })))).toEqual(['3:c']);
  });

  it('pages through matches with a cursor that survives index changes', async () => {
    const h = makeHarness();
    h.gate.setReadable('viewer-a', ['1']);
    h.jira.addProject('MC');
    await h.seedPage('1', [1, 2, 3, 4, 5].map((n) => ({ localId: `d${n}`, text: `Queue decision number ${n}`, decidedAt: 1000 - n })));
    const first = await h.service.list(h.ctx(), q({ text: 'queue', pageSize: 2 }));
    expect(ids(first)).toEqual(['1:d1', '1:d2']);
    // A newer decision is indexed between the two requests: the next page must not shift.
    await h.seedPage('9', [{ localId: 'new', text: 'Queue newest', decidedAt: 5000 }]);
    h.gate.setReadable('viewer-a', ['1', '9']);
    const second = await h.service.list(h.ctx(), q({ text: 'queue', pageSize: 2, cursor: first.cursor as string }));
    expect(ids(second)).toEqual(['1:d3', '1:d4']);
    const third = await h.service.list(h.ctx(), q({ text: 'queue', pageSize: 2, cursor: second.cursor as string }));
    expect(ids(third)).toEqual(['1:d5']);
    expect(third.cursor).toBeUndefined();
  });

  it('rejects a corpus cursor that is not one of ours', async () => {
    const h = await twoSpaceSite();
    await expect(h.service.list(h.ctx(), q({ text: 'billing', cursor: 'garbage' }))).rejects.toMatchObject({ code: 'BAD_INPUT' });
  });

  it('says the search covers recent decisions only when the corpus is capped', async () => {
    const h = await twoSpaceSite();
    h.corpus.capped = true;
    const p = await h.service.list(h.ctx(), q({ text: 'billing' }));
    expect(p.notices.map((n) => n.code)).toEqual(['CAPPED']);
    expect(JSON.stringify(p.notices)).not.toMatch(/\d/); // no counts
  });
});

describe('register: gaps tab (read-time validation, H4)', () => {
  async function site() {
    const h = makeHarness();
    h.confluence.addSpace({ id: '100', key: 'ENG', name: 'Engineering' });
    h.gate.setReadable('viewer-a', ['1']);
    h.jira.addProject('MC').addProject('DL');
    await h.seedPage('1', [
      { localId: 'linked', text: 'Linked to a real project', issueKeys: 'MC-5,ZZ-9', decidedAt: 400 },
      { localId: 'fake', text: 'Names only a made up project', issueKeys: 'ZZ-9', decidedAt: 300 },
      { localId: 'none', text: 'Names nothing at all', decidedAt: 200 },
      { localId: 'pagekey', text: 'Page mentions a real key', pageKeys: 'DL-2', decidedAt: 100 },
    ]);
    return h;
  }

  it('lists decisions with no key that names a real Jira project', async () => {
    const h = await site();
    const p = await h.service.list(h.ctx(), q({ tab: 'gaps' }));
    expect(ids(p)).toEqual(['1:fake', '1:none']);
  });

  it('shows only validated keys on the all tab, decision keys first, then page keys', async () => {
    const h = await site();
    const p = await h.service.list(h.ctx(), q());
    const by = new Map(p.rows.map((r) => [r.id, r.linkedKeys]));
    expect(by.get('1:linked')).toEqual(['MC-5']);
    expect(by.get('1:fake')).toEqual([]);
    expect(by.get('1:pagekey')).toEqual(['DL-2']);
  });

  it('validates at read time: a project created later turns a gap into a linked decision', async () => {
    const h = await site();
    expect(ids(await h.service.list(h.ctx(), q({ tab: 'gaps' })))).toContain('1:fake');
    h.jira.addProject('ZZ');
    expect(ids(await h.service.list(h.ctx(), q({ tab: 'gaps' })))).toEqual(['1:none']);
  });

  it('combines with text and space filters', async () => {
    const h = await site();
    expect(ids(await h.service.list(h.ctx(), q({ tab: 'gaps', text: 'nothing' })))).toEqual(['1:none']);
    expect(ids(await h.service.list(h.ctx(), q({ tab: 'gaps', spaceId: '999' })))).toEqual([]);
  });

  it('does not guess when Jira is not connected: no rows and the connect notice', async () => {
    const h = await site();
    h.jira.connected = false;
    const p = await h.service.list(h.ctx(), q({ tab: 'gaps' }));
    expect(p.rows).toEqual([]);
    expect(p.notices).toEqual([{ code: 'JIRA_NOT_CONNECTED', message: 'Connect Jira to check work-item links.' }]);
  });

  it('the all tab still works without Jira, with no keys shown', async () => {
    const h = await site();
    h.jira.connected = false;
    const p = await h.service.list(h.ctx(), q());
    expect(p.rows).toHaveLength(4);
    expect(p.rows.every((r) => r.linkedKeys.length === 0)).toBe(true);
    expect(p.notices.map((n) => n.code)).toEqual(['JIRA_NOT_CONNECTED']);
  });

  it('a Jira failure gives a notice, never raw error text', async () => {
    const h = await site();
    h.jira.failNext = new Error('GET https://x.atlassian.net/rest/api/3/project 500 {"secret":"tok-1"}');
    const p = await h.service.list(h.ctx(), q({ tab: 'gaps' }));
    expect(p.rows).toEqual([]);
    expect(p.notices.map((n) => n.code)).toEqual(['PARTIAL_TIMEOUT']);
    expect(JSON.stringify(p)).not.toMatch(/tok-1|atlassian\.net/);
  });
});

describe('register: validatedKeys and matchesText', () => {
  const projects = new Set(['MC', 'AB_C']);
  it('drops bad syntax, unknown projects and duplicates, and keeps order', () => {
    expect(validatedKeys({ issueKeys: 'MC-1,mc-2,XX-3,MC-1,AB_C-7', pageKeys: 'MC-9,MC-1' }, projects)).toEqual(['MC-1', 'AB_C-7', 'MC-9']);
    expect(validatedKeys({}, projects)).toEqual([]);
    expect(validatedKeys({ issueKeys: ' MC-1 , ,MC-0' }, projects)).toEqual(['MC-1']);
  });
  it('matches by exact term or prefix, all terms required', () => {
    const e = { text: ['cach', 'event'], context: ['design'] };
    expect(matchesText(e, ['cach'])).toBe(true);
    expect(matchesText(e, ['cach', 'desig'])).toBe(true);
    expect(matchesText(e, ['cach', 'zzz'])).toBe(false);
    expect(matchesText(e, [])).toBe(false);
  });
});

describe('register: visible spaces (H3)', () => {
  it('lists only the spaces the viewer can see (asUser), not every indexed space', async () => {
    const h = await twoSpaceSite();
    h.confluence.visibleSpaceIds = new Set(['100']);
    const p = await h.service.list(h.ctx(), q());
    expect(p.spaces).toEqual([{ id: '100', key: 'ENG', name: 'Engineering' }]);
  });

  it('sorts spaces by name and calls the asUser port with the indexed ids', async () => {
    const h = await twoSpaceSite();
    const p = await h.service.list(h.ctx(), q());
    expect(p.spaces.map((s) => s.key)).toEqual(['ENG', 'SEC']);
    expect(h.confluence.calls).toContain('visibleSpaces');
  });

  it('falls back to the spaces of the rows on screen when the asUser call fails', async () => {
    const h = await twoSpaceSite();
    h.confluence.visibleSpaces = async () => { throw new Error('boom'); };
    const p = await h.service.list(h.ctx('viewer-b'), q());
    expect(p.spaces).toEqual([{ id: '100', key: 'ENG', name: 'ENG' }]);
  });

  it('reuses the indexed-space scan until index:version changes', async () => {
    const h = await twoSpaceSite();
    await h.store.kv.set('index:version', '5');
    let listCalls = 0;
    const list = h.store.decisions.list;
    h.store.decisions.list = async (x) => { listCalls++; return list(x); };
    await h.service.list(h.ctx(), q({ pageSize: 1 }));
    const afterFirst = listCalls;
    await h.service.list(h.ctx(), q({ pageSize: 1 }));
    expect(listCalls - afterFirst).toBe(1); // only the page itself, no second scan
    await h.store.kv.set('index:version', '6');
    await h.service.list(h.ctx(), q({ pageSize: 1 }));
    expect(listCalls - afterFirst).toBeGreaterThan(2);
  });
});

describe('register: gate and leaks (H3, two viewers)', () => {
  it('viewer B sees nothing from pages B cannot open: no titles, text, space names, keys or counts', async () => {
    const h = await twoSpaceSite();
    // B can see space 100 only; the restricted page lives in the secret space.
    h.confluence.visibleSpaceIds = new Set(['100']);
    for (const query of [q(), q({ tab: 'gaps' }), q({ text: 'rotate' }), q({ text: 'billing' }), q({ spaceId: '200' }), q({ spaceId: '200', tab: 'gaps' })]) {
      const p = await h.service.list(h.ctx('viewer-b'), query);
      const json = JSON.stringify(p);
      for (const secret of ['Key rotation plan', 'Rotate the signing keys', 'Secret Security Space', 'SEC', 'Billing design', 'PostgreSQL', '3:c', '1:a']) {
        expect(json, `${secret} leaked for ${JSON.stringify(query)}`).not.toContain(secret);
      }
    }
    const all = await h.service.list(h.ctx('viewer-b'), q());
    expect(ids(all)).toEqual(['2:b']);
    expect(all.spaces).toEqual([{ id: '100', key: 'ENG', name: 'Engineering' }]);
  });

  it('viewer A, with other rights, gets the rows B could not see (the rows are per viewer)', async () => {
    const h = await twoSpaceSite();
    expect(ids(await h.service.list(h.ctx('viewer-a'), q()))).toEqual(['1:a', '2:b', '3:c']);
    expect(ids(await h.service.list(h.ctx('viewer-b'), q()))).toEqual(['2:b']);
    expect(ids(await h.service.list(h.ctx('viewer-a'), q()))).toEqual(['1:a', '2:b', '3:c']);
  });

  it('a viewer the gate does not know reads nothing, and the answer has no sign that decisions exist', async () => {
    const h = await twoSpaceSite();
    const p = await h.service.list(h.ctx('stranger'), q());
    expect(p.rows).toEqual([]);
    expect(p.cursor).toBeUndefined();
    expect(p.notices).toEqual([]);
  });

  it('gate down: nothing is shown, PERMISSION_UNVERIFIED, no cursor to page on', async () => {
    const h = await twoSpaceSite();
    h.gate.down = true;
    const p = await h.service.list(h.ctx(), q());
    expect(p.rows).toEqual([]);
    expect(p.cursor).toBeUndefined();
    expect(p.notices.map((n) => n.code)).toEqual(['PERMISSION_UNVERIFIED']);
    expect(JSON.stringify(p)).not.toMatch(/Billing|PostgreSQL|Caching/);
  });

  it('gate that throws is treated the same as a gate that is down', async () => {
    const h = await twoSpaceSite();
    h.gate.readablePages = async () => { throw new Error('authorize 500'); };
    const p = await h.service.list(h.ctx(), q());
    expect(p.rows).toEqual([]);
    expect(p.notices.map((n) => n.code)).toContain('PERMISSION_UNVERIFIED');
  });

  it('a search for words found only on an unreadable page returns nothing, not even a hint', async () => {
    const h = await twoSpaceSite();
    h.confluence.visibleSpaceIds = new Set(['100']);
    const p = await h.service.list(h.ctx('viewer-b'), q({ text: 'rotate' }));
    expect(p).toEqual({ rows: [], notices: [], spaces: [{ id: '100', key: 'ENG', name: 'Engineering' }] });
  });

  it('the gate is asked about the platform viewer only, in chunks of at most 40 pages', async () => {
    const h = makeHarness();
    h.jira.addProject('MC');
    const pages = Array.from({ length: 45 }, (_, i) => String(i + 1));
    for (const id of pages) await h.seedPage(id, [{ localId: 'x', decidedAt: 1000 - Number(id) }]);
    h.gate.setReadable('viewer-a', pages);
    const p = await h.service.list(h.ctx('viewer-a'), q({ pageSize: 50 }));
    expect(p.rows).toHaveLength(45);
    expect(h.gate.calls.every((c) => c.accountId === 'viewer-a' && c.pageIds.length <= 40)).toBe(true);
    expect(h.gate.calls.length).toBe(2);
  });
});

describe('register: no totals anywhere', () => {
  it('the page has only rows, cursor, notices and spaces; no counts in the JSON', async () => {
    const h = await twoSpaceSite();
    const p = await h.service.list(h.ctx(), q({ pageSize: 2 }));
    expect(Object.keys(p).sort()).toEqual(['cursor', 'notices', 'rows', 'spaces']);
    expect(JSON.stringify(p)).not.toMatch(/total|count|"size"|"more"/i);
    expect(p.cursor).not.toMatch(/total/i);
  });

  it('the log line has counts of the page, never content or account ids', async () => {
    const h = await twoSpaceSite();
    await h.service.list(h.ctx('viewer-a'), q());
    expect(h.logs).toHaveLength(1);
    expect(h.logs[0]).not.toMatch(/viewer-a|Billing|PostgreSQL/);
  });
});

describe('register: paging and refill', () => {
  /** 12 decisions on pages the viewer cannot read, then 3 readable ones. */
  async function hiddenThenVisible(hidden: number) {
    const h = makeHarness();
    h.jira.addProject('MC');
    const readable: string[] = [];
    for (let i = 0; i < hidden; i++) await h.seedPage(`h${i}`, [{ localId: 'x', decidedAt: 10_000 - i }]);
    for (let i = 0; i < 3; i++) {
      await h.seedPage(`v${i}`, [{ localId: 'x', decidedAt: 100 - i }]);
      readable.push(`v${i}`);
    }
    h.gate.setReadable('viewer-a', readable);
    return h;
  }

  it('refills when the gate drops rows, until the page is full', async () => {
    const h = await hiddenThenVisible(6);
    const p = await h.service.list(h.ctx(), q({ pageSize: 3 }));
    expect(ids(p)).toEqual(['v0:x', 'v1:x', 'v2:x']);
    expect(h.gate.calls.length).toBeGreaterThan(1); // more than one round
  });

  it('stops after 4 rounds and hands back a cursor to continue', async () => {
    const h = await hiddenThenVisible(30);
    const first = await h.service.list(h.ctx(), q({ pageSize: 3 }));
    expect(h.gate.calls).toHaveLength(4);
    expect(first.rows).toEqual([]);
    expect(first.cursor).toBeDefined();
    // The rest are reachable by continuing (10 more per round via remaining-limit).
    let page = first;
    let guard = 0;
    while (page.cursor && page.rows.length === 0 && guard++ < 20) page = await h.service.list(h.ctx(), q({ pageSize: 3, cursor: page.cursor }));
    expect(ids(page)).toContain('v0:x');
  });

  it('a first page that is full has a cursor only when more may follow', async () => {
    const h = await hiddenThenVisible(0);
    const exactly = await h.service.list(h.ctx(), q({ pageSize: 3 }));
    expect(exactly.rows).toHaveLength(3);
    expect(exactly.cursor).toBeUndefined();
    const less = await h.service.list(h.ctx(), q({ pageSize: 2 }));
    expect(less.rows).toHaveLength(2);
    expect(less.cursor).toBeDefined();
  });

  it('never returns more than pageSize rows', async () => {
    const h = await hiddenThenVisible(4);
    for (const size of [1, 2, 3]) {
      const p = await h.service.list(h.ctx(), q({ pageSize: size }));
      expect(p.rows.length).toBeLessThanOrEqual(size);
    }
  });

  it('clamps an out of range pageSize', async () => {
    const h = await hiddenThenVisible(0);
    expect((await h.service.list(h.ctx(), q({ pageSize: 0 }))).rows.length).toBe(1);
    expect((await h.service.list(h.ctx(), q({ pageSize: 5000 }))).rows.length).toBe(3);
  });

  it('text mode refills over later windows and continues from the last row shown', async () => {
    const h = makeHarness();
    h.jira.addProject('MC');
    for (let i = 0; i < 60; i++) await h.seedPage(`h${i}`, [{ localId: 'x', text: 'shared topic words', decidedAt: 10_000 - i }]);
    await h.seedPage('v', [{ localId: 'x', text: 'shared topic words', decidedAt: 5 }]);
    h.gate.setReadable('viewer-a', ['v']);
    const p = await h.service.list(h.ctx(), q({ text: 'topic', pageSize: 5 }));
    expect(ids(p)).toEqual(['v:x']);
    expect(p.cursor).toBeUndefined();
  });
});

describe('register: errors and deadlines', () => {
  it('a store failure on the first read is an UPSTREAM_ERROR the resolver can map (no raw text)', async () => {
    const h = await twoSpaceSite();
    h.store.decisions.list = async () => { throw new Error('KVS 500 {"secret":"tok-9"}'); };
    await expect(h.service.list(h.ctx(), q())).rejects.toMatchObject({ code: 'UPSTREAM_ERROR', retryable: true });
    await h.service.list(h.ctx(), q()).catch((e: AppError) => expect(e.message).not.toMatch(/tok-9|KVS/));
  });

  it('a corpus failure on a text search is an UPSTREAM_ERROR', async () => {
    const h = await twoSpaceSite();
    h.corpus.fail = new Error('boom');
    await expect(h.service.list(h.ctx(), q({ text: 'billing' }))).rejects.toMatchObject({ code: 'UPSTREAM_ERROR' });
  });

  it('a byIds failure on a gaps read is an UPSTREAM_ERROR', async () => {
    const h = await twoSpaceSite();
    h.store.decisions.byIds = async () => { throw new Error('boom'); };
    await expect(h.service.list(h.ctx(), q({ tab: 'gaps' }))).rejects.toMatchObject({ code: 'UPSTREAM_ERROR' });
  });

  it('an expired deadline gives a partial result with PARTIAL_TIMEOUT instead of throwing', async () => {
    const h = await twoSpaceSite();
    const p = await h.service.list(h.ctx('viewer-a', { deadlineMs: 0 }), q());
    expect(p.rows).toEqual([]);
    expect(p.notices.map((n) => n.code)).toContain('PARTIAL_TIMEOUT');
  });

  it('a slow gate call is cut at the per call timeout and fails closed', async () => {
    const h = makeHarness({ callTimeoutMs: 20 });
    h.jira.addProject('MC');
    await h.seedPage('1', [{ localId: 'a' }]);
    h.gate.readablePages = () => new Promise(() => {});
    const p = await h.service.list(h.ctx(), q());
    expect(p.rows).toEqual([]);
    expect(p.notices.map((n) => n.code)).toEqual(expect.arrayContaining(['PERMISSION_UNVERIFIED', 'PARTIAL_TIMEOUT']));
  });

  it('a rate limit from Atlassian is a RATE_LIMITED notice', async () => {
    const h = await twoSpaceSite();
    h.gate.readablePages = async () => { throw new AppError('RATE_LIMITED', 'slow down', true, 5); };
    const p = await h.service.list(h.ctx(), q());
    expect(p.notices.map((n) => n.code)).toEqual(expect.arrayContaining(['PERMISSION_UNVERIFIED', 'RATE_LIMITED']));
  });

  it('an empty index is a plain empty page', async () => {
    const h = makeHarness();
    const p = await h.service.list(h.ctx(), q());
    expect(p).toEqual({ rows: [], notices: [], spaces: [] });
  });
});

describe('isIndexing', () => {
  it('is true only for a running scan with a fresh heartbeat', async () => {
    const h = makeHarness();
    expect(await isIndexing(h.store, h.clock)).toBe(false);
    await h.store.kv.set('scan:state', { state: 'running', heartbeatAt: h.clock.nowMs() });
    expect(await isIndexing(h.store, h.clock)).toBe(true);
    await h.store.kv.set('scan:state', { state: 'running', heartbeatAt: h.clock.nowMs() - 16 * 60_000 });
    expect(await isIndexing(h.store, h.clock)).toBe(false);
    await h.store.kv.set('scan:state', { state: 'done', heartbeatAt: h.clock.nowMs() });
    expect(await isIndexing(h.store, h.clock)).toBe(false);
  });

  it('is false when the store fails (no error reaches non-admins)', async () => {
    const h = makeHarness();
    h.store.kv.get = async () => { throw new Error('boom'); };
    expect(await isIndexing(h.store, h.clock)).toBe(false);
  });
});
