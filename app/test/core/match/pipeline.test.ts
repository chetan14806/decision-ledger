// The matcher the way a service uses it (f7 steps 4 and 6), on the design's demo scenario.
import { describe, expect, it } from 'vitest';
import { LIMITS } from '../../../src/config/limits';
import type { DecisionMatch, DecisionRecord, IssueSnapshot } from '../../../src/contracts/types';
import {
  buildCorpus,
  buildCorpusIndex,
  classifyDecisions,
  DEFAULT_TUNING,
  findByTopic,
  groupMatches,
  suggestedMatch,
  suggestForIssue,
  tierMatch,
  type CorpusIndex,
} from '../../../src/core/match';
import {
  ALL_DECISIONS,
  D_ARCH,
  D_ARCH_2,
  D_NOTES,
  D_REPORTING,
  D_TOKENS,
  EPIC,
  NOW,
  rec,
  STORY_A,
  STORY_B,
  STORY_C,
} from './scenario';

const caps = { linked: LIMITS.linkedCap, related: LIMITS.relatedCap, suggested: 3 };

function forIssue(
  idx: CorpusIndex,
  all: readonly DecisionRecord[],
  i: IssueSnapshot,
  links: { own?: string[]; parent?: string[] } = {},
) {
  const byId = new Map(all.map((d) => [d.id, d]));
  const hits = classifyDecisions({
    issueKey: i.key,
    parentKey: i.parentKey,
    linkedPageIds: links.own ?? [],
    parentLinkedPageIds: links.parent ?? [],
    decisions: all,
  });
  const exclude = new Set(hits.map((h) => h.record.id));
  const sug = suggestForIssue(idx, i, { excludeIds: exclude, limit: 10 });
  const matches: DecisionMatch[] = [
    ...hits.map((h) => tierMatch(h, i.created)),
    ...sug.map((s) => suggestedMatch(byId.get(s.id)!, s, i.created)),
  ];
  return groupMatches(matches, caps);
}

const idx = buildCorpusIndex(buildCorpus(ALL_DECISIONS).entries);
const ids = (ms: DecisionMatch[]) => ms.map((m) => m.decision.id);

describe('demo scenarios (b)', () => {
  it('1. Hero: Story A links the architecture page, so its decisions are Linked with no newer flag', () => {
    const g = forIssue(idx, ALL_DECISIONS, STORY_A, { own: ['p-arch'] });
    expect(ids(g.linked)).toEqual([D_ARCH.id, D_ARCH_2.id]);
    expect(g.linked[0]).toMatchObject({ tier: 'linked', newerThanIssue: false });
    expect(g.linked[0]?.explanation.startsWith('This work item links the page')).toBe(true);
    expect(g.linked[0]?.reasons).toContainEqual({ code: 'ISSUE_LINKS_PAGE', issueKey: 'SMP-2' });
  });

  it('2. Related, collapsed: a page mentioning Epic E shows under Story A via the parent, max 5', () => {
    const g = forIssue(idx, ALL_DECISIONS, STORY_A, { own: ['p-arch'] });
    expect(ids(g.related)).toEqual([D_REPORTING.id]);
    expect(g.related[0]?.explanation).toBe('Via parent SMP-1: page mentions SMP-1');
    // The linked page's decisions also keep the VIA_PARENT reason (kept, not a second listing).
    expect(g.linked[0]?.reasons.map((r) => r.code)).toEqual(['ISSUE_LINKS_PAGE', 'VIA_PARENT']);
    // The Epic itself sees the three pages' decisions as Related.
    const epic = forIssue(idx, ALL_DECISIONS, EPIC);
    expect(epic.linked).toEqual([]);
    expect(new Set(ids(epic.related))).toEqual(new Set([D_ARCH.id, D_ARCH_2.id, D_REPORTING.id]));
  });

  it('3. Suggested, labelled: Story B links nothing and gets the meeting-notes decision with stems pinned', () => {
    const g = forIssue(idx, ALL_DECISIONS, STORY_B);
    expect(g.linked).toEqual([]);
    expect(g.related).toEqual([]);
    const first = g.suggested[0];
    expect(first?.decision.id).toBe(D_NOTES.id);
    expect(first?.sharedTerms).toEqual(expect.arrayContaining(['cach', 'exchang', 'rate']));
    expect(first?.explanation).toMatch(/^Shares: (cache|exchange|rates|invoices), .* \(score 0\.4\d\)$/);
    expect(first?.explanation).toContain('cache');
    expect(g.suggested.length).toBeLessThanOrEqual(3);
  });

  it('4. Freshness: a decision naming Story C is Linked ("Decision names SMP-4"), not Suggested', () => {
    const g = forIssue(idx, ALL_DECISIONS, STORY_C);
    expect(ids(g.linked)).toEqual([D_TOKENS.id]);
    expect(g.linked[0]?.explanation).toBe('Decision names SMP-4');
    expect(ids(g.suggested)).not.toContain(D_TOKENS.id);
    // Before the decision exists, the same words still suggest nothing wrong.
    const without = ALL_DECISIONS.filter((d) => d.id !== D_TOKENS.id);
    const g2 = forIssue(buildCorpusIndex(buildCorpus(without).entries), without, STORY_C);
    expect(g2.linked).toEqual([]);
  });

  it('6. Meeting notes listing 20 keys produce only Related entries, capped at 5', () => {
    const keys = Array.from({ length: 20 }, (_, i) => `SMP-${100 + i}`).join(',');
    const notes = Array.from({ length: 12 }, (_, i) => rec({ id: `p-meet:d${i}`, text: `Standup item ${i} wording`, pageKeys: keys }));
    const all = [...ALL_DECISIONS, ...notes];
    const g = forIssue(buildCorpusIndex(buildCorpus(all).entries), all, issue('SMP-105'));
    expect(g.linked).toEqual([]);
    expect(g.related).toHaveLength(5);
    expect(g.related.every((m) => m.tier === 'related')).toBe(true);
  });

  it('Linked is capped at 20', () => {
    const many = Array.from({ length: 30 }, (_, i) => rec({ id: `p-n${i}:d1`, text: 'wording', issueKeys: 'SMP-2', decidedAt: NOW - i }));
    const g = forIssue(buildCorpusIndex(buildCorpus(many).entries), many, STORY_A);
    expect(g.linked).toHaveLength(20);
    expect(g.linked[0]?.decision.id).toBe('p-n0:d1'); // newest first
  });
});

describe('conversation starters and demo queries (f9)', () => {
  it('"What have we decided about caching?" -> the cache decision, stem cach', () => {
    const hits = findByTopic(idx, 'What have we decided about caching?');
    expect(hits).toHaveLength(1);
    expect(hits[0]?.id).toBe(D_NOTES.id);
    const m = suggestedMatch(D_NOTES, hits[0]!);
    expect(m.sharedTerms).toEqual(['cach']);
    expect(m.explanation).toMatch(/^Shares: caching \(score 0\.\d\d\)$/);
  });

  it('"Which decisions apply to this work item?" -> per-issue results for each sample story', () => {
    expect(ids(forIssue(idx, ALL_DECISIONS, STORY_A, { own: ['p-arch'] }).linked)).toContain(D_ARCH.id);
    expect(ids(forIssue(idx, ALL_DECISIONS, STORY_B).suggested)).toContain(D_NOTES.id);
    expect(ids(forIssue(idx, ALL_DECISIONS, STORY_C).linked)).toContain(D_TOKENS.id);
  });

  it('"Does this work item conflict with a recorded decision?" -> the hero decision is a candidate for Story A', () => {
    const g = forIssue(idx, ALL_DECISIONS, STORY_A, { own: ['p-arch'] });
    const first = g.linked[0];
    expect(first?.decision.text).toContain('row-level security');
    expect(first?.decision.pageTitle).toBe('Architecture decisions: multi-tenancy');
  });
});

describe('determinism and speed', () => {
  it('same input gives byte-identical output, whatever the input order', () => {
    const run = (all: DecisionRecord[]) =>
      JSON.stringify([STORY_A, STORY_B, STORY_C, EPIC].map((i) => forIssue(buildCorpusIndex(buildCorpus(all).entries), all, i, { own: ['p-arch'] })));
    const a = run(ALL_DECISIONS);
    expect(run(ALL_DECISIONS)).toBe(a);
    expect(run([...ALL_DECISIONS].reverse())).toBe(a);
  });

  // Each case times 16 runs; under full-suite load that can pass vitest's 5 s default even when one run is fast.
  // The assertions check the best single run, so the longer limit does not loosen them.
  describe('2,000-entry corpus', { timeout: 30_000 }, () => {
    const vocab = Array.from({ length: 600 }, (_, i) => `term${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + ((i / 26) | 0))}x`);
    const words = (n: number, seed: number) =>
      Array.from({ length: 14 }, (_, k) => vocab[(n * 7 + k * 31 + seed) % vocab.length]).join(' ');
    const records = Array.from({ length: 2000 }, (_, n) =>
      rec({ id: `p-${n}:d1`, text: `${words(n, 3)} cache rates`, pageTitle: `Page ${n % 40} planning`, decidedAt: NOW - n, issueKeys: n % 50 === 0 ? 'SMP-2' : undefined }),
    );
    const { entries } = buildCorpus(records);
    // Threshold 0 makes every decision sharing a term a candidate: the worst case for the scorer.
    const tuning = { ...DEFAULT_TUNING, suggestThreshold: 0, findThreshold: 0, suggestMinShared: 1 };

    // Fastest of 15 runs: other processes can steal the CPU for a moment (the suite runs in
    // parallel), which says nothing about this code. (process.cpuUsage is too coarse on Windows.)
    function bestMs<T>(fn: () => T): { ms: number; out: T } {
      let out = fn(); // warm up the JIT and the stem cache
      let best = Infinity;
      for (let k = 0; k < 15; k++) {
        const t0 = performance.now();
        out = fn();
        best = Math.min(best, performance.now() - t0);
      }
      return { ms: best, out };
    }

    it('has 2,000 entries', () => {
      expect(entries).toHaveLength(2000);
    });

    it('classify + issue match + topic find take < 100 ms', () => {
      const index = buildCorpusIndex(entries);
      const { ms, out } = bestMs(() => {
        const hits = classifyDecisions({ issueKey: 'SMP-2', parentKey: 'SMP-1', linkedPageIds: ['p-7'], decisions: records });
        const sug = suggestForIssue(index, { ...STORY_B, descriptionText: words(5, 3) }, { tuning, excludeIds: new Set(hits.map((h) => h.record.id)) });
        const found = findByTopic(index, 'cache rates', { tuning });
        return { hits, sug, found };
      });
      expect(out.hits.length).toBeGreaterThan(0);
      expect(out.sug.length).toBeGreaterThan(0);
      expect(out.found).toHaveLength(10);
      expect(ms).toBeLessThan(100);
    });

    it('building the idf index (once per corpus version) takes < 100 ms', () => {
      const { ms } = bestMs(() => buildCorpusIndex(entries));
      expect(ms).toBeLessThan(100);
    });

    it('building the corpus from 2,000 records (once per index version) stays cheap', () => {
      // Not a design requirement; a loose guard against an accidental quadratic step.
      const { ms } = bestMs(() => buildCorpus(records));
      expect(ms).toBeLessThan(500);
    });
  });
});

function issue(key: string): IssueSnapshot {
  return { ...STORY_A, key, id: `id-${key}`, parentKey: undefined };
}
