# Holdout set: frozen

Frozen: 2026-12-20 08:29:43 IST (+05:30).

Written by a separate agent that did not open `eval/scenarios/`, `eval/report.md`, `test/` (except `test/fakes/wp10/world.ts`, for the file schema only), `src/core/match/`, `src/core/text/`, or the review/log/integration docs. Labels come from the design rules (01-design.md sections a, b, e, f) and from what an engineer on that team would want. They were not tuned to any code output: no query was run against the matcher before freezing. The only code run was an extraction-only check (real extractor and indexer, no queries) to confirm that every decision in the files gets indexed (98 of 98).

## SHA-256

Combined: SHA-256 over the 8 JSON files sorted by name, with their raw bytes concatenated (no separator):

`9a63434242dc37817690475da1ca2822b879bace9b56a406b8f383740fb96349`

| File | Bytes | SHA-256 |
|---|---|---|
| h01-mobile-release.json | 28082 | 3b8f858108633f16688a3115d275ce0b0885a89caf9c14d7b35ccdef897274c4 |
| h02-data-pipeline.json | 26588 | c034ded04a018fd04157bec73e8f84f132ac4e3cf6e6903d2c6d425090a9607b |
| h03-payments-pci.json | 22455 | 5ea819380c6f8ebb5d113b86da9c8a4a7de38cfb468444dc0f2e547f05213a30 |
| h04-game-studio.json | 16913 | ab75786adb7dbea9bffc296e337555e226791b2ce06422c7b1a2d69473c37a4d |
| h05-healthcare-ehr.json | 22780 | 1b8a69773ecfba15c2b7cfd5452857691715254b4d597d626bcaffc8d3eeb2ce |
| h06-devops-oncall.json | 23365 | a495eec53255571581ceafa0736ab5240eb959469d05a5db883ea8730e2dee1b |
| h07-design-system.json | 18674 | db0faf7b4d6af1a8c08fbfa44bb9351aa4839a24f2d3698efc38087e0ae089a9 |
| h08-ml-rollout.json | 18312 | b31f111a8762a3900e3430e54982f00e6499c8ffc9dfc844985d53a56c973f5d |

To verify (from `app/`):

```
node -e "const fs=require('fs'),c=require('crypto'),d='eval/holdout';const h=c.createHash('sha256');for(const f of fs.readdirSync(d).filter(f=>f.endsWith('.json')).sort())h.update(fs.readFileSync(d+'/'+f));console.log(h.digest('hex'))"
```

## Contents

8 scenarios (3 normal, 2 edge, 3 adversarial), 37 pages, 98 decisions, 73 issues.
Queries: 115 in total. 77 issue queries (65 with a `suggested` label) and 38 topic (`find`) queries, all labelled. 9 issue queries and 9 find queries are permission probes: a viewer who must not see a restricted space or page (`mustNotContain`, `mustNotLeak.spaceNames`). One issue query and one find query also check that a deleted page never shows.

## Labelling conventions (decided before any run)

- Linked: the decision's own text names the issue, or the issue has a deliberate remote link ("Wiki Page") to the page. Related: the page names the issue outside the decision (always in a paragraph, so the open question W10-3 never matters), or any of these rules holds for the parent.
- Jira's automatic "mentioned in" links: the design does not say whether such a link alone counts as "the issue links the page". For the issue that carries one (h02 DATA-60, h06 OPS-900), those decisions are only in `allow`, so Linked and Related are both accepted. For the child issues they are Related through the parent either way, and that is asserted.
- `suggested` and `found` are the decisions a developer would want to see. Superseded decisions on the same subject count as relevant (h03 `pay-old:*`, h07 `ds-old:tokens-old`), because an engineer wants to know the old rule existed. Unrelated decisions that happen to share words are not relevant (h08 `ml-misc:ab-tool` for the ranking A/B test).
- `suggested: []` and `found: []` mean "nothing relevant is visible to this viewer", so anything returned counts against precision.
- A deleted page (h05 `ehr-legacy`) must never show.

## Running it

`eval/eval.test.ts` cannot run this folder unchanged. `SCENARIO_DIR` is hard-coded to `eval/scenarios`, there is no environment variable or config for another folder, and the runner also asserts the dev-set mix (20 or more scenarios, 8 normal, 6 edge, 6 adversarial), which 8 holdout scenarios do not meet. Running the holdout needs either a small separate runner that uses `loadScenarios`, `buildWorld`, `runQuery` and `checkQuery` from `test/fakes/wp10/` on `eval/holdout`, or a `SCENARIO_DIR` override in the harness. The project owner decides which.
