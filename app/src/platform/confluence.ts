// ConfluencePort over the Confluence Cloud v2 REST API (design e3, d3, f6).
// Indexing reads run asApp; anything that creates or lists on behalf of a person runs asUser.
import { assumeTrustedRoute, route } from '@forge/api';
import { AppError } from '../contracts/errors';
import type { ConfluencePort } from '../contracts/ports';
import type { PageWithBody } from '../contracts/types';
import { LIMITS } from '../config/limits';
import type { ApiCaller } from './http';

/** `limit` and `id` list maximum of the v2 pages endpoint (design c). */
const MAX_PAGE_LIMIT = 250;
/** Space ids per request: keeps the URL short; the API allows 250. */
const SPACE_IDS_PER_CALL = 100;
/** Cursor rounds we follow in one port call, so a huge site cannot run away with the deadline. */
const MAX_ROUNDS = 10;
const NUMERIC_ID_RE = /^\d{1,20}$/;

type Json = Record<string, unknown>;

function isObj(v: unknown): v is Json {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}
function strId(v: unknown): string | undefined {
  if (typeof v === 'number' && Number.isSafeInteger(v)) return String(v);
  return str(v);
}
function results(json: unknown): unknown[] {
  return isObj(json) && Array.isArray(json.results) ? json.results : [];
}

/** The `cursor` value inside `_links.next`, which is a relative URL like `/wiki/api/v2/pages?cursor=...`. */
export function cursorFromNext(json: unknown): string | undefined {
  if (!isObj(json) || !isObj(json._links)) return undefined;
  const next = str(json._links.next);
  if (!next) return undefined;
  try {
    return new URL(next, 'https://placeholder.invalid').searchParams.get('cursor') ?? undefined;
  } catch {
    return undefined;
  }
}

function baseOf(item: Json, listLinks: unknown): string | undefined {
  const own = isObj(item._links) ? str(item._links.base) : undefined;
  return own ?? (isObj(listLinks) ? str(listLinks.base) : undefined);
}

function webUrlOf(item: Json, base: string | undefined): string {
  const webui = isObj(item._links) ? str(item._links.webui) : undefined;
  if (!base) return webui ?? '';
  const root = base.replace(/\/+$/, '');
  if (webui) return `${root}${webui.startsWith('/') ? '' : '/'}${webui}`;
  const id = strId(item.id);
  return id ? `${root}/pages/viewpage.action?pageId=${id}` : '';
}

function hostOf(base: string | undefined): string {
  if (!base) return '';
  try {
    return new URL(base).host;
  } catch {
    return '';
  }
}

/** Turns one v2 page object into the contract shape. null when it has no usable id. */
export function toPage(item: unknown, listLinks: unknown, withBody: boolean): PageWithBody | null {
  if (!isObj(item)) return null;
  const pageId = strId(item.id);
  if (!pageId) return null;
  const base = baseOf(item, listLinks);
  const version = isObj(item.version) ? item.version : {};
  const page: PageWithBody = {
    pageId,
    spaceId: strId(item.spaceId) ?? '',
    title: str(item.title) ?? '',
    status: str(item.status) ?? 'current',
    webUrl: webUrlOf(item, base),
    siteHost: hostOf(base),
    versionNumber: typeof version.number === 'number' ? version.number : 0,
    versionCreatedAt: str(version.createdAt) ?? '',
    createdAt: str(item.createdAt) ?? '',
    adf: null,
    bodyBytes: 0,
  };
  if (item.subtype === 'live') page.subtype = 'live';
  const authorId = str(item.authorId);
  if (authorId) page.authorId = authorId;
  if (withBody) {
    const raw = isObj(item.body) && isObj(item.body.atlas_doc_format) ? item.body.atlas_doc_format.value : undefined;
    if (typeof raw === 'string') {
      page.bodyBytes = Buffer.byteLength(raw, 'utf8');
      // Huge bodies are not parsed: the indexer marks them TOO_LARGE from bodyBytes alone.
      if (page.bodyBytes > 0 && page.bodyBytes <= LIMITS.maxBodyBytes) {
        try {
          page.adf = JSON.parse(raw);
        } catch {
          // adf stays null while bodyBytes > 0: the indexer reads that as PARSE_ERROR.
        }
      }
    } else if (isObj(raw)) {
      page.adf = raw;
      page.bodyBytes = Buffer.byteLength(JSON.stringify(raw), 'utf8');
    }
  }
  return page;
}

function digits(ids: string[]): string[] {
  return [...new Set(ids.filter((id) => NUMERIC_ID_RE.test(id)))];
}

function chunks<T>(xs: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
}

interface SpaceRow {
  id: string;
  key: string;
  name: string;
}

function toSpaces(json: unknown): SpaceRow[] {
  const out: SpaceRow[] = [];
  for (const r of results(json)) {
    if (!isObj(r)) continue;
    const id = strId(r.id);
    const key = str(r.key);
    if (id && key) out.push({ id, key, name: str(r.name) ?? key });
  }
  return out;
}

export function createConfluencePort(http: ApiCaller): ConfluencePort {
  async function spacesFor(as: 'app' | 'user', spaceIds: string[], label: string): Promise<SpaceRow[]> {
    const out: SpaceRow[] = [];
    for (const group of chunks(digits(spaceIds), SPACE_IDS_PER_CALL)) {
      const r = await http({
        as,
        product: 'confluence',
        route: assumeTrustedRoute(`/wiki/api/v2/spaces?ids=${group.join(',')}&limit=${MAX_PAGE_LIMIT}`),
        label,
      });
      out.push(...toSpaces(r.json));
    }
    return out;
  }

  return {
    async listPages(q) {
      const limit = Math.min(MAX_PAGE_LIMIT, Math.max(1, Math.floor(q.limit)));
      const params = new URLSearchParams({ limit: String(limit), sort: '-modified-date', status: 'current' });
      if (q.withBody) params.set('body-format', 'atlas_doc_format');
      if (q.cursor) params.set('cursor', q.cursor);
      const r = await http({
        as: 'app',
        product: 'confluence',
        route: route`/wiki/api/v2/pages?${params}`,
        label: 'confluence.listPages',
      });
      const links = isObj(r.json) ? r.json._links : undefined;
      const pages = results(r.json)
        .map((item) => toPage(item, links, q.withBody))
        .filter((p): p is PageWithBody => p !== null);
      const next = cursorFromNext(r.json);
      return next ? { pages, next } : { pages };
    },

    async getPage(pageId, withBody) {
      if (!NUMERIC_ID_RE.test(pageId)) return null;
      const qs = new URLSearchParams({ 'body-format': 'atlas_doc_format' });
      const r = await http({
        as: 'app',
        product: 'confluence',
        route: withBody ? route`/wiki/api/v2/pages/${pageId}?${qs}` : route`/wiki/api/v2/pages/${pageId}`,
        label: 'confluence.getPage',
        accept: [404, 410],
      });
      // asApp gets 404 for view-restricted pages and spaces without app access (design d3).
      if (r.status === 404 || r.status === 410) return null;
      return toPage(r.json, undefined, withBody);
    },

    async liveVersions(pageIds) {
      const out = new Map<string, number>();
      for (const group of chunks(digits(pageIds), MAX_PAGE_LIMIT)) {
        const r = await http({
          as: 'app',
          product: 'confluence',
          route: assumeTrustedRoute(`/wiki/api/v2/pages?id=${group.join(',')}&status=current&limit=${MAX_PAGE_LIMIT}`),
          label: 'confluence.liveVersions',
        });
        for (const item of results(r.json)) {
          if (!isObj(item)) continue;
          const id = strId(item.id);
          const v = isObj(item.version) ? item.version.number : undefined;
          if (id && typeof v === 'number') out.set(id, v);
        }
      }
      return out;
    },

    async spaceKeys(spaceIds) {
      const rows = await spacesFor('app', spaceIds, 'confluence.spaceKeys');
      return new Map(rows.map((s) => [s.id, s.key] as const));
    },

    async visibleSpaces(spaceIds) {
      return spacesFor('user', spaceIds, 'confluence.visibleSpaces');
    },

    async listSpacesForAdmin() {
      const out: SpaceRow[] = [];
      let cursor: string | undefined;
      for (let round = 0; round < MAX_ROUNDS; round++) {
        const params = new URLSearchParams({ limit: String(MAX_PAGE_LIMIT), status: 'current' });
        if (cursor) params.set('cursor', cursor);
        const r = await http({
          as: 'user',
          product: 'confluence',
          route: route`/wiki/api/v2/spaces?${params}`,
          label: 'confluence.listSpaces',
        });
        out.push(...toSpaces(r.json));
        cursor = cursorFromNext(r.json);
        if (!cursor) break;
      }
      return out;
    },

    async createPage(input) {
      if (!NUMERIC_ID_RE.test(input.spaceId) || (input.parentId !== undefined && !NUMERIC_ID_RE.test(input.parentId))) {
        throw new AppError('BAD_INPUT', 'space or parent id is not valid');
      }
      const body: Json = {
        spaceId: input.spaceId,
        status: 'current',
        title: input.title,
        body: { representation: 'atlas_doc_format', value: JSON.stringify(input.adf) },
      };
      if (input.parentId) body.parentId = input.parentId;
      const r = await http({
        as: 'user',
        product: 'confluence',
        method: 'POST',
        route: route`/wiki/api/v2/pages`,
        body,
        label: 'confluence.createPage',
        accept: [400],
      });
      if (r.status === 400) {
        // Almost always a title that is already used: page titles are unique per space. Shown to the admin only.
        throw new AppError(
          'BAD_INPUT',
          'Confluence could not create a sample page. This space may already have sample pages with the same titles. ' +
            'Delete those pages or pick another space, then press Create sample data again.',
          false,
        );
      }
      const page = toPage(r.json, undefined, false);
      if (!page) throw new AppError('UPSTREAM_ERROR', 'confluence.createPage returned no page id', false);
      return { id: page.pageId, webUrl: page.webUrl };
    },

    async findChildPageByTitle(parentId, title) {
      if (!NUMERIC_ID_RE.test(parentId) || title.length === 0) return null;
      let cursor: string | undefined;
      // The list endpoint filters by exact title across spaces; parentId then picks the child.
      for (let round = 0; round < MAX_ROUNDS; round++) {
        const params = new URLSearchParams({ title, status: 'current', limit: String(MAX_PAGE_LIMIT) });
        if (cursor) params.set('cursor', cursor);
        const r = await http({
          as: 'user',
          product: 'confluence',
          route: route`/wiki/api/v2/pages?${params}`,
          label: 'confluence.findChild',
        });
        const links = isObj(r.json) ? r.json._links : undefined;
        for (const item of results(r.json)) {
          if (!isObj(item) || strId(item.parentId) !== parentId || item.title !== title) continue;
          const page = toPage(item, links, false);
          if (page) return { id: page.pageId, webUrl: page.webUrl };
        }
        cursor = cursorFromNext(r.json);
        if (!cursor) break;
      }
      return null;
    },
  };
}
