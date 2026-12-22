// JiraPort over the Jira Cloud REST API v3 (design e3, d3, f8, f10).
// Jira is an optional app: "connected" is probed once and cached, so a site without Jira stays cheap.
import { route } from '@forge/api';
import { AppError } from '../contracts/errors';
import type { Clock, JiraPort, Store } from '../contracts/ports';
import type { IssueSnapshot, RemoteLinkRef } from '../contracts/types';
import { ISSUE_KEY_RE } from '../lib/validate';
import { adfToText } from './adfText';
import type { ApiCaller } from './http';

const CONNECTED_KEY = 'jira:connected';
const PROJECT_KEYS_KEY = 'jira:projectKeys';
const CONNECTED_TTL_SEC = 10 * 60;
const NOT_CONNECTED_TTL_SEC = 60; // short: an admin who has just connected Jira is waiting for it
// Short, because a judge or admin may create a project minutes after install (22 Dec: a 24 h cache of an empty
// list made the register report every decision as "without linked work").
const PROJECT_KEYS_TTL_SEC = 10 * 60;
const PROJECT_PAGE_SIZE = 100;
const MAX_PROJECT_ROUNDS = 10; // 1,000 projects
const MAX_ISSUE_TYPE_ROUNDS = 3;
const MAX_REMOTE_LINKS = 100;
const FIND_BY_LABEL_LIMIT = 50;
const PROJECT_KEY_RE = /^[A-Z][A-Z0-9_]{1,9}$/;
const LABEL_RE = /^[A-Za-z0-9_.:-]{1,100}$/;
const FIELD_NAME_RE = /^[A-Za-z0-9_.-]{1,60}$/;
const ISSUE_FIELDS = 'summary,description,labels,components,created,parent,project';

type Json = Record<string, unknown>;
interface Cached<T> {
  at: number; // epoch seconds
  v: T;
}

function isObj(v: unknown): v is Json {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

/** Jira rejected the issue fields. `fields` holds field names only, never values (admin page, H6). */
export class JiraFieldError extends AppError {
  readonly fields: string[];
  constructor(fields: string[]) {
    super('BAD_INPUT', `Jira rejected these fields: ${fields.join(', ') || 'unknown'}`, false);
    this.name = 'JiraFieldError';
    this.fields = fields;
  }
}

export interface JiraAdapter extends JiraPort {
  /** Re-reads the project keys now (the daily reconcile calls this; projectKeys() alone may serve the cache). */
  refreshProjectKeys(): Promise<string[]>;
}

export interface JiraDeps {
  http: ApiCaller;
  kv: Store['kv'];
  clock: Clock;
}

/** Confluence page id and flag for one Jira remote link; null when the link has no URL. */
export function toRemoteLink(item: unknown): RemoteLinkRef | null {
  if (!isObj(item) || !isObj(item.object)) return null;
  const url = str(item.object.url);
  if (!url) return null;
  const appType = isObj(item.application) ? str(item.application.type) : undefined;
  let isConfluence = appType?.includes('confluence') ?? false;
  let pageId: string | undefined;
  try {
    const u = new URL(url);
    if (u.pathname.startsWith('/wiki/') || u.pathname === '/wiki') isConfluence = true;
    if (isConfluence) {
      const m = /\/pages\/(\d{1,20})(?:\/|$)/.exec(u.pathname);
      const q = u.searchParams.get('pageId');
      pageId = m?.[1] ?? (q && /^\d{1,20}$/.test(q) ? q : undefined);
    }
  } catch {
    // Not an absolute URL: keep it as an ordinary link.
  }
  // Jira adds a "mentioned in" link by itself when a Confluence page mentions the issue; people's own links use
  // other relationships (for example "Wiki Page"). Only Confluence pages can be mentions.
  const relationship = typeof item.relationship === 'string' ? item.relationship.trim().toLowerCase() : '';
  const mention = isConfluence && relationship === 'mentioned in';
  const ref: RemoteLinkRef = pageId ? { url, pageId, isConfluence } : { url, isConfluence };
  if (mention) ref.mention = true;
  return ref;
}

function toSnapshot(json: unknown): IssueSnapshot | null {
  if (!isObj(json)) return null;
  const key = str(json.key);
  const id = str(json.id);
  const f = isObj(json.fields) ? json.fields : null;
  if (!key || !id || !f) return null;
  const created = typeof f.created === 'string' ? Date.parse(f.created) : NaN;
  const snap: IssueSnapshot = {
    key,
    id,
    projectKey: (isObj(f.project) ? str(f.project.key) : undefined) ?? key.split('-')[0] ?? '',
    summary: str(f.summary) ?? '',
    descriptionText: adfToText(f.description),
    labels: Array.isArray(f.labels) ? f.labels.filter((l): l is string => typeof l === 'string') : [],
    components: Array.isArray(f.components)
      ? f.components.flatMap((c) => (isObj(c) && str(c.name) ? [c.name as string] : []))
      : [],
    created: Number.isNaN(created) ? 0 : Math.floor(created / 1000),
  };
  const parentKey = isObj(f.parent) ? str(f.parent.key) : undefined;
  if (parentKey) snap.parentKey = parentKey;
  return snap;
}

export function createJiraPort(deps: JiraDeps): JiraAdapter {
  const { http, kv, clock } = deps;

  async function readCache<T>(key: string): Promise<Cached<T> | undefined> {
    try {
      const c = await kv.get<Cached<T>>(key);
      return c && typeof c.at === 'number' ? c : undefined;
    } catch {
      return undefined; // a cache that cannot be read is a cache miss
    }
  }
  async function writeCache<T>(key: string, v: T): Promise<void> {
    try {
      await kv.set<Cached<T>>(key, { at: clock.now(), v });
    } catch {
      // best effort: the next call just probes again
    }
  }
  const fresh = (c: Cached<unknown> | undefined, ttlSec: number): boolean =>
    c !== undefined && clock.now() - c.at < ttlSec && clock.now() >= c.at;

  async function fetchProjects(): Promise<{ key: string; name: string }[]> {
    const out: { key: string; name: string }[] = [];
    for (let round = 0, startAt = 0; round < MAX_PROJECT_ROUNDS; round++) {
      const qs = new URLSearchParams({ startAt: String(startAt), maxResults: String(PROJECT_PAGE_SIZE) });
      const r = await http({
        as: 'app',
        product: 'jira',
        route: route`/rest/api/3/project/search?${qs}`,
        label: 'jira.projects',
      });
      const values = isObj(r.json) && Array.isArray(r.json.values) ? r.json.values : [];
      for (const v of values) {
        if (isObj(v) && str(v.key)) out.push({ key: v.key as string, name: str(v.name) ?? (v.key as string) });
      }
      if (values.length === 0 || (isObj(r.json) && r.json.isLast === true)) break;
      startAt += values.length;
    }
    return out;
  }

  async function isConnected(): Promise<boolean> {
    const cached = await readCache<boolean>(CONNECTED_KEY);
    if (cached && fresh(cached, cached.v ? CONNECTED_TTL_SEC : NOT_CONNECTED_TTL_SEC)) return cached.v;
    try {
      const qs = new URLSearchParams({ maxResults: '1' });
      const r = await http({
        as: 'app',
        product: 'jira',
        route: route`/rest/api/3/project/search?${qs}`,
        label: 'jira.probe',
        accept: [401, 403, 404],
      });
      const connected = r.status >= 200 && r.status < 300;
      await writeCache(CONNECTED_KEY, connected);
      return connected;
    } catch (e) {
      // Timeout, 429 or 5xx say nothing about whether Jira is connected: keep the last answer, cache nothing new.
      if (cached) return cached.v;
      // No earlier answer: the honest result is "unknown". Callers see a failure (never `false`), so a slow probe
      // is not reported as "Jira is not connected". Only 401/403/404 above are a definite "no".
      if (e instanceof AppError) throw e;
      throw new AppError('UPSTREAM_ERROR', 'jira.probe failed', true);
    }
  }

  async function refreshProjectKeys(): Promise<string[]> {
    if (!(await isConnected())) return [];
    const keys = (await fetchProjects()).map((p) => p.key);
    await writeCache(PROJECT_KEYS_KEY, keys);
    return keys;
  }

  return {
    isConnected,
    refreshProjectKeys,

    async projectKeys() {
      if (!(await isConnected())) return [];
      const cached = await readCache<string[]>(PROJECT_KEYS_KEY);
      // An empty list is never trusted from the cache: a new Jira site gets its first project after install.
      const usable = cached && Array.isArray(cached.v) && cached.v.length > 0 ? cached : undefined;
      if (usable && fresh(usable, PROJECT_KEYS_TTL_SEC)) return usable.v;
      try {
        return await refreshProjectKeys();
      } catch (e) {
        if (usable) return usable.v; // stale keys beat none
        throw e;
      }
    },

    async listProjects() {
      const projects = await fetchProjects();
      await writeCache(PROJECT_KEYS_KEY, projects.map((p) => p.key)); // a live read: the register can use it too
      return projects;
    },

    async getIssue(key, as) {
      if (!ISSUE_KEY_RE.test(key)) return null;
      const qs = new URLSearchParams({ fields: ISSUE_FIELDS });
      const r = await http({
        as,
        product: 'jira',
        route: route`/rest/api/3/issue/${key}?${qs}`,
        label: as === 'app' ? 'jira.getIssueApp' : 'jira.getIssueUser',
        accept: [403, 404],
      });
      if (r.status !== 200) return null; // missing, or not visible to this identity
      return toSnapshot(r.json);
    },

    async remoteLinks(key) {
      if (!ISSUE_KEY_RE.test(key)) return [];
      const r = await http({
        as: 'app',
        product: 'jira',
        route: route`/rest/api/3/issue/${key}/remotelink`,
        label: 'jira.remoteLinks',
        accept: [403, 404],
      });
      if (r.status !== 200 || !Array.isArray(r.json)) return [];
      const out: RemoteLinkRef[] = [];
      for (const item of r.json.slice(0, MAX_REMOTE_LINKS)) {
        const link = toRemoteLink(item);
        if (link) out.push(link);
      }
      return out;
    },

    async issueTypes(projectKey) {
      if (!PROJECT_KEY_RE.test(projectKey)) throw new AppError('BAD_INPUT', 'project key is not valid');
      const out: { id: string; name: string; hierarchyLevel: number }[] = [];
      for (let round = 0, startAt = 0; round < MAX_ISSUE_TYPE_ROUNDS; round++) {
        const qs = new URLSearchParams({ startAt: String(startAt), maxResults: '100' });
        const r = await http({
          as: 'app',
          product: 'jira',
          route: route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes?${qs}`,
          label: 'jira.issueTypes',
        });
        // The endpoint has returned both `issueTypes` and `values` over time; accept either.
        const j = isObj(r.json) ? r.json : {};
        const rows = Array.isArray(j.issueTypes) ? j.issueTypes : Array.isArray(j.values) ? j.values : [];
        for (const t of rows) {
          if (!isObj(t)) continue;
          const id = str(t.id);
          const name = str(t.name);
          if (!id || !name) continue;
          const level = typeof t.hierarchyLevel === 'number' ? t.hierarchyLevel : t.subtask === true ? -1 : 0;
          out.push({ id, name, hierarchyLevel: level });
        }
        const total = typeof j.total === 'number' ? j.total : 0;
        startAt += rows.length;
        if (rows.length === 0 || startAt >= total) break;
      }
      return out;
    },

    async findByLabel(projectKey, label) {
      if (!PROJECT_KEY_RE.test(projectKey) || !LABEL_RE.test(label)) {
        throw new AppError('BAD_INPUT', 'project key or label is not valid');
      }
      // Both values are validated above, so quoting them cannot be broken out of.
      const qs = new URLSearchParams({
        jql: `project = "${projectKey}" AND labels = "${label}" ORDER BY created ASC`,
        fields: 'summary',
        maxResults: String(FIND_BY_LABEL_LIMIT),
      });
      const r = await http({
        as: 'app',
        product: 'jira',
        route: route`/rest/api/3/search/jql?${qs}`,
        label: 'jira.findByLabel',
      });
      const issues = isObj(r.json) && Array.isArray(r.json.issues) ? r.json.issues : [];
      const out: { key: string; summary: string }[] = [];
      for (const i of issues) {
        if (!isObj(i) || !str(i.key)) continue;
        const summary = isObj(i.fields) ? str(i.fields.summary) : undefined;
        out.push({ key: i.key as string, summary: summary ?? '' });
      }
      return out;
    },

    async createIssue(i) {
      const fields: Json = {
        project: { key: i.projectKey },
        issuetype: { id: i.issueTypeId },
        summary: i.summary,
        description: i.descriptionAdf,
        labels: i.labels,
      };
      if (i.parentKey) fields.parent = { key: i.parentKey };
      const r = await http({
        as: 'app',
        product: 'jira',
        method: 'POST',
        route: route`/rest/api/3/issue`,
        body: { fields },
        label: 'jira.createIssue',
        accept: [400],
      });
      if (r.status === 400) {
        // Jira answers { errors: { fieldName: message } }; only the names are passed on.
        const errors = isObj(r.json) && isObj(r.json.errors) ? Object.keys(r.json.errors) : [];
        throw new JiraFieldError(errors.filter((n) => FIELD_NAME_RE.test(n)).slice(0, 10));
      }
      const key = isObj(r.json) ? str(r.json.key) : undefined;
      if (!key) throw new AppError('UPSTREAM_ERROR', 'jira.createIssue returned no key', false);
      return { key };
    },

    async createRemoteLink(issueKey, l) {
      if (!ISSUE_KEY_RE.test(issueKey)) throw new AppError('BAD_INPUT', 'issue key is not valid');
      await http({
        as: 'app',
        product: 'jira',
        method: 'POST',
        route: route`/rest/api/3/issue/${issueKey}/remotelink`,
        body: { globalId: l.globalId, relationship: 'Wiki Page', object: { url: l.url, title: l.title } },
        label: 'jira.createRemoteLink',
      });
    },
  };
}
