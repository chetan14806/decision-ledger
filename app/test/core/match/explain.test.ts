import { describe, expect, it } from 'vitest';
import {
  classifyDecisions,
  explainReason,
  explainReasons,
  explainSuggested,
  groupMatches,
  newerThanIssue,
  suggestedMatch,
  tierMatch,
  toDecisionView,
  type SuggestHit,
} from '../../../src/core/match';
import type { DecisionMatch } from '../../../src/contracts/types';
import { D_ARCH, D_NOTES, D_REPORTING, D_TOKENS, DAY, NOW, rec, THREE_WEEKS_AGO } from './scenario';

describe('newerThanIssue (f4)', () => {
  it('inline-date: exact comparison, newer only when strictly after creation', () => {
    expect(newerThanIssue({ dateSource: 'inline-date', decidedAt: NOW - DAY }, NOW)).toBe(false);
    expect(newerThanIssue({ dateSource: 'inline-date', decidedAt: NOW }, NOW)).toBe(false);
    expect(newerThanIssue({ dateSource: 'inline-date', decidedAt: NOW + DAY }, NOW)).toBe(true);
  });

  it('page date: older than the issue is false, otherwise "maybe"', () => {
    expect(newerThanIssue({ dateSource: 'page', decidedAt: NOW - DAY }, NOW)).toBe(false);
    expect(newerThanIssue({ dateSource: 'page', decidedAt: NOW }, NOW)).toBe('maybe');
    expect(newerThanIssue({ dateSource: 'page', decidedAt: NOW + DAY }, NOW)).toBe('maybe');
  });
});

describe('explanations', () => {
  it('one template per reason', () => {
    expect(explainReason({ code: 'DECISION_NAMES_ISSUE', issueKey: 'SMP-4' })).toBe('Decision names SMP-4');
    expect(explainReason({ code: 'ISSUE_LINKS_PAGE', issueKey: 'SMP-2' })).toBe('This work item links the page');
    expect(explainReason({ code: 'PAGE_MENTIONS_ISSUE', issueKey: 'SMP-2' })).toBe(
      'On a related page: page mentions SMP-2',
    );
    expect(explainReason({ code: 'VIA_PARENT', issueKey: 'SMP-1', inner: 'PAGE_MENTIONS_ISSUE' })).toBe(
      'Via parent SMP-1: page mentions SMP-1',
    );
    expect(explainReason({ code: 'VIA_PARENT', issueKey: 'SMP-1', inner: 'DECISION_NAMES_ISSUE' })).toBe(
      'Via parent SMP-1: decision names SMP-1',
    );
    expect(explainReason({ code: 'VIA_PARENT', issueKey: 'SMP-1', inner: 'ISSUE_LINKS_PAGE' })).toBe(
      'Via parent SMP-1: parent links the page',
    );
    expect(explainReason({ code: 'VIA_PARENT', issueKey: 'SMP-1' })).toBe('Via parent SMP-1: a rule holds');
  });

  it('shows only direct reasons when there is one (19 Dec: indirect ones were noise on Linked rows)', () => {
    expect(
      explainReasons([
        { code: 'ISSUE_LINKS_PAGE', issueKey: 'SMP-2' },
        { code: 'VIA_PARENT', issueKey: 'SMP-1', inner: 'PAGE_MENTIONS_ISSUE' },
      ]),
    ).toBe('This work item links the page');
    expect(
      explainReasons([
        { code: 'DECISION_NAMES_ISSUE', issueKey: 'SMP-2' },
        { code: 'ISSUE_LINKS_PAGE', issueKey: 'SMP-2' },
      ]),
    ).toBe('Decision names SMP-2; This work item links the page');
  });
  it('joins indirect reasons with "; " in order when there is no direct one', () => {
    expect(
      explainReasons([
        { code: 'PAGE_MENTIONS_ISSUE', issueKey: 'SMP-2' },
        { code: 'VIA_PARENT', issueKey: 'SMP-1', inner: 'PAGE_MENTIONS_ISSUE' },
      ]),
    ).toBe('On a related page: page mentions SMP-2; Via parent SMP-1: page mentions SMP-1');
  });

  it('suggested template: readable words and a 2-decimal score', () => {
    expect(explainSuggested(['cache', 'exchange', 'rates'], 0.479)).toBe('Shares: cache, exchange, rates (score 0.48)');
    expect(explainSuggested(['rates'], 0.2)).toBe('Shares: rates (score 0.20)');
  });
});

describe('toDecisionView', () => {
  it('copies the display fields and omits empty optionals', () => {
    const v = toDecisionView(rec({ id: 'p-1:a', text: 'T', pageTitle: 'P' }));
    expect(Object.keys(v).sort()).toEqual(
      ['dateSource', 'decidedAt', 'id', 'pageId', 'pageTitle', 'pageUrl', 'state', 'text'].sort(),
    );
  });

  it('keeps spaceKey, sectionPath and pageAuthorId when present, and never leaks storage fields', () => {
    const v = toDecisionView(D_ARCH);
    expect(v).toMatchObject({ spaceKey: 'ENG', sectionPath: 'Data layer', pageAuthorId: 'acc-1' });
    expect(v).not.toHaveProperty('spaceId');
    expect(v).not.toHaveProperty('issueKeys');
    expect(v).not.toHaveProperty('pageKeys');
    expect(toDecisionView(rec({ id: 'p-1:a', text: 'T', spaceKey: '', sectionPath: '' }))).not.toHaveProperty('spaceKey');
  });
});

describe('tierMatch and suggestedMatch', () => {
  it('Linked match: reasons, explanation and the "no newer flag" demo case (inline date 3 weeks ago)', () => {
    const [hit] = classifyDecisions({ issueKey: 'SMP-2', linkedPageIds: ['p-arch'], decisions: [D_ARCH] });
    const m = tierMatch(hit!, NOW);
    expect(m).toMatchObject({
      tier: 'linked',
      reasons: [{ code: 'ISSUE_LINKS_PAGE', issueKey: 'SMP-2' }],
      newerThanIssue: false,
      explanation: 'This work item links the page',
    });
    expect(m).not.toHaveProperty('score');
    expect(m).not.toHaveProperty('sharedTerms');
  });

  it('flags a decision newer than the ticket', () => {
    const newer = rec({ id: 'p-x:a', text: 'x', issueKeys: 'SMP-4', decidedAt: NOW + DAY });
    const [hit] = classifyDecisions({ issueKey: 'SMP-4', linkedPageIds: [], decisions: [newer] });
    expect(tierMatch(hit!, NOW).newerThanIssue).toBe(true);
    const pageDated = { ...newer, dateSource: 'page' as const };
    const [hit2] = classifyDecisions({ issueKey: 'SMP-4', linkedPageIds: [], decisions: [pageDated] });
    expect(tierMatch(hit2!, NOW).newerThanIssue).toBe('maybe');
  });

  it('Related match via the parent (demo scenario 2)', () => {
    const [hit] = classifyDecisions({ issueKey: 'SMP-2', parentKey: 'SMP-1', linkedPageIds: [], decisions: [D_REPORTING] });
    const m = tierMatch(hit!, NOW);
    expect(m.tier).toBe('related');
    expect(m.explanation).toBe('Via parent SMP-1: page mentions SMP-1');
  });

  it('Suggested match carries score, stems, readable explanation, and a deterministic copy of sharedTerms', () => {
    const hit: SuggestHit = {
      id: D_NOTES.id,
      pageId: D_NOTES.pageId,
      decidedAt: D_NOTES.decidedAt,
      score: 0.479,
      sharedTerms: ['cach', 'exchang', 'rate'],
      displayTerms: ['cache', 'exchange', 'rates'],
    };
    const m = suggestedMatch(D_NOTES, hit, NOW);
    expect(m).toMatchObject({
      tier: 'suggested',
      reasons: [],
      score: 0.479,
      sharedTerms: ['cach', 'exchang', 'rate'],
      newerThanIssue: false,
      explanation: 'Shares: cache, exchange, rates (score 0.48)',
    });
    expect(m.sharedTerms).not.toBe(hit.sharedTerms);
    expect(m.decision.decidedAt).toBe(THREE_WEEKS_AGO);
  });

  it('without an issue (topic search) newerThanIssue is false', () => {
    const hit: SuggestHit = { id: 'x', pageId: 'p', decidedAt: 1, score: 0.3, sharedTerms: ['a'], displayTerms: ['a'] };
    expect(suggestedMatch(D_TOKENS, hit).newerThanIssue).toBe(false);
  });
});

describe('groupMatches', () => {
  const mk = (id: string, tier: DecisionMatch['tier'], o: { reasons?: number; decidedAt?: number; score?: number }): DecisionMatch => ({
    decision: toDecisionView(rec({ id, text: 't', decidedAt: o.decidedAt ?? 1 })),
    tier,
    reasons: Array.from({ length: o.reasons ?? 1 }, () => ({ code: 'ISSUE_LINKS_PAGE', issueKey: 'SMP-1' })),
    ...(o.score !== undefined ? { score: o.score } : {}),
    newerThanIssue: false,
    explanation: '',
  });

  it('splits by tier, orders each, and applies the caps', () => {
    const matches = [
      mk('p-2:a', 'linked', { reasons: 1, decidedAt: 5 }),
      mk('p-1:a', 'linked', { reasons: 2, decidedAt: 1 }),
      mk('p-3:a', 'linked', { reasons: 1, decidedAt: 9 }),
      mk('p-4:a', 'related', { decidedAt: 1 }),
      mk('p-5:a', 'related', { decidedAt: 2 }),
      mk('p-6:a', 'suggested', { reasons: 0, score: 0.3, decidedAt: 1 }),
      mk('p-7:a', 'suggested', { reasons: 0, score: 0.5, decidedAt: 1 }),
      mk('p-8:a', 'suggested', { reasons: 0, score: 0.3, decidedAt: 7 }),
    ];
    const g = groupMatches(matches, { linked: 2, related: 5, suggested: 2 });
    expect(g.linked.map((m) => m.decision.id)).toEqual(['p-1:a', 'p-3:a']);
    expect(g.related.map((m) => m.decision.id)).toEqual(['p-5:a', 'p-4:a']);
    expect(g.suggested.map((m) => m.decision.id)).toEqual(['p-7:a', 'p-8:a']);
  });

  it('keeps one match per decision id per tier and tolerates empty input and zero caps', () => {
    const a = mk('p-1:a', 'linked', {});
    expect(groupMatches([a, { ...a }], { linked: 20, related: 5, suggested: 3 }).linked).toHaveLength(1);
    expect(groupMatches([], { linked: 20, related: 5, suggested: 3 })).toEqual({ linked: [], related: [], suggested: [] });
    expect(groupMatches([a], { linked: 0, related: 0, suggested: -1 }).linked).toEqual([]);
  });

  it('does not mutate its input', () => {
    const matches = [mk('p-2:a', 'linked', { decidedAt: 1 }), mk('p-1:a', 'linked', { decidedAt: 2 })];
    const before = matches.map((m) => m.decision.id);
    groupMatches(matches, { linked: 20, related: 5, suggested: 3 });
    expect(matches.map((m) => m.decision.id)).toEqual(before);
  });
});
