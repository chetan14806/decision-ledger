# Offline eval

`npm run eval` runs every scenario in `eval/scenarios/*.json` through the real code and checks the answers. It uses only the in-memory fakes (`test/fakes/core/`), so it needs no network, no Forge login and no deployed app. It takes about 10 seconds.

## What runs

For each scenario the harness (`test/fakes/wp10/world.ts`):

1. builds fakes for Confluence, Jira, the permission gate, storage, queue and clock from the scenario file;
2. indexes every page with the **real** extractor (`src/core/adf`) and the **real** indexer (`src/services/reconcile.ts`, `createIndexingServices`), the way a backfill scan does;
3. turns Jira remote-link URLs into page ids with the **real** `toRemoteLink` parser (`src/platform/jira.ts`);
4. answers each query with the **real** `createQueryService` (`src/services/query.ts`), once per viewer, with a gate that only lets that viewer read the pages listed for them.

The scenarios were written from the design (sections a, b, e, f, i, k), not from the matcher code. The author of the eval did not read `src/core/match` or `src/core/text`.

## Scenario files

21 scenarios: 8 `normal` (n01 to n08), 6 `edge` (e01 to e06), 7 `adversarial` (a01 to a07). Fields:

| Field | Meaning |
|---|---|
| `spaces`, `pages` | Pages are ADF (`adf`), or `generate` (N decisions plus padding bytes) for the huge page, or `tooLarge` (an 8 MB+ body the adapter would not parse). Page ids in the files are readable aliases (`arch`); the harness gives them numeric ids. |
| `issues`, `remoteLinks` | Jira data. In remote-link URLs `{page:alias}` becomes the page's numeric id. |
| `viewers` | `readablePages` (aliases or `"*"`) per viewer: what the gate lets them read. |
| `deletedPages` | Removed from Confluence after indexing (the index still holds them, so liveness is tested). |
| `queries` | `kind` `issue` (panel: `decisionsForIssue`) or `find` (agent: `findDecisions`), with `viewer`, `issue` or `topic`, and `expect`. |
| `expect.linked` / `related` | Exact sets. A missing list means "must be empty". `ordered: true` also checks order. |
| `expect.suggested` / `found` | Labels: the decisions a developer would want to see. Present = the query counts in the precision and recall numbers. Absent = not scored. |
| `expect.reasons`, `newerThanIssue`, `textContains`, `noticeCodes`, `noticesInclude`, `queuedRemove`, `maxLinked`, `maxRelated`, `maxResults`, `allow` | Extra assertions. `allow` lists ids the design leaves open (they may appear without failing). |
| `expect.mustNotContain` | Decision ids (`page:local`) or page aliases that must not appear in any tier. |
| `mustNotLeak` | Extra strings (`spaceNames`) and numbers (`counts`) that must not show up for this viewer. |
| `gateDown`, `surface`, `spaceKey`, `limit` | Query options. |
| `knownGap` | A defect in code outside the eval, found by this query. The query must still fail (otherwise the run fails and tells you to remove the flag). The report lists it. |

Decision ids in the files are `pageAlias:localId`, for example `arch:rls`.

## What is asserted and what is only reported

Asserted (the run fails):

- **Linked/Related rule conformance.** Every issue query must return exactly the expected Linked and Related sets (plus order, reasons, date flags and notices where the scenario says so), a decision appears in one tier only, quotes stay within the 2,000 character limit, every match has an explanation, a deleted page never shows. This is a **pipeline check**: it shows the code applies the design's rules to expectations written by the same project. It says nothing about whether the rules are useful.
- **Leaks = 0.** For every query, whatever the viewer cannot read must not appear: decision ids, decision texts, page titles, names and keys of spaces where they can read nothing, extra strings and counts a scenario declares, and notices that talk about hidden content. 370 or so probes run per eval. The real evidence is the live two-account check (L3); this only proves the fakes pipeline.
- **Known gaps** still fail as expected, and nothing else fails.
- A sane floor for Suggested and find (precision and recall each at least 0.5): a smoke alarm for a broken matcher, not a quality claim.
- Determinism: a second freshly built world gives byte-identical answers.

Reported only: Suggested precision@3 and recall, find-decisions precision and recall, the threshold grids.

## How to read the numbers honestly

- **Rule conformance is not accuracy.** 100% means the code matches what we wrote down, not that users get useful results.
- **Suggested precision and recall are indicative.** n is small (23 labelled issue queries, 28 labelled topics), one person wrote the labels, and the interval printed in `report.md` (Wilson 95%) treats items as independent when they are not, so the true uncertainty is larger. The labels include some pairs with little word overlap on purpose (for example "throttle" and "rate limited", "screen reader" and WCAG), so recall below 100% is expected.
- **The scenarios were used to tune the thresholds**, so the tuned numbers are optimistic. The 21 Dec holdout (10 scenarios by a separate agent) and the owner's own cases are the unbiased test. Do not quote the eval numbers as a quality claim; quote them as "measured on N hand-written cases, tuned on the same cases".
- A threshold grid row with few returned items moves a lot per item (one false positive is about 0.03 to 0.09 precision). The recommendation rule therefore asks for a gain of 0.10 and a plateau before it says "change".
- Leaks = 0 here means the **gate is applied** in the pipeline. It does not prove the real Authorize API behaves the same way for a second account.

## Threshold grids and `eval/report.md`

`npm run eval` re-runs the labelled queries for each `suggestThreshold` 0.10 to 0.40 (step 0.02) and each `findThreshold` 0.04 to 0.30 (step 0.02) by re-loading the matcher with that value, prints the tables and writes `eval/report.md` (the file is rewritten on every run and is deterministic). The rule (design f3): highest precision with recall at least 0.5; a change is "clearly supported" when it gains at least 0.10 precision over the current value and both neighbouring grid points are within 0.05 (a plateau, not a spike). If so, the value to use is the lowest threshold within one item of the best precision, because a missed decision costs more than one weak extra.

`src/config/tuning.ts` is changed only when the report says "clearly supports". At the time of writing, `suggestThreshold` 0.20 stays; the grid supports `findThreshold` 0.20 (precision 0.83 to 0.93 at equal recall) but it is not applied because a WP0 test pins the old value (integration note W10-2).

## Adding or changing a scenario

- Write the expectation from the design, before looking at what the code returns. If the code disagrees, decide which is right: do not edit an expectation to match the output.
- Keep each decision on its own page when it names a key, unless the scenario is about page-level mentions: whether keys in *other* decisions count as "the page references I outside this decision" is not settled by the design (integration note W10-3), so no scenario depends on it.
- Run `npm run eval`. The "no silent typos" test fails if an expected id is not an indexed decision.
- To regenerate or extend many ADF pages, a small script that writes JSON is easier than hand-editing; the committed files are the source of truth.

## Files

- `eval/eval.test.ts`: the runner and the assertions (picked up by `vitest.eval.config.ts`, pattern `eval/**/*.test.ts`).
- `eval/metrics.ts`: Wilson interval, precision/recall, grid values, recommendation rule.
- `eval/scenarios/*.json`: the scenarios.
- `eval/report.md`: generated report.
- `test/fakes/wp10/`: the world builder (`world.ts`), the checks (`checks.ts`) and tests of the harness itself (`harness.test.ts`, run by `npm test`).
