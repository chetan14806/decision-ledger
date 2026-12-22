# Project log: Decision Ledger (Codegeist 2026)

A dated record of everything done on this project: decisions, findings, mistakes and corrections. Newest entries at the bottom. Times are IST. Kept up to date by Claude as work happens.

Related: `docs/00-brief.md` (rules), `docs/01-design.md` (design), `docs/status.md` (one-page status).

---

## Wed 16 Dec 2026

### Phase 0: rules
- The owner asked to enter Codegeist 2026 (https://codegeist2026.devpost.com/), deadline 23 Dec 01:30 IST (= 22 Dec 12:00 PT), with a compressed playbook: 6 days, one judge round, using the installed Forge skills and Forge MCP server. Demo site: one-atlas-zlrr.atlassian.net.
- Tried to read the Devpost pages with WebFetch: **HTTP 403** on every page (Devpost blocks automated fetches). Read them instead in the desktop app's built-in browser: overview, official rules, resources, updates (incl. the 15 Dec "submission checklist" update). Not read: the submission form (needs the owner's login) and the Discussions forum.
- Key findings:
  - Five judging criteria at 20% each; Technological Implementation breaks ties. Stage One is pass/fail on fitting the theme ("context") and using the Forge APIs.
  - Judges install the app themselves from an installation link and test it between 5 Jan and 3 Feb 2027, so it must run unattended on their sites.
  - Forge LLM is optional, billed, and no credits are given; Rovo is free on the provisioned dev site.
  - Submission needs: installation link, App ID, public YouTube video under 5 min, description, technology explanation, category, bonus write-up, testing instructions, form questions (incl. AI tools used).
  - One submission can win at most one grand prize and one bonus prize.
- Wrote `docs/00-brief.md` (exact quotes with sources) and `docs/status.md`. Project folder: `D:\projects\codegeist` (was empty; kept separate from the crawler repo).
- Local tools checked: Node 24.24.0, npm 11.21.3, Forge CLI 16.2.0 (`forge.cmd`).
- The owner confirmed the target.

### Phase 1: idea
- The project gallery is not published yet, so other entries could not be checked for overlap.
- Checked Forge docs (Forge MCP): `rovo:agent`, `action`, `rovo:mcp` (Preview) exist; the Teamwork Graph API is Preview, runs only as the current user, curated queries only.
- Proposed four ideas, scored 1–5 on the five criteria: A Decision Ledger (21/25), C Handover Pack (21), B Release Confidence radar (18), D Audit Evidence Binder (17). Recommended A (same score as C, lower risk).
- The owner asked what the Decision Ledger does exactly. While explaining, two claims from the proposal were **corrected**:
  - Jira comments have no structured Decision element; it exists only in Confluence. Structured decisions come from Confluence pages only.
  - Confluence search (CQL) cannot filter "pages that contain a decision", so the app must scan page bodies within limits.
- **Decision (owner): build Decision Ledger.** Recorded in the brief under "Chosen idea".

### Phase 2: design (started)
- Loaded the `forge-app-builder` skill (plan-only route) and checked the facts the design depends on:
  - One app can serve Jira and Confluence on one site: one product "required", the other "optional"; the required one governs install, upgrade, uninstall and data residency.
  - App-based agents and MCP tools only see data in products the app is installed in.
  - Limits: UI resolver 25 s; actions 55 s; queue consumers and scheduled triggers up to 900 s.
  - From 5 Jan 2027 (first day of judging), apps with `rovo:mcp` must also define `app.rovo` metadata, or deployments are blocked.
  - `rovo.isEnabled()` lets the UI hide Rovo features when Rovo is off.
- `git init -b main` in `D:\projects\codegeist`; copied `builder-rules.md` and `integration-notes.md` templates into `docs/`.
- Started the architect agent to write `docs/01-design.md`.

### Forge setup (owner)
- The owner set the Forge CLI analytics choice and logged in from their own terminal.
- From Claude's process the CLI still asked for the analytics choice: the desktop app keeps its own copy of the `%APPDATA%` settings folder. Saved the same private choice (`usage-analytics false`) in the app's copy; `forge.cmd whoami` then showed the owner logged in (the login itself is shared).
- The owner created a Forge **Developer Space** (now required before creating an app) and then the app:
  `forge.cmd create decision-ledger --directory app --preset jira-global-page-issue-panel`
- Result: `D:\projects\codegeist\app`, App ID `ari:cloud:ecosystem::app/4fe16999-092a-4b02-957a-540c35ec6ede`. Scaffold: a Jira global page and a Jira issue panel (UI Kit), runtime `nodejs26.x`. `forge lint`: no issues. Nothing deployed or installed yet.

### Interruption
- The Claude session restarted while the architect was working. The architect was stopped before sending its summary, but `docs/01-design.md` was already written in full (875 lines, sections a–p plus sources). Reviewing it now.
- Noted for the review: the design says runtime `nodejs24.x`, while the scaffold `forge create` produced uses `nodejs26.x`.
- The owner asked for this project log (`docs/project-log.md`); started it with everything so far.

### Design review by the orchestrator
- Read the whole design. Must-ship core:
  - Extraction of Decision elements, including nested ones.
  - A deterministic matcher with "firm" links (4 rules) and "suggested" links (term overlap above a frozen threshold).
  - A `jira:issueContext` panel, a `confluence:globalPage` register and a `confluence:globalSettings` admin page with sample data.
  - A Rovo agent with 3 read-only actions, the same actions in `rovo:mcp`, and `app.rovo` metadata.
  - A fail-closed permission gate.
  - Tests and an offline eval with a holdout; production deploy and a clean-site test.
- Key design choices:
  - Confluence is the required product and Jira optional.
  - Forge KVS with custom entities, not Forge SQL.
  - UI Kit and TypeScript; no egress, no secrets, no Forge LLM.
- Plan: 12 work packages in waves 0–3 (17–20 Dec); 8 spikes (S1–S8) on 17 Dec; 23 UNVERIFIED assumptions.
- Checks: every brief rule maps to a design element; no file is owned by two WPs in the same wave; paths are relative to the app root (`app/`, settling O5). Open: runtime 24 vs 26.
- Started the critic agent (Phase 3), writing `docs/02-design-review.md`.
- **Decision (owner): category Apps for Software Teams, bonus Best Agents** (design O6). Still open: payment method (O1), second clean site (O2), second test user (O4).
- **Decision (owner): no payment method for now** (O1). Consequence: the design must keep usage well inside the free allowance (fewer KVS reads, reconcile less often); the risk that Forge pauses the app past the allowance stays open and is tracked in status.
- **Decision (owner): second test user = the owner's own second Atlassian account**, invited to the demo site (O4). Still open: second clean site (O2).
- The owner asked whether the compacted playbook steps can be done if we finish early. Agreed, with limits: only before the deadline, no new scopes or entities after 20 Dec, same checks for every addition. Order: second blind judge round, owner holdout and review, stretch features, slides and deployment checklist. Recorded in `docs/status.md`.

### Phase 3: critic
- Critic finished `docs/02-design-review.md`. **Verdict: ship with fixes**, after a hard scope cut and a 17 Dec go/no-go on two platform questions. Counts: 2 critical, 7 high, 8 medium, 6 low (23).
- Top findings:
  - C1: the scope does not fit 4 build days; nothing works end to end until 20 Dec.
  - C2: cross-product calls and shared storage in a Jira+Confluence app are Preview, with an unresolved 401 reported by another entrant.
  - H1: billing enforcement could switch the app off.
  - H2: the app cannot read view-restricted pages.
  - H3: the register leaks space names and counts.
  - H4: the "has linked work" flag goes stale when Jira is connected after install.
  - H5: the stemmer breaks the demo's "caching" query.
  - H6: several silent breaks in the judge path.
  - H7: the 17 Dec spike day is overloaded.
- The critic proposed a minimal version (one queue, no digest shards, sweep, read-through or lock entity, two fewer indexes, no stretch items) and a walking skeleton deployed by 18 Dec evening.
- Orchestrator spot-checks:
  - **C2 confirmed.** Read the forum thread (6 Dec, Codegeist entrant, Jira required / Confluence optional, `asApp` Confluence calls from a Jira module return 401 "scope does not match"). Only reply: "this should work", no fix.
  - **H1 confirmed and more serious than the cost arithmetic.** The official Forge pricing FAQ says "Once pricing takes effect, you'll need to provide billing details to continue using Forge … To avoid service interruptions, ensure you add a payment method." A forum thread (2 Dec) shows a banner "We'll need a payment method before Jan 1, 2027 … otherwise your subscription will be deactivated" even at a $0.00 bill. This affects the owner's "no payment method" decision.
  - **H5 confirmed** from the design text: the stemmer strips "ing" from "caching" (giving "cach") but leaves "cache" unchanged.
  - H2: not independently checked; consistent with the cited Atlassian ticket and forum thread.
- Twelve decisions put to the owner, with recommendations.

## Thu 17 Dec 2026

### Owner decisions on the review
- **The owner accepted all 12 recommendations:**
  1. **Add a payment method** (virtual card with a low limit; the owner does this in Atlassian Administration → Billing). This reverses the 16 Dec "no payment method" decision, after the official pricing FAQ and the 1 Jan 2027 banner report.
  2. Cut to the critic's minimal version; a walking skeleton deployed by 18 Dec evening.
  3. Plan B if Jira ↔ Confluence calls fail: move the main experience into Confluence (register, issue→decisions lookup page, agent); the Jira panel becomes a link or is dropped. At most one hour trying "Jira required" first.
  4. Split "firm" into "Linked" (decision names the ticket, or the ticket links the page) and "Related" (page mentions the ticket, or via the epic).
  5. Keep `rovo:mcp` (manifest only); its live test is not a must-pass.
  6. Keep runtime `nodejs26.x`; raise memory to 512 MB if the scan needs it.
  7. TypeScript; rewrite the scaffold's `AGENTS.md` to match.
  8. Sample data: pages in an existing space the admin picks (no space creation, no space-write scope).
  9. Restricted pages documented as "not indexed"; demo the permission check with a space the second account cannot open.
  10. Keep the agent-written holdout, plus 5–10 real cases written by the owner on 20 Dec.
  11. Confluence live docs: include if the spike shows the API returns them, else "pages only".
  12. Background reconcile daily (plus page events and "Rescan now").
- Sent the accepted list to the architect to revise the design (v1.1) and log the changes.
- Rewrote `app/AGENTS.md` (decision 7). It is generated by `forge create` and read automatically by coding agents. The old version said "vanilla JavaScript", "prefer asUser", "tell the user puns" and how to create apps. The new one says:
  - TypeScript, with the design's layering rules.
  - asApp plus the fail-closed permission gate.
  - Builders edit only the files they own; the manifest is orchestrator-only.
  - `forge.cmd` on Windows; deploy and install by the orchestrator only.
  - The test commands.

### Spike S1 prepared (not yet run)
- Wrote a throwaway test app in `spikes/s1/`, separate from `app/`. It uses the same App ID, targets the development environment only, and declares **no custom entities** (they can never be deleted once deployed). Plain JavaScript, because it is throwaway.
- What it probes:
  - A Confluence page trigger records each event and reads the page body as ADF, counting decision items.
  - A Confluence global page, a Jira issue-context panel and a Rovo agent action each run the same probe: asApp and asUser calls to Confluence and to Jira, reading and writing shared storage (KVS), `authorize().onConfluenceContent().canRead()`, the asUser `pages?id=` gate, and whether the accountId and issue key are present.
  - The UI also shows `rovo.isEnabled()` and a button that opens the agent.
- Questions it answers: S1/U2 (cross-product calls), U24 (shared storage), S2/U3–U5 (permission gate, accountId in action context), S4/U8 (events and ADF bodies), S5 (agent and `rovo.open`).
- `forge lint` first failed: `/rest/api/3/myself` needs `read:jira-user`. Switched that probe to `project/search`, which `read:jira-work` covers. Lint is now clean.
- Added a root `.gitignore` (`node_modules`, `.env`).
- Waiting for the owner's approval to deploy to development and install on the demo site.

### Design v1.1
- The architect delivered `docs/01-design.md` v1.1 (735 lines, slightly shorter than v1.0). It covers all 12 decisions and all critical, high, medium and low findings; section p maps each change to its finding.
- Highlights:
  - One queue and 8 functions.
  - Entities: `decision` and `issueref` only.
  - Porter stemmer: cache, caching and cached all become `cach`.
  - Linked, Related and Suggested tiers.
  - A concrete Plan B in section d2: B1 keeps multi-app without the Jira module; B2 is Confluence-only.
  - Memory 512 MB.
  - Issue keys validated when read, so connecting Jira later fixes the gaps tab.
  - Register leaks closed (asUser visible spaces, no counts outside the admin page).
  - A parked list for spare time.
- 17 Dec spikes are S1, S2 and S4 only. Go/no-go at 17:00 IST:
  - Plan A if storage is shared, Jira→Confluence and Confluence→Jira calls work as the app, and a permission check works in both the Jira resolver and the action.
  - Otherwise at most an hour on Jira-required, then Plan B1 or B2.
- Extended the S1 spike to match:
  - the list endpoint with bodies at limit 10, counting pages that carry an ADF body and their subtypes (live docs);
  - asUser visible spaces;
  - the asApp v1 permission check for the viewer;
  - asUser and asApp "get issue" from the Jira panel.
  
  Lint is clean.
### Spike S1 deployed (owner approved)
- `forge.cmd deploy -e development` from `spikes/s1/`: lint clean, deployed as development version 2.0.0.
- Installed into Confluence (required) and then Jira on one-atlas-zlrr.atlassian.net, development environment. `forge install list` shows **one installation ID** (927b0a82-…) with Confluence (required) and Jira listed as connections. First evidence for U1: Jira is a connection on the same installation.
- The CLI warns "installing a development app to a production site". This is standard for any cloud site; the owner approved development on this site.
- Next: the owner signs in to the browser pane (id.atlassian.com) or opens the test pages themselves, and edits one page so the trigger fires.

### Spike S1 results (owner signed in to the browser pane)
- Opened the Confluence test page and the Jira issue panel on MC-53 in the browser pane, and chose "Only necessary" on the cookie banners.
- Passed:
  - **G1:** storage is shared between products.
  - **G2:** Jira→Confluence calls work as the app and as the user.
  - **G3:** Confluence→Jira calls work.
  - **G5:** the action reaches both products.
  - `rovo.open` works from the Jira panel.
  - The v2 list returns ADF bodies at limit 10, including live docs.
- **Surprise:** an action's `context` has no `accountId`. The caller is in `context.principal.accountId`, and the first probe skipped its as-user calls because of this. Fixed the probe, redeployed as 2.1.0 (same scopes, no reinstall) and re-ran it through the agent: as-user calls 200 in both products. The payload's accountId matches the principal.
- The issue key arrives as the string "MC-53".
- Results are in `docs/03-spikes.md`.
- Still to run: page events and decision ADF (needs a page edit), the permission-check variants, and user B with restricted content (needs the second account and the Finance space).

- The owner asked me to make the test page instead ("cant u do it?"). They have no personal space, so I created "Decision Ledger test page (safe to delete)" (id 4718593) in the Mobile Development space via the REST API in the browser pane: one decision, mentions MC-53.
  - The page event arrived in about 1 s, with the version number, and the body showed 1 decision with `state: DECIDED`. Caveat: I wrote the ADF myself, so editor output is still unproven.
  - The permission checks (Authorize API `canRead`, asUser `pages?id=`, asApp v1 permission check) all work for the admin, from both the Confluence page and the **Jira panel**.
  - The negative case with user B is still needed for go/no-go.

- The owner approved creating the test content. I made:
  - the private space FINDL "Finance (Decision Ledger test)", with a decision page (4849665);
  - a view-restricted decision page in MD (4784139), restricted to the owner only.
- Neither page produced an event for our app. Added direct reads and redeployed as 2.2.0. As the app, both pages return 404; as the owner, 200; the open page is 200 both ways.
  - So the app can't see view-restricted pages (H2 confirmed) or spaces it hasn't been given access to.
  - For the decision-9 demo, the Finance space must grant the app access but not user B.

- The owner approved granting the app access to FINDL. I added view permission for the app user `decision-ledger`. The app can now read the Finance page (200); the restricted page stays 404. The space holds only the owner and apps.

- **Correction to what I told the owner on 16 Dec:** I said "no new scopes or storage entities after 20 Dec". Too strict. Judges install only after the deadline, so a scope change before then affects only our own installs. v1.1's rule: manifest changes allowed until 22 Dec 12:00 IST, each followed by a full clean-site install test, frozen from the deadline. Entities stay additive-only because deployed entities can't be deleted.

## Sat 19 Dec 2026

- Nothing was built on 18 Dec (no session). About 1.5 days behind plan.
- The owner asked how to log in as the second user. Gave step-by-step invite instructions (`+test` email alias, accept in a private window). Updated the spike to 2.3.0 so the log records all three gate variants per test page, with a hash of the viewer id. Admin baseline: all true on all three pages.
- The owner asked how much longer the build will take. Answer: about 3.5 days are left; re-planned to wave 1 today, wave 2 on 20 Dec, production + judge round on 21 Dec, video + submit on 22 Dec.
- **Owner decision: declare Plan A and start building now**, without waiting for the user-B negative test (which only affects the gate implementation).
- Added design section **d3** (spike results overriding older text): the Authorize API `canRead` gate with asUser `pages?id=` fallback; actions read the caller from `context.principal.accountId`; no live-doc event triggers; restricted content is invisible to the app.
- Filled the real commands into `docs/builder-rules.md`, plus project rules. Saved the spike ADF as `app/test/fixtures/adf/spike-decision.json`.
- Spawned the WP0 builder (foundation: manifest with frozen entities, contracts, config, validators, fakes, handler and UI stubs).
- **WP0 verified by me:** `npm run check` → 8 test files, **133/133 tests pass**, typecheck clean; eval has no scenarios yet (exit 0). Manifest spot-checked: all modules, three action functions (Forge doesn't tell a shared handler which action called it), `rovo:mcp`, entities `decision` and `issueref` with e7 indexes.
  - `forge.cmd lint` could not run: the Forge login has expired in my session too (NOT_LOGGED_IN). The owner needs to run `forge login` again.
  - Builder deviations accepted: `app.rovo` is commented out because CLI 16.2.0 rejects it (needed for `rovo:mcp` from 5 Jan 2027; check on the first deploy); no `noEmit` in tsconfig (Forge's ts-loader needs output); thin UI entry files.
- Spawned **wave 1** in parallel, with no file overlap: WP1 extraction/refs/dates, WP2 matcher + Porter, WP3 platform adapters + gate, WP4 indexing pipeline, WP5 query service + issue resolver + crude panel.
- **WP1 verified by me** (extraction, refs, dates): WP1 tests + layering test → 5 files, **139/139 pass**. The real fixture gives 1 DECIDED decision with key MC-53; 300-decision page < 200 ms; fuzzed mutations never throw. Open: editor-made Jira macro and smart-link shapes still unverified (U6/U7); a key split across differently formatted text (e.g. bold "MC-" + "53") is not found. Failures elsewhere in the tree at that moment were in WP5's in-progress files.
- **WP4 verified by me** (indexing pipeline): `test/services/indexing` → 7 files, **98/98 pass**. Wired to WP1's extractor and WP3's platform. Untested live: the queue consumer's event shape, retry, concurrency 1, and a real scan finishing (W4-5).
  - Note: WP1's and WP2's wall-clock performance tests failed once under heavy parallel CPU load. I'll re-run the full suite once wave 1 is quiet; if they're flaky, they get a looser bound or move to the eval.
- **WP3 verified by me** (platform adapters + gate): platform + contracts tests → 10 files, **143/143 pass**. The Authorize API takes one page id per call, so the gate checks pages one by one (concurrency 10, cap 40). A 429 from the permission check reads as "no", which hides rather than leaks. The gate adds an identity guard via `__getRuntime().aaid`, an internal Forge API; it proceeds if that is undefined. Must be checked live in the action path.
- **WP5 verified by me** (query service, issue resolver, crude panel): `test/services/query` → 8 files, **62/62 pass**, including the two-viewer leak test. New additive KVS key `ls:<pageId>` stops repeat "updating" jobs for remote-linked pages with no decisions.
- I removed one obsolete WP0 stub test case ("empty result"), which WP5's real resolver replaced (W5-2). The two security cases in that block stay.
- **WP2 verified** (matcher + Porter): 214 tests. "Caching" queries hit through the stem `cach`. 2,000-entry corpus: classify + match + find in 8.2 ms. Design contradiction found: scenario 2 wants other decisions on Story A's *linked* page under Related, but rule f3 makes them Linked. **Resolution: keep f3**; the sample data (WP8) puts the Related example on a page the story doesn't link (it mentions the epic). The agent prompt must send issue questions to `decisions-for-issue`, not `find-decisions` (vague topics match noise).
- **Wave 1 complete. Full suite verified by me on a quiet machine:** `npm run check` exit 0: **41 files, 766/766 tests pass**, typecheck clean, eval has no scenarios yet. Earlier timing failures were load-related; they pass now.
- `forge.cmd lint` is still blocked: NOT_LOGGED_IN. Waiting on the owner's `forge login`, and the OK to deploy.
- Spawned **wave 2** in parallel (lighter model, contained work): WP6 issue panel UI, WP7 decision register, WP8 admin page + sample data (the Related example goes on a page Story A doesn't link, per the f3 decision), WP9 Rovo actions + prompt (caller from `context.principal`; issue questions routed to `decisions-for-issue`), WP10 offline eval (independent: never reads the matcher code).
- **WP6 verified by me** (issue panel UI): frontend + format + layering tests → 3 files, **38/38 pass**. Three tiers (Linked open, Related and Suggested behind Show/Hide), plain-language "why" lines, fixed notice wording, the empty state hidden when access is unverified, Retry, and an Ask button with a try/catch fallback. Rendering is not unit-testable (node env); it must be eyeballed on the dev site. The stub tests failing in the full suite belong to WP7 and WP9, which are replacing those stubs now.
- **WP9 verified by me** (Rovo actions + prompt): actions + contract tests → 4 files, **90/90 pass**. Viewer only from `context.principal.accountId`. URLs kept only for https on the site's own host (site host looked up once per instance, fail closed). Gate down → `error`, never a false "none". The prompt routes work-item questions to `decisions-for-issue` / `check-conflicts`. Paste-ready agent/action YAML is in `docs/manifest-rovo.yml` (descriptions only), to merge at integration. To check on dev: site-host detection and links in answers (W9-4).
- **WP7 verified by me** (Decision Register): register service, resolver and page tests → 4 files, **89/89 pass**, including the two-viewer leak test on every tab and filter, with no totals anywhere. The text filter is stemmed AND with prefixes; search by issue key isn't supported. The page tests use `react-test-renderer`, which is only present as a dependency of `@forge/react`. Accepted for now rather than adding a dependency on the deadline (W7-2). Live checks needed: Select/Textfield change shapes, `/browse/KEY` links from Confluence, asUser visible spaces (W7-3).
- **WP8 verified by me** (admin page + sample data): `test/services/sample*` → 4 files, **69/69 pass**. Typecheck clean. The sample content goes through the real extractor, indexer and matcher, and produces Linked, Related (via the epic) and Suggested, also in the no-epic fallback. Steps are resumable and idempotent, create-only, and pause after 12 s to stay clear of the resolver limit. The chosen space and project are checked against the admin's own lists. Admin-only access relies on `confluence:globalSettings` being admin-only (U12, unverified). Live checks needed (W8-2): parent/no-epic behaviour, decisions inside a table cell and a panel accepted by Confluence, absolute page URLs.
- Removed the obsolete stub-shape cases for the register, admin and action handlers from `test/handlers/stubs.test.ts` (W7-1, W8-1, W9-1). The input-validation and identity cases stay: 8/8 pass. The "e8 values" contract test passes now (5/5); it was probably WP10 trying tuning values mid-grid.
- **WP10 eval delivered:** 21 scenarios, 118 queries. Rule conformance 86/87; Suggested precision@3 11/12 and recall 11/13; find precision 25/30 and recall 25/26; **leaks 0 of 372 probes**. Numbers are indicative (one author, tuned on the same set); the 21 Dec holdout and owner cases are the real test.
- Applied `findThreshold` 0.12 → **0.20** per the grid (precision 0.83 → 0.93, recall unchanged) and updated the WP0 pin. Re-ran match/services/contracts: **30 files, 470/470 pass**.
- Cross-site remote-link gap (W10-1) sent back to the WP5 builder: trust a link only when its host equals the stored page URL host. **In progress when the usage limit hit.** On resume: check its report, run `npm run check`.
- **Usage limit reached (19 Dec).** Remaining: verify the W10-1 fix; full `npm run check`; owner `forge login`; lint; merge `docs/manifest-rovo.yml` into the manifest; deploy to development once the owner says yes (replaces the spike; entities permanent); walking skeleton and live checks (W4-5, W7-3, W8-2, W9-4, L3 user B).
- **W10-1 fixed and verified.** The WP5 builder made `query.ts` trust a remote link only when its host matches the page's stored URL host (or the host Confluence reports for an unindexed page). Foreign, relative and unparsable links are dropped before tiers, the gate and jobs; 5 new tests. The `knownGap` flag was removed from the eval scenario.
- **Full check verified by me after all of waves 1 and 2:** `npm run check` exit 0: **52 test files, 1041/1041 tests pass**; typecheck clean; **eval 124/124 pass** (leaks 0).
- Build is code-complete for the must-ship list, offline. Next: owner `forge login` → lint → merge `docs/manifest-rovo.yml` → deploy to development (owner OK) → live checks.

## 19 Dec (evening): first commit and first real deploy
- Owner said "yes commit, and logged in, deploy it". **Commit `2419c1e`** on main (190 files, not pushed).
- Merged `docs/manifest-rovo.yml` into `app/manifest.yml`. The manifest test caught three action descriptions over Forge's 255-character limit; shortened them while keeping the routing guidance. Manifest + action tests 90/90.
- `forge lint`: 0 errors. One warning ("app.rovo" will be required for rovo:mcp from 5 Jan 2027; CLI 16.2.0 still rejects the field, and it's after the deadline). One approval (major version, new scopes).
- **Deployed to development as 3.0.0** (approved the major version). **Upgraded the install** on one-atlas-zlrr (Confluence + Jira connection) → version 3, "Up-to-date"; new scopes write:page:confluence and write:jira-work. All 7 entity indexes ACTIVE.
- The upgrade does not fire the installed trigger, so the first scan needs "Rescan now" on the admin page. The browser pane's Atlassian session had expired, so the owner presses it.
- **Blind judge round 1 started** at the owner's request ("make sure there is a judge… code and strat"): fresh judge, told to skip the prior review, log, status, integration notes and eval report; output `docs/04-judge-round-1.md`.
- Not committed yet: the manifest merge (Rovo YAML + shortened descriptions).
- **Judge round 1 done** (`docs/04-judge-round-1.md`). Scores out of 10: concept 7, correctness 7, safety 6, reliability 6, scalability 7, tests and eval 8, code quality 8, submission readiness 5. 0 blockers, 5 major, 6 minor, 4 nits. It re-ran tests 1041/1041 and eval green (this rewrote `app/eval/report.md`).
- **My spot-check of its top 3, all confirmed in the code:**
  (1) `permissionGate.canRead` catches every error as "doubt", and `http.ts` wraps errors as UPSTREAM_ERROR. A user who hasn't granted the app access would get "hidden" and never see the "Allow access" prompt.
  (2) `toRemoteLink` checks only `application.type`, never the relationship, so Jira's automatic "mentioned in" links count as Linked and the Related tier collapses. Needs the real link JSON from the dev site.
  (3) `adminResolver` has no server-side admin check; it relies on the settings page being shown only to admins.
  Majors 4–5 (no sample-data hint in empty states, no README or testing steps) are product and docs gaps, already planned for WP12.
- Owner: "yes commit, rescan done", second account invited and accepted, but MC-53 says the account "doesn't have access to Jira" (it has no product access yet). **Commit `cf68c59`** (manifest merge, judge review, logs). No v3 log lines seen yet after the rescan (logs may lag); re-check later.
- **Fix round 1 started** (owner's yes): builder FIX-A = consent passthrough (NEEDS_AUTHENTICATION_ERR) + "mentioned in" remote links → not Linked; builder FIX-B = server-side admin check (asUser `/wiki/rest/api/user/current?expand=operations`, needs `administer`/`application`), sample-data hint in empty states, "Check for conflicts" button, sample re-run. No shared files between them.
- I added scope `read:confluence-user` to the manifest (scope verified with the Forge MCP). Lint: 0 errors (same app.rovo warning; major-version approval again on deploy).
- **Fix round 1 verified by me.** FIX-A: consent error (NEEDS_AUTHENTICATION_ERR) passes through platform → services → issue/register resolvers and actions; every other error still fails closed (gate diff reviewed). "mentioned in" links are now mentions (Related), not Linked; the new eval scenario n09 goes 23/23 and drops to 2/23 with the fix disabled (builder's check). FIX-B: server-side admin check on all 4 admin functions (FORBIDDEN otherwise, consent rethrown); empty states point to Create sample data; "Check for conflicts" button; sample data can be re-run. I added `read:confluence-user` to the manifest-test pin, accepted FIX-A's additive edit to `test/fakes/wp10/world.ts`, and set `relationship: 'Wiki Page'` on the app's own remote links (sample data) so they are never read as mentions.
- `npm run check`: **55 files, 1126/1126 tests pass; eval 147/147**; typecheck clean. Platform + sample re-run after the relationship edit: 205/205.
- **Deployed 4.0.0 to development and upgraded** (new scope read:confluence-user) → installation on version 4, Up-to-date.
- Still no log lines from versions 3 or 4 in `forge logs` (6 h window); the scan isn't proven yet. Asked the owner to reopen the admin page.
- Live checks waiting on the second account: consent prompt, the real "mentioned in" link JSON, and FORBIDDEN for a non-admin.
- **First live scan verified (v4):** the admin page opened for the owner, which is live proof the admin check passes for an admin; Jira shows Connected. The earlier rescan hadn't run (state "Not started"). After the owner clicked "Rescan now", the logs show `scan_started` (manual) → `scan_done` **564 pages, 6 decisions, capped:false, 42 s**. Indexed: the spike page 4718593 and the FINDL page 4849665 (app has space access); the view-restricted page 4784139 is not visible to the app, as expected. Page events also index live (`page_event_queued` → `index_job_done` ~200 ms).
- Owner found the admin page hard to reach (Confluence settings → left menu, bottom). To do: add a Get-started entry and link to it from empty states; remove the duplicate page heading.
- **Sample data created live** in space "M0003 - CodeCrafters (MC)" and Jira project MC: epic MC-62, stories MC-63/64/65, a parent page and 3 child pages. Logs: `page_indexed` mode=sample for 3 pages, 2 decisions each; `sample_done` issues=4, pages=4. The page event for one page arrived in parallel and was deduped (changed:false). So Confluence accepts app-made decisions inside a table cell and a panel (W8-2 partly closed), and the Epic type exists on this site.
- **Jira panel verified live by me in the browser pane** (owner signed in there). MC-63 (Story A): **Linked 2** (architecture page: "This work item links the page") and **Related 2** (meeting notes via parent MC-62). MC-64 (Story B): **Suggested 1**, with the "suggestion only" note. Both buttons (Ask Decision Keeper, Check for conflicts) render. All three groups work on real data. Panel defects seen: (a) the quote repeats the inline date ("… code. 2026-11-28"); (b) a Linked reason also lists the parent path ("; Via parent MC-62: page mentions MC-62"), which is noisy; (c) the admin page shows its heading twice and a stale "Rescan started" banner.
- **Small fixes, deployed 4.1.0 → 4.2.0 and verified live by me:** a trailing date is dropped from quotes (`stripTrailingDate`, 4 tests); "Why" shows only direct reasons when there are any; the admin page has one title and the "Rescan started" banner clears when the scan ends; empty states give the exact path to the admin page; a second `confluence:globalSettings` module with `useAsGetStarted: true` adds a "Get started" link under Manage apps. Added `EXTRACTOR_VERSION` (2) to page state so scans re-read pages indexed by an older extractor. I pressed Rescan in the browser pane: `scan_done` 568 pages, 12 decisions, and the 3 sample pages re-read (changed:true). MC-63 now shows the quote without the date and "Why: This work item links the page". `npm run check` 1131/1131 + eval 147/147 before the extractor change; services, contracts and core 810/810 after it.
- Tip for judges and the README: in Confluence settings, type "Decision" in the settings search to find the admin page. Direct dev URL: /wiki/admin/forge/apps/<appId>/<envId>/decision-ledger-settings.
- **Second account:** the first invite had gone to the owner's other organization, not to one-atlas-zlrr, so the account had no site access. With the owner's yes, I invited the +test address from the one-atlas-zlrr organization in the browser pane (no admin role; Jira User, Confluence User; group confluence-users-one-atlas-zlrr). Result: "1 user is successfully added to your org"; users 17 → 18.
- **L3 two-account privacy test PASSED (live, 19 Dec 17:59 UTC).** The +test account (Jira and Confluence user, not a member of FINDL) opened MC-53 and saw **Linked 1**: only the Redis decision from the MD test page. The admin sees Linked 2 (plus the FINDL budget decision). Log for the +test visit: `gate n=2 ok=1 verified=true` → `query_issue linked=1 notices=0`. The gate checked both pages as that user and dropped the Finance one; no count or title of the hidden decision appears. No `needs_authentication` event: this fresh user needed no consent prompt for the panel (or the owner accepted one without mentioning it; to confirm with the owner).
- UI polish found: the red "May be newer than this work it…" lozenge is cut off and looks alarming; make it neutral and short ("Newer than this item").
- Owner confirmed: **no 'Allow access' prompt** for the +test account; decisions appeared straight away. The panel needs no per-user consent on this setup (the consent-passthrough fix stays as a safety net).
- **Register verified live by me:** lists all decisions with state, page, space, date and work items; the search "cach" returns the 2 caching decisions (prefix matching and the UI Kit text field work on the real site, part of W7-3). **Bug found and fixed:** Confluence's meeting-notes template hint ("Type /decision to record a decision…", an ADF `placeholder` node) was indexed as a decision. Extraction now ignores `placeholder` nodes (2 tests); `EXTRACTOR_VERSION` → 3; after a rescan, 12 → 10 decisions. Also: the "newer" label is now a short neutral lozenge ("Maybe newer than this item").
- **Rovo agent: live bug found and fixed.** The first "Check for conflicts" failed: all three actions returned BAD_INPUT because the validator refused unknown payload fields, and Rovo adds `orgId` (seen in the logs). Action validators now ignore unknown fields (never used) and log their names only (`action_extra_keys`). Identity still comes only from `context.principal`; regression test added. Deployed 4.4.0. **Retest passed:** Decision Keeper answered "Yes, MC-63 has a possible conflict", quoting "Use Postgres row-level security for tenant isolation; no tenant filters in application code" against "Add tenant_id filter to the reports query" (`action_done check-conflicts status ok n=4 ms=1876`). The demo's hero moment works on the real site.
- `npm run check`: 1135/1135 tests, eval 147/147.

## 20 Dec
- Checked yesterday's loose ends. **Real remote-link JSON** (MC-53/62/63/65): Jira did *not* add "mentioned in" links for pages that name a key in plain text. The only link is the app's own deliberate one on MC-63 (relationship "Wiki Page", no `application` field; `/wiki/` URL path). So judge MAJOR-2 is unlikely in practice for plain-text mentions; the fix stays as a safety net for smart-link mentions. The isConfluence detection relies on the `/wiki/` path here, which works.
- **Daily reconcile** has not run yet (no `reconcile_*` log; the first deploy was ~10 h ago, at 02:50Z). To re-check after 24 h.
- Started the holdout author (independent agent, blind to scenarios and matcher code) and the README.
- **FIX-C (builder) verified by me:** Jira probe timeout no longer means "not connected"; module caches keyed per installation (`installCache.ts`); no redundant rescan on first reconcile; future inline dates are not used as the decision date (rule: later than *now*; the stricter page-version rule conflicted with eval e03, kept as is). Checks: 1165/1165, eval 147/147, lint 0 errors. Dev 4.5.0: the Jira panel loads with the new wiring.
- **Holdout (WP10b):** an independent agent wrote 8 scenarios / 115 queries (77 issue, 38 topic) without reading the matcher or the dev scenarios; frozen at 08:29 IST, SHA-256 `9a634342…6349` (I re-checked it; the runner asserts it). New runner `npm run holdout` (separate config). **Results, not tuned on:** 0 errors; 589 leak probes, **0 leaks**; Linked/Related 77/77 queries exact, 57/57 items; Suggested precision 81% (35/43), recall 58% (35/60); topic precision 96% (23/24), recall 72% (23/32). Recall is clearly lower than on the dev set (85%), as expected for a word-based matcher on unseen wording; README states it.
- **Production (owner: "Yes, deploy to prod"):** `forge deploy -e production` (2.0.0), installed on one-atlas-zlrr in Confluence and Jira (installation 6897bb0e-…). Install scans: 568 pages, 10 decisions.
- **Distribution form** needs Company/Department, a support contact and a privacy policy URL (required for "Sharing with anyone"), plus a personal-data declaration. **The app was storing a page author account id** (unused) and mentioned people's display names inside decision text. Storing account ids would require the 7-day personal-data reporting API. Removed both: author id no longer stored, mentions stored as "@someone" ("someone" added to stop words); EXTRACTOR_VERSION 4; tests updated. Checks 1165/1165 (one timing test flaky under load, passed on 2 reruns), eval 147/147, holdout unchanged. Deployed dev + prod; manual rescans on both rewrote the records (prod: 568/10). Wrote `PRIVACY.md` (what is read, kept, where; no egress; Forge deletion after uninstall, 28-day retention, per the Forge data-lifecycle docs). Waiting on the owner for the form's details.
- **Public repo:** the owner created https://github.com/chetan14806/decision-ledger. Before pushing I removed personal mentions from the log and status, and rewrote the author email of older commits to the GitHub noreply address. PRIVACY.md contact is the repo's Issues page. README now has the holdout numbers, the 1,165 test count and a privacy note.
- **Installation link ready (20 Dec):** Distribution set to Sharing with anyone (Independent developer; support = repo Issues; privacy = repo PRIVACY.md; personal data No). The install page opens and shows the app, vendor, privacy link and permissions. Link saved in docs/submission.md.
- **Judge round 2 (fresh, blind copy without reviews/log/status):** about 7.5/10, 0 blockers, 1 major, 7 minor, 7 nits. Review: docs/05-judge-round-2.md. Spot-check: MAJOR-1 (holdout hash breaks on CRLF checkout; RESULTS says 'verified' regardless) CONFIRMED (core.autocrlf=true, raw-byte hash). Confirmed minor: issueKey not normalised; topic search filters spaceKey after top 30; gate cap 40 pages silent; sample data creates Jira issues as the app behind a Confluence-admin check only; extractor bump needs a manual rescan (live installs already rescanned on 20 Dec, so no old personal data remains there). REJECTED: 'README cites project-log, not in repo': it is in the repo; I removed it only from the judge's copy.
- **Fix round 2 (owner: "Fix and deploy"):** holdout hash reads CRLF as LF and RESULTS says MISMATCH when it fails (+ .gitattributes eol=lf for holdout); issue keys trimmed and upper-cased; topic search with spaceKey scores only that space (CorpusEntry.spaceId); gate checks up to 100 pages in batches of 40, fail closed if any batch is unverified; scan records extractorVersion and reconcile starts an 'upgrade' scan when it is older; README leak wording and sample-data note. Checks: 1170/1170 tests, eval 147/147, holdout 2/2 (also with a CRLF copy). forge lint blocked: CLI session expired (NOT_LOGGED_IN), owner to run forge login.
- **Round 2 deployed (20 Dec):** Forge CLI 16 would not save the login on this machine (credentials file could not be locked), so the owner deployed from their own PowerShell with FORGE_EMAIL/FORGE_API_TOKEN set for that window only. Lint 0 errors (app.rovo warning). Dev 4.8.0 and prod 2.2.0 deployed; MC-63 panel checked live on both (Linked 2). Installation link unchanged, still Sharing with anyone, last deployed to production 06:40 UTC.
- **20 Dec, remaining checks:** dev daily reconcile confirmed (reconcile_done 05:19 UTC, scan false, queued 0; no reconcile_step_failed in a week); production has no 'failed' logs; its first daily run is due about 24 h after install. Wrote docs/video-script.md (4:15, 10 scenes; Story B is MC-64, its Suggested row sits behind 'Show 1') and docs/final-check.md (all hard requirements met except owner items: video, Devpost form, eligibility; optional clean-site install; app.rovo check on 21 Dec).
- **app.rovo check (20 Dec):** latest @forge/cli on npm is 16.2.0 with @forge/manifest 13.11.0, the same as installed. Its AppSchema has no `rovo` property and additionalProperties false, so adding app.rovo would fail lint and deploy today. Nothing to change now. Deploys after 5 Jan 2027 need it, but the submission is frozen after 23 Dec anyway; the running app is not affected. Re-check if Atlassian ships a newer CLI before 22 Dec 12:00 IST (manifest freeze).
- **Billing (21 Dec):** owner decided to skip adding a payment method for now, after being told the risk (Forge pricing FAQ and the 1 Jan 2027 deactivation banner report: the app could be switched off during judging). Revisit if a billing banner appears.
- **Log check (21 Dec):** production reconcile_done 20 Dec 09:10:37 UTC (scan:true) with scan_started trigger 'upgrade', scan_done 568 pages / 10 decisions / capped false. Development the same on 21 Dec 05:19 UTC (reconcile_ok 2454 ms, scan_done 568/10). Search 'fail' over the last week: no logs in either environment. The round 2 upgrade-scan fix works live.
- **Clean-site install test (21 Dec):** owner created decision-ledger-judge.atlassian.net (Cloud Developer Bundle). Installed from the installation link into Confluence + Jira: both 'Installation successful'. Admin page: first index Done (6 pages), Jira Connected. Finding: a new Jira site has 0 projects, so the Create sample data project picker was empty with no explanation (a judge would be stuck at step 3). Also README step 2 was stale: the settings search needs Apps expanded, and Manage apps moved to Administration. Fix: `sampleTargetHints` in admin/format.ts plus a warning with a Check again button in SamplePanel (4 tests); README steps 2-3 and submission step 2 updated. Not yet deployed. Walkthrough paused at sample data.
- **Independent test round (21 Dec, fresh tester, blind):** 255 black-box tests in app/test/independent (end to end on fakes, hostile input, failure modes, contracts). 0 blocker, 0 major, 3 minor, all confirmed by me: (1) pipeline speed test exceeded vitest's 5 s limit under full-suite load (failed 2 of 4 full runs) -> describe timeout 30 s, assertion unchanged; (2) WP0 Jira fake createRemoteLink has no pageId and createIssue a fixed date -> left (test-only); (3) stale findThreshold comment -> fixed. Mutation check 23/23 caught. 8 design-text gaps noted (design lags later decisions), no code change. Nothing outside the tester's folders changed (snapshot compared). Checks: 1429/1429 twice, eval 147/147. Report docs/test/2026-12-21-full-1.md.
- **Clean-site fix deployed (21 Dec):** owner deployed dev 4.9.0 (07:23 UTC) and production 2.3.0 (09:02 UTC). Verified on decision-ledger-judge.atlassian.net (production install): the admin page shows 'Something to create first: No Jira project found…' with Check again; clicking it reloads with no console errors. Production logs, last 24 h: no 'fail' or 'error'. The Developer Console shows 3 installations.

## 22 Dec
- **app.rovo final check (10:35 IST, before the 12:00 IST manifest freeze):** latest @forge/cli on npm is still 16.2.0, @forge/manifest 13.11.0. `app.rovo` still cannot be added; the manifest stays as deployed (prod 2.3.0). No further deploy planned before submission.
- **Final re-check (22 Dec, owner's request, after switching the coding agent to a newer model):** re-read the permission gate, query, register, actions, indexing and sample code; re-ran all checks; walked the production app on one-atlas-zlrr.
  - **Bug 1 (fixed in code):** Jira project keys were cached for 24 hours, even an empty list. If the register or the daily reconcile ran before the site had a Jira project (as on decision-ledger-judge), the register would show no work items and list every decision under "Without linked work" for up to a day. Now: 10 minutes, an empty list is never trusted, and the sample-data project picker refreshes the cache. 'Not connected' is re-checked after 1 minute instead of 10.
  - **Bug 2 (fixed in code):** creating sample data in a space that already has the sample pages (reinstall, or a second project) fails because Confluence titles are unique per space, and the admin saw only "confluence.createPage failed (400)". Now a message says what to do. The panel text no longer offers a second set in the same space.
  - 5 regression tests, each failing before the fix. Checks: 1434/1434, eval 147/147, typecheck clean. Not deployed yet.
  - **Live on production 2.3.0:** MC-63 Linked 2; Check for conflicts answered "possible conflict" with the right quote; MC-64 Suggested 1; register lists 10 decisions with work items; last daily check 22 Dec 09:10 UTC.
- **New-site fixes deployed (22 Dec):** owner deployed dev 4.10.0 (11:29 UTC) and production 2.4.0 (11:31 UTC); both show Success in the Developer Console. Checked live on production at 13:54-13:56 UTC: the admin page shows the new sample-data text; the register lists 10 decisions with work items; MC-63 shows Linked 2 (query_issue linked 2, related 2); the decision-ledger-judge admin page loads with the 'No Jira project found' hint. Production logs since the deploy: Info lines only. Not reproduced live: the two fixed cases (a project created after an empty cache, and a sample-page title clash); they are covered by regression tests.
- **Demo video (22 Dec):** the owner recorded and uploaded https://youtu.be/RbTzp5aJOsc. Before upload I checked the recording scene by scene and made a copy with other open windows removed from three short moments and the quiet voice raised to a normal level. Checked signed out: public, plays, 4:51.
- **Clean-site walkthrough finished (22 Dec, production 2.4.0, decision-ledger-judge):** the owner created a Jira project there after the app was already installed. The admin page found it at once, sample data was created (4 work items, 4 pages), SCRUM-2 showed Linked 2 and Related 2, SCRUM-3 showed Suggested 1, and the register listed 6 decisions with their work items (1 without linked work). This confirms the project-list fix live. Rovo is off on that site, so the app hid its two Rovo buttons as designed; the agent itself was checked only on one-atlas-zlrr. Added notes about this and the closed Apps section to the user guide and README.
