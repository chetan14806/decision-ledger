// Performance and fuzz checks for extractPage: big pages are fast, mutated pages never throw.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LIMITS } from '../../../src/config/limits';
import type { PageExtraction } from '../../../src/contracts/types';
import { extractPage } from '../../../src/core/adf';

const META = { pageId: '123', siteHost: 'example.atlassian.net' };
const FIXTURE_DIR = join(__dirname, '..', '..', 'fixtures', 'adf');

const t = (text: string) => ({ type: 'text', text });

/** A realistic-ish page: headings, tables, panels, many decisions with mixed inline content. */
function bigPage(decisions: number): unknown {
  const content: unknown[] = [];
  for (let i = 0; i < decisions; i += 1) {
    if (i % 10 === 0) content.push({ type: 'heading', attrs: { level: 2 }, content: [t(`Section ${i / 10}`)] });
    const item = {
      type: 'decisionItem',
      attrs: { localId: `id-${i}`, state: i % 7 === 0 ? 'UNDECIDED' : 'DECIDED' },
      content: [
        t(`Decision ${i}: use approach ${i} for AB-${(i % 900) + 1}, reviewed with `),
        { type: 'mention', attrs: { id: `user-${i % 5}`, text: '@Someone' } },
        t(' on '),
        { type: 'date', attrs: { timestamp: String(1_730_000_000_000 + i * 86_400_000) } },
        { type: 'inlineCard', attrs: { url: `https://example.atlassian.net/browse/CD-${i + 1}` } },
      ],
    };
    const list = { type: 'decisionList', attrs: { localId: `dl-${i}` }, content: [item] };
    if (i % 3 === 0) {
      content.push({ type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [list] }] }] });
    } else if (i % 3 === 1) {
      content.push({ type: 'panel', attrs: { panelType: 'note' }, content: [list] });
    } else content.push(list);
    content.push({ type: 'paragraph', content: [t('Filler paragraph with some words and a mention of EF-7. '.repeat(3))] });
  }
  return { type: 'doc', version: 1, content };
}

describe('performance', () => {
  it('extracts a 300-decision page in under 200 ms', () => {
    const adf = bigPage(300);
    extractPage(adf, META, { ...LIMITS, maxDecisionsPerPage: 300 }); // warm up the JIT
    const start = performance.now();
    const r = extractPage(adf, META, { ...LIMITS, maxDecisionsPerPage: 300 });
    const ms = performance.now() - start;
    expect(r.decisions).toHaveLength(300);
    expect(ms).toBeLessThan(200);
  });

  it('with the real cap, a 300-decision page keeps 200 and warns', () => {
    const r = extractPage(bigPage(300), META, LIMITS);
    expect(r.decisions).toHaveLength(200);
    expect(r.warnings).toContain('MAX_DECISIONS');
  });

  it('walks a page at the node cap in a reasonable time', () => {
    const para = { type: 'paragraph', content: [t('some text')] };
    const adf = { type: 'doc', content: Array.from({ length: 150_000 }, () => para) };
    const start = performance.now();
    const r = extractPage(adf, META, LIMITS);
    expect(performance.now() - start).toBeLessThan(2000);
    expect(r.warnings).toContain('MAX_NODES');
  });
});

// Small deterministic random generator (mulberry32), so a failing mutation can be reproduced from its seed.
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = a;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

type Node = Record<string, unknown> | unknown[];
const isNode = (v: unknown): v is Node => typeof v === 'object' && v !== null;

function allNodes(root: unknown): { parent: Node; key: string }[] {
  const out: { parent: Node; key: string }[] = [];
  const stack: unknown[] = [root];
  while (stack.length) {
    const cur = stack.pop();
    if (!isNode(cur)) continue;
    for (const key of Object.keys(cur)) {
      out.push({ parent: cur, key });
      stack.push((cur as Record<string, unknown>)[key]);
    }
  }
  return out;
}

const JUNK: unknown[] = [null, undefined, 0, -1, 1e21, NaN, true, '', 'x', 'MC-1 '.repeat(2000), [], {}, [null], { type: 5 },
  { type: 'text' }, { type: 'decisionList' }, { type: 'decisionItem', content: [{}] }, '\u0000\u202E', '😀'.repeat(50)];
const TYPES = ['doc', 'paragraph', 'text', 'decisionList', 'decisionItem', 'table', 'panel', 'heading', 'inlineCard', 'mention',
  'date', 'status', 'extension', 'inlineExtension', 'syncBlock', 'bodiedSyncBlock', 'codeBlock', 'expand', 'mystery', ''];

function mutate(root: unknown, rand: () => number): unknown {
  let doc = structuredClone(root) as unknown;
  const steps = 1 + Math.floor(rand() * 5);
  for (let i = 0; i < steps; i += 1) {
    const nodes = allNodes(doc);
    if (nodes.length === 0) break;
    const { parent, key } = nodes[Math.floor(rand() * nodes.length)] as { parent: Node; key: string };
    const slot = parent as Record<string, unknown>;
    const op = Math.floor(rand() * 7);
    if (op === 0) delete slot[key];
    else if (op === 1) slot[key] = JUNK[Math.floor(rand() * JUNK.length)];
    else if (op === 2) slot.type = TYPES[Math.floor(rand() * TYPES.length)];
    else if (op === 3 && isNode(slot[key])) slot[key] = [slot[key], slot[key]]; // duplicate subtree
    else if (op === 4) slot[key] = { type: TYPES[Math.floor(rand() * TYPES.length)], content: [slot[key]] }; // wrap
    else if (op === 5 && Array.isArray(slot[key])) (slot[key] as unknown[]).reverse();
    else if (typeof slot[key] === 'string') slot[key] = (slot[key] as string).repeat(1 + Math.floor(rand() * 50));
    else if (op === 6) doc = { type: 'doc', content: [doc] };
  }
  return doc;
}

function checkInvariants(r: PageExtraction): void {
  const ids = new Set<string>();
  r.decisions.forEach((d, i) => {
    expect(d.ordinal).toBe(i);
    expect(ids.has(d.localId)).toBe(false);
    ids.add(d.localId);
    expect(d.localId).toMatch(/^[A-Za-z0-9_.-]{1,100}$/);
    expect(d.text.length).toBeGreaterThan(0);
    expect(d.text.length).toBeLessThanOrEqual(LIMITS.decisionText);
    expect(d.text).not.toMatch(/[\n\r\t\u0000]/);
    expect(d.sectionPath.length).toBeLessThanOrEqual(3);
    expect(d.state.length).toBeGreaterThan(0);
  });
  expect(r.decisions.length).toBeLessThanOrEqual(LIMITS.maxDecisionsPerPage);
  expect(new Set(r.warnings).size).toBe(r.warnings.length);
}

describe('fuzzed mutations of the fixtures', () => {
  const fixtures = readdirSync(FIXTURE_DIR)
    .filter((n) => n.endsWith('.json'))
    .map((n) => ({ name: n, adf: JSON.parse(readFileSync(join(FIXTURE_DIR, n), 'utf8')) as unknown }));

  it('has fixtures to mutate', () => {
    expect(fixtures.length).toBeGreaterThanOrEqual(4);
  });

  it.each(fixtures.map((f) => [f.name, f.adf] as const))('never throws and keeps its invariants: %s', (name, adf) => {
    for (let seed = 1; seed <= 100; seed += 1) {
      const rand = rng(seed * 7919);
      const mutated = mutate(adf, rand);
      let result: PageExtraction | undefined;
      try {
        result = extractPage(mutated, META, LIMITS);
      } catch (e) {
        throw new Error(`${name} seed ${seed} threw: ${String(e)}`);
      }
      checkInvariants(result);
    }
  });

  it('survives mutated JSON strings too', () => {
    for (const f of fixtures) {
      const text = JSON.stringify(f.adf);
      const rand = rng(42);
      for (let i = 0; i < 25; i += 1) {
        const cut = Math.floor(rand() * text.length);
        const broken = rand() < 0.5 ? text.slice(0, cut) : text.slice(0, cut) + text.slice(cut + 3);
        expect(() => extractPage(broken, META, LIMITS)).not.toThrow();
      }
    }
  });
});
