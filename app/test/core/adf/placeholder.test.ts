import { describe, expect, it } from 'vitest';
import { LIMITS } from '../../../src/config/limits';
import { extractPage } from '../../../src/core/adf';

const extractDecisions = (adf: unknown, meta: { pageId: string; siteHost: string }) => extractPage(adf, meta, LIMITS);

const doc = (content: unknown[]) => ({ type: 'doc', version: 1, content });
const decisionList = (...items: unknown[]) => ({ type: 'decisionList', attrs: { localId: 'l1' }, content: items });
const item = (localId: string, content: unknown[]) => ({ type: 'decisionItem', attrs: { localId, state: 'DECIDED' }, content });

describe('template placeholders (live Register showed the meeting-notes hint as a decision, 19 Dec)', () => {
  it('drops a decision that holds only placeholder hint text', () => {
    const r = extractDecisions(
      doc([decisionList(item('d1', [{ type: 'placeholder', attrs: { text: 'Type /decision to record a decision made in the meeting.' } }]))]),
      { pageId: '1', siteHost: 'example.atlassian.net' },
    );
    expect(r.decisions).toHaveLength(0);
  });
  it('keeps the real text of a decision and ignores a placeholder next to it', () => {
    const r = extractDecisions(
      doc([decisionList(item('d2', [{ type: 'text', text: 'Ship on Fridays only.' }, { type: 'placeholder', attrs: { text: 'hint' } }]))]),
      { pageId: '1', siteHost: 'example.atlassian.net' },
    );
    expect(r.decisions.map((d) => d.text)).toEqual(['Ship on Fridays only.']);
  });
});
