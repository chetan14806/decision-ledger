// Independent: design f11 (Rovo try/catch, L4), f3 (tier labels/collapsing), i (output safety), M3 panel.
import React from 'react';
import { describe, expect, it, vi } from 'vitest';

// The real bridge needs the Atlassian host page; a stub bridge on globalThis is enough for rendering.
vi.hoisted(() => {
  (globalThis as { __bridge?: unknown }).__bridge = { callBridge: async () => undefined };
});
import TestRenderer from 'react-test-renderer';
import {
  askDecisionKeeper,
  IssueDecisionsView,
  parseIssueResult,
  ROVO_UNAVAILABLE_MESSAGE,
  safeHref,
  shouldShowAsk,
  TIER_HINT,
  TIER_OPEN_BY_DEFAULT,
} from '../../src/frontend/shared';
import type { DecisionMatch } from '../../src/contracts/types';
import type { IssueDecisionsResult } from '../../src/contracts/services';

describe('f11 Rovo unavailable', () => {
  it('rovo.open rejecting -> the friendly message', async () => {
    const r = await askDecisionKeeper(async () => {
      throw new Error('Rovo not enabled');
    });
    expect(r).toEqual({ ok: false, message: ROVO_UNAVAILABLE_MESSAGE });
    expect(ROVO_UNAVAILABLE_MESSAGE).toBe("Rovo isn't available on this site; everything else works");
  });

  it('rovo.open throwing synchronously -> the friendly message', async () => {
    const r = await askDecisionKeeper((() => {
      throw new Error('sync');
    }) as never);
    expect(r.ok).toBe(false);
  });

  it('button shows when isEnabled is true or errors (unreliable), hides only on false', () => {
    expect(shouldShowAsk(true)).toBe(true);
    expect(shouldShowAsk('error')).toBe(true);
    expect(shouldShowAsk(undefined)).toBe(true);
    expect(shouldShowAsk(false)).toBe(false);
  });
});

describe('f3 tier presentation', () => {
  it('Linked open; Related and Suggested collapsed', () => {
    expect(TIER_OPEN_BY_DEFAULT).toEqual({ linked: true, related: false, suggested: false });
  });
  it('Suggested is labelled as not confirmed', () => {
    expect(TIER_HINT.suggested).toMatch(/not confirmed/i);
  });
});

describe('output safety', () => {
  it('safeHref only allows http(s)', () => {
    expect(safeHref('javascript:alert(1)')).toBeNull();
    expect(safeHref('data:text/html,<script>')).toBeNull();
    expect(safeHref('https://example.atlassian.net/wiki/x')).toBe('https://example.atlassian.net/wiki/x');
    expect(safeHref(42)).toBeNull();
  });

  it('malformed resolver results become an error message, not a crash', () => {
    for (const r of [null, 'x', 5, {}, { linked: 'no' }, { error: { message: '' } }]) {
      const p = parseIssueResult(r);
      expect(p.ok).toBe(false);
    }
  });
});

const m = (over: Partial<DecisionMatch> & { tier: DecisionMatch['tier']; text: string; url?: string }): DecisionMatch => ({
  decision: {
    id: `1:${over.text.slice(0, 5)}`,
    text: over.text,
    state: 'DECIDED',
    pageId: '1',
    pageTitle: 'Arch',
    pageUrl: over.url ?? 'https://example.atlassian.net/wiki/spaces/ENG/pages/1',
    decidedAt: 1_760_000_000,
    dateSource: 'inline-date',
  },
  tier: over.tier,
  reasons: [],
  newerThanIssue: false,
  explanation: `why-${over.tier}`,
  ...(over.tier === 'suggested' ? { score: 0.42, sharedTerms: ['cache', 'exchange', 'rates'] } : {}),
});

type Json = { props?: Record<string, unknown>; children?: (string | Json)[] | null };
function texts(node: Json | Json[] | null): string {
  if (!node) return '';
  if (Array.isArray(node)) return node.map(texts).join(' ');
  return [JSON.stringify(node.props ?? {}), ...(node.children ?? []).map((c: string | Json) => (typeof c === 'string' ? c : texts(c)))].join(' ');
}

describe('IssueDecisionsView render', () => {
  it('renders the three tiers with their why, and never links a javascript: URL', () => {
    const result: IssueDecisionsResult = {
      issueKey: 'PROJ-2',
      linked: [m({ tier: 'linked', text: 'Use Postgres RLS' })],
      related: [m({ tier: 'related', text: 'Reports on replica' })],
      suggested: [m({ tier: 'suggested', text: 'Cache rates', url: 'javascript:alert(1)' })],
      notices: [{ code: 'PERMISSION_UNVERIFIED', message: 'Some decisions could not be checked.' }],
    };
    let r!: TestRenderer.ReactTestRenderer;
    TestRenderer.act(() => {
      r = TestRenderer.create(React.createElement(IssueDecisionsView, { result, showAsk: false }));
    });
    const out = texts(r.toJSON() as Json | Json[] | null);
    expect(out).toContain('Linked');
    expect(out).toContain('Use Postgres RLS');
    expect(out).toMatch(/Related/);
    expect(out).toMatch(/Suggested/);
    expect(out).not.toContain('javascript:alert');
  });

  it('empty result renders an empty state that explains how to record a decision', () => {
    const result: IssueDecisionsResult = { issueKey: 'PROJ-2', linked: [], related: [], suggested: [], notices: [] };
    let r!: TestRenderer.ReactTestRenderer;
    TestRenderer.act(() => {
      r = TestRenderer.create(React.createElement(IssueDecisionsView, { result, showAsk: false }));
    });
    expect(texts(r.toJSON() as Json | Json[] | null)).toMatch(/\/decision/);
  });
});
