# Holdout results

Frozen set: 8 scenarios, 115 queries (77 issue, 38 topic). SHA-256 9a63434242dc37817690475da1ca2822b879bace9b56a406b8f383740fb96349 (verified at run time).
Written by an independent agent that did not read the matcher code or the dev scenarios. Offline: real extractor, indexer and query service with in-memory fakes, so this measures the pipeline and the matching rules on unseen data, not live behaviour.

| Measure | Result |
|---|---|
| Queries that errored | 0 |
| Leak probes / leaks | 589 / **0** |
| Issue queries whose Linked/Related match the labels exactly | 77/77 |
| Expected Linked/Related items found | 57/57 |
| Linked/Related items not in the labels | 0 |
| Suggested precision | 81% (35/43; 95% CI 67 to 90%) |
| Suggested recall | 58% (35/60; 95% CI 46 to 70%) |
| Topic search precision | 96% (23/24; 95% CI 80 to 99%) |
| Topic search recall | 72% (23/32; 95% CI 55 to 84%) |

## Leaks
None.

## Issue queries that did not match the Linked/Related labels
None.
