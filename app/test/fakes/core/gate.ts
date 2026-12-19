// Fake PermissionGate with per-viewer readable pages. Fails closed like the real one.
import type { PermissionGate } from '../../../src/contracts/ports';

export class FakePermissionGate implements PermissionGate {
  private readonly readableBy = new Map<string, Set<string>>();
  private readonly issuesBy = new Map<string, Set<string>>();
  /** true: the gate is down, so every answer is `verified:false` / `false`. */
  down = false;
  readonly calls: { accountId: string; pageIds: string[] }[] = [];

  /** Viewers not configured here can read nothing. */
  setReadable(accountId: string, pageIds: string[]): this {
    this.readableBy.set(accountId, new Set(pageIds));
    return this;
  }

  setViewableIssues(accountId: string, issueKeys: string[]): this {
    this.issuesBy.set(accountId, new Set(issueKeys));
    return this;
  }

  async readablePages(accountId: string, pageIds: string[]) {
    this.calls.push({ accountId, pageIds: [...pageIds] });
    if (this.down) return { readable: new Set<string>(), verified: false };
    const allowed = this.readableBy.get(accountId) ?? new Set<string>();
    return { readable: new Set(pageIds.filter((id) => allowed.has(id))), verified: true };
  }

  async canViewIssue(accountId: string, issueKey: string) {
    if (this.down) return false;
    return this.issuesBy.get(accountId)?.has(issueKey) ?? false;
  }
}
