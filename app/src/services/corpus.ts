// CorpusProvider: the suggestion corpus built from stored decisions, cached by `index:version` (design h).
// The cache lives in the provider instance. Handlers create one at module level, so a warm Forge
// function reuses it; each `get()` costs one tiny read of `index:version`.
import type { Store } from '../contracts/ports';
import type { CorpusEntry, CorpusProvider } from '../contracts/services';
import type { DecisionRecord } from '../contracts/types';
import { LIMITS } from '../config/limits';
import { toCorpusEntry } from '../core/match/corpus';
import { INDEX_VERSION_KEY } from './indexer';

export interface CorpusDeps {
  store: Pick<Store, 'decisions' | 'kv'>;
  /** Decision record -> stemmed entry. Defaults to the matcher's own (WP2) so both always agree. */
  toEntry?: (rec: DecisionRecord) => CorpusEntry;
  corpusCap?: number;
  /** Page size for the entity query. */
  pageSize?: number;
}

type Snapshot = { version: string; entries: CorpusEntry[]; capped: boolean };

export class Corpus implements CorpusProvider {
  private cache: Snapshot | undefined;
  private building: { version: string; promise: Promise<Snapshot> } | undefined;
  private readonly cap: number;
  private readonly pageSize: number;

  constructor(private readonly deps: CorpusDeps) {
    this.cap = deps.corpusCap ?? LIMITS.corpusCap;
    this.pageSize = deps.pageSize ?? 100;
  }

  async get(): Promise<Snapshot> {
    const raw = await this.deps.store.kv.get<string | number>(INDEX_VERSION_KEY);
    const version = raw === undefined ? '0' : String(raw);
    if (this.cache && this.cache.version === version) return this.cache;
    // Concurrent callers in one invocation share a single build.
    if (this.building && this.building.version === version) return this.building.promise;

    const promise = this.build(version).then(
      (snap) => {
        this.cache = snap;
        if (this.building?.promise === promise) this.building = undefined;
        return snap;
      },
      (e: unknown) => {
        if (this.building?.promise === promise) this.building = undefined;
        throw e;
      },
    );
    this.building = { version, promise };
    return promise;
  }

  private async build(version: string): Promise<Snapshot> {
    const entries: CorpusEntry[] = [];
    let cursor: string | undefined;
    let capped = false;
    for (;;) {
      // Newest first, so the cap keeps the most recent decisions.
      const q: { index: 'by-date'; cursor?: string; limit: number } = {
        index: 'by-date',
        limit: Math.min(this.pageSize, this.cap - entries.length + 1),
      };
      if (cursor !== undefined) q.cursor = cursor;
      const res = await this.deps.store.decisions.list(q);
      for (const rec of res.items) {
        if (entries.length >= this.cap) {
          capped = true;
          break;
        }
        entries.push((this.deps.toEntry ?? toCorpusEntry)(rec));
      }
      if (capped || res.cursor === undefined) break;
      cursor = res.cursor;
    }
    return { version, entries, capped };
  }
}

export function createCorpusProvider(deps: CorpusDeps): CorpusProvider {
  return new Corpus(deps);
}
