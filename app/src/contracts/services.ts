// Service interfaces (design e4). `ViewerCtx.accountId` comes from the platform context only.
import type { IndexJob, Surface } from './ports';
import type {
  AdminStatus,
  DecisionMatch,
  DecisionView,
  Notice,
  PageWithBody,
} from './types';

export interface ViewerCtx {
  accountId: string; // from platform context only, never from a payload or LLM input
  surface: Surface;
  deadlineAt: number; // epoch ms
}

export interface IndexerService {
  indexPage(
    p: PageWithBody,
    mode: 'event' | 'scan' | 'sample',
  ): Promise<{ decisions: number; changed: boolean }>;
  /** Re-checks getPage before deleting. */
  removePage(pageId: string): Promise<void>;
}

export interface ScanService {
  start(
    trigger: 'install' | 'manual' | 'resume' | 'upgrade',
  ): Promise<{ started: boolean; reason?: 'ALREADY_RUNNING' }>;
  runJob(job: Extract<IndexJob, { kind: 'scan' }>, budgetMs: number): Promise<void>;
  status(): Promise<AdminStatus['scan']>;
}

/** Stemmed terms. */
export interface CorpusEntry {
  id: string;
  pageId: string;
  /** Lets a space-filtered topic search score only that space (judge round 2). Optional for older fakes. */
  spaceId?: string;
  decidedAt: number;
  text: string[];
  context: string[];
}

/** Cached by `index:version`. */
export interface CorpusProvider {
  get(): Promise<{ version: string; entries: CorpusEntry[]; capped: boolean }>;
}

export interface IssueDecisionsResult {
  issueKey: string;
  linked: DecisionMatch[];
  related: DecisionMatch[];
  suggested: DecisionMatch[];
  notices: Notice[];
}

export interface ConflictCandidates {
  issue: { key: string; summary: string; descriptionExcerpt: string } | null;
  candidates: DecisionMatch[];
  notices: Notice[];
}

export interface QueryService {
  decisionsForIssue(ctx: ViewerCtx, issueKey: string): Promise<IssueDecisionsResult>;
  findDecisions(
    ctx: ViewerCtx,
    q: { topic: string; spaceKey?: string; limit: number },
  ): Promise<{ decisions: DecisionMatch[]; notices: Notice[] }>;
  conflictCandidates(ctx: ViewerCtx, issueKey: string): Promise<ConflictCandidates>;
}

export interface RegisterQuery {
  tab: 'all' | 'gaps';
  spaceId?: string;
  text?: string;
  cursor?: string;
  pageSize: number;
}

/** `linkedKeys` are validated against project keys AT READ TIME (H4). */
export interface RegisterRow extends DecisionView {
  linkedKeys: string[];
}

/** `spaces` = visibleSpaces (H3). */
export interface RegisterPage {
  rows: RegisterRow[];
  cursor?: string;
  notices: Notice[];
  spaces: { id: string; key: string; name: string }[];
}

export interface RegisterService {
  list(ctx: ViewerCtx, q: RegisterQuery): Promise<RegisterPage>;
}
