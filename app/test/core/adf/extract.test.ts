import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LIMITS } from '../../../src/config/limits';
import type { ExtractedDecision, PageExtraction } from '../../../src/contracts/types';
import { extractPage, type ExtractLimits } from '../../../src/core/adf';

const SITE = 'example.atlassian.net';
const META = { pageId: '4718593', siteHost: SITE };

function fixture(name: string): unknown {
  return JSON.parse(readFileSync(join(__dirname, '..', '..', 'fixtures', 'adf', name), 'utf8')) as unknown;
}
const run = (adf: unknown, limits: ExtractLimits = LIMITS): PageExtraction => extractPage(adf, META, limits);

// Small builders for ad-hoc documents.
const t = (text: string, marks?: unknown[]) => (marks ? { type: 'text', text, marks } : { type: 'text', text });
const di = (localId: string | undefined, ...content: unknown[]) => ({
  type: 'decisionItem',
  attrs: localId === undefined ? { state: 'DECIDED' } : { localId, state: 'DECIDED' },
  content,
});
const dl = (...items: unknown[]) => ({ type: 'decisionList', attrs: { localId: 'list' }, content: items });
const doc = (...content: unknown[]) => ({ type: 'doc', version: 1, content });
const byId = (r: PageExtraction, id: string): ExtractedDecision => {
  const d = r.decisions.find((x) => x.localId === id);
  if (!d) throw new Error(`no decision ${id}`);
  return d;
};

describe('real fixture (spike-decision.json)', () => {
  it('yields exactly one DECIDED decision naming MC-53', () => {
    const r = run(fixture('spike-decision.json'));
    expect(r.decisions).toHaveLength(1);
    const d = r.decisions[0] as ExtractedDecision;
    expect(d).toMatchObject({
      localId: 'di-test-1',
      ordinal: 0,
      state: 'DECIDED',
      text: 'We will cache webinar registration data in Redis for 24 hours (MC-53).',
      truncated: false,
      sectionPath: [],
      containers: ['doc'],
      issueKeys: ['MC-53'],
      mentionIds: [],
      inlineDates: [],
    });
    expect(d.textHash).toMatch(/^[0-9a-f]{16}$/);
    expect(r.warnings).toEqual([]);
  });

  it('reports the key outside the decision as a page-level ref', () => {
    const r = run(fixture('spike-decision.json'));
    expect(r.pageIssueRefs).toEqual([{ key: 'MC-53', via: 'text', scope: 'page' }]);
  });
});

describe('containers', () => {
  const r = run(fixture('synthetic-containers.json'));

  it('finds a decision in every container kind, in document order', () => {
    expect(r.decisions.map((d) => d.localId)).toEqual([
      'd-doc', 'd-table', 'd-panel', 'd-expand', 'd-nested', 'd-col', 'd-ext', 'd-sync', 'd-list', 'd-quote', 'd-future',
    ]);
    expect(r.decisions.map((d) => d.ordinal)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it('records the container chain', () => {
    expect(byId(r, 'd-doc').containers).toEqual(['doc']);
    expect(byId(r, 'd-table').containers).toEqual(['doc', 'table']);
    expect(byId(r, 'd-panel').containers).toEqual(['doc', 'panel']);
    expect(byId(r, 'd-expand').containers).toEqual(['doc', 'expand']);
    expect(byId(r, 'd-nested').containers).toEqual(['doc', 'expand', 'nestedExpand']);
    expect(byId(r, 'd-col').containers).toEqual(['doc', 'layoutColumn']);
    expect(byId(r, 'd-ext').containers).toEqual(['doc', 'bodiedExtension']);
    expect(byId(r, 'd-sync').containers).toEqual(['doc', 'bodiedSyncBlock']);
    expect(byId(r, 'd-list').containers).toEqual(['doc', 'listItem']);
    expect(byId(r, 'd-quote').containers).toEqual(['doc', 'blockquote']);
    expect(byId(r, 'd-future').containers).toEqual(['doc', 'other']);
  });

  it('keeps the state as written', () => {
    expect(byId(r, 'd-panel').state).toBe('UNDECIDED');
    expect(byId(r, 'd-doc').state).toBe('DECIDED');
  });

  it('tracks the heading trail (at most 3, deepest last, dropping deeper levels)', () => {
    expect(byId(r, 'd-doc').sectionPath).toEqual(['Tenancy', 'Isolation', 'Row level security'].slice(-3));
    expect(byId(r, 'd-table').sectionPath).toEqual(['Architecture', 'Tables and panels']);
    expect(byId(r, 'd-quote').sectionPath).toEqual(['Architecture', 'Tables and panels']);
  });

  it('skips code blocks and warns about sync block references', () => {
    expect(r.pageIssueRefs.map((x) => x.key)).not.toContain('MC-99');
    expect(r.warnings).toEqual(['SYNC_BLOCK_REFERENCE']);
  });
});

describe('headings and section paths', () => {
  it('cuts each heading to 80 chars and caps the trail at 3', () => {
    const long = 'H'.repeat(200);
    const r = run(doc(
      { type: 'heading', attrs: { level: 1 }, content: [t('One')] },
      { type: 'heading', attrs: { level: 2 }, content: [t('Two')] },
      { type: 'heading', attrs: { level: 3 }, content: [t('Three')] },
      { type: 'heading', attrs: { level: 4 }, content: [t(long)] },
      dl(di('a', t('x'))),
    ));
    const path = (r.decisions[0] as ExtractedDecision).sectionPath;
    expect(path).toHaveLength(3);
    expect(path.slice(0, 2)).toEqual(['Two', 'Three']);
    expect((path[2] as string).length).toBeLessThanOrEqual(80);
  });

  it('a new heading drops deeper ones', () => {
    const h = (level: number, s: string) => ({ type: 'heading', attrs: { level }, content: [t(s)] });
    const r = run(doc(h(1, 'A'), h(2, 'B'), h(3, 'C'), dl(di('x', t('one'))), h(2, 'B2'), dl(di('y', t('two')))));
    expect(byId(r, 'x').sectionPath).toEqual(['A', 'B', 'C']);
    expect(byId(r, 'y').sectionPath).toEqual(['A', 'B2']);
  });

  it('tolerates a heading with a bad level or no content', () => {
    const r = run(doc({ type: 'heading', attrs: { level: 'x' } }, { type: 'heading' }, dl(di('a', t('x')))));
    expect(r.decisions).toHaveLength(1);
  });
});

describe('inline flattening', () => {
  const r = run(fixture('synthetic-inline.json'));
  const d = byId(r, 'd-mix');

  it('flattens every inline node type into one clean line', () => {
    expect(d.text).toBe(
      'Owner @someone decided on 2025-01-27 status [APPROVED] 🎉 see MC-53 and [page] and ' +
        'docs.example.com/guides/very/long/path/that/keeps/going/and… and [link] file [file] macro MC-77 summary ' +
        'code MC-5 linked docs other site theirs',
    );
    expect(d.text).not.toMatch(/[\n\t\r]/);
  });

  it('collects mentions, dates and keys', () => {
    expect(d.mentionIds).toEqual(['acc-1']);
    expect(d.inlineDates).toEqual(['2025-01-27']);
    // smart link, jira macro, link mark on the same site; code-marked MC-5 and the other-site link are not refs
    expect(d.issueKeys).toEqual(['MC-53', 'MC-77', 'MC-88']);
  });

  it('skips empty and blank items with EMPTY_DECISION, and keeps odd states', () => {
    expect(r.decisions.map((x) => x.localId)).toEqual(['d-mix', 'd-odd']);
    expect(r.warnings).toContain('EMPTY_DECISION');
    expect(byId(r, 'd-odd').state).toBe('WEIRD_STATE');
    expect(byId(r, 'd-odd').ordinal).toBe(1);
  });

  it('shortens other-site URLs to host+path of at most 60 chars', () => {
    const m = /docs\.example\.com\S*/.exec(d.text)?.[0] ?? '';
    expect(m.length).toBeLessThanOrEqual(60);
  });

  it('cleans control characters and whitespace, applies NFC', () => {
    const x = run(doc(dl(di('a', t('Caf\u0065\u0301\u0000 \t\n  na\u202Eme\u00a0\u00a0end')))));
    expect((x.decisions[0] as ExtractedDecision).text).toBe('Café name end');
  });

  it('handles mentions without names and bad attrs', () => {
    const x = run(doc(dl(di('a',
      { type: 'mention', attrs: { id: 'u1' } },
      t(' '),
      { type: 'mention', attrs: { id: 42, text: 'Bob' } },
      { type: 'date', attrs: { timestamp: 'oops' } },
      { type: 'status', attrs: {} },
      t(' ok'),
    ))));
    const d0 = x.decisions[0] as ExtractedDecision;
    expect(d0.text).toBe('@someone @someone ok'); // display names are never stored
    expect(d0.mentionIds).toEqual(['u1']);
    expect(d0.inlineDates).toEqual([]);
  });

  it('keeps text of unknown inline wrappers and attrs.text of unknown leaves', () => {
    const x = run(doc(dl(di('a', t('A '), { type: 'newThing', attrs: { text: 'leaf' } }, t(' '), { type: 'wrapper', content: [t('inner')] }, t('B')))));
    expect((x.decisions[0] as ExtractedDecision).text).toBe('A leaf inner B');
  });

  it('lists each inline date once, in document order', () => {
    const x = run(doc(dl(di('a',
      { type: 'date', attrs: { timestamp: '1737936000000' } },
      { type: 'date', attrs: { timestamp: '1737936000000' } },
      { type: 'date', attrs: { timestamp: '1700000000000' } },
    ))));
    expect((x.decisions[0] as ExtractedDecision).inlineDates).toEqual(['2025-01-27', '2023-11-14']);
  });
});

describe('truncation', () => {
  it('cuts to the limit with an ellipsis and flags it', () => {
    const r = run(doc(dl(di('a', t('word '.repeat(1000))))));
    const d = r.decisions[0] as ExtractedDecision;
    expect(d.text.length).toBeLessThanOrEqual(LIMITS.decisionText);
    expect(d.text.endsWith('…')).toBe(true);
    expect(d.truncated).toBe(true);
  });

  it('does not split a surrogate pair', () => {
    const r = run(doc(dl(di('a', t('😀'.repeat(3000))))), { ...LIMITS, decisionText: 101 });
    const d = r.decisions[0] as ExtractedDecision;
    expect(d.text.length).toBeLessThanOrEqual(101);
    expect(d.text.slice(0, -1)).toMatch(/^(?:😀)+$/u);
  });

  it('bounds memory on a multi-megabyte text node', () => {
    const r = run(doc(dl(di('a', t(`${'x'.repeat(5_000_000)} MC-1`)))));
    const d = r.decisions[0] as ExtractedDecision;
    expect(d.text.length).toBeLessThanOrEqual(LIMITS.decisionText);
    expect(d.truncated).toBe(true);
  });

  it('reports exact-limit text as not truncated', () => {
    const r = run(doc(dl(di('a', t('a'.repeat(LIMITS.decisionText))))));
    expect((r.decisions[0] as ExtractedDecision).truncated).toBe(false);
  });
});

describe('localIds', () => {
  it('generates stable x- ids for missing ids', () => {
    const a = run(doc(dl(di(undefined, t('same text')))));
    const b = run(doc(dl(di(undefined, t('same text')))));
    const id = (a.decisions[0] as ExtractedDecision).localId;
    expect(id).toMatch(/^x-[0-9a-f]{12}$/);
    expect((b.decisions[0] as ExtractedDecision).localId).toBe(id);
  });

  it('the generated id depends on page, position and text', () => {
    const x = (pageId: string, text: string) =>
      (extractPage(doc(dl(di(undefined, t(text)))), { pageId, siteHost: SITE }, LIMITS).decisions[0] as ExtractedDecision).localId;
    expect(x('1', 'a')).not.toBe(x('2', 'a'));
    expect(x('1', 'a')).not.toBe(x('1', 'b'));
  });

  it('keeps the first of duplicate ids and regenerates the rest', () => {
    const r = run(doc(dl(di('dup', t('one')), di('dup', t('two'))), dl(di('dup', t('three')))));
    const ids = r.decisions.map((d) => d.localId);
    expect(ids[0]).toBe('dup');
    expect(new Set(ids).size).toBe(3);
    expect(ids[1]).toMatch(/^x-/);
    expect(ids[2]).toMatch(/^x-/);
  });

  it('identical text in identical places still gets distinct ids', () => {
    const r = run(doc(dl(di(undefined, t('same')), di(undefined, t('same')))));
    expect(new Set(r.decisions.map((d) => d.localId)).size).toBe(2);
  });

  it('replaces ids that are unsafe in a storage key', () => {
    const r = run(doc(dl(di('has:colon', t('a')), di('white space', t('b')), di('', t('c')), di('é', t('d')), di('x'.repeat(101), t('e')))));
    expect(r.decisions.every((d) => /^x-[0-9a-f]{12}$/.test(d.localId))).toBe(true);
  });

  it('accepts uuid-style ids', () => {
    const id = '3f2b8c1e-4d5a-4e6f-9a0b-1c2d3e4f5a6b';
    expect((run(doc(dl(di(id, t('a'))))).decisions[0] as ExtractedDecision).localId).toBe(id);
  });
});

describe('state', () => {
  it('defaults a missing or non-string state to UNDECIDED and trims odd ones', () => {
    const item = (state: unknown) => ({ type: 'decisionItem', attrs: { localId: `s${String(state)}`, state }, content: [t('x')] });
    const r = run(doc(dl(item(undefined), item(7), item('  DECIDED '), item('a'.repeat(100)))));
    expect(r.decisions.map((d) => d.state)).toEqual(['UNDECIDED', 'UNDECIDED', 'DECIDED', 'a'.repeat(40)]);
  });
});

describe('page-level refs', () => {
  const r = run(fixture('synthetic-refs.json'));
  const keys = r.pageIssueRefs.map((x) => `${x.key}:${x.via}`);

  it('finds keys in headings, paragraphs, cards and macros outside decisions', () => {
    expect(keys).toEqual([
      'MC-10:text', 'MC-11:text', 'MC-12:text', 'MC-16:smartLink', 'MC-18:jiraMacro', 'MC-19:jiraMacro',
    ]);
    expect(r.pageIssueRefs.every((x) => x.scope === 'page')).toBe(true);
  });

  it('ignores code marks, code blocks, look-alikes, glued keys and other sites', () => {
    const all = r.pageIssueRefs.map((x) => x.key);
    for (const bad of ['MC-13', 'MC-20', 'MC-14', 'MC-15', 'OT-17', 'UTF-8', 'ISO-9001', 'COVID-19', 'CVE-2024']) {
      expect(all).not.toContain(bad);
    }
  });

  it('keeps keys inside a decision out of the page refs', () => {
    expect(r.pageIssueRefs.map((x) => x.key)).not.toContain('MC-21');
    expect((r.decisions[0] as ExtractedDecision).issueKeys).toEqual(['MC-21']);
  });

  it('look-alikes inside a decision are not keys either', () => {
    const x = run(doc(dl(di('a', t('Use UTF-8 and ISO-9001 after COVID-19, see MC-1.')))));
    expect((x.decisions[0] as ExtractedDecision).issueKeys).toEqual(['MC-1']);
  });

  it('same-site browse URLs typed as plain text count; other sites do not', () => {
    const x = run(doc(dl(di('a', t(`See https://${SITE}/browse/AB-5 and https://other.net/browse/ZZ-6`)))));
    expect((x.decisions[0] as ExtractedDecision).issueKeys).toEqual(['AB-5']);
  });

  it('does nothing with keys when the site host is unknown', () => {
    const x = extractPage(
      doc(dl(di('a', { type: 'inlineCard', attrs: { url: `https://${SITE}/browse/AB-5` } }))),
      { pageId: '1', siteHost: '' },
      LIMITS,
    );
    expect((x.decisions[0] as ExtractedDecision).issueKeys).toEqual([]);
  });

  it('caps keys per decision and per page', () => {
    const many = Array.from({ length: 400 }, (_, i) => `AB-${i + 1}`).join(' ');
    const x = run(doc({ type: 'paragraph', content: [t(many)] }, dl(di('a', t(many)))));
    expect(x.pageIssueRefs.length).toBe(200);
    expect((x.decisions[0] as ExtractedDecision).issueKeys.length).toBe(50);
  });
});

describe('limits', () => {
  const manyDecisions = (n: number) => doc(dl(...Array.from({ length: n }, (_, i) => di(`d${i}`, t(`Decision number ${i}`)))));

  it('stops adding decisions at maxDecisionsPerPage, warns, and keeps page refs', () => {
    const adf = doc(dl(di('a', t('one')), di('b', t('two')), di('c', t('three'))), { type: 'paragraph', content: [t('Later MC-9')] });
    const r = run(adf, { ...LIMITS, maxDecisionsPerPage: 2 });
    expect(r.decisions.map((d) => d.localId)).toEqual(['a', 'b']);
    expect(r.warnings).toContain('MAX_DECISIONS');
    expect(r.pageIssueRefs.map((x) => x.key)).toEqual(['MC-9']);
  });

  it('uses the real cap of 200', () => {
    const r = run(manyDecisions(250));
    expect(r.decisions).toHaveLength(LIMITS.maxDecisionsPerPage);
    expect(r.warnings).toContain('MAX_DECISIONS');
  });

  it('stops at maxNodes with a warning and keeps what it found', () => {
    const r = run(manyDecisions(100), { ...LIMITS, maxNodes: 50 });
    expect(r.warnings).toContain('MAX_NODES');
    expect(r.decisions.length).toBeGreaterThan(0);
    expect(r.decisions.length).toBeLessThan(100);
  });

  it('stops a huge flat page at maxNodes without walking it all', () => {
    const paragraphs = Array.from({ length: 3000 }, () => ({ type: 'paragraph', content: [t('x')] }));
    const r = run(doc(...paragraphs), { ...LIMITS, maxNodes: 1000 });
    expect(r.warnings).toEqual(['MAX_NODES']);
  });

  function nested(levels: number, leaf: unknown): unknown {
    let node = leaf;
    for (let i = 0; i < levels; i += 1) node = { type: 'blockquote', content: [node] };
    return node;
  }

  it('extracts a decision nested 98 levels deep, and warns beyond maxDepth', () => {
    const ok = run(doc(nested(98, dl(di('deep', t('deep one'))))));
    expect(ok.decisions.map((d) => d.localId)).toEqual(['deep']);
    expect(ok.warnings).toEqual([]);
    const tooDeep = run(doc(nested(150, dl(di('deeper', t('too deep'))))));
    expect(tooDeep.decisions).toEqual([]);
    expect(tooDeep.warnings).toEqual(['MAX_DEPTH']);
  });

  it('survives 100,000 levels of nesting without a stack overflow', () => {
    const r = run(doc(nested(100_000, { type: 'paragraph', content: [t('x')] })));
    expect(r.warnings).toContain('MAX_DEPTH');
  });

  it('honours a smaller maxDepth', () => {
    const r = run(doc(nested(5, dl(di('a', t('x'))))), { ...LIMITS, maxDepth: 3 });
    expect(r.decisions).toEqual([]);
    expect(r.warnings).toContain('MAX_DEPTH');
  });
});

describe('malformed input never throws', () => {
  const inputs: [string, unknown][] = [
    ['null', null],
    ['undefined', undefined],
    ['number', 42],
    ['array', []],
    ['empty object', {}],
    ['untyped root', { content: [] }],
    ['text root', 'not json'],
    ['json string', JSON.stringify(doc(dl(di('a', t('from a string')))))],
    ['content not array', { type: 'doc', content: 'oops' }],
    ['null children', doc(null, 1, 'x', [], {})],
    ['decisionList without content', doc({ type: 'decisionList' })],
    ['decisionList with junk items', doc({ type: 'decisionList', content: [null, 1, { type: 'paragraph' }, di('ok', t('fine'))] })],
    ['item content not array', doc(dl({ type: 'decisionItem', attrs: { localId: 'a' }, content: 'x' }))],
    ['text without text', doc(dl(di('a', { type: 'text' }, t('x'))))],
    ['attrs wrong type', doc(dl({ type: 'decisionItem', attrs: 'bad', content: [t('x')] }))],
    ['marks wrong type', doc(dl(di('a', { type: 'text', text: 'x', marks: 'nope' })))],
    ['marks with junk', doc(dl(di('a', { type: 'text', text: 'x', marks: [null, 1, { type: 'link' }, { type: 'link', attrs: { href: 5 } }] })))],
    ['heading level huge', doc({ type: 'heading', attrs: { level: 1e9 }, content: [t('x')] }, dl(di('a', t('y'))))],
    ['jira macro junk', doc({ type: 'extension', attrs: { extensionKey: 'jira', parameters: 5 } })],
    ['__proto__ keys', JSON.parse('{"type":"doc","__proto__":{"x":1},"content":[{"type":"decisionList","content":[{"type":"decisionItem","attrs":{"__proto__":{"localId":"p"}},"content":[{"type":"text","text":"x"}]}]}]}')],
  ];

  it.each(inputs)('%s', (_name, input) => {
    const r = run(input);
    expect(Array.isArray(r.decisions)).toBe(true);
    expect(Array.isArray(r.pageIssueRefs)).toBe(true);
    expect(Array.isArray(r.warnings)).toBe(true);
  });

  it('flags malformed nodes and still extracts the valid ones', () => {
    const r = run(doc({ type: 'decisionList', content: [null, di('ok', t('fine'))] }, 7));
    expect(r.decisions.map((d) => d.localId)).toEqual(['ok']);
    expect(r.warnings).toContain('MALFORMED_NODE');
  });

  it('parses a JSON string body', () => {
    const r = run(JSON.stringify(doc(dl(di('a', t('from a string'))))));
    expect(r.decisions.map((d) => d.localId)).toEqual(['a']);
  });

  it('tolerates bad meta', () => {
    expect(() => extractPage(doc(dl(di(undefined, t('x')))), {} as never, LIMITS)).not.toThrow();
    expect(() => extractPage(doc(), null as never, LIMITS)).not.toThrow();
  });

  it('a cyclic structure ends at the node cap instead of looping forever', () => {
    const cyc: Record<string, unknown> = { type: 'blockquote', content: [] };
    (cyc.content as unknown[]).push(cyc, cyc);
    const r = run(cyc, { ...LIMITS, maxNodes: 10_000 });
    expect(r.warnings.length).toBeGreaterThan(0);
  });
});

describe('warnings', () => {
  it('are unique and ordered by first occurrence', () => {
    const r = run(doc(null, { type: 'syncBlock' }, null, { type: 'syncBlock' }, dl(di('a'))));
    expect(r.warnings).toEqual(['MALFORMED_NODE', 'SYNC_BLOCK_REFERENCE', 'EMPTY_DECISION']);
  });
});

describe('determinism', () => {
  it('gives identical output for identical input', () => {
    const adf = fixture('synthetic-containers.json');
    expect(JSON.stringify(run(adf))).toBe(JSON.stringify(run(JSON.parse(JSON.stringify(adf)))));
  });

  it('does not modify its input', () => {
    const adf = fixture('synthetic-inline.json');
    const before = JSON.stringify(adf);
    run(adf);
    expect(JSON.stringify(adf)).toBe(before);
  });
});
