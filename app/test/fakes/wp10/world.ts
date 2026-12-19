// WP10 eval world: turns one scenario JSON into fakes + the real indexer, and runs queries on it.
// Scenarios use readable page aliases ("arch"); the world gives each page a numeric id (as Confluence does)
// so that remote-link URLs go through the real `toRemoteLink` parser, and maps ids back to aliases for results.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LIMITS } from '../../../src/config/limits';
import { extractPage } from '../../../src/core/adf';
import type { IssueDecisionsResult, QueryService } from '../../../src/contracts/services';
import type { DecisionMatch, Notice, PageWithBody, RemoteLinkRef } from '../../../src/contracts/types';
import { toRemoteLink } from '../../../src/platform/jira';
import { createIndexingServices } from '../../../src/services/reconcile';
import type { QueryDeps } from '../../../src/services/query';
import { FakeClock, FakeConfluence, FakeJira, FakePermissionGate, FakeQueue, FakeStore, makeIssue, makePage } from '../core';

// ---------------------------------------------------------------- scenario file format

export interface ScenarioPage {
  id: string;
  spaceId: string;
  title: string;
  versionCreatedAt?: string;
  adf?: unknown;
  /** Builds a big page: N decisions `d-001`.. with the template ({n} is the number) plus filler paragraphs. */
  generate?: { decisions: number; textTemplate: string; padBytes?: number };
  /** The body is over `maxBodyBytes`: the adapter returns `adf: null` with a large `bodyBytes`. */
  tooLarge?: boolean;
}

export interface ScenarioIssue {
  key: string;
  summary: string;
  description?: string;
  labels?: string[];
  components?: string[];
  created: string; // ISO date or datetime
  parent?: string;
}

export interface Expect {
  linked?: string[];
  related?: string[];
  /** Issue queries: the decisions a developer would want as Suggested (labelled queries only). */
  suggested?: string[];
  /** Find queries: the relevant decisions for the topic (labelled queries only). */
  found?: string[];
  /** Decision ids ("page:localId") or page aliases that must not appear in any tier. */
  mustNotContain?: string[];
  /** Ids that may appear in a tier without failing (behaviour the design leaves open). */
  allow?: string[];
  ordered?: boolean;
  reasons?: Record<string, string[]>;
  newerThanIssue?: Record<string, boolean | 'maybe'>;
  textContains?: Record<string, string>;
  noticeCodes?: string[];
  noticesInclude?: string[];
  maxLinked?: number;
  maxRelated?: number;
  maxResults?: number;
  queuedRemove?: string[];
}

export interface ScenarioQuery {
  id: string;
  kind: 'issue' | 'find';
  viewer: string;
  issue?: string;
  topic?: string;
  spaceKey?: string;
  limit?: number;
  surface?: 'jira-resolver' | 'action';
  gateDown?: boolean;
  expect: Expect;
  mustNotLeak?: { spaceNames?: string[]; counts?: number[] };
  /** A defect found by this query in code outside WP10. The query must still fail; the report lists it. Remove the flag once fixed. */
  knownGap?: string;
}

export interface Scenario {
  id: string;
  category: 'normal' | 'edge' | 'adversarial';
  title: string;
  description: string;
  spaces: { id: string; key: string; name: string }[];
  pages: ScenarioPage[];
  issues: ScenarioIssue[];
  remoteLinks?: Record<string, { url: string; application?: string; relationship?: string }[]>;
  viewers: Record<string, { readablePages: string[] | '*'; viewableIssues?: string[] | '*' }>;
  deletedPages?: string[];
  queries: ScenarioQuery[];
}

export function loadScenarios(dir: string): Scenario[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as Scenario);
}

// ---------------------------------------------------------------- building the world

const SITE_HOST = 'example.atlassian.net';

function generateAdf(g: NonNullable<ScenarioPage['generate']>): unknown {
  const content: unknown[] = [];
  const filler = 'Background discussion that is not a decision and carries no issue key. '.repeat(14); // ~1 KB
  const perList = 10;
  const lists = Math.ceil(g.decisions / perList);
  const padPerList = g.padBytes ? Math.floor(g.padBytes / filler.length / lists) : 0;
  for (let l = 0; l < lists; l++) {
    const items: unknown[] = [];
    for (let i = l * perList + 1; i <= Math.min(g.decisions, (l + 1) * perList); i++) {
      items.push({
        type: 'decisionItem',
        attrs: { localId: `d-${String(i).padStart(3, '0')}`, state: 'DECIDED' },
        content: [{ type: 'text', text: g.textTemplate.replace(/\{n\}/g, String(i)) }],
      });
    }
    content.push({ type: 'decisionList', attrs: { localId: `l-${l}` }, content: items });
    for (let k = 0; k < padPerList; k++) content.push({ type: 'paragraph', content: [{ type: 'text', text: filler }] });
  }
  return { type: 'doc', version: 1, content };
}

export interface World {
  scenario: Scenario;
  clock: FakeClock;
  confluence: FakeConfluence;
  jira: FakeJira;
  gate: FakePermissionGate;
  store: FakeStore;
  queue: FakeQueue;
  corpus: ReturnType<typeof createIndexingServices>['corpus'];
  /** alias -> numeric page id, and back. */
  pageId: Map<string, string>;
  alias: Map<string, string>;
  /** Pages the viewer may read, as aliases. */
  readable(viewer: string): Set<string>;
  /** Indexed decision texts per page alias (leak probes look for them in results). */
  texts: Map<string, string[]>;
  /** Indexed decision local ids per page alias (to catch typos in scenario expectations). */
  localIds: Map<string, string[]>;
  deleted: Set<string>;
}

const toEpoch = (iso: string): number => Math.floor(Date.parse(iso.length === 10 ? `${iso}T00:00:00Z` : iso) / 1000);

export async function buildWorld(s: Scenario): Promise<World> {
  const clock = new FakeClock();
  const confluence = new FakeConfluence();
  const jira = new FakeJira();
  const gate = new FakePermissionGate();
  const store = new FakeStore();
  const queue = new FakeQueue();
  const extract = (adf: unknown, meta: Parameters<typeof extractPage>[1]) => extractPage(adf, meta, LIMITS);
  const { indexer, corpus } = createIndexingServices({ store, confluence, queue, clock, extract });

  const pageId = new Map<string, string>();
  const alias = new Map<string, string>();
  s.pages.forEach((p, i) => {
    const id = String(5000 + i);
    pageId.set(p.id, id);
    alias.set(id, p.id);
  });
  for (const sp of s.spaces) confluence.addSpace(sp);
  const spaceKey = (id: string) => s.spaces.find((x) => x.id === id)?.key ?? 'ENG';

  const pages: PageWithBody[] = s.pages.map((p) => {
    const id = pageId.get(p.id) as string;
    const adf = p.tooLarge ? null : p.generate ? generateAdf(p.generate) : p.adf;
    const over: Partial<PageWithBody> & { pageId: string } = {
      pageId: id,
      spaceId: p.spaceId,
      title: p.title,
      webUrl: `https://${SITE_HOST}/wiki/spaces/${spaceKey(p.spaceId)}/pages/${id}`,
      siteHost: SITE_HOST,
      adf,
      ...(p.versionCreatedAt ? { versionCreatedAt: p.versionCreatedAt, createdAt: p.versionCreatedAt } : {}),
    };
    const page = makePage(over);
    if (p.tooLarge) page.bodyBytes = 9_000_000;
    return page;
  });
  for (const p of pages) confluence.addPage(p);

  for (const i of s.issues) {
    jira.addIssue(
      makeIssue({
        key: i.key,
        summary: i.summary,
        descriptionText: i.description ?? '',
        labels: i.labels ?? [],
        components: i.components ?? [],
        created: toEpoch(i.created),
        ...(i.parent ? { parentKey: i.parent } : {}),
      }),
    );
  }
  for (const [key, links] of Object.entries(s.remoteLinks ?? {})) {
    const refs: RemoteLinkRef[] = [];
    for (const l of links) {
      const url = l.url.replace(/\{page:([^}]+)\}/g, (_m, a: string) => pageId.get(a) ?? '0');
      const ref = toRemoteLink({
        object: { url },
        ...(l.application ? { application: { type: l.application } } : {}),
        ...(l.relationship ? { relationship: l.relationship } : {}),
      });
      if (ref) refs.push(ref);
    }
    jira.links.set(key, refs);
  }

  const allAliases = s.pages.map((p) => p.id);
  const allIssues = s.issues.map((i) => i.key);
  for (const [name, v] of Object.entries(s.viewers)) {
    const ids = (v.readablePages === '*' ? allAliases : v.readablePages).map((a) => pageId.get(a) as string);
    gate.setReadable(name, ids);
    gate.setViewableIssues(name, v.viewableIssues === '*' || v.viewableIssues === undefined ? allIssues : v.viewableIssues);
  }

  // Index through the real extractor and indexer, as a backfill scan would.
  for (const p of pages) await indexer.indexPage(p, 'scan');
  // Then delete pages in Confluence only: the index still holds their decisions until a remove job runs.
  for (const a of s.deletedPages ?? []) confluence.removePage(pageId.get(a) as string);

  const texts = new Map<string, string[]>();
  const localIds = new Map<string, string[]>();
  for (const p of s.pages) {
    const recs = await store.decisions.byPage(pageId.get(p.id) as string);
    texts.set(p.id, recs.map((d) => d.text));
    localIds.set(p.id, recs.map((d) => d.localId));
  }

  return {
    scenario: s,
    texts,
    localIds,
    clock, confluence, jira, gate, store, queue, corpus, pageId, alias,
    readable: (viewer) => {
      const v = s.viewers[viewer];
      if (!v) return new Set();
      return new Set(v.readablePages === '*' ? allAliases : v.readablePages);
    },
    deleted: new Set(s.deletedPages ?? []),
  };
}

// ---------------------------------------------------------------- running a query

export interface Outcome {
  error?: string;
  linked: string[];
  related: string[];
  suggested: string[];
  /** Find queries: all results (they are all "suggested" tier by construction). */
  found: string[];
  matches: DecisionMatch[];
  notices: Notice[];
  /** The full result as the UI or agent would receive it, for leak scans. */
  serialized: string;
}

export type CreateQueryService = (deps: QueryDeps) => QueryService;

export function makeService(w: World, create: CreateQueryService): QueryService {
  return create({
    confluence: w.confluence, jira: w.jira, store: w.store, gate: w.gate, queue: w.queue, clock: w.clock, corpus: w.corpus,
  });
}

export const aliasOf = (w: World, id: string): string => {
  const i = id.indexOf(':');
  return `${w.alias.get(id.slice(0, i)) ?? id.slice(0, i)}${id.slice(i)}`;
};

export async function runQuery(w: World, svc: QueryService, q: ScenarioQuery): Promise<Outcome> {
  const ctx = { accountId: q.viewer, surface: q.surface ?? ('jira-resolver' as const), deadlineAt: w.clock.nowMs() + LIMITS.resolverDeadlineMs };
  w.gate.down = q.gateDown === true;
  try {
    if (q.kind === 'find') {
      const r = await svc.findDecisions(ctx, { topic: q.topic ?? '', ...(q.spaceKey ? { spaceKey: q.spaceKey } : {}), limit: q.limit ?? 5 });
      const found = r.decisions.map((m) => aliasOf(w, m.decision.id));
      return { linked: [], related: [], suggested: [], found, matches: r.decisions, notices: r.notices, serialized: JSON.stringify(r) };
    }
    const r: IssueDecisionsResult = await svc.decisionsForIssue(ctx, q.issue ?? '');
    const ids = (ms: DecisionMatch[]) => ms.map((m) => aliasOf(w, m.decision.id));
    return {
      linked: ids(r.linked), related: ids(r.related), suggested: ids(r.suggested), found: [],
      matches: [...r.linked, ...r.related, ...r.suggested], notices: r.notices, serialized: JSON.stringify(r),
    };
  } catch (e) {
    return { error: e instanceof Error ? `${e.name}: ${e.message}` : String(e), linked: [], related: [], suggested: [], found: [], matches: [], notices: [], serialized: '' };
  } finally {
    w.gate.down = false;
  }
}
