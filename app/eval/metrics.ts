// WP10 metrics: small, pure statistics for the offline eval. No I/O.

export interface Ratio {
  k: number;
  n: number;
  /** k / n, or null when n is 0. */
  value: number | null;
  /** Wilson 95% score interval, or null when n is 0. */
  lo: number | null;
  hi: number | null;
}

const Z = 1.959964; // 95%

/** Wilson score interval for k successes out of n. Better than the normal interval for small n and p near 0 or 1. */
export function wilson(k: number, n: number): Ratio {
  if (n <= 0) return { k, n, value: null, lo: null, hi: null };
  const p = k / n;
  const z2 = Z * Z;
  const denom = 1 + z2 / n;
  const centre = (p + z2 / (2 * n)) / denom;
  const half = (Z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  return { k, n, value: p, lo: Math.max(0, centre - half), hi: Math.min(1, centre + half) };
}

/** One labelled query: what came back (top 3 for issues, top `limit` for topic searches) and what was relevant. */
export interface LabelledResult {
  returned: string[];
  relevant: string[];
}

export interface SuggestedMetrics {
  queries: number;
  returnedTotal: number;
  relevantTotal: number;
  /** Queries that returned at least one item. */
  queriesWithResults: number;
  precision: Ratio;
  recall: Ratio;
}

/** Micro-averaged precision (relevant returned / returned) and recall (relevant returned / relevant). */
export function suggestedMetrics(results: LabelledResult[]): SuggestedMetrics {
  let hits = 0;
  let returned = 0;
  let relevant = 0;
  let withResults = 0;
  for (const r of results) {
    const rel = new Set(r.relevant);
    returned += r.returned.length;
    relevant += rel.size;
    if (r.returned.length > 0) withResults++;
    hits += r.returned.filter((x) => rel.has(x)).length;
  }
  return {
    queries: results.length,
    returnedTotal: returned,
    relevantTotal: relevant,
    queriesWithResults: withResults,
    precision: wilson(hits, returned),
    recall: wilson(hits, relevant),
  };
}

export interface GridRow {
  threshold: number;
  metrics: SuggestedMetrics;
}

export interface Recommendation {
  /** The grid point with the best precision (recall >= the minimum). */
  best: number;
  /** The value to use: the lowest threshold within one item of the best precision (favours recall). Equals the current value when nothing is clearly better. */
  threshold: number;
  reason: string;
  /** True only when the best row beats the current value by a clear margin and sits on a stable plateau. */
  clearlyBetter: boolean;
}

const eq = (a: number, b: number) => Math.abs(a - b) < 1e-9;

/**
 * Design f3: "max precision@3 with recall >= 0.5". Ties go to the higher recall, then to the value closest to the current one.
 * "Clearly better" needs (a) a precision gain of at least 0.10 over the current value, (b) recall still >= 0.5 and
 * (c) both neighbouring grid points within 0.05 of the best precision (a plateau, not a spike).
 * When it is clearly better, the value to apply is the lowest threshold whose precision is within ONE item of the best
 * (one false positive is the noise level at this n) and whose recall is not lower: a missed decision costs more than a
 * weak extra one, because the agent and the reader can ignore the extra.
 */
export function recommend(rows: GridRow[], current: number, minRecall = 0.5): Recommendation {
  const ok = rows.filter((r) => (r.metrics.recall.value ?? 0) >= minRecall && r.metrics.precision.value !== null);
  const cur = rows.find((r) => eq(r.threshold, current));
  if (ok.length === 0) return { best: current, threshold: current, reason: `no grid value reaches recall ${minRecall}; keep ${current}`, clearlyBetter: false };
  const best = [...ok].sort(
    (a, b) =>
      (b.metrics.precision.value ?? 0) - (a.metrics.precision.value ?? 0) ||
      (b.metrics.recall.value ?? 0) - (a.metrics.recall.value ?? 0) ||
      Math.abs(a.threshold - current) - Math.abs(b.threshold - current),
  )[0] as GridRow;
  const bestP = best.metrics.precision.value ?? 0;
  const curP = cur?.metrics.precision.value ?? 0;
  const idx = rows.findIndex((r) => eq(r.threshold, best.threshold));
  const near = [rows[idx - 1], rows[idx + 1]].filter((r): r is GridRow => r !== undefined);
  const plateau = near.every((r) => bestP - (r.metrics.precision.value ?? 0) <= 0.05 + 1e-9);
  const gain = bestP - curP;
  const clearlyBetter = !eq(best.threshold, current) && gain >= 0.1 - 1e-9 && plateau;
  const oneItem = 1 / Math.max(1, best.metrics.returnedTotal);
  const safe = ok.find((r) => bestP - (r.metrics.precision.value ?? 0) <= oneItem + 1e-9 && (r.metrics.recall.value ?? 0) >= (best.metrics.recall.value ?? 0) - 1e-9);
  const reason = eq(best.threshold, current)
    ? `the current value ${current} is already the best grid point`
    : `best grid point ${best.threshold.toFixed(2)} has precision ${bestP.toFixed(2)} versus ${curP.toFixed(2)} at ${current} (gain ${gain.toFixed(2)}, ${plateau ? 'stable' : 'not stable'} plateau)`;
  return { best: best.threshold, threshold: clearlyBetter ? (safe ?? best).threshold : current, reason, clearlyBetter };
}

export const pct = (x: number | null): string => (x === null ? 'n/a' : `${(x * 100).toFixed(0)}%`);
export const fmt = (r: Ratio): string => (r.value === null ? `n/a (0 of 0)` : `${pct(r.value)} (${r.k}/${r.n}; 95% CI ${pct(r.lo)} to ${pct(r.hi)})`);

/** Grid values by integer steps so 0.1 + 0.02 style drift never leaks into the report. */
export function gridValues(from: number, to: number, step: number): number[] {
  const out: number[] = [];
  const n = Math.round((to - from) / step);
  for (let i = 0; i <= n; i++) out.push(Math.round((from + i * step) * 1000) / 1000);
  return out;
}
