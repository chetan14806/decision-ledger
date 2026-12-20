// ADF -> decisions + issue refs (design f1, f2). Pure, never throws.
//
// The walk is iterative (explicit stack) so a 100-level or hostile document cannot overflow the call stack.
// Every node is counted against `maxNodes`, and anything unexpected becomes a warning, not an exception.
import type {
  ContainerKind,
  DecisionState,
  ExtractedDecision,
  ExtractWarning,
  IssueRef,
  PageExtraction,
  PageMeta,
} from '../../contracts/types';
import { timestampToIsoDate } from '../dates';
import {
  confluencePageIdFromUrl,
  extractIssueKeysFromText,
  issueKeyFromUrl,
  issueKeysFromUrlsInText,
  jiraMacroKey,
} from '../refs';
import { cutText, normalizeText, sha1Hex, textHash } from './text';

/** The limits `extractPage` uses. `LIMITS` from `src/config/limits.ts` fits; tests may pass smaller numbers. */
export interface ExtractLimits {
  decisionText: number;
  maxDecisionsPerPage: number;
  maxNodes: number;
  maxDepth: number;
}

/** The page facts extraction needs: the id (for generated localIds) and the site host (for same-site Jira links). */
export type ExtractMeta = Pick<PageMeta, 'pageId' | 'siteHost'>;

// Bounds on what one decision or page can contribute, so hostile pages cannot bloat the stored records.
const MAX_DECISION_KEYS = 50;
const MAX_PAGE_KEYS = 200;
const MAX_MENTIONS = 50;
const MAX_DATES = 20;
const MAX_MARKS = 20;
const MAX_ATTR_TEXT = 200;
const MAX_STATE_LENGTH = 40;
const MAX_HEADING = 80;
const MAX_TRAIL = 3;
const MAX_INLINE_NESTING = 8; // unknown inline wrappers inside a decision
const SHORT_URL = 60;
const LOCAL_ID = /^[A-Za-z0-9_.-]{1,100}$/; // safe inside a storage key

// Structural nodes that need no container entry in `containers`.
const PASS_THROUGH: ReadonlySet<string> = new Set([
  'paragraph', 'heading', 'tableRow', 'tableCell', 'tableHeader', 'layoutSection', 'bulletList', 'orderedList',
  'taskList', 'taskItem', 'extensionFrame', 'mediaSingle', 'mediaGroup', 'media', 'caption', 'decisionList', 'decisionItem',
]);

// Leaf nodes outside decisions that are scanned for references only (their text is discarded).
const SCANNED_LEAVES: ReadonlySet<string> = new Set(['text', 'inlineCard', 'blockCard', 'embedCard', 'inlineExtension']);

function containerFor(type: string): ContainerKind | null {
  switch (type) {
    case 'doc': return 'doc';
    case 'table': return 'table';
    case 'panel': return 'panel';
    case 'expand': return 'expand';
    case 'nestedExpand': return 'nestedExpand';
    case 'layoutColumn': return 'layoutColumn';
    case 'bodiedExtension':
    case 'multiBodiedExtension': return 'bodiedExtension';
    case 'bodiedSyncBlock': return 'bodiedSyncBlock';
    case 'listItem': return 'listItem';
    case 'blockquote': return 'blockquote';
    default: return PASS_THROUGH.has(type) ? null : 'other';
  }
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const rec = (v: unknown): Obj => (isObj(v) ? v : {});
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

interface Ctx {
  pageId: string;
  siteHost: string;
  limits: ExtractLimits;
  nodes: number;
  stopped: boolean;
  warnings: Set<ExtractWarning>;
}

/** Collects refs, mentions and dates for one scope (one decision, or the page outside decisions). */
class Sink {
  readonly keys = new Map<string, IssueRef['via']>();
  readonly mentionIds: string[] = [];
  readonly dates: string[] = [];
  constructor(private readonly maxKeys: number) {}
  key(key: string, via: IssueRef['via']): void {
    if (!this.keys.has(key) && this.keys.size < this.maxKeys) this.keys.set(key, via);
  }
  mention(id: string): void {
    if (this.mentionIds.length < MAX_MENTIONS && !this.mentionIds.includes(id)) this.mentionIds.push(id);
  }
  date(d: string): void {
    if (this.dates.length < MAX_DATES && !this.dates.includes(d)) this.dates.push(d);
  }
}

/**
 * A date element typed at the end of a decision ("... in app code. 28 Nov 2026") is metadata, shown
 * separately as the decision date, so it is dropped from the quote. A date inside the sentence stays.
 */
export function stripTrailingDate(text: string, dates: readonly string[]): string {
  for (const d of dates) {
    if (text.endsWith(d)) {
      const rest = text.slice(0, -d.length).replace(/[\s,;:\-\u2013\u2014(]+$/u, '');
      if (rest !== '') return rest;
    }
  }
  return text;
}

/** Text accumulator with a hard size, so one giant text node cannot use unbounded memory. */
interface Acc {
  parts: string[];
  len: number;
  max: number;
  capped: boolean;
}
const newAcc = (max: number): Acc => ({ parts: [], len: 0, max, capped: false });
const DISCARD: Acc = { parts: [], len: 0, max: 0, capped: true }; // append() is a no-op on it

function append(acc: Acc, s: string): void {
  if (acc.capped || s === '') return;
  const room = acc.max - acc.len;
  if (s.length > room) {
    acc.parts.push(s.slice(0, Math.max(0, room)));
    acc.len = acc.max;
    acc.capped = true;
  } else {
    acc.parts.push(s);
    acc.len += s.length;
  }
}

/** Counts one node against `maxNodes`; false once the cap is hit. */
function tick(ctx: Ctx): boolean {
  if (ctx.stopped) return false;
  ctx.nodes += 1;
  if (ctx.nodes > ctx.limits.maxNodes) {
    ctx.stopped = true;
    ctx.warnings.add('MAX_NODES');
    return false;
  }
  return true;
}

function shortUrl(url: string): string {
  try {
    const u = new URL(url.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return '[link]';
    const s = `${u.host}${u.pathname}`.replace(/\/+$/, '');
    return s.length > SHORT_URL ? `${s.slice(0, SHORT_URL - 1)}…` : s;
  } catch {
    return '[link]';
  }
}

function scanPlainText(text: string, sink: Sink, siteHost: string): void {
  for (const k of extractIssueKeysFromText(text)) sink.key(k, 'text');
  for (const k of issueKeysFromUrlsInText(text, siteHost)) sink.key(k, 'url');
}

function flattenText(node: Obj, ctx: Ctx, sink: Sink, acc: Acc): void {
  const text = str(node.text);
  if (text === undefined) {
    ctx.warnings.add('MALFORMED_NODE');
    return;
  }
  append(acc, text);
  let isCode = false;
  const marks = Array.isArray(node.marks) ? node.marks.slice(0, MAX_MARKS) : [];
  for (const m of marks) {
    const mark = rec(m);
    if (mark.type === 'code') isCode = true;
    else if (mark.type === 'link') {
      const key = issueKeyFromUrl(rec(mark.attrs).href, ctx.siteHost);
      if (key !== undefined) sink.key(key, 'url');
    }
  }
  // Code (marks and blocks) is quoted material, not a reference.
  if (!isCode) scanPlainText(text, sink, ctx.siteHost);
}

function flattenCard(attrs: Obj, ctx: Ctx, sink: Sink, acc: Acc): void {
  const url = str(attrs.url) ?? str(rec(attrs.data).url) ?? str(rec(attrs.data)['@id']);
  if (url === undefined) {
    append(acc, '[link]');
    return;
  }
  const key = issueKeyFromUrl(url, ctx.siteHost);
  if (key !== undefined) {
    sink.key(key, 'smartLink');
    append(acc, key);
  } else if (confluencePageIdFromUrl(url) !== undefined) append(acc, '[page]');
  else append(acc, shortUrl(url));
}

/** Flatten inline nodes into `acc`, collecting refs, mentions and dates into `sink`. */
function flattenNodes(list: unknown, ctx: Ctx, sink: Sink, acc: Acc, nesting: number): void {
  if (!Array.isArray(list)) {
    if (list !== undefined) ctx.warnings.add('MALFORMED_NODE');
    return;
  }
  for (const child of list) {
    if (ctx.stopped) return;
    flattenNode(child, ctx, sink, acc, nesting);
  }
}

function flattenNode(node: unknown, ctx: Ctx, sink: Sink, acc: Acc, nesting: number): void {
  if (!isObj(node) || typeof node.type !== 'string') {
    ctx.warnings.add('MALFORMED_NODE');
    return;
  }
  if (!tick(ctx)) return;
  const attrs = rec(node.attrs);
  const attrText = (): string | undefined => str(attrs.text)?.slice(0, MAX_ATTR_TEXT);
  switch (node.type) {
    case 'text':
      flattenText(node, ctx, sink, acc);
      return;
    case 'placeholder':
      // Template hint text ("Type /decision to record a decision..."), shown greyed out in the editor
      // and never part of the page's content. A decision holding only this is empty and is dropped.
      return;
    case 'mention': {
      // The person's display name is never stored (no personal data at rest, 20 Dec): a mention reads "@someone".
      append(acc, '@someone');
      const id = str(attrs.id);
      if (id !== undefined && id !== '' && id.length <= 128) sink.mention(id);
      return;
    }
    case 'date': {
      const d = timestampToIsoDate(attrs.timestamp);
      if (d !== undefined) {
        append(acc, d);
        sink.date(d);
      }
      return;
    }
    case 'inlineCard':
    case 'blockCard':
    case 'embedCard':
      flattenCard(attrs, ctx, sink, acc);
      return;
    case 'status': {
      const t = attrText()?.trim();
      if (t) append(acc, `[${t}]`);
      return;
    }
    case 'emoji':
      append(acc, attrText() ?? str(attrs.shortName)?.slice(0, MAX_ATTR_TEXT) ?? '');
      return;
    case 'hardBreak':
      append(acc, ' ');
      return;
    case 'mediaInline':
      append(acc, '[file]');
      return;
    case 'inlineExtension':
    case 'extension': {
      const key = jiraMacroKey(attrs);
      if (key !== undefined) sink.key(key, 'jiraMacro');
      append(acc, attrText() ?? key ?? '');
      return;
    }
    default: {
      const t = attrText();
      if (t !== undefined) append(acc, t);
      else if (Array.isArray(node.content) && nesting < MAX_INLINE_NESTING) {
        // Unknown wrapper (forward compatible): keep its text, separated from its neighbours.
        append(acc, ' ');
        flattenNodes(node.content, ctx, sink, acc, nesting + 1);
        append(acc, ' ');
      }
    }
  }
}

function sectionPath(trail: readonly (string | undefined)[]): string[] {
  return trail.filter((h): h is string => !!h).slice(-MAX_TRAIL);
}

function stateOf(v: unknown): DecisionState {
  const s = typeof v === 'string' ? normalizeText(v).slice(0, MAX_STATE_LENGTH) : '';
  return s === '' ? 'UNDECIDED' : s;
}

interface Frame {
  node: unknown;
  depth: number;
  containers: ContainerKind[];
}

/** Parse the body if it still is a JSON string; anything else is used as is. */
function asDocument(adf: unknown, ctx: Ctx): unknown {
  if (typeof adf !== 'string') return adf;
  try {
    return JSON.parse(adf) as unknown;
  } catch {
    ctx.warnings.add('MALFORMED_NODE');
    return null;
  }
}

function emptyExtraction(warnings: Set<ExtractWarning>): PageExtraction {
  return { decisions: [], pageIssueRefs: [], warnings: [...warnings] };
}

/**
 * Extract the decisions and page-level issue references from one Confluence page body.
 * Never throws: bad input gives a (possibly empty) result plus warnings.
 */
export function extractPage(adf: unknown, meta: ExtractMeta, limits: ExtractLimits): PageExtraction {
  const ctx: Ctx = {
    pageId: String(meta?.pageId ?? ''),
    siteHost: typeof meta?.siteHost === 'string' ? meta.siteHost : '',
    limits,
    nodes: 0,
    stopped: false,
    warnings: new Set(),
  };
  const decisions: ExtractedDecision[] = [];
  const pageSink = new Sink(MAX_PAGE_KEYS);
  try {
    walk(asDocument(adf, ctx), ctx, decisions, pageSink);
  } catch {
    // Defence in depth: the walk is written not to throw, but extraction must never fail an index job.
    ctx.warnings.add('MALFORMED_NODE');
  }
  if (decisions.length === 0 && pageSink.keys.size === 0) return emptyExtraction(ctx.warnings);
  const pageIssueRefs: IssueRef[] = [...pageSink.keys].map(([key, via]) => ({ key, via, scope: 'page' }));
  return { decisions, pageIssueRefs, warnings: [...ctx.warnings] };
}

function walk(root: unknown, ctx: Ctx, decisions: ExtractedDecision[], pageSink: Sink): void {
  const { limits } = ctx;
  const usedIds = new Set<string>();
  const trail: (string | undefined)[] = [];
  const stack: Frame[] = [{ node: root, depth: 0, containers: [] }];

  while (stack.length > 0 && !ctx.stopped) {
    const frame = stack.pop() as Frame;
    const node = frame.node;
    if (!isObj(node) || typeof node.type !== 'string') {
      ctx.warnings.add('MALFORMED_NODE');
      continue;
    }
    if (frame.depth > limits.maxDepth) {
      ctx.warnings.add('MAX_DEPTH');
      continue;
    }
    // These leaf types are counted by flattenNode itself; every other node is counted here.
    if (!SCANNED_LEAVES.has(node.type) && !tick(ctx)) break;

    switch (node.type) {
      case 'codeBlock':
        continue; // quoted code: no decisions, no references
      case 'syncBlock':
        ctx.warnings.add('SYNC_BLOCK_REFERENCE'); // a pointer to content elsewhere; nothing to read here
        continue;
      case 'heading': {
        const acc = newAcc(MAX_HEADING * 4);
        flattenNodes(node.content, ctx, pageSink, acc, 0);
        const level = Math.min(6, Math.max(1, Number.isInteger(rec(node.attrs).level) ? (rec(node.attrs).level as number) : 1));
        const text = cutText(normalizeText(acc.parts.join('')), MAX_HEADING).text;
        trail.length = level; // drop deeper headings
        trail[level - 1] = text;
        continue;
      }
      case 'decisionList':
        readDecisionList(node, frame, ctx, decisions, usedIds, trail);
        continue;
      case 'text':
      case 'inlineCard':
      case 'blockCard':
      case 'embedCard':
      case 'inlineExtension':
        flattenNode(node, ctx, pageSink, DISCARD, 0);
        continue;
      case 'extension': {
        const key = jiraMacroKey(node.attrs);
        if (key !== undefined) pageSink.key(key, 'jiraMacro');
        break; // a plain extension has no content; a stray one is still descended into
      }
      default:
        break;
    }

    if (node.content === undefined) continue;
    if (!Array.isArray(node.content)) {
      ctx.warnings.add('MALFORMED_NODE');
      continue;
    }
    const kind = containerFor(node.type);
    const containers = kind === null ? frame.containers : [...frame.containers, kind];
    for (let i = node.content.length - 1; i >= 0; i -= 1) {
      stack.push({ node: node.content[i], depth: frame.depth + 1, containers });
    }
  }
}

function readDecisionList(
  list: Obj,
  frame: Frame,
  ctx: Ctx,
  decisions: ExtractedDecision[],
  usedIds: Set<string>,
  trail: readonly (string | undefined)[],
): void {
  if (!Array.isArray(list.content)) {
    ctx.warnings.add('MALFORMED_NODE');
    return;
  }
  for (const item of list.content) {
    if (ctx.stopped) return;
    if (decisions.length >= ctx.limits.maxDecisionsPerPage) {
      ctx.warnings.add('MAX_DECISIONS'); // stop adding decisions; page refs keep being collected
      return;
    }
    if (!isObj(item) || item.type !== 'decisionItem') {
      ctx.warnings.add('MALFORMED_NODE');
      continue;
    }
    if (!tick(ctx)) return;

    const sink = new Sink(MAX_DECISION_KEYS);
    const acc = newAcc(ctx.limits.decisionText * 4);
    flattenNodes(item.content, ctx, sink, acc, 0);
    const flat = stripTrailingDate(normalizeText(acc.parts.join('')), sink.dates);
    if (flat === '') {
      ctx.warnings.add('EMPTY_DECISION');
      continue;
    }
    const cut = cutText(flat, ctx.limits.decisionText);
    const hash = textHash(cut.text);
    const ordinal = decisions.length;

    // A usable localId is a safe, unique string; otherwise make a stable one from page, position and text.
    const attrs = rec(item.attrs);
    let localId = str(attrs.localId) ?? '';
    if (!LOCAL_ID.test(localId) || usedIds.has(localId)) {
      localId = `x-${sha1Hex(`${ctx.pageId}|${ordinal}|${hash}`).slice(0, 12)}`;
      for (let salt = 1; usedIds.has(localId); salt += 1) {
        localId = `x-${sha1Hex(`${ctx.pageId}|${ordinal}|${hash}|${salt}`).slice(0, 12)}`;
      }
    }
    usedIds.add(localId);

    decisions.push({
      localId,
      ordinal,
      state: stateOf(attrs.state),
      text: cut.text,
      textHash: hash,
      truncated: cut.truncated || acc.capped,
      sectionPath: sectionPath(trail),
      containers: [...frame.containers],
      issueKeys: [...sink.keys.keys()],
      mentionIds: sink.mentionIds,
      inlineDates: sink.dates,
    });
  }
}
