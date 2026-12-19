// Issue-key references (design f2). Pure: no I/O, no clock.
//
// Keys are only *syntactically* checked here. Whether a project really exists is decided at
// read time against the Jira project list (design H4), so a page keeps working after Jira is connected.

/** Source of the key pattern: project part 2-10 chars, then a number without leading zero. */
const KEY_SOURCE = '[A-Z][A-Z0-9_]{1,9}-[1-9]\\d{0,6}';
const KEY_EXACT = new RegExp(`^${KEY_SOURCE}$`);
// A key must stand alone: not glued to other word characters, and not part of a path or domain.
const KEY_IN_TEXT = new RegExp(`(?<![A-Za-z0-9_\\-/.])(${KEY_SOURCE})(?![A-Za-z0-9_\\-])`, 'g');

/**
 * Things that look like issue keys in running text but are not (UTF-8, ISO-9001, COVID-19, Q3-2026).
 * Only applied to plain text: a key in a same-site Jira URL or a Jira macro is explicit and always kept.
 */
const LOOKALIKE_PREFIXES: ReadonlySet<string> = new Set([
  'UTF', 'ISO', 'COVID', 'SARS', 'RFC', 'CVE', 'CWE', 'SHA', 'AES', 'RSA', 'SSL', 'TLS', 'GPT', 'HTTP', 'HTTPS',
  'IEEE', 'ANSI', 'PEP', 'USB', 'WPA', 'IPV', 'ECMA', 'DIN', 'IEC', 'NIST', 'SOC', 'PCI', 'WCAG',
]);
const LOOKALIKE_PATTERNS: readonly RegExp[] = [/^Q[1-4]$/, /^H[12]$/, /^FY\d{2}$/, /^CY\d{2}$/];

const URL_IN_TEXT = /https?:\/\/[^\s<>"'\])]+/g;
const MAX_URL_LENGTH = 2048;
const CONFLUENCE_PAGE_PATH = /\/wiki\/spaces\/[^/?#]+\/pages\/(\d+)/;
const CONFLUENCE_PAGE_QUERY = /[?&]pageId=(\d+)/;

/** True if `value` is exactly one syntactically valid issue key. */
export function isIssueKey(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 18 && KEY_EXACT.test(value);
}

function isLookalike(key: string): boolean {
  const prefix = key.slice(0, key.lastIndexOf('-'));
  return LOOKALIKE_PREFIXES.has(prefix) || LOOKALIKE_PATTERNS.some((re) => re.test(prefix));
}

/** Issue keys written as plain text, unique, in order of appearance. Call it once per text segment. */
export function extractIssueKeysFromText(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(KEY_IN_TEXT)) {
    const key = m[1];
    if (key !== undefined && !isLookalike(key) && !out.includes(key)) out.push(key);
  }
  return out;
}

/**
 * The issue key in a Jira URL on the SAME site: `/browse/KEY` or `?selectedIssue=KEY`.
 * Other hosts return undefined, so a link to someone else's Jira never counts.
 */
export function issueKeyFromUrl(url: unknown, siteHost: string): string | undefined {
  if (typeof url !== 'string' || url.length > MAX_URL_LENGTH || siteHost.trim() === '') return undefined;
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return undefined;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return undefined;
  if (u.host.toLowerCase() !== siteHost.trim().toLowerCase()) return undefined;
  const m = /^\/browse\/([A-Z][A-Z0-9_]{1,9}-[1-9]\d{0,6})(?:\/|$)/.exec(u.pathname);
  if (m?.[1]) return m[1];
  const selected = u.searchParams.get('selectedIssue');
  return isIssueKey(selected) ? selected : undefined;
}

/** Same-site Jira URLs written out as plain (unlinked) text, e.g. "see https://site/browse/MC-53". */
export function issueKeysFromUrlsInText(text: string, siteHost: string): string[] {
  if (!text.includes('://')) return [];
  const out: string[] = [];
  for (const m of text.matchAll(URL_IN_TEXT)) {
    const key = issueKeyFromUrl(m[0].replace(/[.,;:!?]+$/, ''), siteHost);
    if (key !== undefined && !out.includes(key)) out.push(key);
  }
  return out;
}

/**
 * Confluence page id from a page URL (`/wiki/spaces/X/pages/123/...` or `?pageId=123`).
 * Tiny links (`/wiki/x/AbC`) are not supported. If `siteHost` is given the URL must be on that host.
 */
export function confluencePageIdFromUrl(url: unknown, siteHost?: string): string | undefined {
  if (typeof url !== 'string' || url.length > MAX_URL_LENGTH) return undefined;
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return undefined;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return undefined;
  if (siteHost !== undefined && u.host.toLowerCase() !== siteHost.trim().toLowerCase()) return undefined;
  return CONFLUENCE_PAGE_PATH.exec(u.pathname)?.[1] ?? CONFLUENCE_PAGE_QUERY.exec(u.search)?.[1];
}

function asRecord(v: unknown): Record<string, unknown> | undefined {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}

/** A macro parameter is `{ value: 'x' }` in editor ADF, but accept a bare string too (shape unverified, U7). */
function paramValue(param: unknown): string | undefined {
  if (typeof param === 'string') return param;
  const v = asRecord(param)?.value;
  return typeof v === 'string' ? v : undefined;
}

/**
 * Issue key of a Jira issue macro (`extension` / `inlineExtension` with `extensionKey: 'jira'`).
 * Reads `parameters.macroParams.key.value` first, then a few likely variants; the value must be exactly a key.
 */
export function jiraMacroKey(attrs: unknown): string | undefined {
  const a = asRecord(attrs);
  if (a === undefined || a.extensionKey !== 'jira') return undefined;
  const params = asRecord(a.parameters);
  const macro = asRecord(params?.macroParams);
  const candidates = [macro?.key, macro?.issueKey, macro?.issue, macro?.['issue-key'], params?.key, params?.issueKey];
  for (const c of candidates) {
    const v = paramValue(c)?.trim();
    if (v !== undefined && isIssueKey(v)) return v;
  }
  return undefined;
}
