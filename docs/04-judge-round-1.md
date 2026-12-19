# Judge round 1: Decision Ledger (Codegeist 2026)

**Date:** 19 Dec 2026. **Reviewer:** independent judge, blind. I read only `docs/00-brief.md`, `docs/01-design.md`, `app/` source, tests, eval code and scenarios. I did not read the design review, project log, status, integration notes, spikes or `app/eval/report.md`.
**Checks I ran (offline):** `npm test` passed (52 files, 1,041 tests, including the Forge manifest validator). `npm run typecheck` was clean. `npm run eval` passed (21 scenarios, 118 queries, 0 leaks from 367 probes; Suggested precision@3 92% at n=12, find precision 93% at n=27). I did not run `forge lint`, because forge commands were out of bounds for me. Side effect to know about: `npm run eval` rewrites `app/eval/report.md` (I did not open it).

---

## Score table

| # | Criterion | Score | Justification |
|---|---|---|---|
| 1 | Concept and fit | **7** | This fits the "context" theme squarely: "what's already been decided", tied to the exact work item with evidence. It fits Software Teams and Best Agents. The weak point is that value depends on teams using Confluence's `/decision` element, which most judges' sites will not have. The risk of "Rovo search already does this" is real and must be answered in the demo. |
| 2 | Correctness | **7** | The pipeline is carefully built. Extraction is iterative and capped. Tiers are deterministic with reasons. Cross-site link trust, liveness and version guards are all in place. Two real gaps: Jira's automatic "mentioned in" remote links turn every decision on a mentioning page into Linked, and a transient Jira probe failure makes the Jira panel claim "Jira is not connected". |
| 3 | Safety and security | **6** | Strong basics. There is one permission gate that fails closed. Identity comes only from the platform context. Payloads are validated, with unknown fields rejected. There is no egress, URLs are filtered to the site host, and the agent prompt treats page text as data. However, the admin resolver trusts module visibility and has no server-side admin check, even though it writes Jira issues as the app. |
| 4 | Reliability | **6** | Very good timeout, deadline, retry and partial-result handling. Scans resume, superseded runs exit cleanly and duplicate jobs are rejected. However, every user-facing surface depends on `asUser` (the Authorize API is `asUser` inside), and the HTTP layer swallows Forge's `NEEDS_AUTHENTICATION_ERR`. A user who has not granted consent may see "Decisions are hidden" forever and never get an "Allow access" prompt. This must be proven either way with a fresh account. |
| 5 | Scalability and operations | **7** | Caps are explicit: 5,000-page backfill, 2,000-entry corpus, gate checks 40 pages at a time, the queue runs one job at a time per install. There is a daily reconcile, short structured logs and an admin health page. The per-page Authorize calls (up to 4×50 per register page) and the full corpus rebuild on every index change are acceptable at judge scale. Some module-level caches are not keyed by installation. |
| 6 | Tests and evaluation | **8** | 1,041 meaningful tests, an offline eval through the real extractor, indexer and query service, leak probes, and determinism checks. The eval README is unusually honest: it calls the results "rule conformance, not accuracy", says the labels were tuned on the same cases, and gives Wilson intervals. Missing: the planned holdout and owner cases (no `eval/holdout`), and any live evidence. That matters most for the consent and remote-link issues below. |
| 7 | Code quality | **8** | Clean ports-and-adapters layering (`core` is pure, `@forge/*` appears only in `platform` and `handlers`). Strict TypeScript, small focused modules, and "why" comments. The real adapters are built lazily so a failure becomes an error result. Minor stale comments. |
| 8 | Submission readiness | **5** | The code is close to demo-ready, but the repo has no README, no judge testing instructions, no submission text and no holdout results. Production deploy, installation link and the clean-site install (L1) cannot be confirmed from the code. Three days remain, and the video still has to be recorded. |

**Projected official rubric** (my estimate if submitted as is, with a good video): Technological Implementation 7–8, Design 6–7, Potential Impact 6, Innovation 6, Presentation depends on the video. **Best Agents** bonus fit: good (`rovo:agent`, 3 `GET` actions and `rovo:mcp`, all permission-gated and cited).

## Verdict

This is one of the more rigorously engineered hackathon codebases I have reviewed. The architecture, failure handling and test discipline would survive a hostile code reader. The risks are not in the core logic. They sit where the code meets the live platform. The biggest is user consent for `asUser`/Authorize: if a judge's account has not granted consent, the app could show "Decisions are hidden" on every surface. Second, Jira's automatic remote links blur the Linked/Related distinction that is the product's main idea. Third, there are gaps between what the strategy needs and what is built: empty judge sites, one-click access to the conflict moment, a visible "reusable by other agents" story, and the submission documents. Fix the first two with live evidence, finish the submission package, and this is a credible contender for the Best Agents bonus and a solid grand-prize entry. Leave them, and a judge's first experience could be an empty or "hidden" panel.

---

## Findings by severity

### BLOCKER
None proven from the code alone. M1 becomes a BLOCKER if the live check confirms it.

### MAJOR

**M1. Forge's consent error is swallowed, so un-consented users may never be asked and see "Decisions are hidden".** *(Code defect; impact needs real-world evidence.)*
- Evidence: `src/platform/http.ts:112-116` and `:122-126` turn any non-status error into `AppError('UPSTREAM_ERROR')`. `src/platform/permissionGate.ts:54-62` turns any `canRead` error into `undefined`, and `:103-106` makes the fallback failure `verified:false`. `@forge/api` `authorization/index.js:13` shows `authorize()` itself calls `asUser().requestConfluence`. `@forge/api` `api/fetch.js:71-72` throws `NeedsAuthenticationError` when the proxy reports `NEEDS_AUTHENTICATION_ERR`. Nothing in `src/` handles that error (`grep NEEDS_AUTH src` finds nothing).
- Failure scenario: a judge installs from the link. A user who has never granted the app access to act for them opens Story A and expands "Decisions". `canRead` throws the consent error, the fallback `asUser` call throws the same error, and the gate returns `verified:false`. `query.ts:271-273` shows nothing, and the panel shows "Decisions are hidden because we couldn't confirm your access" (`frontend/shared/format.ts:147-150`). The platform never sees the error, so it never shows "Allow access". The same happens in the register, in the Rovo actions ("I could not verify which Confluence pages you can open") and in the admin sample flow (`listSpacesForAdmin`, `createPage` are `asUser`).
- Fix: in `http.ts` `attempt()` and in `permissionGate.canRead`, rethrow when `err.name === 'NEEDS_AUTHENTICATION_ERR'` (or `isForgePlatformError`). In the three resolvers, let that error propagate (do not wrap it in `toResolverError`) so UI Kit shows the consent prompt. In actions, return a plain "open the Decision Ledger panel once to allow access" message. Add a unit test with a fake that throws a `NeedsAuthenticationError`.

**M2. Jira's automatic "mentioned in" remote links promote every decision on a mentioning page to Linked.** *(Code defect; size needs real-world evidence.)*
- Evidence: `src/platform/jira.ts:60-79` (`toRemoteLink`) ignores `relationship`, `globalId` and `application.name`: any `/wiki/...pages/<id>` link is a Confluence link. `src/services/query.ts:355-360` puts every such page into `linkedIds`. `src/core/match/tiers.ts:36` and `:72` then make every decision on that page `ISSUE_LINKS_PAGE`, which means Linked.
- Failure scenario: on a real site, a meeting-notes page smart-links (or uses the Jira macro for) MT-1 to MT-20 and holds two decisions. Jira Cloud adds a "mentioned in" remote link to each of the 20 issues. Each issue's panel then shows both decisions under **Linked**, with "This work item links the page". That is exactly the noise the design's Related tier and the a05 "meeting notes with 20 keys" eval case exist to prevent. The offline eval cannot see it because its fake remote links are hand-written.
- Fix: carry `relationship` (and `object.title`/`globalId`) in `RemoteLinkRef`. Treat links whose relationship is "mentioned in" (or that are not app/user-created) as `PAGE_MENTIONS_ISSUE`, so they fall into Related. Keep only explicit links as `ISSUE_LINKS_PAGE`. Confirm the real JSON on the dev site by pasting a Jira link into a page and reading `/rest/api/3/issue/KEY/remotelink`.

**M3. The admin resolver has no server-side admin check, yet it creates Jira issues as the app and returns admin-only data.** *(Code defect; whether the platform blocks a crafted invoke needs real-world evidence.)*
- Evidence: `src/handlers/adminResolver.ts:1-3` relies on "Confluence shows [the settings page] to site admins only". `:55-92` define `getAdminStatus`, `rescan`, `listSampleTargets` and `createSampleData` with no identity or permission check (`grep isAdmin src` finds nothing). Every Jira call is `as: 'app'` (`src/platform/jira.ts:131,152,211,232,266,291,312`), including `listProjects` and `createIssue`.
- Failure scenario: a non-admin replays the bridge `invoke` for the `decision-ledger-settings` extension. They get scan counts and errors (breaking the design's own H3 rule), all Jira project names visible to the app user (`listSampleTargets`), and can create four labelled issues as the app in a project they cannot write to (`createSampleData`). They can also trigger rescans at will.
- Fix: at the start of every admin resolver, check that `context.accountId` is a Confluence admin. For example, call `asUser` `GET /wiki/rest/api/user/current?expand=operations` and require `{operation:'administer', targetType:'application'}`, or check membership in `confluence-administrators`/`site-admins`. Fail closed. Atlassian's own guidance is to authorize in the backend, not by module visibility.

**M4. Strategy: on a judge's own data the app will almost always be empty, and the empty states do not lead to the fix.** *(Product gap; affects Impact and Design scores.)*
- Evidence: decisions come only from ADF `decisionList` nodes (`src/core/adf/extract.ts`). Most teams, and almost all judge test sites, have none. The register empty state only says "Record a decision ... with /decision" (`src/frontend/register/logic.ts:81-84`). The panel empty state is the same (`src/frontend/shared/format.ts:191-195`). Neither mentions the admin page's **Create sample data**, which the design promised ("for admins, 'Create sample data'", design f11).
- Failure scenario: a judge opens Decision Register or a Jira issue first, sees "No decisions", and stops, unaware of the Confluence settings page.
- Fix: in both empty states add "Site admin? Create sample data in Confluence settings → Decision Ledger" (a `Link` to the settings route). Put "Create sample data" as step 2 of the testing instructions and the video. Lead the pitch with "teams that use the `/decision` element", and say plainly that other decision formats are not covered.

**M5. The submission package is not in the repo.** *(Readiness; part needs real-world evidence.)*
- Evidence: there is no `README.md`, `docs/submission.md` or `docs/testing-instructions.md`. Design m/WP12 planned them for 20 Dec. There is no `eval/holdout/` and no owner cases (design k, decision 10). Brief rule 7 requires "Detailed instructions ... for all configuration steps", and the install path is non-trivial: install into Confluence, connect Jira, expand a collapsed panel.
- Fix: write the testing steps from design l (with exact click paths confirmed on the clean site) and the README. Run the holdout once and report it as it comes out.

### MINOR

**m1. "Ask Decision Keeper" never reaches the conflict check, the demo's hero moment.** `src/frontend/shared/rovo.ts:7-12` always sends "Which decisions apply to this work item?", which the prompt routes to `decisions-for-issue` (`resources/prompts/decision-keeper.md`, "Choose the action"). Scenario: in the video or a judge test, one click gives a list, not "possible conflict". The presenter has to type a second question. Fix: add a second button, "Check for conflicts", with the prompt "Does this work item conflict with a recorded decision?". Both buttons go through the same `askDecisionKeeper` try/catch.

**m2. A transient Jira probe failure makes the Jira panel drop Jira data and say "Jira is not connected".** `src/platform/jira.ts:146-163` returns `cached?.v ?? false` on a timeout or 5xx when nothing is cached. `src/services/query.ts:411-422` then skips the issue and its remote links and raises `JIRA_NOT_CONNECTED`. Scenario: the first panel open after a cold start, with a slow `project/search`, shows only text refs, no Linked-by-link and no Suggested, plus a wrong banner on a Jira page. Fix: when `ctx.surface === 'jira-resolver'`, treat Jira as connected (the user is looking at an issue), or have `isConnected` return `'unknown'` on transient errors and treat unknown as connected.

**m3. Module-level caches are not keyed by installation.** *(Needs real-world evidence of instance reuse across sites.)* `src/handlers/actions.ts:149-155` caches `host` once per warm instance. The register's `spaceCache` (`src/services/register.ts:157`) and the corpus cache (`src/services/corpus.ts:33-37`) are keyed only by `index:version`. Scenario: if Forge reuses a warm instance for a second site, Rovo answers there lose every page link (`sameHostUrl` drops them), and the space filter may show the wrong list. It fails safe (no text leaks, because records are re-read from the current store), but it breaks behaviour. Fix: key caches by `context.installContext`/cloud id, or drop the host cache.

**m4. Sample data cannot be created again once it is `done`.** `src/services/sample.ts:140` returns early forever. Scenario: a judge deletes the sample pages and issues as the testing steps suggest, then wants them back, and the button does nothing. Fix: when `done` but the parent page or issue A no longer exists, reset the state. Or add a "Create a fresh set" option.

**m5. The first daily reconcile triggers a redundant full rescan on sites with more than 250 pages.** `src/services/reconcile.ts:114` (no watermark means no cutoff) and `:78-81` (capped means `scan.start('resume')`, which starts from the top when the finished scan has no cursor). It costs one extra listing with full bodies of up to 5,000 pages. Fix: when there is no watermark, seed it from the finished scan's `startedAt`.

**m6. A future inline date is treated as the decision date.** `src/core/dates.ts:55` uses the earliest inline date. Scenario: "Migrate to Postgres 17 by <date 2027-03-01>" shows as decided 2027-03-01, with "Newer than this work item". Fix: ignore inline dates later than the page version date, falling back to the page date ("on or before").

### NIT

- `src/config/tuning.ts:9-10`: the comment says the value is "Not applied here ... pins the design value 0.12", but the value is 0.2 and the tests pass. The comment is stale.
- `src/services/query.ts:270-273`: when the gate fails, the panel says "Decisions are hidden" only if there were candidate pages. That reveals that some candidate exists. It is negligible, because Suggested candidates almost always exist.
- `src/frontend/register/logic.ts:48-50`: work-item links are relative (`/browse/KEY`) from a Confluence page. This probably works on `*.atlassian.net` but should be checked live.
- `src/handlers/indexConsumer.ts` and `scan.ts`: a 10-page list call with ADF bodies near the 8 MB cap could produce a response of tens of MB that is parsed in a 512 MB function. Unlikely on judge sites.

---

## Needs real-world evidence (cannot be settled by reading code)

1. **Consent (M1):** what a brand-new, never-consented account sees in the panel, the register and Rovo on the production install. This is the single most important live check.
2. **Two-account leak test (L3):** a second, normal account that cannot open the "Finance" space must see no Finance decisions, titles or space names in the panel, register rows, space filter or agent. The offline eval only proves the gate is *applied*, not that the Authorize API answers correctly for user B.
3. **Remote-link shapes (M2):** the real JSON of automatic "mentioned in" links, and of a manual "Link Confluence page".
4. **Admin resolver exposure (M3):** whether a non-admin's invoke of the settings resolver is refused by the platform. Fix it either way.
5. **Install path:** the installation link on a clean site, the Confluence-required plus Jira-connect flow, whether `avi:forge:installed:app` fires, and whether the panel appears in Jira.
6. **Latency:** panel p50/p95 from expand with the per-page Authorize calls (design target p50 ≤ 2.5 s, p95 ≤ 6 s).
7. **Rovo availability** on judges' sites, whether `rovo.open` carries the issue context into the agent, and whether `rovo:mcp` tools work at all (the design's known consent bug, C2).
8. **Unattended run** to 3 Feb 2027: daily trigger, queue retries and no billing enforcement.
9. **Suggested quality** on human-written holdout and owner cases (still pending).

## Strategy assessment

- **Category (Apps for Software Teams):** correct. The persona (eng lead, ticket contradicting an earlier architecture decision) is concrete and credible.
- **Bonus (Best Agents):** a good fit, and the strongest prize angle. The actions are read-only, permission-gated, cite verbatim quotes with same-host URLs only, and resist injection. That is a better "agent tools" story than most chat wrappers. To win it, *show* reuse. In the video, call the same tools from a second agent or an MCP client (if C2 allows), and say "any Rovo agent can use these actions".
- **Innovation:** decision logs and Rovo search exist. The novelty is (a) decisions tied to *this* work item with a stated reason and tier, (b) a gaps view, and (c) deterministic evidence the agent must cite. Show a side-by-side early in the video: plain Rovo search returns pages, while Decision Keeper returns the exact decision, why it applies and a link.
- **Impact:** limited by `/decision` adoption (M4). Make the pitch honest and specific: "for teams that record decisions with `/decision`; now they show up where work happens".
- **Design:** the panel (three tiers, "why" lines, notices) is coherent. The register is a plain table. A collapsed `jira:issueContext` plus an empty site is the main design risk. Fix the empty states and the testing steps.
- **Presentation:** the design's 4:30 script is good. Record on production after M1 and M2 are verified, and include the second-account scene. It is the most convincing proof of the security claims.

## Top 5 changes that would most raise the score before the deadline

1. **Fix and prove consent (M1).** Rethrow `NEEDS_AUTHENTICATION_ERR` from `http.ts` and the gate, and let it propagate from resolvers. Then, on the production install, add a second Atlassian account (a different email) to the site as a normal user, keep it out of the Finance space, sign in with it in a private window, open the sample story and expand Decisions. You should see either an "Allow access" prompt followed by decisions, or decisions directly, and never "Decisions are hidden". Repeat in the register and Rovo. This one test also covers the two-account leak check (L3).
2. **Separate "mentioned in" links from real links (M2).** Read `relationship` in `toRemoteLink`, map automatic mentions to Related, verify the JSON on the dev site, and add an eval scenario with an auto-mention link.
3. **Add a server-side admin check to all four admin resolver functions (M3).** It is small and removes the only privilege-escalation path in the app.
4. **Ship the submission package (M5, M4).** Write the README and exact judge testing steps (install into Confluence → connect Jira → Settings → Decision Ledger → Create sample data → open Story A → expand "Decisions" → Ask). Add the "create sample data" pointer to both empty states. Run the holdout once and report it honestly.
5. **Make the hero and bonus moments one click (m1 plus strategy).** Add a "Check for conflicts" button. In the video, show the conflict answer with both quotes, the side-by-side with plain Rovo search, and the actions reused by another agent or MCP client for Best Agents.
