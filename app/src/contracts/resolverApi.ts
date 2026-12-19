// Resolver API (design e5): the invoke names and the payload/result shapes of each resolver.
import type { IssueDecisionsResult, RegisterPage, RegisterQuery } from './services';
import type { AdminStatus, SampleState } from './types';

/** Payload-less calls send an empty object. The issue key never travels in a payload. */
export type EmptyPayload = Record<string, never>;

export interface ResolverApi {
  // issue-resolver; the key comes from context.extension.issue.key
  getIssueDecisions: { payload: EmptyPayload; result: IssueDecisionsResult };
  // register-resolver
  listDecisions: { payload: RegisterQuery; result: RegisterPage };
  getIndexState: { payload: EmptyPayload; result: { indexing: boolean } }; // no counts, no errors (H3)
  lookupIssue: { payload: { issueKey: string }; result: IssueDecisionsResult }; // Plan B only
  // admin-resolver
  getAdminStatus: { payload: EmptyPayload; result: AdminStatus };
  rescan: { payload: EmptyPayload; result: { started: boolean; reason?: 'ALREADY_RUNNING' } };
  listSampleTargets: {
    payload: EmptyPayload;
    result: {
      spaces: { id: string; key: string; name: string }[];
      projects: { key: string; name: string }[];
    };
  };
  createSampleData: { payload: { spaceId: string; projectKey: string }; result: SampleState };
}

export type ResolverName = keyof ResolverApi;

/** What a resolver returns when it fails: a code and a plain message, never an upstream body. */
export interface ResolverError {
  error: {
    code: import('./errors').ErrorCode;
    message: string;
    retryable: boolean;
    retryAfterSec?: number;
  };
}

export const REGISTER_PAGE_SIZE_MAX = 50;
export const REGISTER_TEXT_MAX = 200;
