// Rovo action I/O (design e6). Inputs never authorise: the caller is context.principal.accountId.
import type { Tier } from './types';

export interface ActionDecision {
  id: string;
  quote: string;
  state: string;
  page: { title: string; url: string }; // url host == site host (L2)
  space?: string;
  section?: string;
  recorded: string;
  dateIsApproximate: boolean;
  match?: { tier: Tier; why: string };
}

export interface ActionResult {
  status: 'ok' | 'none' | 'error';
  message: string;
  decisions: ActionDecision[];
  issue?: { key: string; summary: string; descriptionExcerpt: string };
  guidance: string;
}

/** Validated inputs of find-decisions. */
export interface FindDecisionsInput {
  topic: string; // 2-200 chars after stripping control chars
  spaceKey?: string;
  limit: number; // 1-10, default 5
}

/** Validated inputs of decisions-for-issue and check-conflicts. */
export interface IssueActionInput {
  issueKey?: string; // ^[A-Z][A-Z0-9_]{1,9}-[1-9]\d{0,6}$; fallback payload.context.jira.issueKey
}

export type ActionName = 'find-decisions' | 'decisions-for-issue' | 'check-conflicts';
