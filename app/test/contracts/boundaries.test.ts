// Layering rules from AGENTS.md, checked by reading the source files.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..');

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

const IMPORT_RE = /(?:from\s+|import\s*\(\s*|require\s*\(\s*|import\s+)['"]([^'"]+)['"]/g;

function importsOf(file: string): string[] {
  const src = readFileSync(file, 'utf8');
  return [...src.matchAll(IMPORT_RE)].map((m) => m[1] ?? '');
}

function rel(file: string): string {
  return relative(ROOT, file).split(sep).join('/');
}

describe('layering', () => {
  const srcFiles = walk(join(ROOT, 'src'));

  it('finds source files to check', () => {
    expect(srcFiles.length).toBeGreaterThan(10);
  });

  it('imports @forge/* only from src/platform and src/handlers (the UI may use @forge/react and @forge/bridge)', () => {
    const backend = (f: string) => /^src\/(platform|handlers)\//.test(rel(f));
    const offenders = srcFiles.filter((f) => !backend(f) && importsOf(f).some((i) => i.startsWith('@forge/') && !(rel(f).startsWith('src/frontend/') && /^@forge\/(react|bridge)$/.test(i))));
    expect(offenders.map(rel)).toEqual([]);
  });

  it('keeps src/core and src/services free of @forge, platform and handler imports; core reads no clock', () => {
    const pure = srcFiles.filter((f) => /^src\/(core|services)\//.test(rel(f)));
    for (const f of pure) {
      const bad = importsOf(f).filter((i) => i.startsWith('@forge/') || i.includes('/platform/') || i.includes('/handlers/'));
      expect(bad, rel(f)).toEqual([]);
      if (rel(f).startsWith('src/core/')) expect(readFileSync(f, 'utf8'), rel(f)).not.toMatch(/Date\.now\(|new Date\(\)/);
    }
  });

  it('never uses the deprecated @forge/ui or raw HTML elements in the UI', () => {
    const front = srcFiles.filter((f) => rel(f).startsWith('src/frontend/'));
    for (const f of front) {
      expect(importsOf(f), rel(f)).not.toContain('@forge/ui');
      expect(readFileSync(f, 'utf8'), rel(f)).not.toMatch(/<(div|span|strong|p|b|a|ul|li|table|h[1-6])[\s>]/);
    }
  });
});
