// Hand-written validators for every resolver payload and action input (design e5, e6, i).
// Rules: unknown fields are rejected, control characters are stripped, lengths are capped.
// Validators throw AppError('BAD_INPUT'); handlers turn that into a plain error result.
import type { FindDecisionsInput, IssueActionInput } from '../contracts/actions';
import { AppError } from '../contracts/errors';
import { REGISTER_PAGE_SIZE_MAX, REGISTER_TEXT_MAX } from '../contracts/resolverApi';
import type { RegisterQuery } from '../contracts/services';

export const ISSUE_KEY_RE = /^[A-Z][A-Z0-9_]{1,9}-[1-9]\d{0,6}$/;
const PROJECT_KEY_RE = /^[A-Z][A-Z0-9_]{1,9}$/;
const NUMERIC_ID_RE = /^\d{1,20}$/;
const SPACE_KEY_RE = /^~?[A-Za-z0-9][A-Za-z0-9_.-]{0,59}$/;
const CURSOR_MAX = 1000;
const TOPIC_MIN = 2;
const TOPIC_MAX = 200;
const LIMIT_DEFAULT = 5;
const LIMIT_MAX = 10;

const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;
const HAS_CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/; // not global: safe with test()

function bad(message: string): never {
  throw new AppError('BAD_INPUT', message, false);
}

/** Replaces control characters with spaces, collapses whitespace runs and trims. */
export function stripControl(s: string): string {
  return s.replace(CONTROL_CHARS, ' ').replace(/\s+/g, ' ').trim();
}

function asRecord(raw: unknown, what: string): Record<string, unknown> {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) bad(`${what} must be an object`);
  return raw as Record<string, unknown>;
}

function rejectUnknown(obj: Record<string, unknown>, allowed: readonly string[], what: string): void {
  for (const k of Object.keys(obj)) {
    if (!allowed.includes(k)) bad(`${what}: unknown field`);
  }
}

/** true when the optional field was not supplied (undefined, null or empty string). */
function absent(v: unknown): boolean {
  return v === undefined || v === null || v === '';
}

function str(v: unknown, field: string): string {
  if (typeof v !== 'string') bad(`${field} must be a string`);
  return v;
}

export function isValidIssueKey(v: unknown): v is string {
  return typeof v === 'string' && ISSUE_KEY_RE.test(v);
}

/** Rovo may pass "mc-63" or " MC-63 ": trim and upper-case before checking (judge round 2). Long input is left as is and fails. */
function normIssueKey(s: string): string {
  return s.length <= 64 ? s.trim().toUpperCase() : s;
}

export function validateIssueKey(v: unknown, field = 'issueKey'): string {
  const s = normIssueKey(str(v, field));
  if (!ISSUE_KEY_RE.test(s)) bad(`${field} is not a valid work item key`);
  return s;
}

/** For handlers whose payload must be empty ({}, null or undefined). */
export function validateEmptyPayload(raw: unknown): Record<string, never> {
  rejectUnknown(asRecord(raw, 'payload'), [], 'payload');
  return {};
}

export function validateRegisterQuery(raw: unknown): RegisterQuery {
  const o = asRecord(raw, 'payload');
  rejectUnknown(o, ['tab', 'spaceId', 'text', 'cursor', 'pageSize'], 'payload');
  if (o.tab !== 'all' && o.tab !== 'gaps') bad('tab must be "all" or "gaps"');
  const ps = o.pageSize;
  if (typeof ps !== 'number' || !Number.isInteger(ps) || ps < 1 || ps > REGISTER_PAGE_SIZE_MAX) {
    bad(`pageSize must be an integer from 1 to ${REGISTER_PAGE_SIZE_MAX}`);
  }
  const q: RegisterQuery = { tab: o.tab, pageSize: ps };
  if (!absent(o.spaceId)) {
    const id = str(o.spaceId, 'spaceId');
    if (!NUMERIC_ID_RE.test(id)) bad('spaceId must be a numeric id');
    q.spaceId = id;
  }
  if (!absent(o.text)) {
    const text = stripControl(str(o.text, 'text'));
    if (text.length > REGISTER_TEXT_MAX) bad(`text must be at most ${REGISTER_TEXT_MAX} characters`);
    if (text) q.text = text;
  }
  if (!absent(o.cursor)) {
    const c = str(o.cursor, 'cursor');
    if (c.length > CURSOR_MAX || HAS_CONTROL.test(c)) bad('cursor is invalid');
    q.cursor = c;
  }
  return q;
}

export function validateLookupIssue(raw: unknown): { issueKey: string } {
  const o = asRecord(raw, 'payload');
  rejectUnknown(o, ['issueKey'], 'payload');
  return { issueKey: validateIssueKey(o.issueKey) };
}

export function validateCreateSample(raw: unknown): { spaceId: string; projectKey: string } {
  const o = asRecord(raw, 'payload');
  rejectUnknown(o, ['spaceId', 'projectKey'], 'payload');
  const spaceId = str(o.spaceId, 'spaceId');
  if (!NUMERIC_ID_RE.test(spaceId)) bad('spaceId must be a numeric id');
  const projectKey = str(o.projectKey, 'projectKey');
  if (!PROJECT_KEY_RE.test(projectKey)) bad('projectKey is not a valid project key');
  return { spaceId, projectKey };
}

// ---- Actions -------------------------------------------------------------------------------

/** Platform-supplied `context` rides along in the action payload; it is data, never authority. */
function splitActionPayload(raw: unknown): { inputs: Record<string, unknown>; context: unknown } {
  const o = { ...asRecord(raw, 'input') };
  const context = o.context;
  delete o.context;
  return { inputs: o, context };
}

/** The issue key the platform says the user is looking at; invalid or missing means "none". */
export function issueKeyFromActionContext(context: unknown): string | undefined {
  if (typeof context !== 'object' || context === null) return undefined;
  const jira = (context as Record<string, unknown>).jira;
  if (typeof jira !== 'object' || jira === null) return undefined;
  const raw = (jira as Record<string, unknown>).issueKey;
  const key = typeof raw === 'string' ? normIssueKey(raw) : raw;
  return isValidIssueKey(key) ? key : undefined;
}

function optionalIssueKey(v: unknown): string | undefined {
  return absent(v) ? undefined : validateIssueKey(v);
}

/**
 * Names (never values) of payload fields an action does not use. Rovo adds its own fields to action
 * payloads, so unknown fields are ignored rather than refused (live, 19 Dec: rejecting them made all
 * three actions fail with BAD_INPUT). Only well-formed short names are reported, at most 10.
 */
export function extraActionKeys(raw: unknown, known: readonly string[]): string[] {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return [];
  return Object.keys(raw)
    .filter((k) => k !== 'context' && !known.includes(k))
    .filter((k) => /^[A-Za-z_][A-Za-z0-9_]{0,39}$/.test(k))
    .slice(0, 10);
}

export const FIND_INPUT_KEYS = ['topic', 'spaceKey', 'limit'] as const;
export const ISSUE_INPUT_KEYS = ['issueKey'] as const;

export function validateFindDecisionsInput(raw: unknown): FindDecisionsInput {
  const { inputs } = splitActionPayload(raw);
  const topic = stripControl(str(inputs.topic, 'topic'));
  if (topic.length < TOPIC_MIN || topic.length > TOPIC_MAX) {
    bad(`topic must be ${TOPIC_MIN} to ${TOPIC_MAX} characters`);
  }
  const out: FindDecisionsInput = { topic, limit: LIMIT_DEFAULT };
  if (!absent(inputs.spaceKey)) {
    const k = str(inputs.spaceKey, 'spaceKey').trim();
    if (!SPACE_KEY_RE.test(k)) bad('spaceKey is not a valid space key');
    out.spaceKey = k;
  }
  if (!absent(inputs.limit)) {
    // LLMs sometimes send numbers as strings.
    const n = typeof inputs.limit === 'string' && /^\d{1,3}$/.test(inputs.limit)
      ? Number(inputs.limit)
      : inputs.limit;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > LIMIT_MAX) {
      bad(`limit must be an integer from 1 to ${LIMIT_MAX}`);
    }
    out.limit = n;
  }
  return out;
}

/** decisions-for-issue and check-conflicts. issueKey: the input, else the key from the context. */
export function validateIssueActionInput(raw: unknown): IssueActionInput {
  const { inputs, context } = splitActionPayload(raw);
  const explicit = optionalIssueKey(inputs.issueKey);
  const issueKey = explicit ?? issueKeyFromActionContext(context);
  return issueKey ? { issueKey } : {};
}
