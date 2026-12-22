import { describe, expect, it } from 'vitest';
import { createConfluencePort, cursorFromNext, toPage } from '../../src/platform/confluence';
import { LIMITS } from '../../src/config/limits';
import { fakeHttp, ok, path } from './helpers';

const BASE = 'https://demo-site.atlassian.net/wiki';
const adf = { type: 'doc', version: 1, content: [{ type: 'paragraph' }] };

function apiPage(id: string, over: Record<string, unknown> = {}) {
  return {
    id,
    status: 'current',
    title: `Page ${id}`,
    spaceId: '100',
    authorId: 'author-1',
    createdAt: '2026-12-01T10:00:00.000Z',
    version: { number: 3, createdAt: '2026-12-02T10:00:00.000Z' },
    body: { atlas_doc_format: { representation: 'atlas_doc_format', value: JSON.stringify(adf) } },
    _links: { webui: `/spaces/ENG/pages/${id}/Page` },
    ...over,
  };
}

describe('toPage', () => {
  it('maps the v2 shape, builds the URL and host from _links.base, and parses the ADF body', () => {
    const p = toPage(apiPage('42'), { base: BASE }, true);
    expect(p).toMatchObject({
      pageId: '42',
      spaceId: '100',
      title: 'Page 42',
      status: 'current',
      webUrl: `${BASE}/spaces/ENG/pages/42/Page`,
      siteHost: 'demo-site.atlassian.net',
      authorId: 'author-1',
      versionNumber: 3,
      versionCreatedAt: '2026-12-02T10:00:00.000Z',
      createdAt: '2026-12-01T10:00:00.000Z',
      adf,
    });
    expect(p?.bodyBytes).toBe(JSON.stringify(adf).length);
    expect(p?.subtype).toBeUndefined();
  });

  it('marks live docs and ignores unknown subtypes', () => {
    expect(toPage(apiPage('1', { subtype: 'live' }), { base: BASE }, false)?.subtype).toBe('live');
    expect(toPage(apiPage('1', { subtype: 'other' }), { base: BASE }, false)?.subtype).toBeUndefined();
  });

  it('does not touch the body when it was not asked for', () => {
    const p = toPage(apiPage('1'), { base: BASE }, false);
    expect(p?.adf).toBeNull();
    expect(p?.bodyBytes).toBe(0);
  });

  it('keeps adf null with bodyBytes > 0 on a JSON parse error (the indexer reads that as PARSE_ERROR)', () => {
    const bad = apiPage('1', { body: { atlas_doc_format: { value: '{not json' } } });
    const p = toPage(bad, { base: BASE }, true);
    expect(p?.adf).toBeNull();
    expect(p?.bodyBytes).toBe(9);
  });

  it('does not parse a body over the size limit', () => {
    const big = 'x'.repeat(LIMITS.maxBodyBytes + 1);
    const p = toPage(apiPage('1', { body: { atlas_doc_format: { value: big } } }), { base: BASE }, true);
    expect(p?.adf).toBeNull();
    expect(p?.bodyBytes).toBe(LIMITS.maxBodyBytes + 1);
  });

  it('accepts a body that is already an object and a numeric id', () => {
    const p = toPage(apiPage('1', { id: 77, body: { atlas_doc_format: { value: adf } } }), { base: BASE }, true);
    expect(p?.pageId).toBe('77');
    expect(p?.adf).toEqual(adf);
  });

  it('survives hostile and missing fields', () => {
    expect(toPage(null, undefined, true)).toBeNull();
    expect(toPage('x', undefined, true)).toBeNull();
    expect(toPage({ title: 'no id' }, undefined, true)).toBeNull();
    const p = toPage({ id: '5', version: 'oops', _links: 'oops', body: 7 }, undefined, true);
    expect(p).toMatchObject({ pageId: '5', versionNumber: 0, webUrl: '', siteHost: '', adf: null });
  });

  it('prefers a per-page _links.base and falls back to viewpage.action without webui', () => {
    const p = toPage({ id: '9', _links: { base: BASE } }, undefined, false);
    expect(p?.webUrl).toBe(`${BASE}/pages/viewpage.action?pageId=9`);
  });
});

describe('cursorFromNext', () => {
  it('extracts and decodes the cursor', () => {
    expect(cursorFromNext({ _links: { next: '/wiki/api/v2/pages?cursor=abc%3D%3D&limit=10' } })).toBe('abc==');
    expect(cursorFromNext({ _links: {} })).toBeUndefined();
    expect(cursorFromNext({})).toBeUndefined();
    expect(cursorFromNext(null)).toBeUndefined();
    expect(cursorFromNext({ _links: { next: '/wiki/api/v2/pages?limit=10' } })).toBeUndefined();
  });
});

describe('ConfluencePort.listPages', () => {
  it('asks asApp for ADF bodies, newest first, and returns pages with the next cursor', async () => {
    const http = fakeHttp(() => ok({ results: [apiPage('1'), apiPage('2'), { junk: true }], _links: { base: BASE, next: '/wiki/api/v2/pages?cursor=NEXT' } }));
    const out = await createConfluencePort(http).listPages({ limit: 10, withBody: true });
    expect(out.pages.map((p) => p.pageId)).toEqual(['1', '2']);
    expect(out.next).toBe('NEXT');
    expect(out.pages[0]?.webUrl).toBe(`${BASE}/spaces/ENG/pages/1/Page`);
    const req = http.calls[0]!;
    expect(req.as).toBe('app');
    expect(req.product).toBe('confluence');
    const url = new URL(path(req), 'https://x');
    expect(url.pathname).toBe('/wiki/api/v2/pages');
    expect(url.searchParams.get('body-format')).toBe('atlas_doc_format');
    expect(url.searchParams.get('limit')).toBe('10');
    expect(url.searchParams.get('sort')).toBe('-modified-date');
    expect(url.searchParams.get('status')).toBe('current');
    expect(url.searchParams.get('cursor')).toBeNull();
  });

  it('omits body-format without a body, passes the cursor, clamps the limit, and has no next at the end', async () => {
    const http = fakeHttp(() => ok({ results: [apiPage('1')], _links: { base: BASE } }));
    const out = await createConfluencePort(http).listPages({ limit: 9999, withBody: false, cursor: 'a b+c' });
    expect(out.next).toBeUndefined();
    expect('next' in out).toBe(false);
    expect(out.pages[0]?.adf).toBeNull();
    const url = new URL(path(http.calls[0]!), 'https://x');
    expect(url.searchParams.get('body-format')).toBeNull();
    expect(url.searchParams.get('limit')).toBe('250');
    expect(url.searchParams.get('cursor')).toBe('a b+c');
  });

  it('lets errors from the caller through', async () => {
    const http = fakeHttp(() => {
      throw Object.assign(new Error('down'), { code: 'UPSTREAM_ERROR' });
    });
    await expect(createConfluencePort(http).listPages({ limit: 1, withBody: false })).rejects.toThrow('down');
  });
});

describe('ConfluencePort.getPage', () => {
  it('returns the page with its body', async () => {
    const http = fakeHttp(() => ok({ ...apiPage('42'), _links: { webui: '/spaces/ENG/pages/42/P', base: BASE } }));
    const p = await createConfluencePort(http).getPage('42', true);
    expect(p?.pageId).toBe('42');
    expect(p?.adf).toEqual(adf);
    expect(path(http.calls[0]!)).toBe('/wiki/api/v2/pages/42?body-format=atlas_doc_format');
    expect(http.calls[0]!.as).toBe('app');
  });

  it('sends no query without a body', async () => {
    const http = fakeHttp(() => ok(apiPage('42')));
    await createConfluencePort(http).getPage('42', false);
    expect(path(http.calls[0]!)).toBe('/wiki/api/v2/pages/42');
  });

  it('returns null for 404 and 410 (restricted, deleted, no app access)', async () => {
    for (const status of [404, 410]) {
      const http = fakeHttp(() => ({ status, json: { message: 'no' } }));
      expect(await createConfluencePort(http).getPage('42', true)).toBeNull();
    }
  });

  it('returns null for a bad id without calling Confluence', async () => {
    const http = fakeHttp(() => ok({}));
    for (const bad of ['', 'abc', '1/../2', '12?x=1', '1,2']) expect(await createConfluencePort(http).getPage(bad, true)).toBeNull();
    expect(http.calls).toHaveLength(0);
  });
});

describe('ConfluencePort.liveVersions', () => {
  it('maps live page ids to version numbers; absent ids are not in the map', async () => {
    const http = fakeHttp(() => ok({ results: [{ id: '1', version: { number: 4 } }, { id: 2, version: { number: 9 } }, { id: '3' }, null] }));
    const m = await createConfluencePort(http).liveVersions(['1', '2', '3', '4', 'bad id', '1']);
    expect([...m]).toEqual([
      ['1', 4],
      ['2', 9],
    ]);
    const req = http.calls[0]!;
    expect(req.as).toBe('app');
    expect(path(req)).toBe('/wiki/api/v2/pages?id=1,2,3,4&status=current&limit=250');
  });

  it('makes no call for no usable ids, and batches by 250', async () => {
    const http = fakeHttp(() => ok({ results: [] }));
    const port = createConfluencePort(http);
    expect((await port.liveVersions([])).size).toBe(0);
    expect((await port.liveVersions(['x'])).size).toBe(0);
    expect(http.calls).toHaveLength(0);
    await port.liveVersions(Array.from({ length: 251 }, (_, i) => String(i + 1)));
    expect(http.calls).toHaveLength(2);
  });
});

describe('spaces', () => {
  const spaces = { results: [{ id: '10', key: 'ENG', name: 'Engineering' }, { id: 11, key: 'OPS' }, { id: '12' }, 'junk'] };

  it('spaceKeys runs asApp and maps id to key', async () => {
    const http = fakeHttp(() => ok(spaces));
    const m = await createConfluencePort(http).spaceKeys(['10', '11', '12']);
    expect([...m]).toEqual([
      ['10', 'ENG'],
      ['11', 'OPS'],
    ]);
    expect(http.calls[0]!.as).toBe('app');
    expect(path(http.calls[0]!)).toContain('/wiki/api/v2/spaces?ids=10,11,12');
  });

  it('visibleSpaces runs asUser and names fall back to the key', async () => {
    const http = fakeHttp(() => ok(spaces));
    const out = await createConfluencePort(http).visibleSpaces(['10', '11']);
    expect(out).toEqual([
      { id: '10', key: 'ENG', name: 'Engineering' },
      { id: '11', key: 'OPS', name: 'OPS' },
    ]);
    expect(http.calls[0]!.as).toBe('user');
  });

  it('visibleSpaces with no ids makes no call', async () => {
    const http = fakeHttp(() => ok(spaces));
    expect(await createConfluencePort(http).visibleSpaces([])).toEqual([]);
    expect(http.calls).toHaveLength(0);
  });

  it('listSpacesForAdmin follows the cursor, asUser', async () => {
    const http = fakeHttp((req) =>
      path(req).includes('cursor=C2')
        ? ok({ results: [{ id: '2', key: 'B', name: 'B' }] })
        : ok({ results: [{ id: '1', key: 'A', name: 'A' }], _links: { next: '/wiki/api/v2/spaces?cursor=C2' } }),
    );
    const out = await createConfluencePort(http).listSpacesForAdmin();
    expect(out.map((s) => s.key)).toEqual(['A', 'B']);
    expect(http.calls.every((c) => c.as === 'user')).toBe(true);
  });

  it('listSpacesForAdmin stops after a bounded number of rounds', async () => {
    const http = fakeHttp(() => ok({ results: [{ id: '1', key: 'A', name: 'A' }], _links: { next: '/x?cursor=LOOP' } }));
    await createConfluencePort(http).listSpacesForAdmin();
    expect(http.calls).toHaveLength(10);
  });
});

describe('createPage', () => {
  it('posts ADF as a string, asUser, with the parent, and returns id and URL', async () => {
    const http = fakeHttp(() => ok({ id: '555', title: 'T', _links: { webui: '/spaces/ENG/pages/555/T', base: BASE } }));
    const out = await createConfluencePort(http).createPage({ spaceId: '100', parentId: '200', title: 'T', adf });
    expect(out).toEqual({ id: '555', webUrl: `${BASE}/spaces/ENG/pages/555/T` });
    const req = http.calls[0]!;
    expect(req).toMatchObject({ as: 'user', method: 'POST' });
    expect(path(req)).toBe('/wiki/api/v2/pages');
    expect(req.body).toEqual({
      spaceId: '100',
      status: 'current',
      title: 'T',
      parentId: '200',
      body: { representation: 'atlas_doc_format', value: JSON.stringify(adf) },
    });
  });

  it('omits parentId when none is given', async () => {
    const http = fakeHttp(() => ok({ id: '1', _links: { base: BASE } }));
    await createConfluencePort(http).createPage({ spaceId: '100', title: 'T', adf });
    expect(http.calls[0]!.body).not.toHaveProperty('parentId');
  });

  it('rejects ids that are not numeric before calling', async () => {
    const http = fakeHttp(() => ok({}));
    const port = createConfluencePort(http);
    await expect(port.createPage({ spaceId: '1/2', title: 'T', adf })).rejects.toMatchObject({ code: 'BAD_INPUT' });
    await expect(port.createPage({ spaceId: '1', parentId: 'x', title: 'T', adf })).rejects.toMatchObject({ code: 'BAD_INPUT' });
    expect(http.calls).toHaveLength(0);
  });

  it('a 400 (the title is already used in this space) tells the admin what to do', async () => {
    const http = fakeHttp(() => ({ status: 400, json: { errors: [{ title: 'secret upstream text' }] } }));
    const err = await createConfluencePort(http).createPage({ spaceId: '1', title: 'T', adf }).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'BAD_INPUT' });
    expect((err as Error).message).toContain('pick another space');
    expect((err as Error).message).not.toContain('secret');
  });

  it('fails when the answer has no page id', async () => {
    const http = fakeHttp(() => ok({}));
    await expect(createConfluencePort(http).createPage({ spaceId: '1', title: 'T', adf })).rejects.toMatchObject({ code: 'UPSTREAM_ERROR' });
  });
});

describe('findChildPageByTitle', () => {
  const links = { base: BASE };
  it('finds the child with that exact title and parent, asUser', async () => {
    const http = fakeHttp(() =>
      ok({
        results: [
          apiPage('1', { parentId: '999', title: 'Demo' }),
          apiPage('2', { parentId: '200', title: 'demo' }),
          apiPage('3', { parentId: '200', title: 'Demo' }),
        ],
        _links: links,
      }),
    );
    const out = await createConfluencePort(http).findChildPageByTitle('200', 'Demo');
    expect(out).toEqual({ id: '3', webUrl: `${BASE}/spaces/ENG/pages/3/Page` });
    const req = http.calls[0]!;
    expect(req.as).toBe('user');
    expect(new URL(path(req), 'https://x').searchParams.get('title')).toBe('Demo');
  });

  it('encodes odd titles safely in the query', async () => {
    const http = fakeHttp(() => ok({ results: [] }));
    await createConfluencePort(http).findChildPageByTitle('200', '[Sample] A&B=C?#/..');
    const url = new URL(path(http.calls[0]!), 'https://x');
    expect(url.searchParams.get('title')).toBe('[Sample] A&B=C?#/..');
    expect(url.pathname).toBe('/wiki/api/v2/pages');
  });

  it('follows the cursor and returns null when nothing matches', async () => {
    const http = fakeHttp((req) =>
      path(req).includes('cursor=C2') ? ok({ results: [] }) : ok({ results: [], _links: { next: '/x?cursor=C2' } }),
    );
    expect(await createConfluencePort(http).findChildPageByTitle('200', 'X')).toBeNull();
    expect(http.calls).toHaveLength(2);
  });

  it('returns null for a bad parent id or empty title without a call', async () => {
    const http = fakeHttp(() => ok({}));
    const port = createConfluencePort(http);
    expect(await port.findChildPageByTitle('a/b', 'X')).toBeNull();
    expect(await port.findChildPageByTitle('1', '')).toBeNull();
    expect(http.calls).toHaveLength(0);
  });
});
