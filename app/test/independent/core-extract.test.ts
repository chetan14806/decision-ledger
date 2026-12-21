// Independent: design f1 (ADF extraction) and f2 (refs) acceptance + hostile input.
import { describe, expect, it } from 'vitest';
import { extractPage, type ExtractLimits } from '../../src/core/adf';
import { LIMITS } from '../../src/config/limits';
import { codeBlock, dateNode, decisions, doc, expand, heading, item, panel, para, SITE, table, text } from './world';

const meta = { pageId: '123', siteHost: SITE };
const ex = (adf: unknown, limits: ExtractLimits = LIMITS) => extractPage(adf, meta, limits);

describe('f1 containers: decisions are found wherever they sit', () => {
  const containers: [string, (inner: unknown) => unknown, string][] = [
    ['doc', (i) => i, 'doc'],
    ['table cell', (i) => table(i), 'table'],
    ['panel', (i) => panel(i), 'panel'],
    ['expand', (i) => expand(i), 'expand'],
    ['nestedExpand', (i) => ({ type: 'nestedExpand', attrs: { title: 'n' }, content: [i] }), 'nestedExpand'],
    ['layoutColumn', (i) => ({ type: 'layoutSection', content: [{ type: 'layoutColumn', attrs: { width: 50 }, content: [i] }] }), 'layoutColumn'],
    ['bodiedExtension', (i) => ({ type: 'bodiedExtension', attrs: { extensionKey: 'x', extensionType: 'y' }, content: [i] }), 'bodiedExtension'],
    ['bodiedSyncBlock', (i) => ({ type: 'bodiedSyncBlock', attrs: { resourceId: 'r' }, content: [i] }), 'bodiedSyncBlock'],
    ['blockquote', (i) => ({ type: 'blockquote', content: [i] }), 'blockquote'],
  ];
  for (const [name, wrap, kind] of containers) {
    it(`finds a decision inside ${name}`, () => {
      const r = ex(doc(wrap(decisions(item('a1', 'Use Postgres row-level security')))));
      expect(r.decisions).toHaveLength(1);
      expect(r.decisions[0]!.text).toBe('Use Postgres row-level security');
      expect(r.decisions[0]!.containers).toContain(kind);
    });
  }

  it('finds a decision nested several containers deep (table > panel > expand)', () => {
    const r = ex(doc(table(panel(expand(decisions(item('deep', 'Deep decision')))))));
    expect(r.decisions.map((d) => d.text)).toEqual(['Deep decision']);
  });

  it('unknown container nodes with content are descended (forward compatible)', () => {
    const r = ex(doc({ type: 'futureContainer2030', content: [decisions(item('f', 'Future proof'))] }));
    expect(r.decisions.map((d) => d.text)).toEqual(['Future proof']);
  });

  it('keeps document order and one record per decision item', () => {
    const r = ex(doc(decisions(item('1', 'First'), item('2', 'Second')), para('x'), table(decisions(item('3', 'Third')))));
    expect(r.decisions.map((d) => d.text)).toEqual(['First', 'Second', 'Third']);
    expect(r.decisions.map((d) => d.ordinal)).toEqual([...r.decisions.map((d) => d.ordinal)].sort((a, b) => a - b));
    expect(new Set(r.decisions.map((d) => d.ordinal)).size).toBe(3);
  });
});

describe('f1 rules', () => {
  it('codeBlock subtree is skipped entirely (no decision, no ref)', () => {
    const r = ex(doc(codeBlock('PROJ-12 is decided'), para('nothing')));
    expect(r.decisions).toHaveLength(0);
    expect(r.pageIssueRefs.map((x) => x.key)).not.toContain('PROJ-12');
  });

  it('empty decision item is skipped with EMPTY_DECISION', () => {
    const r = ex(doc(decisions(item('e', '   '), item('f', 'Real'))));
    expect(r.decisions.map((d) => d.text)).toEqual(['Real']);
    expect(r.warnings).toContain('EMPTY_DECISION');
  });

  it('syncBlock reference gives SYNC_BLOCK_REFERENCE', () => {
    const r = ex(doc({ type: 'syncBlock', attrs: { resourceId: 'abc' } }));
    expect(r.warnings).toContain('SYNC_BLOCK_REFERENCE');
  });

  it('missing localId gets x- + 12 hex; duplicates are made unique', () => {
    const r = ex(doc(decisions(item(undefined, 'No id'), item('dup', 'One'), item('dup', 'Two'))));
    expect(r.decisions).toHaveLength(3);
    expect(r.decisions[0]!.localId).toMatch(/^x-[0-9a-f]{12}$/);
    const ids = r.decisions.map((d) => d.localId);
    expect(new Set(ids).size).toBe(3);
    expect(ids.filter((i) => i.startsWith('x-')).length).toBeGreaterThanOrEqual(2);
  });

  it('generated localId is deterministic for the same page', () => {
    const a = ex(doc(decisions(item(undefined, 'No id'))));
    const b = ex(doc(decisions(item(undefined, 'No id'))));
    expect(a.decisions[0]!.localId).toBe(b.decisions[0]!.localId);
  });

  it('state is kept as a free string', () => {
    const r = ex(doc(decisions({ type: 'decisionItem', attrs: { localId: 's', state: 'WEIRD_STATE' }, content: [text('odd')] })));
    expect(r.decisions[0]!.state).toBe('WEIRD_STATE');
  });

  it('heading trail: sectionPath has at most 3 headings, each at most 80 chars, deeper levels dropped', () => {
    const long = 'H'.repeat(200);
    const r = ex(doc(heading(1, long), heading(2, 'B'), heading(3, 'C'), heading(4, 'D'), decisions(item('x', 'Under D')), heading(2, 'B2'), decisions(item('y', 'Under B2'))));
    for (const d of r.decisions) {
      expect(d.sectionPath.length).toBeLessThanOrEqual(3);
      for (const s of d.sectionPath) expect(s.length).toBeLessThanOrEqual(80);
    }
    const y = r.decisions.find((d) => d.text === 'Under B2')!;
    expect(y.sectionPath).not.toContain('C');
    expect(y.sectionPath).not.toContain('D');
    expect(y.sectionPath).toContain('B2');
  });

  it('text is single-line, whitespace collapsed, control chars stripped', () => {
    const r = ex(doc(decisions(item('w', 'Line one\n\nline\ttwo\u0007  end'))));
    expect(r.decisions[0]!.text).toBe('Line one line two end');
  });

  it('text is NFC normalised', () => {
    const decomposed = 'Cafe\u0301 policy';
    const r = ex(doc(decisions(item('n', decomposed))));
    expect(r.decisions[0]!.text).toBe('Caf\u00e9 policy');
  });

  it('long decision is cut to 2,000 chars with an ellipsis and truncated=true', () => {
    const r = ex(doc(decisions(item('l', 'word '.repeat(1000)))));
    const d = r.decisions[0]!;
    expect(d.text.length).toBeLessThanOrEqual(2000);
    expect(d.text.endsWith('\u2026')).toBe(true);
    expect(d.truncated).toBe(true);
  });

  it('inline nodes flatten: mention, status, emoji, hardBreak, mediaInline', () => {
    const r = ex(
      doc(
        decisions(
          item(
            'i',
            text('Ask '),
            { type: 'mention', attrs: { id: 'acc-123', text: '@Priya' } },
            text(' status '),
            { type: 'status', attrs: { text: 'APPROVED', color: 'green' } },
            { type: 'hardBreak' },
            { type: 'emoji', attrs: { shortName: ':smile:', text: '\u{1F604}' } },
            text(' see '),
            { type: 'mediaInline', attrs: { id: 'm' } },
          ),
        ),
      ),
    );
    const d = r.decisions[0]!;
    // Design f1 says "@name"; the code writes "@someone" by a later privacy decision not in the design (reported as a design gap).
    expect(d.text).toMatch(/@\S+/);
    expect(d.mentionIds).toEqual(['acc-123']);
    expect(d.text).toContain('[APPROVED]');
    expect(d.text).toContain('[file]');
    expect(d.text).not.toMatch(/\n/);
  });

  it('inline date goes to inlineDates as UTC YYYY-MM-DD', () => {
    const r = ex(doc(decisions(item('d', text('Decided on '), dateNode('2026-11-28')))));
    expect(r.decisions[0]!.inlineDates).toEqual(['2026-11-28']);
  });
});

describe('f1 caps and hostile pages never throw', () => {
  it('300 decisions: stops at maxDecisionsPerPage with MAX_DECISIONS, keeps later page refs, < 200 ms', () => {
    const items = Array.from({ length: 300 }, (_, i) => item(`k${i}`, `Decision number ${i}`));
    const adf = doc(decisions(...items), para('Tracks PROJ-77'));
    const t0 = performance.now();
    const r = ex(adf);
    const ms = performance.now() - t0;
    expect(r.decisions.length).toBe(LIMITS.maxDecisionsPerPage);
    expect(r.warnings).toContain('MAX_DECISIONS');
    expect(r.pageIssueRefs.map((x) => x.key)).toContain('PROJ-77');
    expect(ms).toBeLessThan(200);
  });

  it('nesting deeper than maxDepth warns MAX_DEPTH and does not throw; decision at depth 60 is found', () => {
    let node: unknown = decisions(item('deep60', 'Deep sixty'));
    for (let i = 0; i < 60; i++) node = { type: 'nestedExpand', content: [node] };
    let deeper: unknown = decisions(item('deep200', 'Too deep'));
    for (let i = 0; i < 200; i++) deeper = { type: 'nestedExpand', content: [deeper] };
    const r = ex(doc(node, deeper));
    expect(r.decisions.map((d) => d.text)).toContain('Deep sixty');
    expect(r.warnings).toContain('MAX_DEPTH');
  });

  it('maxNodes stops the walk with MAX_NODES', () => {
    const many = Array.from({ length: 5000 }, () => para('x'));
    const r = ex(doc(...many, decisions(item('late', 'Late'))), { ...LIMITS, maxNodes: 1000 });
    expect(r.warnings).toContain('MAX_NODES');
  });

  it('malformed nodes are skipped with MALFORMED_NODE', () => {
    const r = ex(doc(null, 42, 'str', { notype: true }, [1, 2], decisions(item('ok', 'Still found'), null, { type: 'decisionItem' })));
    expect(r.decisions.map((d) => d.text)).toContain('Still found');
    expect(r.warnings).toContain('MALFORMED_NODE');
  });

  it('non-object roots do not throw', () => {
    for (const bad of [null, undefined, 1, 'doc', [], {}, { type: 'doc' }, { type: 'doc', content: 'x' }, { type: 'doc', content: [{ type: 'decisionList', content: 'nope' }] }]) {
      expect(() => ex(bad)).not.toThrow();
    }
  });

  it('cyclic objects do not hang or throw', () => {
    const a: Record<string, unknown> = { type: 'panel', content: [] };
    (a.content as unknown[]).push(a);
    expect(() => ex(doc(a, decisions(item('c', 'After cycle'))))).not.toThrow();
  });

  it('100 random mutations of a real-ish page never throw', () => {
    let seed = 42;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const junk = [null, 1, 'x', true, [], {}, { type: 7 }, { type: 'text' }, { type: 'text', text: 5 }, { type: 'date', attrs: { timestamp: 'nan' } }, { type: 'mention', attrs: null }];
    for (let n = 0; n < 100; n++) {
      const tree = doc(
        heading(2, 'H'),
        table(panel(decisions(item('a', 'PROJ-1 thing', dateNode('2026-01-02')), item('b', 'Other')))),
        para('PROJ-2'),
      );
      const base = JSON.parse(JSON.stringify(tree));
      // Replace a random node somewhere in the tree with junk.
      const stack: unknown[] = [base];
      const nodes: Record<string, unknown>[] = [];
      while (stack.length) {
        const x = stack.pop() as Record<string, unknown>;
        if (x && typeof x === 'object') {
          nodes.push(x);
          if (Array.isArray(x.content)) stack.push(...x.content);
        }
      }
      const target = nodes[Math.floor(rnd() * nodes.length)]!;
      if (Array.isArray(target.content) && target.content.length) {
        target.content[Math.floor(rnd() * target.content.length)] = junk[Math.floor(rnd() * junk.length)];
      } else {
        target.attrs = junk[Math.floor(rnd() * junk.length)];
      }
      expect(() => ex(base)).not.toThrow();
    }
  });
});

describe('f2 refs', () => {
  const keysOf = (adf: unknown) => {
    const r = ex(adf);
    return { decision: r.decisions.flatMap((d) => d.issueKeys), page: r.pageIssueRefs.map((x) => x.key) };
  };

  it('key in decision text is decision-scope; key outside decisions is page-scope', () => {
    const r = ex(doc(para('Epic PROJ-1 overview'), decisions(item('a', 'Applies to PROJ-2'))));
    expect(r.decisions[0]!.issueKeys).toEqual(['PROJ-2']);
    const pk = r.pageIssueRefs.filter((x) => x.scope === 'page').map((x) => x.key);
    expect(pk).toContain('PROJ-1');
    expect(pk).not.toContain('PROJ-2');
  });

  it('key in heading is page-scope', () => {
    expect(keysOf(doc(heading(2, 'PROJ-9 notes'))).page).toContain('PROJ-9');
  });

  it('a code-marked segment is kept as text but not scanned for refs', () => {
    const r = ex(doc(decisions(item('c', text('Run '), text('PROJ-5', [{ type: 'code' }]), text(' later')))));
    expect(r.decisions[0]!.text).toContain('PROJ-5');
    expect(r.decisions[0]!.issueKeys).toEqual([]);
  });

  it('regex boundaries: path/dot/word prefixes and suffixes do not match', () => {
    const k = keysOf(doc(decisions(item('a', 'foo/PROJ-1 x.PROJ-2 PROJ-3a PROJ-0 PROJ-12345678 aPROJ-4 PROJ-5_ PROJ-6- P-7'))));
    expect(k.decision).toEqual([]);
  });

  it('regex positives: start, punctuation and 7-digit numbers', () => {
    const k = keysOf(doc(decisions(item('a', 'PROJ-1, (ABC_2-99) and ZZ-1234567.'))));
    expect(k.decision.sort()).toEqual(['ABC_2-99', 'PROJ-1', 'ZZ-1234567'].sort());
  });

  it('keys split across text segments are not glued together', () => {
    const k = keysOf(doc(decisions(item('a', text('PRO'), text('J-1 is split')))));
    expect(k.decision).not.toContain('PROJ-1');
  });

  it('same-site browse URL inlineCard gives a smartLink key; other-site URL gives none', () => {
    const r = ex(
      doc(
        decisions(
          item('a', text('See '), { type: 'inlineCard', attrs: { url: `https://${SITE}/browse/PROJ-42` } }),
          item('b', text('See '), { type: 'inlineCard', attrs: { url: 'https://evil.atlassian.net/browse/PROJ-43' } }),
        ),
      ),
    );
    expect(r.decisions[0]!.issueKeys).toEqual(['PROJ-42']);
    expect(r.decisions[1]!.issueKeys).toEqual([]);
  });

  it('selectedIssue=KEY on the same site is a ref', () => {
    const r = ex(doc(decisions(item('a', text('board '), { type: 'inlineCard', attrs: { url: `https://${SITE}/jira/software/projects/PROJ/boards/1?selectedIssue=PROJ-8` } }))));
    expect(r.decisions[0]!.issueKeys).toEqual(['PROJ-8']);
  });

  it('link mark href to a same-site browse URL is a ref; other host is not', () => {
    const r = ex(
      doc(
        decisions(
          item('a', text('ticket', [{ type: 'link', attrs: { href: `https://${SITE}/browse/PROJ-31` } }])),
          item('b', text('ticket', [{ type: 'link', attrs: { href: 'https://other.example.com/browse/PROJ-32' } }])),
        ),
      ),
    );
    expect(r.decisions[0]!.issueKeys).toEqual(['PROJ-31']);
    expect(r.decisions[1]!.issueKeys).toEqual([]);
  });

  it('Jira macro extension gives the key from parameters.macroParams.key.value', () => {
    const r = ex(doc(para({ type: 'inlineExtension', attrs: { extensionKey: 'jira', extensionType: 'com.atlassian.confluence.macro.core', parameters: { macroParams: { key: { value: 'PROJ-55' } } } } })));
    expect(r.pageIssueRefs.map((x) => x.key)).toContain('PROJ-55');
  });

  it('a hostile inlineCard URL (javascript:, data:) yields no key and does not throw', () => {
    const r = ex(doc(decisions(item('a', text('x '), { type: 'inlineCard', attrs: { url: 'javascript:alert(1)//browse/PROJ-1' } }, { type: 'inlineCard', attrs: { data: { a: 1 } } }))));
    expect(r.decisions[0]!.issueKeys).toEqual([]);
  });
});
