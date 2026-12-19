/**
 * Public API of the ADF extraction module (WP1). Everything here is pure and never throws.
 *
 * ```ts
 * import { extractPage, resolveDecidedAt } from '../core/adf';
 * const out = extractPage(page.adf, { pageId: page.pageId, siteHost: page.siteHost }, LIMITS);
 * ```
 *
 * `extractPage(adf, meta, limits) -> PageExtraction`
 *   - `adf`: the page body as a parsed object (a JSON string is parsed too; anything else gives an empty result
 *     and a `MALFORMED_NODE` warning). `meta` needs `pageId` and `siteHost`; `limits` is `LIMITS` or a subset.
 *   - `decisions`: one entry per non-empty `decisionItem`, in document order. `ordinal` is the 0-based index
 *     among kept decisions. `localId` is the ADF id when it is a safe, unique string (`[A-Za-z0-9_.-]`, <= 100
 *     chars); otherwise a stable `x-<12 hex>`. `text` is single-line, NFC, <= `limits.decisionText` chars.
 *     `issueKeys` are keys found inside the decision (text, same-site Jira links/cards, Jira macros).
 *   - `pageIssueRefs`: keys found OUTSIDE decisions (headings, paragraphs, tables, cards, macros), scope
 *     `'page'`, one entry per key. Keys inside decisions are not repeated here.
 *   - `warnings`: unique codes, in order of first occurrence.
 *   Keys are only syntactically valid; checking them against real Jira projects happens at read time (H4).
 *
 * Dates (`../dates`): `resolveDecidedAt({ inlineDates, pageVersionCreatedAt, previous }, nowSec)` gives
 * `{ decidedAt, dateSource }`; `newerThanIssue(decidedAt, dateSource, issueCreatedSec)` is the f4 flag.
 *
 * Refs (`../refs`): `extractIssueKeysFromText`, `issueKeyFromUrl`, `confluencePageIdFromUrl`, `jiraMacroKey`,
 * `isIssueKey` are exported for the indexer and the Jira-side remote-link handling.
 */
export { extractPage } from './extract';
export type { ExtractLimits, ExtractMeta } from './extract';
export { cutText, normalizeText, textHash } from './text';
export {
  confluencePageIdFromUrl,
  extractIssueKeysFromText,
  isIssueKey,
  issueKeyFromUrl,
  issueKeysFromUrlsInText,
  jiraMacroKey,
} from '../refs';
export {
  isoDateToEpochSec,
  isoTimestampToEpochSec,
  newerThanIssue,
  resolveDecidedAt,
  timestampToIsoDate,
} from '../dates';
export type { DecidedAtInput } from '../dates';
