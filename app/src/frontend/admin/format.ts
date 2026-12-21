// Pure helpers for the admin page: no React, no clock (the caller passes "now"), so they are unit-tested.
import { LIMITS } from '../../config/limits';
import type { AdminStatus, SampleState } from '../../contracts/types';

export type Appearance = 'success' | 'inprogress' | 'removed' | 'default' | 'moved';

/** A resolver reports failures as `{ error: { code, message } }` instead of throwing. */
export function errorOf(r: unknown): { code: string; message: string } | undefined {
  if (typeof r !== 'object' || r === null || !('error' in r)) return undefined;
  const e = (r as { error?: { code?: unknown; message?: unknown } }).error;
  return {
    code: typeof e?.code === 'string' ? e.code : 'INTERNAL',
    message: typeof e?.message === 'string' && e.message ? e.message : 'Something went wrong. Please try again.',
  };
}

/** "2026-12-19 06:00 UTC" or "never". Epoch milliseconds in. */
export function formatTime(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms)) return 'never';
  return `${new Date(ms).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

/** A scan marked running whose heartbeat is older than the staleness limit was abandoned: Rescan may replace it. */
export function isStalled(scan: AdminStatus['scan'], nowMs: number): boolean {
  return scan.state === 'running' && scan.heartbeatAt !== undefined && nowMs - scan.heartbeatAt >= LIMITS.scanStaleMin * 60_000;
}

export function scanLabel(scan: AdminStatus['scan'], nowMs: number): { text: string; appearance: Appearance } {
  if (isStalled(scan, nowMs)) return { text: 'Stalled', appearance: 'removed' };
  switch (scan.state) {
    case 'running':
      return { text: 'Running', appearance: 'inprogress' };
    case 'done':
      return { text: 'Done', appearance: 'success' };
    case 'error':
      return { text: 'Error', appearance: 'removed' };
    default:
      return { text: 'Not started', appearance: 'default' };
  }
}

/** Rescan is pointless while a healthy scan runs (the service refuses it too). */
export function canRescan(scan: AdminStatus['scan'], nowMs: number): boolean {
  return scan.state !== 'running' || isStalled(scan, nowMs);
}

export const SAMPLE_STEPS_TOTAL = 9; // 4 work items + parent page + 3 child pages + remote link

/** Finished steps of the sample run, for the progress bar. */
export function sampleProgress(s: SampleState): { done: number; total: number } {
  if (s.status === 'done') return { done: SAMPLE_STEPS_TOTAL, total: SAMPLE_STEPS_TOTAL };
  const done =
    Object.keys(s.issues).length + (s.parentPageId ? 1 : 0) + Object.keys(s.pages).length + (s.remoteLinkDone ? 1 : 0);
  return { done: Math.min(done, SAMPLE_STEPS_TOTAL), total: SAMPLE_STEPS_TOTAL };
}

export function sampleLabel(s: SampleState): { text: string; appearance: Appearance } {
  switch (s.status) {
    case 'done':
      return { text: 'Created', appearance: 'success' };
    case 'running':
      return { text: 'Creating', appearance: 'inprogress' };
    case 'partial':
      return { text: 'Unfinished', appearance: 'moved' };
    case 'error':
      return { text: 'Failed', appearance: 'removed' };
    default:
      return { text: 'Not created', appearance: 'default' };
  }
}

/** Why a sample-data picker would be empty, and what to do. A new Jira site starts with no project (seen on a clean-site install). */
export function sampleTargetHints(t: { spaces: readonly unknown[]; projects: readonly unknown[] }): string[] {
  const hints: string[] = [];
  if (t.spaces.length === 0) hints.push('No Confluence space found. Create a space in Confluence, then click Check again.');
  if (t.projects.length === 0) {
    hints.push('No Jira project found. In Jira, create a project (any template, for example Scrum), then click Check again.');
  }
  return hints;
}

/** Steps for a site that has no Jira connection yet. The wording follows the judge testing steps (design l). */
export const CONNECT_JIRA_STEPS: readonly string[] = [
  'Open the Decision Ledger installation link again and choose this same site.',
  'Install the app into Jira on this site (or connect Jira to Decision Ledger in Atlassian Administration under Apps).',
  'Come back to this page and reload it. This banner goes away once Jira is connected.',
];
