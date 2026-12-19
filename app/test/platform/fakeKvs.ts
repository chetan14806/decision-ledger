// In-memory stand-in for the parts of @forge/kvs the Store uses. It mimics what matters to the adapter:
// entity indexes (partition + range), sort, cursors with a small page cap, transactions of <= 25 ops,
// and refusal of empty or undefined attribute values.
export enum Sort {
  ASC = 'ASC',
  DESC = 'DESC',
}

interface IndexDef {
  partition?: string;
  range: string;
}
const INDEXES: Record<string, Record<string, IndexDef>> = {
  decision: {
    'by-page': { partition: 'pageId', range: 'ordinal' },
    'by-date': { range: 'decidedAt' },
    'by-space': { partition: 'spaceId', range: 'decidedAt' },
  },
  issueref: {
    'by-issue': { partition: 'issueKey', range: 'seenAt' },
    'by-page': { partition: 'pageId', range: 'seenAt' },
  },
};

type Row = Record<string, unknown>;

export class FakeKvs {
  readonly entities = new Map<string, Map<string, Row>>();
  readonly plain = new Map<string, unknown>();
  readonly txSizes: number[] = [];
  readonly queries: { entity: string; index: string; partition?: unknown[]; sort?: string; limit?: number; cursor?: string }[] = [];
  /** Largest `limit` the fake honours per query, like the real service's cap. */
  pageCap = 100;
  /** Make the next call of this kind throw. */
  failNext: { op: 'get' | 'set' | 'delete' | 'query' | 'transact'; error: Error } | null = null;

  private rows(entity: string): Map<string, Row> {
    let m = this.entities.get(entity);
    if (!m) this.entities.set(entity, (m = new Map()));
    return m;
  }

  private maybeFail(op: string): void {
    if (this.failNext?.op === op) {
      const e = this.failNext.error;
      this.failNext = null;
      throw e;
    }
  }

  private check(value: unknown): void {
    if (typeof value !== 'object' || value === null) return;
    for (const [k, v] of Object.entries(value)) {
      if (v === '' || v === undefined) throw new Error(`KVS rejects attribute ${k}: empty or undefined`);
    }
  }

  get = async (key: string) => {
    this.maybeFail('get');
    const v = this.plain.get(key);
    return v === undefined ? undefined : structuredClone(v);
  };
  set = async (key: string, value: unknown) => {
    this.maybeFail('set');
    this.plain.set(key, structuredClone(value));
  };
  delete = async (key: string) => {
    this.maybeFail('delete');
    this.plain.delete(key);
  };

  entity = (name: string) => ({
    get: async (key: string) => {
      this.maybeFail('get');
      const v = this.rows(name).get(key);
      return v === undefined ? undefined : structuredClone(v);
    },
    set: async (key: string, value: Row) => {
      this.check(value);
      this.rows(name).set(key, structuredClone(value));
    },
    delete: async (key: string) => {
      this.rows(name).delete(key);
    },
    query: () => ({
      index: (indexName: string, opts?: { partition?: unknown[] }) => this.queryBuilder(name, indexName, opts?.partition),
    }),
  });

  private queryBuilder(entity: string, index: string, partition?: unknown[]) {
    const def = INDEXES[entity]?.[index];
    if (!def) throw new Error(`unknown index ${entity}.${index}`);
    const state: { sort: string; limit: number; cursor?: string } = { sort: Sort.ASC, limit: 10 };
    const builder = {
      sort: (s: string) => ((state.sort = s), builder),
      limit: (n: number) => ((state.limit = n), builder),
      cursor: (c: string) => ((state.cursor = c), builder),
      getMany: async () => {
        this.maybeFail('query');
        const rec: (typeof this.queries)[number] = { entity, index, sort: state.sort, limit: state.limit };
        if (partition) rec.partition = partition;
        if (state.cursor) rec.cursor = state.cursor;
        this.queries.push(rec);
        if (def.partition && (!partition || partition.length !== 1)) throw new Error(`index ${index} needs a partition`);
        if (!def.partition && partition) throw new Error(`index ${index} has no partition`);
        let all = [...this.rows(entity)].filter(([, v]) => !def.partition || v[def.partition] === partition?.[0]);
        all.sort((a, b) => Number(a[1][def.range]) - Number(b[1][def.range]) || a[0].localeCompare(b[0]));
        if (state.sort === Sort.DESC) all = all.reverse();
        const start = state.cursor ? Number(state.cursor) : 0;
        const n = Math.min(state.limit, this.pageCap);
        const slice = all.slice(start, start + n);
        const end = start + slice.length;
        return {
          results: slice.map(([key, value]) => ({ key, value: structuredClone(value) })),
          ...(end < all.length ? { nextCursor: String(end) } : {}),
        };
      },
    };
    return builder;
  }

  transact = () => {
    const ops: (() => void)[] = [];
    const tx = {
      set: (key: string, value: Row, entity?: { entityName: string }) => {
        this.check(value);
        ops.push(() => (entity ? this.rows(entity.entityName).set(key, structuredClone(value)) : void this.plain.set(key, value)));
        return tx;
      },
      delete: (key: string, entity?: { entityName: string }) => {
        ops.push(() => (entity ? this.rows(entity.entityName).delete(key) : void this.plain.delete(key)));
        return tx;
      },
      execute: async () => {
        this.maybeFail('transact');
        if (ops.length > 25) throw new Error('transaction over 25 operations');
        this.txSizes.push(ops.length);
        for (const op of ops) op();
      },
    };
    return tx;
  };
}
