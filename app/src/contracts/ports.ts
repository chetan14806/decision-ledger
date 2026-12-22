// Ports: the only way services reach Confluence, Jira, storage, the queue and time (design e3).
// Implementations live in src/platform (real) and test/fakes (in memory).
import type {
  DecisionRecord,
  IssueRefRecord,
  IssueSnapshot,
  PageState,
  PageWithBody,
  RemoteLinkRef,
} from './types';

export interface ConfluencePort {
  listPages(q: {
    cursor?: string;
    limit: number;
    withBody: boolean;
  }): Promise<{ pages: PageWithBody[]; next?: string }>;
  getPage(pageId: string, withBody: boolean): Promise<PageWithBody | null>;
  /** GET /pages?id=..&status=current, no body. */
  liveVersions(pageIds: string[]): Promise<Map<string, number>>;
  /** asApp, for display of gated rows only. */
  spaceKeys(spaceIds: string[]): Promise<Map<string, string>>;
  /** asUser (H3). */
  visibleSpaces(spaceIds: string[]): Promise<{ id: string; key: string; name: string }[]>;
  /** asUser. */
  listSpacesForAdmin(): Promise<{ id: string; key: string; name: string }[]>;
  /** asUser. */
  createPage(input: {
    spaceId: string;
    parentId?: string;
    title: string;
    adf: object;
  }): Promise<{ id: string; webUrl: string }>;
  findChildPageByTitle(
    parentId: string,
    title: string,
  ): Promise<{ id: string; webUrl: string } | null>;
}

export interface JiraPort {
  /** Cached 10 min; 'not connected' only 1 min. */
  isConnected(): Promise<boolean>;
  getIssue(key: string, as: 'app' | 'user'): Promise<IssueSnapshot | null>;
  remoteLinks(key: string): Promise<RemoteLinkRef[]>;
  /** Cached 10 min; an empty list is never served from the cache. */
  projectKeys(): Promise<string[]>;
  listProjects(): Promise<{ key: string; name: string }[]>;
  issueTypes(
    projectKey: string,
  ): Promise<{ id: string; name: string; hierarchyLevel: number }[]>;
  findByLabel(projectKey: string, label: string): Promise<{ key: string; summary: string }[]>;
  createIssue(i: {
    projectKey: string;
    issueTypeId: string;
    summary: string;
    descriptionAdf: object;
    labels: string[];
    parentKey?: string;
  }): Promise<{ key: string }>;
  createRemoteLink(
    issueKey: string,
    l: { url: string; title: string; globalId: string },
  ): Promise<void>;
}

/** ONE implementation per surface. Fails closed: never throws, `verified:false` on doubt. */
export interface PermissionGate {
  readablePages(
    accountId: string,
    pageIds: string[],
  ): Promise<{ readable: Set<string>; verified: boolean }>;
  /** false on doubt. */
  canViewIssue(accountId: string, issueKey: string): Promise<boolean>;
}

export type Surface = 'jira-resolver' | 'confluence-resolver' | 'action';

export interface Store {
  decisions: {
    replaceForPage(pageId: string, next: DecisionRecord[]): Promise<void>;
    byPage(pageId: string): Promise<DecisionRecord[]>;
    byIds(ids: string[]): Promise<DecisionRecord[]>;
    list(q: {
      index: 'by-date' | 'by-space';
      partition?: string;
      cursor?: string;
      limit: number;
    }): Promise<{ items: DecisionRecord[]; cursor?: string }>;
  };
  refs: {
    replaceForPage(pageId: string, next: IssueRefRecord[]): Promise<void>;
    byIssue(issueKey: string): Promise<IssueRefRecord[]>;
  };
  pages: {
    get(id: string): Promise<PageState | undefined>;
    put(s: PageState): Promise<void>;
    delete(id: string): Promise<void>;
  };
  kv: {
    get<T>(key: string): Promise<T | undefined>;
    set<T>(key: string, v: T): Promise<void>;
  };
}

export type IndexJob =
  | {
      kind: 'page';
      pageId: string;
      reason: 'created' | 'updated' | 'reconcile' | 'linked-stale';
      eventVersion?: number;
    }
  | { kind: 'remove'; pageId: string }
  | { kind: 'scan'; runId: string; cursor?: string; batchNo: number };

export interface QueuePort {
  push(jobs: IndexJob[], delaySec?: number): Promise<void>;
}

export interface Clock {
  /** Epoch seconds. */
  now(): number;
  /** Epoch milliseconds. */
  nowMs(): number;
}
