// Independent: layering (AGENTS/builder rules), design d (manifest, scopes), h (queue concurrency), i (no egress, UI Kit only).
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { createQueuePort } from '../../src/platform/queue';

const ROOT = join(__dirname, '..', '..');
const SRC = join(ROOT, 'src');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
  });
}
const rel = (p: string) => relative(SRC, p).split(sep).join('/');
const all = files(SRC).map((p) => ({ path: rel(p), code: readFileSync(p, 'utf8') }));
const codeOnly = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

describe('layering', () => {
  it('@forge/* is imported only in src/platform, src/handlers and the UI Kit frontend', () => {
    const bad = all.filter((f) => /from ['"]@forge\//.test(f.code) && !/^(platform|handlers|frontend)\//.test(f.path)).map((f) => f.path);
    expect(bad).toEqual([]);
  });

  it('src/core is pure: no clock reads, randomness, I/O or @forge', () => {
    const bad = all
      .filter((f) => f.path.startsWith('core/'))
      .filter((f) => /Date\.now\(|new Date\(\)|Math\.random\(|\bfetch\(|from ['"]@forge|from ['"]node:fs|require\(/.test(codeOnly(f.code)))
      .map((f) => f.path);
    expect(bad).toEqual([]);
  });

  it('src/services never read the wall clock directly (Clock port only)', () => {
    const bad = all.filter((f) => f.path.startsWith('services/')).filter((f) => /Date\.now\(\)|new Date\(\)/.test(codeOnly(f.code))).map((f) => f.path);
    expect(bad).toEqual([]);
  });

  it('no egress: no fetch()/http clients to outside hosts, no Forge LLM', () => {
    const bad = all.filter((f) => /\bfetch\(|axios|node-fetch|@forge\/llm|openai|anthropic/i.test(codeOnly(f.code))).map((f) => f.path);
    expect(bad).toEqual([]);
  });

  it('UI Kit only: no raw HTML elements, no dangerouslySetInnerHTML, no deprecated @forge/ui', () => {
    const ui = all.filter((f) => f.path.startsWith('frontend/') && f.path.endsWith('.tsx'));
    expect(ui.length).toBeGreaterThan(0);
    const bad = ui
      .filter((f) => /<(div|span|strong|p|a|button|table|img|script|iframe|ul|li|h[1-6]|input|form)[\s>/]/.test(f.code) || /dangerouslySetInnerHTML|@forge\/ui['"]/.test(f.code))
      .map((f) => f.path);
    expect(bad).toEqual([]);
  });
});

describe('manifest (design d)', () => {
  const m = parse(readFileSync(join(ROOT, 'manifest.yml'), 'utf8'));

  it('scopes are the design list (plus at most read:confluence-user for the admin check)', () => {
    const design = [
      'read:confluence-content.summary',
      'read:page:confluence',
      'read:space:confluence',
      'write:page:confluence',
      'read:confluence-content.permission',
      'read:jira-work',
      'write:jira-work',
      'storage:app',
    ];
    const scopes: string[] = m.permissions.scopes;
    expect(scopes).toEqual(expect.arrayContaining(design));
    expect(scopes.filter((s) => !design.includes(s))).toEqual(scopes.filter((s) => s === 'read:confluence-user'));
    expect(scopes).not.toContain('write:space:confluence');
  });

  it('no egress, no remotes, no external permissions', () => {
    expect(m.remotes).toBeUndefined();
    expect(m.permissions.external).toBeUndefined();
    expect(m.modules.llm).toBeUndefined();
  });

  it('runtime nodejs26.x, 512 MB; Confluence required, Jira optional', () => {
    expect(m.app.runtime.name).toBe('nodejs26.x');
    expect(m.app.runtime.memoryMB).toBe(512);
    expect(m.app.compatibility.confluence.required).toBe(true);
    expect(m.app.compatibility.jira.required).toBe(false);
  });

  it('every action is GET and the agent/MCP list the 3 actions', () => {
    const actions = m.modules.action as { key: string; actionVerb: string }[];
    expect(actions.map((a) => a.key).sort()).toEqual(['check-conflicts', 'decisions-for-issue', 'find-decisions']);
    for (const a of actions) expect(a.actionVerb).toBe('GET');
    expect([...m.modules['rovo:agent'][0].actions].sort()).toEqual(['check-conflicts', 'decisions-for-issue', 'find-decisions']);
    expect([...m.modules['rovo:mcp'][0].tools].sort()).toEqual(['check-conflicts', 'decisions-for-issue', 'find-decisions']);
  });

  it('conversation starters are the design f9 ones', () => {
    expect(m.modules['rovo:agent'][0].conversationStarters).toEqual([
      'What have we decided about caching?',
      'Which decisions apply to this work item?',
      'Does this work item conflict with a recorded decision?',
    ]);
  });

  it('consumer 900 s; reconcile daily 300 s; issue context panel and register/settings modules exist', () => {
    const fn = Object.fromEntries((m.modules.function as { key: string; timeoutSeconds?: number }[]).map((f) => [f.key, f]));
    expect(fn['index-worker']!.timeoutSeconds).toBe(900);
    expect(fn['reconcile']!.timeoutSeconds).toBe(300);
    expect(m.modules.scheduledTrigger[0].interval).toBe('day');
    expect(m.modules['jira:issueContext'][0].title).toBe('Decisions that apply here');
    expect(m.modules['confluence:globalPage'][0].title).toBe('Decision Register');
  });
});

describe('h queue: one job at a time per install', () => {
  it('every push carries concurrency {key: index, limit: 1}, <= 50 events, delay <= 900 s', async () => {
    const pushed: { body: unknown; concurrency?: { key: string; limit: number }; delayInSeconds?: number }[][] = [];
    const q = createQueuePort({ push: async (ev: unknown) => void pushed.push(ev as never) } as never);
    const jobs = Array.from({ length: 120 }, (_, i) => ({ kind: 'page' as const, pageId: String(i + 1), reason: 'reconcile' as const }));
    await q.push(jobs, 5000);
    expect(pushed.length).toBe(3);
    for (const batch of pushed) {
      expect(batch.length).toBeLessThanOrEqual(50);
      for (const e of batch) {
        expect(e.concurrency).toEqual({ key: 'index', limit: 1 });
        expect(e.delayInSeconds).toBeLessThanOrEqual(900);
      }
    }
  });
});
