// Fake ConfluencePort over an in-memory page map. Bodies are plain ADF objects.
import type { ConfluencePort } from '../../../src/contracts/ports';
import type { PageWithBody } from '../../../src/contracts/types';

export interface FakeSpace {
  id: string;
  key: string;
  name: string;
}

export function makePage(over: Partial<PageWithBody> & { pageId: string }): PageWithBody {
  const adf = over.adf === undefined ? { type: 'doc', version: 1, content: [] } : over.adf;
  return {
    spaceId: '100',
    title: `Page ${over.pageId}`,
    status: 'current',
    webUrl: `https://example.atlassian.net/wiki/spaces/ENG/pages/${over.pageId}`,
    siteHost: 'example.atlassian.net',
    versionNumber: 1,
    versionCreatedAt: '2026-12-01T10:00:00.000Z',
    createdAt: '2026-12-01T10:00:00.000Z',
    bodyBytes: adf === null ? 0 : JSON.stringify(adf).length,
    ...over,
    adf,
  };
}

export class FakeConfluence implements ConfluencePort {
  readonly pages = new Map<string, PageWithBody>();
  readonly spaces: FakeSpace[] = [];
  /** Space ids the "current user" can see (asUser calls). null = all spaces. */
  visibleSpaceIds: Set<string> | null = null;
  readonly created: { spaceId: string; parentId?: string; title: string; adf: object; id: string }[] = [];
  readonly calls: string[] = [];
  /** When set, the next call to any method rejects with this error. */
  failNext: Error | null = null;
  private readonly parents = new Map<string, string>();
  private nextId = 9000;

  addSpace(s: FakeSpace): this {
    this.spaces.push(s);
    return this;
  }

  addPage(p: PageWithBody): this {
    this.pages.set(p.pageId, p);
    return this;
  }

  removePage(pageId: string): void {
    this.pages.delete(pageId);
  }

  private enter(name: string): void {
    this.calls.push(name);
    if (this.failNext) {
      const e = this.failNext;
      this.failNext = null;
      throw e;
    }
  }

  private visible(): FakeSpace[] {
    return this.spaces.filter((s) => this.visibleSpaceIds === null || this.visibleSpaceIds.has(s.id));
  }

  async listPages(q: { cursor?: string; limit: number; withBody: boolean }) {
    this.enter('listPages');
    const all = [...this.pages.values()]
      .filter((p) => p.status === 'current')
      .sort((a, b) => a.pageId.localeCompare(b.pageId, 'en', { numeric: true }));
    const start = q.cursor ? Number(q.cursor) : 0;
    const slice = all.slice(start, start + q.limit);
    const pages = slice.map((p) => (q.withBody ? p : { ...p, adf: null, bodyBytes: 0 }));
    const end = start + slice.length;
    return end < all.length ? { pages, next: String(end) } : { pages };
  }

  async getPage(pageId: string, withBody: boolean) {
    this.enter('getPage');
    const p = this.pages.get(pageId);
    if (!p || p.status !== 'current') return null;
    return withBody ? p : { ...p, adf: null, bodyBytes: 0 };
  }

  async liveVersions(pageIds: string[]) {
    this.enter('liveVersions');
    const out = new Map<string, number>();
    for (const id of pageIds) {
      const p = this.pages.get(id);
      if (p && p.status === 'current') out.set(id, p.versionNumber);
    }
    return out;
  }

  async spaceKeys(spaceIds: string[]) {
    this.enter('spaceKeys');
    const out = new Map<string, string>();
    for (const s of this.spaces) if (spaceIds.includes(s.id)) out.set(s.id, s.key);
    return out;
  }

  async visibleSpaces(spaceIds: string[]) {
    this.enter('visibleSpaces');
    return this.visible()
      .filter((s) => spaceIds.includes(s.id))
      .map((s) => ({ ...s }));
  }

  async listSpacesForAdmin() {
    this.enter('listSpacesForAdmin');
    return this.visible().map((s) => ({ ...s }));
  }

  async createPage(input: { spaceId: string; parentId?: string; title: string; adf: object }) {
    this.enter('createPage');
    const id = String(this.nextId++);
    this.created.push({ ...input, id });
    const page = makePage({ pageId: id, spaceId: input.spaceId, title: input.title, adf: input.adf });
    this.pages.set(id, page);
    if (input.parentId) this.parents.set(id, input.parentId);
    return { id, webUrl: page.webUrl };
  }

  async findChildPageByTitle(parentId: string, title: string) {
    this.enter('findChildPageByTitle');
    for (const [id, parent] of this.parents) {
      const p = this.pages.get(id);
      if (parent === parentId && p && p.title === title) return { id, webUrl: p.webUrl };
    }
    return null;
  }
}
