// Owner: WP10 (matching thresholds). WP0 created this file with the initial design e8 values.
// Evidence: `npm run eval` writes the threshold grids to eval/report.md. Values are frozen before the 21 Dec holdout.

export const TUNING = {
  // Grid 0.10-0.40: precision and recall are flat from 0.10 to 0.22 and recall falls from 0.28 on, so 0.20 stays.
  suggestThreshold: 0.2,
  suggestMinShared: 2,
  suggestTopK: 3,
  // The grid (28 labelled topics) supports 0.20 (precision 0.83 -> 0.93, recall 0.96 for both; see integration note W10-2).
  // Applied on 19 Dec (design e8 still lists 0.12); the contract test pins the current value.
  findThreshold: 0.2, // 19 Dec: raised from 0.12 per eval grid (precision 0.83 -> 0.93, recall 0.96 unchanged); frozen before the 21 Dec holdout
  descTermsTopN: 20,
} as const;

export type Tuning = typeof TUNING;
