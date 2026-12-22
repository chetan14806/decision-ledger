# Decision Ledger

**Every Jira work item shows the decisions that already apply to it, quoted word for word from Confluence, and only to people allowed to read them.**

Teams record decisions in Confluence ("Use Postgres row-level security; no tenant filters in application code"). Three weeks later a developer picks up "Add tenant_id filter to the reports query" in Jira and never sees that decision. Decision Ledger closes that gap. It indexes Confluence decision elements and surfaces the relevant ones exactly where work happens: in the Jira work item, in a Confluence register, and through a Rovo agent that can check a work item for conflicts.

**[Install Decision Ledger](https://developer.atlassian.com/console/install/4fe16999-092a-4b02-957a-540c35ec6ede?signature=AYABeCl6O80XWO7Q1V3ZllCESRcAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBu1XMj9zFmNsGbmWfRZ1p6gAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDOfJcZi%2Bz2e6%2BHMNagIBEIA7VagZHtr6shSoe7BdRiBj3k89%2B3G0SbvOhUOBKBAoL7WBA4jhpPXNaVVXWcbeaPdBnrgfJ1NCWZEHMK8AB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgGMipoGQy4Yj9eUmhBou8%2FyAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMW3nCaRiB602lB%2FXtAgEQgDujvJIg%2Bs%2FcGzpPM3yBfIgSQ9VV8axJo9bljEMNP2k01AVsdwvs6wzSD%2BqEp6SKWQ8D5%2FEMngAvuxFFWAAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAaoDYjUUApsc2GHuoKnmMdIAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAxoGyj2k3h49UTnOJ4CARCAO0gnd7eZ6xQBdtOg6nujJnqfRPRYTdnB12hScwySJiM%2BPnDxLRqC3kp6vgHLvakwIZ9TfmlnD0CeDOGOAgAAAAAMAAAQAAAAAAAAAAAAAAAAANIAHlq6DSYuiCPEyE3Ca4b%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKizcVX64fVIozD8qPsl3wE9VpMDlI0azKkT3OIygMHMH%2FBYAIdDKGlK%2ByR7Jv5kDxwqVbHNiDTRx%2BD7dok76F33O8%3D&product=confluence&product=jira)** (Confluence required, Jira recommended) | **[Watch the demo video](https://youtu.be/RbTzp5aJOsc)** | **[User guide](docs/USER-GUIDE.md)** | [Testing instructions](#testing-instructions-for-judges)

Codegeist 2026 entry. Category: **Apps for Software Teams**. Bonus prize: **Best Agents**.

---

## What it does

| Surface | What you get |
|---|---|
| **Jira work item: "Decisions that apply here"** | Decisions in three groups. **Linked**: the decision names this work item, or the work item links the page. **Related**: found through the parent/epic or a page that mentions this work item. **Suggested**: shares enough meaningful words, clearly marked as a suggestion. Every row shows the exact quote, the page, the space, the date and *why* it matched. |
| **Rovo agent: Decision Keeper** | "Does MC-63 conflict with any recorded decision?" The agent calls the app's actions, quotes the decisions word for word, links the page and says when it is unsure. One click from the Jira panel: **Check for conflicts**. Other prompts: "What have we decided about caching?", "Which decisions apply to this work item?" |
| **Confluence: Decision Register** | Every decision you can see, across spaces, with search (prefix matching: "cach" finds "caching"), a space filter and a **Without linked work** tab, which lists decisions no work item points to. |
| **Confluence settings: Decision Ledger** | Index status, **Rescan now**, Jira connection status, and **Create sample data** (4 sample work items and 3 sample pages, all marked "[Sample] … safe to delete"). |
| **Rovo MCP server** | The same three actions are exposed as an MCP server, so other agents can reuse them. |

### Permissions are the product

A decision is only shown to someone who can open its Confluence page. Every request checks, as that user, that each page is readable, and anything it cannot verify is hidden (fail closed). Hidden decisions leave no trace: no title, no space name, no count. We tested this live with two accounts. The admin sees a Finance-space decision on MC-53; a second user without access to that space sees only the other decision, and nothing hints that one was hidden.

**No personal data is stored.** The index keeps decision text, page and space ids, dates and issue keys. It never stores account ids or names: an @mention is kept as "@someone". No data leaves Atlassian. See [PRIVACY.md](PRIVACY.md).

---

## Testing instructions for judges

**Time needed: about 5 minutes. No configuration.**

1. **Install** from [this installation link](https://developer.atlassian.com/console/install/4fe16999-092a-4b02-957a-540c35ec6ede?signature=AYABeCl6O80XWO7Q1V3ZllCESRcAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBu1XMj9zFmNsGbmWfRZ1p6gAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDOfJcZi%2Bz2e6%2BHMNagIBEIA7VagZHtr6shSoe7BdRiBj3k89%2B3G0SbvOhUOBKBAoL7WBA4jhpPXNaVVXWcbeaPdBnrgfJ1NCWZEHMK8AB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgGMipoGQy4Yj9eUmhBou8%2FyAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMW3nCaRiB602lB%2FXtAgEQgDujvJIg%2Bs%2FcGzpPM3yBfIgSQ9VV8axJo9bljEMNP2k01AVsdwvs6wzSD%2BqEp6SKWQ8D5%2FEMngAvuxFFWAAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAaoDYjUUApsc2GHuoKnmMdIAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAxoGyj2k3h49UTnOJ4CARCAO0gnd7eZ6xQBdtOg6nujJnqfRPRYTdnB12hScwySJiM%2BPnDxLRqC3kp6vgHLvakwIZ9TfmlnD0CeDOGOAgAAAAAMAAAQAAAAAAAAAAAAAAAAANIAHlq6DSYuiCPEyE3Ca4b%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKizcVX64fVIozD8qPsl3wE9VpMDlI0azKkT3OIygMHMH%2FBYAIdDKGlK%2ByR7Jv5kDxwqVbHNiDTRx%2BD7dok76F33O8%3D&product=confluence&product=jira) into a site that has **Confluence** (required) and **Jira** (recommended). During install, connect Jira when asked.
2. **Open the admin page.** In Confluence, open **Settings** (gear icon), type **Decision** in the **Jump to setting** box, open **Apps**, then click **Decision Ledger**. The first index runs on install; if the status says "Not started", click **Rescan now**.
3. **Create sample data.** In the **Sample data** section choose any Confluence space and any Jira project, then click **Create sample data** (about 10 to 30 seconds). It lists links to what it created. A new Jira site has no project yet: if the project list is empty, create one in Jira (any template, for example Scrum), then click **Check again**.
4. **Open Story A** (the work item called "[Sample] Add tenant_id filter to the reports query"). In the work item, open **Apps → Decisions that apply here**.
   - **Linked**: two decisions from the architecture page ("Why: This work item links the page").
   - **Related**: two decisions from the meeting notes, found through the epic.
5. Click **Check for conflicts**. Rovo opens Decision Keeper, which reports a possible conflict: the story adds a tenant filter in application code, while the recorded decision says "no tenant filters in application code".
6. **Open Story B** ("[Sample] Cache currency exchange rates for invoices"): a **Suggested** decision found by meaning-bearing words only.
7. **Decision Register.** In Confluence, open **Apps → Decision Register**. Try the search box and the **Without linked work** tab.
8. **Your own data.** Type `/decision` on any Confluence page, write a decision that names a Jira key (for example "We will cache X for 24 hours (ABC-12)"), and publish. Within about a minute it appears on ABC-12.

**Permission check (optional, needs a second user):** put a decision on a page in a space the second user cannot open, and make sure the app user `decision-ledger` can view that space (Confluence does not give apps access to private spaces by default). Click **Rescan now**. You see the decision; they don't, and nothing suggests it exists. Full steps are in the [user guide](docs/USER-GUIDE.md#8-test-the-permissions-optional).

Notes: Rovo must be enabled on the site for the agent steps; if it is not available, the two Rovo buttons are hidden. Free Cloud Developer Bundle sites do not seem to include Rovo, so use a site that has it or a [Forge demo site](https://developer.atlassian.com/platform/forge/provision-a-demo-development-site/). The Jira panel, the register and the admin page work without Rovo. Everything the app writes (sample data only) is marked "[Sample]"; it never edits or deletes existing content.

---

## How it works

```
Confluence page events ─┐
Daily reconcile ────────┼─► queue ─► indexer ─► Forge storage (decisions, issue refs)
Admin "Rescan now" ─────┘          (ADF extraction: decision elements,
                                    dates, issue keys)  

Jira panel / Register / Rovo actions ─► query service ─► permission gate (as the viewer) ─► results
                                         Linked/Related rules + Suggested (stemmed term overlap)
```

- **Forge platform:** UI Kit (`render: native`), TypeScript, Node 26 runtime. Modules: `jira:issueContext`, `confluence:globalPage`, `confluence:globalSettings` (twice: settings menu and Get started), `rovo:agent` with 3 `action`s, `rovo:mcp`, Confluence page triggers, an install trigger, a `consumer` on a Forge queue, a daily `scheduledTrigger`, and Forge KVS custom entities with indexes.
- **Cross-product:** one app, Confluence required and Jira optional, sharing one storage. Jira reads remote links, parents and issue text; Confluence provides pages and permissions.
- **Extraction:** reads Confluence's ADF directly. It finds `decisionItem` nodes anywhere (tables, panels, layouts), with their state and inline dates, plus issue keys from text, links and smart links. It ignores code blocks and template placeholder text.
- **Matching (deterministic, explainable):** Linked and Related follow fixed rules with stated reasons. Suggested uses Porter-stemmed term overlap with thresholds tuned on the offline eval. No LLM call is made by the app itself; Rovo is the only AI surface, and it only reads what the actions return.
- **Permission gate:** the Forge Authorize API (`canRead` per page, as the viewing user), with a fallback read as that user. Fail closed. The viewer's identity comes only from the platform context (`context.accountId` in resolvers, `context.principal.accountId` in actions), never from the payload.
- **Least privilege:** read scopes for Confluence and Jira. Write scopes are used only by **Create sample data** (pages, work items, one remote link). Only a Confluence site admin can run it; it creates the work items as the app in the Jira project the admin picks, so pick a project you own. There are no external egress domains.

Source layout (`app/`): `src/core` (pure logic: ADF, refs, dates, text, matching), `src/platform` (Forge and REST adapters, permission gate, storage), `src/services` (indexing, query, register, sample data, action formatting), `src/handlers` (Forge entry points), `src/frontend` (UI Kit), `eval/` (offline evaluation).

---

## Evaluation (stated honestly)

| Check | Result | What it means |
|---|---|---|
| Unit and integration tests | **1,434 / 1,434 pass** | Pure logic, platform adapters with fakes, services, handlers, UI logic, plus 255 black-box tests by an independent tester (end to end on fakes, hostile input, failure modes; 23 deliberate rule breaks, all caught). |
| Offline eval: 22 scenarios, 141 queries, through the real extractor, indexer and query service with in-memory fakes | **147 / 147 checks pass**, **0 leaks** in all permission probes | A pipeline check, not a measure of real-world relevance. "0 leaks" means the query code never showed a decision the (simulated) permission check refused; the real permission check against Confluence was tested live (last row). |
| Suggested precision@3 / recall (offline) | 11/12 (92%) / 11/13 (85%) | Small n; one author wrote the labels and the thresholds were tuned on the same set. Indicative only. |
| Topic search precision / recall (offline) | 93% / 96% at threshold 0.20 | Same caveats. |
| Holdout: 8 scenarios written by an independent author, frozen with a SHA-256 hash before the first run (`npm run holdout`) | **0 leaks in 589 permission probes** (simulated permission check, as above). Linked/Related: 77/77 queries exact (57/57 items, 0 unexpected). Suggested: precision 81% (35/43, 95% CI 67 to 90), recall 58% (35/60, CI 46 to 70). Topic search: precision 96% (23/24), recall 72% (23/32). | Not tuned on. The gap to the dev-set numbers is the honest measure of how well the word-based Suggested group generalises. Results: `app/eval/holdout/RESULTS.md`. |
| Live tests on a real site | Scan of 568 pages (about 30 to 45 s); sample data; all three groups; Register search; admin-only check; **two-account privacy test passed**; Rovo conflict check answered correctly | Done by hand on 19 Dec; see `docs/project-log.md`. |

Known limits: the Suggested group is word-based (no embeddings), so synonyms with no shared stem ("throttle" vs "rate limit") are missed. Decisions must use Confluence's decision element (`/decision`). Very large sites are indexed in the background and the panel says so while indexing is still running.

---

## Run it yourself

```bash
cd app
npm install
npm run check        # type check + tests + offline eval
forge register       # once, to get your own app id
forge deploy -e development
forge install -e development --site <your-site>.atlassian.net --product confluence
```

Then connect Jira when prompted, or in the app's settings, and follow the testing steps above.

---

## How it was built

Built for Codegeist 2026 (16 to 22 Dec 2026) with **Claude Code** as the coding agent, working from a written design. A separate critic agent reviewed the design before any code was written, parallel builder agents wrote the work packages with tests, a blind judge agent reviewed the result, and the app was tested on live sites along the way. Some fixes for rare cases are covered by automated tests only. The full timeline, including what failed and how it was fixed, is in `docs/project-log.md`.
