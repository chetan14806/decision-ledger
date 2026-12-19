import { describe, expect, it } from 'vitest';
import { classifyDecisions } from '../../../src/core/match';
import type { DecisionRecord } from '../../../src/contracts/types';
import { ALL_DECISIONS, D_ARCH, D_ARCH_2, D_NOTES, D_REPORTING, D_TOKENS, NOW, rec } from './scenario';

const NONE: string[] = [];

function ids(hits: { record: DecisionRecord }[]): string[] {
  return hits.map((h) => h.record.id);
}

describe('classifyDecisions: Linked', () => {
  it('DECISION_NAMES_ISSUE: the decision text references the issue', () => {
    const hits = classifyDecisions({ issueKey: 'SMP-4', linkedPageIds: NONE, decisions: ALL_DECISIONS });
    expect(ids(hits)).toEqual([D_TOKENS.id]);
    expect(hits[0]).toMatchObject({
      tier: 'linked',
      reasons: [{ code: 'DECISION_NAMES_ISSUE', issueKey: 'SMP-4' }],
    });
  });

  it('ISSUE_LINKS_PAGE: the issue has a remote link to the decision page', () => {
    const hits = classifyDecisions({ issueKey: 'SMP-2', linkedPageIds: ['p-arch'], decisions: ALL_DECISIONS });
    expect(ids(hits)).toEqual([D_ARCH.id, D_ARCH_2.id]);
    for (const h of hits) {
      expect(h.tier).toBe('linked');
      expect(h.reasons).toEqual([{ code: 'ISSUE_LINKS_PAGE', issueKey: 'SMP-2' }]);
    }
  });

  it('a decision that names the issue on a linked page keeps both reasons, in rule order', () => {
    const both = rec({ id: 'p-arch:dx', text: 'Ship it. SMP-2', issueKeys: 'SMP-2' });
    const hits = classifyDecisions({
      issueKey: 'SMP-2',
      linkedPageIds: ['p-arch'],
      decisions: [{ ...both, pageId: 'p-arch' }],
    });
    expect(hits).toHaveLength(1);
    expect(hits[0]?.tier).toBe('linked');
    expect(hits[0]?.reasons.map((r) => r.code)).toEqual(['DECISION_NAMES_ISSUE', 'ISSUE_LINKS_PAGE']);
  });

  it('does not match a key that only shares a prefix (SMP-1 vs SMP-12) or a page of another issue', () => {
    const d = rec({ id: 'p-x:d1', text: 'x', issueKeys: 'SMP-12,SMP-100', pageKeys: 'SMP-13' });
    expect(classifyDecisions({ issueKey: 'SMP-1', linkedPageIds: ['p-other'], decisions: [d] })).toEqual([]);
  });

  it('reads CSV keys with spaces and empty parts', () => {
    const d = rec({ id: 'p-x:d1', text: 'x', issueKeys: ' SMP-1 , ,SMP-2,' });
    expect(ids(classifyDecisions({ issueKey: 'SMP-2', linkedPageIds: NONE, decisions: [d] }))).toEqual([d.id]);
  });
});

describe('classifyDecisions: Related', () => {
  it('PAGE_MENTIONS_ISSUE: the page references the issue outside the decision', () => {
    const hits = classifyDecisions({ issueKey: 'SMP-1', linkedPageIds: NONE, decisions: ALL_DECISIONS });
    expect(ids(hits).sort()).toEqual([D_ARCH.id, D_ARCH_2.id, D_REPORTING.id].sort());
    for (const h of hits) {
      expect(h.tier).toBe('related');
      expect(h.reasons).toEqual([{ code: 'PAGE_MENTIONS_ISSUE', issueKey: 'SMP-1' }]);
    }
  });

  it('VIA_PARENT with inner PAGE_MENTIONS_ISSUE (the demo: Story A, Epic E)', () => {
    const hits = classifyDecisions({
      issueKey: 'SMP-2',
      parentKey: 'SMP-1',
      linkedPageIds: NONE,
      decisions: [D_REPORTING],
    });
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({
      tier: 'related',
      reasons: [{ code: 'VIA_PARENT', issueKey: 'SMP-1', inner: 'PAGE_MENTIONS_ISSUE' }],
    });
  });

  it('VIA_PARENT with inner DECISION_NAMES_ISSUE stays Related, not Linked', () => {
    const d = rec({ id: 'p-x:d1', text: 'x', issueKeys: 'SMP-1' });
    const hits = classifyDecisions({ issueKey: 'SMP-2', parentKey: 'SMP-1', linkedPageIds: NONE, decisions: [d] });
    expect(hits[0]).toMatchObject({
      tier: 'related',
      reasons: [{ code: 'VIA_PARENT', issueKey: 'SMP-1', inner: 'DECISION_NAMES_ISSUE' }],
    });
  });

  it('VIA_PARENT with inner ISSUE_LINKS_PAGE (the parent links the page)', () => {
    const hits = classifyDecisions({
      issueKey: 'SMP-2',
      parentKey: 'SMP-1',
      linkedPageIds: NONE,
      parentLinkedPageIds: ['p-notes'],
      decisions: [D_NOTES],
    });
    expect(hits[0]).toMatchObject({
      tier: 'related',
      reasons: [{ code: 'VIA_PARENT', issueKey: 'SMP-1', inner: 'ISSUE_LINKS_PAGE' }],
    });
  });

  it('a Linked decision also keeps its VIA_PARENT reasons', () => {
    const hits = classifyDecisions({
      issueKey: 'SMP-2',
      parentKey: 'SMP-1',
      linkedPageIds: ['p-arch'],
      decisions: [D_ARCH],
    });
    expect(hits[0]?.tier).toBe('linked');
    expect(hits[0]?.reasons).toEqual([
      { code: 'ISSUE_LINKS_PAGE', issueKey: 'SMP-2' },
      { code: 'VIA_PARENT', issueKey: 'SMP-1', inner: 'PAGE_MENTIONS_ISSUE' },
    ]);
  });

  it('ignores parent data when there is no parent, or the parent is the issue itself', () => {
    const args = { linkedPageIds: NONE, parentLinkedPageIds: ['p-notes'], decisions: [D_NOTES, D_REPORTING] };
    expect(classifyDecisions({ issueKey: 'SMP-2', ...args })).toEqual([]);
    expect(classifyDecisions({ issueKey: 'SMP-2', parentKey: 'SMP-2', ...args })).toEqual([]);
    expect(classifyDecisions({ issueKey: 'SMP-2', parentKey: '', ...args })).toEqual([]);
  });

  it('an empty issue key matches nothing', () => {
    const d = rec({ id: 'p-x:d1', text: 'x', issueKeys: '', pageKeys: '' });
    expect(classifyDecisions({ issueKey: '', linkedPageIds: NONE, decisions: [d] })).toEqual([]);
  });
});

describe('classifyDecisions: ordering and shape', () => {
  it('orders Linked before Related, then reasons desc, decidedAt desc, id asc', () => {
    const mk = (id: string, over: Partial<DecisionRecord>) => rec({ id, text: 'x', ...over });
    const decisions = [
      mk('p-b:d1', { decidedAt: NOW - 100, issueKeys: 'SMP-2' }), // linked, 1 reason, older
      mk('p-a:d2', { decidedAt: NOW - 50, issueKeys: 'SMP-2' }), // linked, 1 reason, newer
      mk('p-a:d1', { decidedAt: NOW - 50, issueKeys: 'SMP-2' }), // linked, 1 reason, newer, id first
      mk('p-c:d1', { decidedAt: NOW - 500, issueKeys: 'SMP-2', pageKeys: 'SMP-2' }), // linked, 2 reasons
      mk('p-d:d1', { decidedAt: NOW - 10, pageKeys: 'SMP-2' }), // related
    ];
    expect(ids(classifyDecisions({ issueKey: 'SMP-2', linkedPageIds: NONE, decisions }))).toEqual([
      'p-c:d1',
      'p-a:d1',
      'p-a:d2',
      'p-b:d1',
      'p-d:d1',
    ]);
  });

  it('is not capped: the caller gates first and caps afterwards', () => {
    const many = Array.from({ length: 60 }, (_, i) => rec({ id: `p-${i}:d1`, text: 'x', issueKeys: 'SMP-2' }));
    expect(classifyDecisions({ issueKey: 'SMP-2', linkedPageIds: NONE, decisions: many })).toHaveLength(60);
  });

  it('keeps one hit per decision id', () => {
    const d = rec({ id: 'p-x:d1', text: 'x', issueKeys: 'SMP-2' });
    expect(classifyDecisions({ issueKey: 'SMP-2', linkedPageIds: NONE, decisions: [d, d, { ...d }] })).toHaveLength(1);
  });

  it('does not modify its input and gives identical output twice', () => {
    const input = { issueKey: 'SMP-2', parentKey: 'SMP-1', linkedPageIds: ['p-arch'], decisions: [...ALL_DECISIONS] };
    const before = JSON.stringify(input);
    const a = JSON.stringify(classifyDecisions(input));
    const b = JSON.stringify(classifyDecisions(input));
    expect(a).toBe(b);
    expect(JSON.stringify(input)).toBe(before);
  });

  it('handles an empty candidate list', () => {
    expect(classifyDecisions({ issueKey: 'SMP-2', linkedPageIds: NONE, decisions: [] })).toEqual([]);
  });
});

describe('classifyDecisions: mentioned pages (Jira "mentioned in" links)', () => {
  it('a mentioned page is Related (PAGE_MENTIONS_ISSUE), never Linked', () => {
    const hits = classifyDecisions({ issueKey: 'SMP-2', linkedPageIds: NONE, mentionedPageIds: ['p-arch'], decisions: ALL_DECISIONS });
    expect(ids(hits)).toEqual([D_ARCH.id, D_ARCH_2.id]);
    for (const h of hits) {
      expect(h.tier).toBe('related');
      expect(h.reasons).toEqual([{ code: 'PAGE_MENTIONS_ISSUE', issueKey: 'SMP-2' }]);
    }
  });

  it('a deliberate link to the same page still makes it Linked', () => {
    const hits = classifyDecisions({ issueKey: 'SMP-2', linkedPageIds: ['p-arch'], mentionedPageIds: ['p-arch'], decisions: ALL_DECISIONS });
    expect(hits.every((h) => h.tier === 'linked')).toBe(true);
  });

  it('parent mentions only apply with a parent key', () => {
    const none = classifyDecisions({ issueKey: 'SMP-2', linkedPageIds: NONE, parentMentionedPageIds: ['p-arch'], decisions: ALL_DECISIONS });
    expect(none).toEqual([]);
    const via = classifyDecisions({ issueKey: 'X-1', parentKey: 'SMP-2', linkedPageIds: NONE, parentMentionedPageIds: ['p-arch'], decisions: ALL_DECISIONS });
    expect(via.length).toBeGreaterThan(0);
    for (const h of via) {
      expect(h.tier).toBe('related');
      expect(h.reasons[0]).toMatchObject({ code: 'VIA_PARENT', inner: 'PAGE_MENTIONS_ISSUE' });
    }
  });
});
