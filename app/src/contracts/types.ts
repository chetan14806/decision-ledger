// Domain types shared by every layer (design e1). Change only through docs/integration-notes.md.

export type DecisionState = 'DECIDED' | 'UNDECIDED' | (string & {}); // attrs.state is a free string
export type DateSource = 'inline-date' | 'page'; // two tiers: a date in the decision, else the page date
export type ContainerKind =
  | 'doc'
  | 'table'
  | 'panel'
  | 'expand'
  | 'nestedExpand'
  | 'layoutColumn'
  | 'bodiedExtension'
  | 'bodiedSyncBlock'
  | 'listItem'
  | 'blockquote'
  | 'other';
export type ExtractWarning =
  | 'MAX_NODES'
  | 'MAX_DEPTH'
  | 'MAX_DECISIONS'
  | 'MALFORMED_NODE'
  | 'EMPTY_DECISION'
  | 'SYNC_BLOCK_REFERENCE';

export interface IssueRef {
  key: string;
  via: 'text' | 'smartLink' | 'jiraMacro' | 'url';
  scope: 'decision' | 'page';
}

export interface ExtractedDecision {
  localId: string;
  ordinal: number;
  state: DecisionState;
  text: string; // flattened, single line, <= 2,000 chars
  textHash: string;
  truncated: boolean;
  sectionPath: string[]; // <= 3 headings, each <= 80 chars
  containers: ContainerKind[];
  issueKeys: string[];
  mentionIds: string[];
  inlineDates: string[]; // 'YYYY-MM-DD'
}

export interface PageExtraction {
  decisions: ExtractedDecision[];
  pageIssueRefs: IssueRef[];
  warnings: ExtractWarning[];
}

export interface PageMeta {
  pageId: string;
  spaceId: string;
  title: string;
  status: string;
  subtype?: 'live';
  webUrl: string;
  siteHost: string; // from _links.base + webui
  authorId?: string; // page author (v2 authorId)
  versionNumber: number;
  versionCreatedAt: string;
  createdAt: string;
}

export interface PageWithBody extends PageMeta {
  adf: unknown | null;
  bodyBytes: number;
}

/** Entity `decision`, key `d:${pageId}:${localId}`. Optional strings are omitted, never ''. */
export interface DecisionRecord {
  id: string; // `${pageId}:${localId}`
  pageId: string;
  spaceId: string;
  spaceKey?: string;
  localId: string;
  ordinal: number;
  state: DecisionState;
  text: string;
  textHash: string;
  sectionPath?: string; // ' > ' joined
  pageTitle: string;
  pageUrl: string;
  pageAuthorId?: string;
  issueKeys?: string; // CSV, decision-scope, syntactically valid, UNVALIDATED
  pageKeys?: string; // CSV, page-scope keys (outside this decision), unvalidated
  decidedAt: number; // epoch seconds
  dateSource: DateSource;
  updatedAt: number;
  pageVersion: number;
  indexedAt: number;
}

/** Entity `issueref`, key `r:${issueKey}:${pageId}`. */
export interface IssueRefRecord {
  issueKey: string;
  pageId: string;
  spaceId: string;
  decisionIds?: string;
  pageScope: 0 | 1;
  seenAt: number;
}

/** KVS `p:${pageId}`, only pages with >= 1 decision or ref. */
export interface PageState {
  pageId: string;
  spaceId: string;
  version: number;
  decisionIds: string[];
  issueKeys: string[];
  indexedAt: number;
  skipped?: 'TOO_LARGE' | 'PARSE_ERROR';
  warnings?: ExtractWarning[];
  /** Extractor version that produced this state; older states are re-read on the next scan. */
  ext?: number;
}

export interface IssueSnapshot {
  key: string;
  id: string;
  projectKey: string;
  summary: string;
  descriptionText: string; // <= 1,500 chars
  labels: string[];
  components: string[];
  created: number;
  parentKey?: string;
}

export interface RemoteLinkRef {
  url: string;
  pageId?: string;
  isConfluence: boolean;
  /**
   * True for the link Jira adds on its own when a Confluence page mentions the issue (relationship "mentioned in").
   * It is evidence the page names the issue, not a deliberate link, so it never makes a page Linked.
   */
  mention?: boolean;
}

export type Tier = 'linked' | 'related' | 'suggested';
export type ReasonCode =
  | 'DECISION_NAMES_ISSUE'
  | 'ISSUE_LINKS_PAGE'
  | 'PAGE_MENTIONS_ISSUE'
  | 'VIA_PARENT';
export interface Reason {
  code: ReasonCode;
  issueKey: string;
  inner?: Exclude<ReasonCode, 'VIA_PARENT'>;
}

/** Already gated for the viewer. */
export interface DecisionView {
  id: string;
  text: string;
  state: DecisionState;
  pageId: string;
  pageTitle: string;
  pageUrl: string;
  spaceKey?: string;
  sectionPath?: string;
  decidedAt: number;
  dateSource: DateSource;
  pageAuthorId?: string;
}

export interface DecisionMatch {
  decision: DecisionView;
  tier: Tier;
  reasons: Reason[];
  score?: number; // suggested only
  sharedTerms?: string[]; // suggested only
  newerThanIssue: boolean | 'maybe';
  explanation: string; // deterministic template
}

export type NoticeCode =
  | 'INDEXING_IN_PROGRESS'
  | 'UPDATING_LINKED_PAGES'
  | 'PARTIAL_TIMEOUT'
  | 'JIRA_NOT_CONNECTED'
  | 'PERMISSION_UNVERIFIED'
  | 'RATE_LIMITED'
  | 'CAPPED';
export interface Notice {
  code: NoticeCode;
  message: string;
}

export interface SampleState {
  status: 'none' | 'running' | 'done' | 'partial' | 'error';
  spaceId?: string;
  parentPageId?: string;
  issues: Partial<Record<'epic' | 'a' | 'b' | 'c', string>>;
  pages: Partial<Record<'arch' | 'notes' | 'security', string>>;
  remoteLinkDone: boolean;
  links: { label: string; url: string }[];
  message?: string;
  fieldErrors?: string[];
  updatedAt?: number;
}

/** Admin page ONLY: counts and errors never reach other surfaces. */
export interface AdminStatus {
  scan: {
    state: 'idle' | 'running' | 'done' | 'error';
    runId?: string;
    pagesSeen: number;
    decisions: number;
    heartbeatAt?: number;
    finishedAt?: number;
    lastError?: string;
    capped: boolean;
  };
  lastEventAt?: number;
  lastReconcileAt?: number;
  jiraConnected: boolean | 'unknown';
  sample: SampleState;
}
