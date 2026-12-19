// The generated sample content, run through the REAL extractor, indexer and WP2 matcher, must show all three
// tiers for the demo work items (design b, orchestrator rule: every decision on a page that Story A links is Linked).
import { describe, expect, it } from 'vitest';
import { LIMITS } from '../../src/config/limits';
import type { DecisionMatch, DecisionRecord, IssueSnapshot } from '../../src/contracts/types';
import {
  buildCorpus,
  buildCorpusIndex,
  classifyDecisions,
  groupMatches,
  suggestedMatch,
  suggestForIssue,
  tierMatch,
} from '../../src/core/match';
import { ALL_DECISIONS as DEMO_DECISIONS, DISTRACTORS } from '../core/match/scenario';
import { makeSampleEnv } from '../fakes/wp8';

const caps = { linked: LIMITS.linkedCap, related: LIMITS.relatedCap, suggested: 3 };

interface Setup {
  all: DecisionRecord[];
  issues: Record<'epic' | 'a' | 'b' | 'c', IssueSnapshot>;
  pageIds: { arch: string; notes: string; security: string };
}

async function setup(opts: { noEpic?: boolean; extra?: DecisionRecord[] } = {}): Promise<Setup> {
  const env = makeSampleEnv();
  if (opts.noEpic) env.jira.types.set('SMP', [{ id: '1', name: 'Task', hierarchyLevel: 0 }]);
  const s = await env.service.create(env.target);
  expect(s.status).toBe('done');
  const all = [...(await env.store.decisions.list({ index: 'by-date', limit: 100 })).items, ...(opts.extra ?? [])];
  // The issues as Jira would report them: created now (after the 21-day-old decisions).
  const snap = (key: string, summary: string, description: string, parentKey?: string): IssueSnapshot => ({
    key,
    id: key,
    projectKey: 'SMP',
    summary,
    descriptionText: description,
    labels: ['decision-ledger-sample'],
    components: [],
    created: env.clock.now(),
    ...(parentKey ? { parentKey } : {}),
  });
  const get = async (k: string) => {
    const i = await env.jira.getIssue(k, 'app');
    return snap(k, i?.summary ?? '', '', i?.parentKey);
  };
  const [epic, a, b, c] = await Promise.all([get('SMP-1'), get('SMP-2'), get('SMP-3'), get('SMP-4')]);
  return { all, issues: { epic, a, b, c }, pageIds: s.pages as Setup['pageIds'] };
}

function forIssue(all: DecisionRecord[], i: IssueSnapshot, links: { own?: string[]; parent?: string[] } = {}) {
  const idx = buildCorpusIndex(buildCorpus(all).entries);
  const byId = new Map(all.map((d) => [d.id, d]));
  const hits = classifyDecisions({
    issueKey: i.key,
    ...(i.parentKey ? { parentKey: i.parentKey } : {}),
    linkedPageIds: links.own ?? [],
    parentLinkedPageIds: links.parent ?? [],
    decisions: all,
  });
  const sug = suggestForIssue(idx, i, { excludeIds: new Set(hits.map((h) => h.record.id)), limit: 10 });
  const matches: DecisionMatch[] = [
    ...hits.map((h) => tierMatch(h, i.created)),
    ...sug.map((s) => suggestedMatch(byId.get(s.id) as DecisionRecord, s, i.created)),
  ];
  return groupMatches(matches, caps);
}

const texts = (ms: DecisionMatch[]) => ms.map((m) => m.decision.text);

describe.each([
  ['sample decisions alone (a brand-new site)', [] as DecisionRecord[]],
  ['sample decisions among 14 other decisions', DISTRACTORS],
])('sample content, %s', (_name, extra) => {
  it('Story A: the hero decisions are Linked by the remote link, with no "newer than ticket" flag', async () => {
    const { all, issues, pageIds } = await setup({ extra });
    const g = forIssue(all, issues.a, { own: [pageIds.arch] });
    expect(g.linked).toHaveLength(2);
    expect(texts(g.linked).some((t) => t.includes('Use Postgres row-level security for tenant isolation; no tenant filters in application code.'))).toBe(true);
    for (const m of g.linked) {
      expect(m.tier).toBe('linked');
      expect(m.newerThanIssue).toBe(false);
      expect(m.reasons.map((r) => r.code)).toContain('ISSUE_LINKS_PAGE');
      expect(m.decision.pageId).toBe(pageIds.arch);
    }
  });

  it('Story A: decisions on the page it does NOT link are Related, via the epic', async () => {
    const { all, issues, pageIds } = await setup({ extra });
    const g = forIssue(all, issues.a, { own: [pageIds.arch] });
    expect(g.related.length).toBeGreaterThan(0);
    expect(g.related.length).toBeLessThanOrEqual(5);
    for (const m of g.related) {
      expect(m.tier).toBe('related');
      expect(m.decision.pageId).toBe(pageIds.notes);
      expect(m.reasons).toEqual([{ code: 'VIA_PARENT', issueKey: 'SMP-1', inner: 'PAGE_MENTIONS_ISSUE' }]);
      expect(m.explanation).toBe('Via parent SMP-1: page mentions SMP-1');
    }
    expect(texts(g.related).some((t) => t.startsWith('Report exports run as background jobs and are emailed when ready.'))).toBe(true);
  });

  it('Story B: links nothing, and gets the meeting-notes decision as Suggested with the shared stems', async () => {
    const { all, issues, pageIds } = await setup({ extra });
    const g = forIssue(all, issues.b);
    expect(g.linked).toEqual([]);
    expect(g.related).toEqual([]);
    const first = g.suggested[0];
    expect(first?.decision.pageId).toBe(pageIds.notes);
    expect(first?.decision.text).toContain('Cache exchange rates from the rates provider for 24 hours');
    // Which stems are listed depends on the corpus weights; at least two real overlaps are required (suggestMinShared).
    expect(first?.sharedTerms).toEqual(expect.arrayContaining(['cach', 'exchang']));
    expect(first?.explanation).toMatch(/^Shares: .*(cache|exchange|rates).* \(score 0\.\d\d\)$/);
  });

  it('Story C: the decision that names it is Linked ("Decision names SMP-4")', async () => {
    const { all, issues } = await setup({ extra });
    const g = forIssue(all, issues.c);
    expect(g.linked).toHaveLength(1);
    expect(g.linked[0]?.decision.text).toContain('Rotate service API tokens every 90 days');
    expect(g.linked[0]?.explanation).toBe('Decision names SMP-4');
    expect(g.linked[0]?.newerThanIssue).toBe(false);
  });

  it('the epic sees the architecture and notes decisions as Related, not Linked', async () => {
    const { all, issues, pageIds } = await setup({ extra });
    const g = forIssue(all, issues.epic);
    expect(g.linked).toEqual([]);
    const pages = new Set(g.related.map((m) => m.decision.pageId));
    expect(pages).toEqual(new Set([pageIds.arch, pageIds.notes]));
  });
});

describe('sample content without an epic type', () => {
  it('still shows all three tiers: Linked (by link and by name), Related (page mentions A), Suggested', async () => {
    const { all, issues, pageIds } = await setup({ noEpic: true, extra: DISTRACTORS });
    expect(issues.a.parentKey).toBeUndefined();

    const a = forIssue(all, issues.a, { own: [pageIds.arch] });
    expect(a.linked).toHaveLength(2);
    const hero = a.linked.find((m) => m.decision.text.includes('row-level security'));
    expect(hero?.reasons.map((r) => r.code)).toEqual(['DECISION_NAMES_ISSUE', 'ISSUE_LINKS_PAGE']);
    expect(a.related.length).toBeGreaterThan(0);
    for (const m of a.related) {
      expect(m.decision.pageId).toBe(pageIds.notes);
      expect(m.reasons).toEqual([{ code: 'PAGE_MENTIONS_ISSUE', issueKey: 'SMP-2' }]);
    }

    const b = forIssue(all, issues.b);
    expect(b.suggested[0]?.decision.pageId).toBe(pageIds.notes);
    const c = forIssue(all, issues.c);
    expect(c.linked).toHaveLength(1);
  });
});

describe('the demo decisions stay in step with WP2s proven scenario', () => {
  it('uses the same wording for the hero and Suggested decisions', async () => {
    const { all } = await setup();
    const t = all.map((d) => d.text).join('\n');
    for (const d of DEMO_DECISIONS.filter((x) => ['p-arch:d1', 'p-notes:d1'].includes(x.id))) expect(t).toContain(d.text);
  });
});
