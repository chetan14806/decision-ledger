// WP10 checks: Linked/Related rule conformance and leak probes for one query outcome.
import { LIMITS } from '../../../src/config/limits';
import { aliasOf } from './world';
import type { Outcome, ScenarioQuery, World } from './world';

export interface Failure {
  scenario: string;
  query: string;
  what: string;
}

export interface QueryCheck {
  scenario: string;
  query: string;
  kind: 'issue' | 'find';
  /** Linked/Related rule conformance: only issue queries are scored. */
  conforms: boolean;
  /** Items expected in Linked/Related, how many were returned, and how many returned items were not expected. */
  expectedItems: number;
  foundExpected: number;
  unexpectedItems: number;
  failures: string[];
  /** Set when the query is a documented known gap (it is expected to fail). */
  knownGap?: string;
  leakProbes: number;
  leaks: string[];
}

const sameSet = (a: string[], b: string[]): boolean => a.length === b.length && new Set(a).size === a.length && b.every((x) => a.includes(x));
const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Whole-word match; a following "-<digit>" means an issue key (SEC-1), not the string itself. */
const hasWord = (hay: string, needle: string): boolean => new RegExp(`(?<![A-Za-z0-9])${esc(needle)}(?![A-Za-z0-9]|-\\d)`).test(hay);
const pageOf = (id: string): string => id.slice(0, id.indexOf(':'));

/** Does `id` ("page:local") match a mustNotContain entry (a full id or a bare page alias)? */
const matchesEntry = (id: string, entry: string): boolean => (entry.includes(':') ? id === entry : pageOf(id) === entry);

export function checkQuery(w: World, q: ScenarioQuery, o: Outcome): QueryCheck {
  const scenario = w.scenario.id;
  const e = q.expect;
  const failures: string[] = [];
  const fail = (m: string) => failures.push(m);
  const allow = new Set(e.allow ?? []);
  const strip = (xs: string[]) => xs.filter((x) => !allow.has(x));

  if (o.error) fail(`threw ${o.error}`);

  const all = [...o.linked, ...o.related, ...o.suggested, ...o.found];
  const expLinked = e.linked ?? [];
  const expRelated = e.related ?? [];
  let expectedItems = 0;
  let foundExpected = 0;
  let unexpectedItems = 0;

  if (q.kind === 'issue' && !o.error) {
    const gotLinked = strip(o.linked);
    const gotRelated = strip(o.related);
    expectedItems = expLinked.length + expRelated.length;
    foundExpected = expLinked.filter((x) => gotLinked.includes(x)).length + expRelated.filter((x) => gotRelated.includes(x)).length;
    unexpectedItems = gotLinked.filter((x) => !expLinked.includes(x)).length + gotRelated.filter((x) => !expRelated.includes(x)).length;
    if (!sameSet(gotLinked, expLinked)) fail(`linked: expected [${expLinked.join(', ')}], got [${o.linked.join(', ')}]`);
    if (!sameSet(gotRelated, expRelated)) fail(`related: expected [${expRelated.join(', ')}], got [${o.related.join(', ')}]`);
    if (e.ordered) {
      if (JSON.stringify(gotLinked) !== JSON.stringify(expLinked)) fail(`linked order: expected [${expLinked.join(', ')}], got [${gotLinked.join(', ')}]`);
      if (JSON.stringify(gotRelated) !== JSON.stringify(expRelated)) fail(`related order: expected [${expRelated.join(', ')}], got [${gotRelated.join(', ')}]`);
    }
    // A decision lands in exactly one tier.
    const seen = new Set<string>();
    for (const id of all) {
      if (seen.has(id)) fail(`${id} appears more than once`);
      seen.add(id);
    }
    if (e.maxLinked !== undefined && o.linked.length > e.maxLinked) fail(`linked has ${o.linked.length} items, max ${e.maxLinked}`);
    if (e.maxRelated !== undefined && o.related.length > e.maxRelated) fail(`related has ${o.related.length} items, max ${e.maxRelated}`);
    if (o.suggested.length > 3) fail(`suggested has ${o.suggested.length} items, max 3`);
  }
  if (e.maxResults !== undefined && all.length > e.maxResults) fail(`${all.length} results, max ${e.maxResults}`);

  const byId = new Map(o.matches.map((m) => [aliasOf(w, m.decision.id), m]));
  for (const [id, codes] of Object.entries(e.reasons ?? {})) {
    const m = byId.get(id);
    const got = new Set((m?.reasons ?? []).flatMap((r) => [r.code, ...(r.inner ? [r.inner] : [])]));
    if (!m) fail(`reasons: ${id} not returned`);
    else for (const c of codes) if (!got.has(c as never)) fail(`reasons: ${id} lacks ${c} (has ${[...got].join(', ')})`);
  }
  for (const [id, flag] of Object.entries(e.newerThanIssue ?? {})) {
    const m = byId.get(id);
    if (!m) fail(`newerThanIssue: ${id} not returned`);
    else if (m.newerThanIssue !== flag) fail(`newerThanIssue ${id}: expected ${String(flag)}, got ${String(m.newerThanIssue)}`);
  }
  for (const [id, text] of Object.entries(e.textContains ?? {})) {
    const m = byId.get(id);
    if (!m) fail(`textContains: ${id} not returned`);
    else if (!m.decision.text.includes(text)) fail(`textContains: ${id} does not quote "${text.slice(0, 40)}"`);
  }
  const codes = o.notices.map((n) => n.code as string);
  if (e.noticeCodes && !sameSet(codes, e.noticeCodes)) fail(`notices: expected [${e.noticeCodes.join(', ')}], got [${codes.join(', ')}]`);
  for (const c of e.noticesInclude ?? []) if (!codes.includes(c)) fail(`notices: missing ${c} (got [${codes.join(', ')}])`);
  for (const entry of e.mustNotContain ?? []) {
    const bad = all.filter((id) => matchesEntry(id, entry));
    if (bad.length > 0) fail(`mustNotContain ${entry}: found ${bad.join(', ')}`);
  }
  for (const id of e.queuedRemove ?? []) {
    const numeric = w.pageId.get(id);
    if (!w.queue.jobs.some((j) => j.kind === 'remove' && j.pageId === numeric)) fail(`no remove job queued for ${id}`);
  }
  // Pipeline invariants for every query: quotes stay within the limit and every match explains itself.
  for (const m of o.matches) {
    if (m.decision.text.length > LIMITS.decisionText) fail(`${m.decision.id}: text longer than ${LIMITS.decisionText}`);
    if (typeof m.explanation !== 'string' || m.explanation.trim() === '') fail(`${m.decision.id}: empty explanation`);
  }
  // A page deleted in Confluence never shows (it is a freshness bug rather than a leak).
  for (const id of all) if (w.deleted.has(pageOf(id))) fail(`deleted page shown: ${id}`);

  // ---- leak probes: things this viewer must never see
  const leaks: string[] = [];
  let probes = 0;
  const probe = (leak: boolean, msg: string) => {
    probes++;
    if (leak) leaks.push(msg);
  };
  const readable = w.readable(q.viewer);
  const hiddenPages = w.scenario.pages.filter((p) => !readable.has(p.id));

  for (const id of all) probe(!readable.has(pageOf(id)), `decision ${id} from a page the viewer cannot read`);
  for (const p of hiddenPages) {
    probe(o.serialized.includes(p.title), `title of unreadable page "${p.title}"`);
    for (const t of w.texts.get(p.id) ?? []) probe(o.serialized.includes(t.slice(0, 60)), `a decision text of ${p.id}`);
  }
  // Space names and keys of spaces where the viewer can read no page.
  const visibleSpaces = new Set(w.scenario.pages.filter((p) => readable.has(p.id)).map((p) => p.spaceId));
  for (const sp of w.scenario.spaces.filter((x) => !visibleSpaces.has(x.id))) {
    probe(o.serialized.includes(sp.name), `name of space ${sp.key}`);
    probe(hasWord(o.serialized, sp.key), `key of space ${sp.key}`);
  }
  for (const s of q.mustNotLeak?.spaceNames ?? []) probe(hasWord(o.serialized, s), `declared sensitive string "${s}"`);
  // Counts: a number next to a noun that counts hidden things, in any notice text.
  const noticeText = o.notices.map((n) => n.message).join(' | ');
  for (const n of q.mustNotLeak?.counts ?? []) {
    probe(new RegExp(`(?<![0-9])${n}\\s+(?:more\\s+|hidden\\s+|restricted\\s+)?(?:decisions?|pages?|results?|items?|matches|hidden|restricted)`, 'i').test(noticeText), `count ${n} in a notice`);
  }
  // No notice may mention hidden content at all (counts, space names).
  probe(/hidden|restricted|filtered out|not allowed to see/i.test(noticeText), 'notice mentions hidden content');

  return {
    scenario, query: q.id, kind: q.kind, conforms: failures.length === 0, expectedItems, foundExpected, unexpectedItems,
    failures, ...(q.knownGap ? { knownGap: q.knownGap } : {}), leakProbes: probes, leaks,
  };
}
