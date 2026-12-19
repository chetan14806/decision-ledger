// Hard limits and budgets (design e8). Owner: WP0. Tunable matching knobs live in tuning.ts.

export const LIMITS = {
  decisionText: 2000, // chars kept per decision
  maxDecisionsPerPage: 200,
  maxNodes: 200_000, // ADF nodes walked per page
  maxDepth: 100,
  maxBodyBytes: 8_000_000, // larger pages are skipped (TOO_LARGE)
  backfillMaxPages: 5000,
  corpusCap: 2000, // decisions held in the matcher corpus
  scanListLimit: 10, // pages per list call (bodies are large)
  scanJobBudgetMs: 240_000, // one scan job yields after this (function timeout is 900 s)
  linkedCap: 20,
  relatedCap: 5,
  gateMaxPages: 40, // page ids sent to the PermissionGate per call
  resolverDeadlineMs: 20_000,
  actionDeadlineMs: 45_000,
  scanStaleMin: 15, // a running scan with an older heartbeat counts as abandoned
  sampleStaleMin: 15,
} as const;

export type Limits = typeof LIMITS;
