# Design review: Decision Ledger (docs/01-design.md v1.0)

**Reviewer:** independent design critic. **Date:** 16 Dec 2026 (IST). **Inputs:** `docs/00-brief.md`, `docs/01-design.md`, the scaffold in `app/` (`manifest.yml`, `package.json`, `AGENTS.md`), and official Forge docs plus community threads (listed at the end).

Severity scale: **Critical** (= BLOCKER: the app may fail a gate or the plan can't ship), **High** (= MAJOR: a likely visible failure for judges or a big score loss), **Medium** (fix before production), **Low** (polish).

---

## Verdict

**Ship with fixes, after a hard scope cut and a Day-1 go/no-go on two platform questions.** The design reads the rules correctly. It is honest about what is unverified, and its core idea fits the theme and the rubric well. That core is deterministic extraction of Confluence Decision elements, linked to Jira work items with the reason shown, gated by permissions, plus a Rovo agent. Two things stand between it and a working submission. First, the plan is far too big for four build days with one learner and agents. It has 11 functions, 3 queues, 2 schedules, sharded digests, locks, read-through indexing, three permission-gate variants, space-creating sample data, an agent, MCP and a sealed holdout, and nothing works end to end until 20 Dec. Second, the hero path (the Jira panel) depends on cross-product calls and shared storage in a multi-app app. That support is in Preview. A Codegeist entrant hit an unresolved 401 on exactly this setup on 6 Dec, and the design does not list shared storage as an assumption at all. There are also real correctness problems that would show up on camera or in a judge's hands:
- view-restricted pages can't be read by the app at all, so demo scenario 4 shows nothing;
- the stemmer breaks the demo's "caching" query;
- `hasRefs` goes stale when Jira is connected after install, which is the normal judge order;
- the register leaks space names and counts.

Finally, there is an existential billing risk for the 3 Feb run. A payment-method banner says "needed before Jan 1, 2027", and enforcement hits every app in the Developer Space. Cut to the MVP below, run S1 and S2 first thing on 17 Dec with a pre-agreed Plan B, and fix the High items. With that, this can be a strong entry.

**Counts:** Critical 2 · High 7 · Medium 8 · Low 6 (total 23).

---

## Minimum viable version (what to build by 20 Dec)

| Keep (MVP) | Cut or simplify |
|---|---|
| Backfill on install + "Rescan now" + page created/updated events → **one** `index` queue and **one** consumer (a scan job and a page job are both just jobs) | Separate `scan` and `digest` queues; digest shards, `digest:dirty` and debounce. Build the suggestion corpus **in memory per invocation** from an entity query (cap 2,000 decisions; small sites are tens) and cache it by a single `index:version` counter |
| Hourly (or daily) reconcile that lists recent pages and pushes page jobs. No lock: queue `concurrency` limit 1 plus the version guard already make it idempotent | `sweep-weekly` (liveness-on-read already hides dead pages); `applock` entity (see M1); read-through indexing from UI resolvers (queue a job and show "updating" instead) |
| Entities `decision` and `issueref` with indexes `by-page`, `by-date`, `by-space`, and `by-issue` / `by-page` | `by-state` and `by-hasrefs` (filter in memory; sites are small). Remember: deployed entities and attributes can never be deleted, so declare the minimum |
| Firm rules (decision mentions issue, issue links page, via parent) + suggested top 3, each with "why matched" | Three-tier date provenance → two tiers (inline date, else page version or modified date, shown as "on or before") |
| Jira `issueContext` panel; Confluence register (list, space and text filters, "Without linked work"); admin page (status, rescan, sample data) | All seven stretch items. A `jira:globalPage` copy only if 21 Dec is idle |
| Rovo agent + 3 read-only actions; `rovo:mcp` listing the same actions (manifest-only, ~10 lines) | L6 MCP live test as a must-pass; external MCP client |
| **One** permission-gate implementation per surface, chosen by S2 | Shipping three gate variants "behind one interface" |
| Unit tests on core, ~20 offline eval scenarios, live tests L1 and L3 | Wilson CIs and a blind holdout are nice to have (cheap for agents, but never on the critical path) |
| Sample data: issues first, then pages that embed the real keys; synchronous indexing of the sample pages | Space creation with v1 fallback. Prefer "create pages in a space the admin picks" (decision 8) |

**Revised calendar (IST):**
- **17 Dec:** AM: fix `AGENTS.md`, owner decides billing, throwaway spike deploy (no entities) for S1, S2 and S4. **17:00 go/no-go** on architecture. PM: slim WP0 (contracts, fakes, manifest with entities frozen).
- **18 Dec:** WP1, WP2, WP3, and a **walking skeleton deployed by evening**: backfill → entity → panel listing firm matches through the real gate.
- **19 Dec:** indexing and query completion, UIs on real data, agent, sample data.
- **20 Dec:** integration, production deploy, **L1 clean-site install the same evening**, L3.
- **21 Dec:** eval, judge round, fixes, re-run L1 on the final build, overnight unattended run with log check.
- **22 Dec:** video on the production install; submit by 20:00.

---

## Findings

### Critical

**C1. The plan does not fit four build days, and integration happens too late.**
- *Section:* m (work packages), a (must ship), c, h.
- *What is wrong:* 12 WPs, 11 functions, 3 queues, 2 schedules, 3 entities with 5+2 indexes, sharded digest, locks, read-through, three gate variants, sample data that creates spaces, agent + MCP, eval + sealed holdout. Wave 0 asks WP0 to produce every contract, fake, stub and shared UI component, while the owner (a learner) runs eight spikes on the same day. The spikes depend on the WP0 deploy. The first real end-to-end path exists only in wave 3 (20 Dec), which is also production day. 21 Dec carries the eval, a judge round, fixes and the first clean-site install. Nothing absorbs a platform surprise, and C2 makes a surprise likely.
- *Failure scenario:* on 20 Dec integration shows the Jira resolver can't call Confluence (C2), or that list-with-body doesn't return bodies (U8). Production slips to 21 Dec, L1 runs late on the 21st, the judge round is skipped, and the video on 22 Dec shows a half-working panel. Design and Tech scores drop together.
- *Fix:* adopt the MVP table above. Add a **walking skeleton by 18 Dec evening**: the real deployed path, crude UI. Move L1 to 20 Dec evening and re-run it on 21 Dec. Keep two WPs per wave at most for things the owner must review.

**C2. Cross-product calls and shared storage in a multi-app app are existential, Preview, and partly unlisted.**
- *Section:* d (product shape), f7, f8, n (S1, U2).
- *What is wrong:*
  1. Multi-app compatibility is Preview: the `rovo:mcp` page says "Cross-app access requires configuring multiple-app compatibility, which is also in Preview" [D4].
  2. The design assumes one KVS / custom-entity store shared by the Confluence-side consumers and the Jira-side resolver. Nowhere is this marked UNVERIFIED. The official tutorial says "app data won't be shared between separate Atlassian apps, sites, or Forge environments" [D3]. That is probably generic text about separate installations, but the migration guide only hints at "cross-Atlassian app storage calls" with `@forge/api` 5.1.1 [D2].
  3. On 6 Dec 2026 a Codegeist entrant reported that a multi-app app (Jira required, Confluence optional) gets **401 "scope does not match"** on `asApp().requestConfluence` from a Jira module. asUser loops on the consent screen. There is no root cause or fix, and the reply only says "this should work" [C1].

  The hero panel makes exactly these calls: liveness, read-through, and the permission gate against Confluence from a Jira resolver.
- *Failure scenario:* on the judge's site the Jira panel's Confluence calls return 401. The gate fails closed (correctly), and **every issue shows an empty panel** with "Couldn't verify access". The hero feature, the demo and the Tech score are gone. Or: the panel reads an empty store because Jira-side storage is separate.
- *Fix:*
  1. Make S1 the first task on 17 Dec, on a throwaway manifest **without entities**: Confluence required, Jira optional, current scaffold code. Check that:
     - a Confluence trigger writes a KVS key and the Jira resolver reads it;
     - the Jira resolver can call Confluence as app and as user (v2 `GET /pages?id=`);
     - a Confluence resolver can call Jira;
     - an action invoked from Jira context can call both.
  2. Add "shared storage across products" as U24.
  3. Pre-agree **Plan B** before running it (decision 3). For example: register, an "issue lookup" page and the agent live in Confluence; the Jira panel is dropped or shows only a link. Or Jira required, with S1 re-run.
  4. Decide by 17 Dec 17:00 IST, before WP0 freezes the manifest.

### High

**H1. Billing enforcement can switch the app off during judging, regardless of the design's cost arithmetic.**
- *Section:* c (cost), o (O1), n (R3, S7).
- *What is wrong:* the design treats the risk as "a few cents of overage". Three sources say otherwise:
  - The Developer Space billing doc says that if usage exceeds the free threshold without a valid payment method, there is a 14-day pre-dunning period, then "App enforcement actions will apply to **all apps in the Developer Space** … customers can't access your apps" [D7].
  - Usage is "measured across all environments", including development [D6], so spike and eval traffic counts.
  - A 2 Dec 2026 community thread, from another Codegeist entrant, reports a billing banner "payment method needed before **Jan 1, 2027**" at a USD 0.00 bill, with no staff answer [C3]. Judging starts 5 Jan.

  S7 can't settle this on day 1 because usage metrics lag. Also, read billing is "based on actual size" (empty reads count 1 KB) [D6]. The "10 KB units" in S7 are the *rate-limit* unit, not the billing unit [D5].
- *Failure scenario:* on 1 Jan, or after a dev-heavy December, the space enters enforcement. On 5 Jan judges see "App is currently unavailable", and every rule-3 criterion fails.
- *Fix:* the owner adds a payment method and billing details to the Developer Space now, and sets a usage alert (decision 1). Drop S7 as a decision driver. Keep the cheap read hygiene. Fix the cost table to use the scaffold's 256 MB (halves GB-s).

**H2. The app can't read view-restricted pages, so demo scenario 4 shows nothing and the coverage limit is undocumented.**
- *Section:* b4, f8, k (L3), l (demo 3:45).
- *What is wrong:* an Atlassian staff reply (July 2025) says that with `asApp()`, app users only receive pages they can view. Page restrictions override space permissions; this is "intended behavior" with "no existing workaround" except adding the app user to the restriction or space [C4]. Restricted content also emits no events to the app [C5]. Scenario 4 puts the decision "on a page restricted to the admin", so the app never indexes it. The admin won't see it either, and the "permissions" shot proves nothing. Worse, the presenter may conclude indexing is broken.
- *Failure scenario:* during recording, user A (admin) opens DLS-4 and the restricted decision is missing. The owner burns hours debugging a non-bug on 22 Dec.
- *Fix:*
  - Rewrite scenario 4 and L3 around **space permissions**: a space the app can read but user B can't. That is what the gate actually protects.
  - State in the register empty state, the README and the testing steps: "Decisions on pages with view restrictions are not indexed unless the app is given access."
  - Add both cases to S2.

**H3. Permission leaks outside the gate.**
- *Section:* e4 (`RegisterPage.spaces`), j (register header), e5 (`getStatus`), i ("no counts of hidden items anywhere").
- *What is wrong:*
  - `RegisterPage.spaces` is a list of indexed spaces, built from the asApp index, and returned to every viewer. That leaks names of spaces the viewer can't see, for example "HR – Reorg 2027".
  - The register header "Indexed N decisions from M pages" and `getStatus` (`IndexStatus`, including `lastError`) go to every user. That is a count of hidden items, which contradicts section i.
- *Failure scenario:* in L3 or a judge's two-user test, user B opens the space filter and sees a restricted space name. A judge who checks permissions (M8 is pitched as a feature) finds a leak in 10 seconds.
- *Fix:*
  - Build the space list from **asUser** `GET /wiki/api/v2/spaces` (returns only visible spaces), or from gated rows only.
  - Show index counts only on the admin page (Confluence admins) and show viewers "N decisions you can see".
  - Strip `lastError` from non-admin responses.
  - Add these three to the eval `mustNotContain` checks and to L3.

**H4. `hasRefs` is computed at index time against `jira:projectKeys`, which is empty at install.**
- *Section:* e1 (`DecisionRecord.hasRefs`), e7 (`by-hasrefs`), f2 ("validation happens on use"), f7, l (judge steps 1–3).
- *What is wrong:* the judge order is: install into Confluence → backfill starts at once → *then* connect Jira. During the backfill `jira:projectKeys` is empty or unknown, so every decision is written `hasRefs: 0`. The "Without linked work" tab, a headline Impact feature, then lists **everything** until each page is edited or rescanned. It also goes stale whenever projects are added.
- *Failure scenario:* a judge creates sample data. The gaps tab shows the sample decisions that *do* link to issues as "without linked work". The feature looks broken.
- *Fix:* store `hasRefs = 1` for any syntactically valid key (unvalidated) and filter against project keys **at read time**, as f2 itself says. Or recompute `hasRefs` when the project-key cache changes (connect event or daily refresh). Since `by-hasrefs` is cut in the MVP, filtering in memory solves both.

**H5. The matcher's stemmer breaks the demo query, and demo scenario 2 is inconsistent.**
- *Section:* f3 (tokeniser), b2, l (demo 2:45–3:45), f9 (conversation starters).
- *What is wrong:* the suffix rule strips `ing` from "caching", leaving "cach", but leaves "cache" untouched. So "What did we decide about **caching**?" (demo script) shares no term with "**Cache** external rates…". `find-decisions` returns `none` and the agent says "I found no recorded decisions" on camera. Similar misses: "decided/decision" (stop words), "authenticating/authentication", "filtering/filter" (ok), "policies/policy" (stem "polici"). Scenario 2 also claims shared terms "cache, rates, exchange", but the decision text has no "exchange".
- *Failure scenario:* the video's Rovo segment returns nothing, or Rovo improvises without calling the action, and the answer is ungrounded.
- *Fix:*
  - Use a standard Porter or Snowball English stemmer: a small MIT package or ~150 lines ported, with tests.
  - Add **every demo query and conversation starter as a unit test** against the sample corpus.
  - Correct scenario 2's data so the stated shared terms are real.

**H6. The judge install-and-test path has several silent failure points.**
- *Section:* l (judge steps), M7, f8 sample data, S1.
- *What is wrong:*
  1. For apps shared for both Jira and Confluence, the installer "chooses a site and an Atlassian app", and you "must tell users to install on both apps" [D8]. The required app must be installed first [D3]. Step 2 ("Connect Jira") is the one most likely to be skipped. Without it there is no panel, and the agent has no issue context.
  2. `jira:issueContext` is **collapsed**, and "the app's content loads only when the panel is first expanded" [D9]. The design's reason for choosing it ("sits in the right column for everyone") overstates discoverability.
  3. Sample pages are created asUser, so their events take up to 3 minutes [R23]. The judge clicks through to the issue and sees nothing.
  4. Sample content uses fixed keys "DLS-1 / DLS-4", but the judge's project key is, say, KAN. Issues must be created **first** and their real keys embedded in the page ADF. The design never states this order, or how idempotent resume handles it.
  5. Business, JSM or custom projects may have no hierarchy-level-1 type or may have required fields. `createIssue` with `parent` then fails.
  6. Step 5 says "open `<KEY>-4`", but numbering depends on existing issues.
- *Failure scenario:* a judge installs into Confluence only, clicks "Create sample data", opens the issue, and sees no Decisions panel (Jira not connected). Or they see an empty panel (indexing not done). They score "does not function as described".
- *Fix:*
  - Testing steps: "Open the link twice: first install into Confluence, then into Jira" (wording confirmed by S1), with screenshots. The admin page shows a red "Jira not connected" banner with those steps.
  - After creating sample pages, call `indexPage` **synchronously**, then show direct links to the exact sample issues on the admin page.
  - Create issues first, then pages; template the keys.
  - If there is no epic type, skip `parent` and put the story key in the decision text (firm rule 4 still demos).
  - On create errors, show the Jira error field names.
  - Testing steps say "expand **Decisions** in the right column".

**H7. Spike day is overloaded, and spikes can permanently lock in entity schema.**
- *Section:* m (wave 0), n (spikes).
- *What is wrong:*
  - Eight spikes, two users, a Rovo Studio custom agent and usage metrics, all on 17 Dec, by a learner, *after* WP0 deploys.
  - Custom-entity entities and attributes can't be deleted once deployed, and indexes already deployed to staging or production can't be deleted [D10]. S2 "also run an entity query" would deploy entities early.
  - Changing the required product needs zero installations in non-required apps [D2]. If S1 flips the decision, the dev installs must be removed first.
- *Failure scenario:* S2 deploys a draft `decision` entity with an attribute later renamed. The app carries dead attributes forever, or WP0 has to design around them. Spikes finish at night, and WP1–WP3 start on guesses.
- *Fix:*
  - 17 Dec AM: S1, S2 and S4 only, on the existing scaffold with a throwaway manifest that declares **no entities**.
  - S3, S5 and S6 move to 18 Dec, run by the orchestrator.
  - S7 is replaced by decision 1.
  - Entities are deployed only from WP0's frozen contract.

### Medium

**M1. Locks with `FAIL_IF_EXISTS` + TTL can block work for up to two days.**
- *Section:* h (locks), e7 (`applock`).
- *What is wrong:* entity TTL docs: "Expired data may remain readable for up to 48 hours" [D11]. A holder killed by a function timeout never runs `finally`. Its lock row can then make `FAIL_IF_EXISTS` reject new acquirers well past the TTL.
- *Failure scenario:* a judge clicks "Rescan now" during a scan that times out. "Rescan" then reports "locked" for up to 48 h.
- *Fix:* drop `applock`.
  - Use queue `concurrency` limit 1 (already designed) for serialization.
  - Use a plain KVS `scan:state.heartbeatAt` with "stale after 15 min" logic for the rescan button.
  - Sample data: idempotent steps, plus a `sample:state.updatedAt` staleness check.

**M2. Builder instructions contradict the design, and the runtime and memory differ.**
- *Section:* d (UI Kit, TypeScript, `nodejs24.x`), m (WP0).
- *What is wrong:*
  - `app/AGENTS.md` (scaffold-generated; coding agents read it automatically) says "write apps using vanilla, idiomatic JavaScript", "prefer using .asUser()", and to share puns.
  - The design mandates TypeScript and asApp + gate.
  - The scaffold manifest has `nodejs26.x`, `arm64`, `memoryMB: 256`. The design says `nodejs24.x`, and the cost table assumes 0.5 GB.
- *Failure scenario:* builder agents produce mixed JS and TS. Or a "helpful" agent switches the gate to asUser and breaks async paths.
- *Fix:*
  - Before WP0, replace `AGENTS.md` with the project's builder rules (TypeScript, layering, asApp + gate, no puns), keeping its correct UI Kit component list.
  - Keep `nodejs26.x` (supported and recommended, and local Node 24 runs vitest fine) and 256 MB (decision 6). Recompute cost.

**M3. The eval will produce flattering numbers.**
- *Section:* a (success criteria), k.
- *What is wrong:*
  - "Firm precision 1.00" is tautological: ground truth for firm links is the firm rule table itself. It measures conformance, not relevance.
  - All scenarios, holdout included, are written by agents. The holdout author sees f3's rules.
  - The leak metric runs on fakes, so it can't catch the real gate's behaviour or H3-style leaks outside the gate.
  - Suggested precision@3 ≥ 0.6 on synthetic scenarios says little about a judge's real tickets, which have long descriptions (see M7).
- *Failure scenario:* the submission claims "precision 1.00" and a judge's first issue shows six "firm" decisions from a sprint-notes page (M7). Credibility (Tech, Presentation) suffers.
- *Fix:*
  - Report firm metrics as "rule conformance".
  - Add ~20 **owner-written** realistic decisions and issues, phrased as people write them, and have the owner rate the relevance of the top 3 in the 21 Dec judge round.
  - Make L3 the leak evidence, extended to the register filters, header, agent and MCP.
  - Keep the holdout only if it costs no owner time.

**M4. Work-package file ownership has gaps that will cause cross-wave edits.**
- *Section:* m.
- *What is wrong:*
  - `src/config.ts` is WP0-owned, but WP10 "freezes the threshold in `src/config.ts`".
  - `src/frontend/shared/*` is WP0-owned, but WP6 and WP7 both need to evolve `DecisionCard` and `Notices` in the same wave.
  - `test/fakes/*` is WP0-owned, but WP3's contract tests and WP4/5 will need fake behaviour (liveness, 429s, eventual consistency).
  - Action descriptions and input descriptions live in `manifest.yml` (WP0/WP11). They are the main lever on Rovo tool selection, and WP9 can't iterate on them.
- *Fix:*
  - Threshold in `src/config/tuning.ts`, owned by WP10.
  - Shared UI owned by WP6, read-only for WP7.
  - Each WP may *add* fakes in its own file under `test/fakes/<wp>/`.
  - WP9 delivers a manifest fragment (`docs/manifest-rovo.yml`) that WP11 pastes in verbatim.

**M5. `rovo.isEnabled()` is unreliable.**
- *Section:* M3, f10, b5, L4.
- *What is wrong:* a community report says it returns true when Rovo isn't activated, and true in Jira when Rovo is enabled only for Confluence [C6]. The "Ask Decision Keeper" button will show on Rovo-less judge sites.
- *Failure scenario:* a judge without Rovo clicks "Ask Decision Keeper" and nothing happens, or an error appears.
- *Fix:* wrap `rovo.open` in try/catch with a friendly SectionMessage ("Rovo isn't available on this site; everything else works"). Don't promise in the description that the button hides itself.

**M6. Live docs and blog posts are not indexed, and judge step 7 may create a live doc.**
- *Section:* a (non-goals), l (step 7).
- *What is wrong:* "Pages only, subtype ≠ live". A judge following step 7 ("on any page type `/decision`") may create a live doc from the Create menu. The decision never appears, and they conclude freshness is broken. Event docs list live-doc events under the same scope [D12].
- *Fix:* check in S4 whether v2 `GET /pages` returns live docs (subtype) and whether live-doc events arrive. If so, include them at ~zero cost. If not, step 7 says "create a **Page** (not a live doc)".

**M7. "Firm" over-claims on real sites (page-scope and parent fan-out).**
- *Section:* f3 (firm rules), M3 UI copy ("Decisions that apply here").
- *What is wrong:* `PAGE_MENTIONS_ISSUE` makes *every* decision on a page firm for *every* issue key on that page. Sprint notes and meeting notes routinely list 10–30 keys. `VIA_PARENT` then propagates an epic page's decisions to every child story. The panel can show up to 20 "firm" decisions that don't apply. Separately, suggested scoring uses the full issue description (≤ 1,500 chars at weight 0.6). Long descriptions dilute cosine below 0.20 and short ones over-match.
- *Failure scenario:* a judge opens a story under an epic whose kickoff page holds 12 decisions. All 12 show as "firm, applies here", and the panel looks like noise.
- *Fix:*
  - Label tiers honestly: "Linked" (decision mentions the issue, or the issue links the page) and "On a related page" (page mentions it, or via the epic), collapsed and capped at 5.
  - Cap description terms to the top 20 by idf.
  - Add a "meeting notes with 20 keys" adversarial eval case.

**M8. The post-deadline freeze is not planned for, and the "no scope changes after 20 Dec" reason is wrong.**
- *Section:* d (scopes rule), j (environments).
- *What is wrong:*
  - Rules: after the deadline "you may not make any changes or alterations to your Submission". Treat the production app as **frozen from 23 Dec 01:30 IST**, so no hotfixes during judging. The design never says this, so unattended robustness must be proven *before* 22 Dec.
  - Judges install after the deadline. So a scope change before 22 Dec forces no judge upgrade (only our own test installs). The self-imposed 20 Dec scope freeze could block a legitimate 21 Dec fix for no gain.
- *Fix:*
  - Write the freeze into the runbook.
  - On 21 Dec, leave the production install running overnight and check that scheduled triggers, consumers and logs show no errors.
  - Relax the rule to "manifest changes allowed until 22 Dec 12:00 IST, followed by a full L1 re-run".

### Low

**L1. The `jira:issueContext` rationale needs correcting.** The context panel isn't "shown for everyone". The label is, but content loads on first expand [D9]. Fine as a choice; measure L5 from expand, and the stretch badge (`status`) would help discoverability.

**L2. Prompt-injection exfiltration through links.** An injected decision could ask the agent to render a link or image to an external host carrying other quoted decisions. Add a prompt rule: "only output URLs exactly as returned by the actions". The action formatter keeps only `pageUrl`s whose host equals the site host.

**L3. Record the video on the production deployment.** Rule 3 says the app must "function as depicted in the video". Install the production build on the demo site before recording, so the video matches what judges install.

**L4. The "decided after this ticket was created" flag will be wrong in the sample data.** Issues are created first (H6), so every sample decision would be flagged "newer than this ticket", which inverts the hero story (the decision came first). Give sample decisions an inline `date` node 3 weeks in the past (source `inline-date`).

**L5. MCP is cheap to keep, but shouldn't consume time.** `rovo:mcp` is Preview [D4]. Staff acknowledge a consent bug for apps with **both Jira and Confluence scopes** (asUser tools), with no fix date [C2]. The design avoids asUser in actions, which helps. Keep the module and `app.rovo` (needed from 5 Jan 2027 [D4]). Drop L6 from must-pass and from the critical path; show it in the video only if it works on 20 Dec.

**L6. Innovation framing.** Rovo's built-in chat and search can already answer "what did we decide about X?" over Confluence. The pitch must lead with what Rovo can't do: decisions linked to the **specific work item** with a shown reason, gaps, and permission-safe deterministic evidence that the agent cites. The Confluence decision-log template already exists, as the brief notes.

---

## Real strengths

- **The rules are read correctly.** Rule 3 (install link, works on judge data), no external back end, zero secrets, Rovo instead of paid LLM, and one bonus target. The hard-rule mapping table is complete.
- **The core is deterministic and testable.** Pure `src/core` with injected clock, iterative ADF walk with caps, segment-bounded key regex, code-block exclusion, same-site URL check. That is real logic over real data, a credible answer to "not a single hardcoded demo path".
- **Honest by construction.** "Why matched" on every item, firm and suggested separated, decision dates marked approximate when inferred, conflicts only as "possible, please verify".
- **Fail-closed permission principle with platform-sourced identity.** Account id and issue key come from context, never from payloads or LLM inputs (matches the action docs [D1]). No hidden counts as a stated rule.
- **The UNVERIFIED list and spike table are exemplary.** Most platform risks are named with an experiment. The gaps here (shared storage, restricted pages) are omissions in an otherwise disciplined list.
- **Good platform-limit literacy.** Event delay, queue limits, KVS 240 KiB and 25-op transactions, non-deletable entities, 32-bit integers, non-empty strings, scope-addition = major version. Verified items check out (see below).

---

## Decisions for the owner

1. **Billing:** add a payment method and billing details to the Developer Space now (insurance against the "before Jan 1, 2027" banner and space-wide enforcement), or accept the risk that the app is unavailable during judging?
2. **Scope:** accept the MVP cut list? (One queue, no digest shards or sweep or read-through or applock, two fewer indexes, no stretch.) Or keep the full design and accept that the first end-to-end run happens on 20 Dec?
3. **Plan B if S1 fails** (Jira→Confluence calls or shared storage don't work by 17 Dec 17:00 IST):
   - (a) move the hero to Confluence (register + issue lookup + agent), Jira panel cut;
   - (b) switch to Jira required / Confluence optional and re-spike;
   - (c) spend 18 Dec debugging with the forum.
4. **Firm-link semantics:** keep page mentions and parent links as "firm" (more recall, noisy on real sites), or split into "Linked" and "On a related page" tiers?
5. **MCP:** keep the `rovo:mcp` module (cheap, Preview, known consent bug, second-string bonus) or drop it to shrink the surface?
6. **Runtime:** keep the scaffold's `nodejs26.x` / 256 MB (recommended) or switch to the design's `nodejs24.x`?
7. **Language:** TypeScript (design) or JavaScript (`AGENTS.md`)? Rewrite `AGENTS.md` to match whichever you choose, before WP0.
8. **Sample data location:** create a new space (needs v2 `POST /spaces`, RBAC caveat, more failure modes), or create pages in an existing space the admin picks?
9. **Restricted pages:** document "not indexed" (zero setup), or add an optional admin step to grant the app access to restricted spaces or pages (more coverage, more setup)?
10. **Evaluation:** keep the agent-written sealed holdout, or spend that effort on ~20 owner-written realistic cases plus a human relevance check?
11. **Live docs:** include live docs if S4 shows the v2 endpoint and events cover them, or state "Pages only" in the testing steps?
12. **Reconcile interval:** hourly (fresher, more background invocations on every install until Feb) or daily (cheaper; events + "Rescan now" cover freshness)?

---

## What I verified and what I could not

**Verified against official docs (16 Dec 2026):**
- [D1] `action` module: context includes the user's `accountId`; inputs are LLM-extracted and untrusted; `context.jira.issueKey` and `context.confluence.contentId` exist; verbs `GET` etc.; 5 MB response limit. https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-action/
- [D2] Multi-app migration: required app first; optional apps "not connected by default", connected via Atlassian Administration or a second `forge install`; required product can't change while installs exist; adding scopes is a major version; "cross-Atlassian app storage calls" need `@forge/api` ≥ 5.1.1. https://developer.atlassian.com/platform/forge/migrating-a-forge-app-to-support-multiple-atlassian-apps/
- [D3] Confluence + Jira tutorial: must install into the required app first; "app data won't be shared between separate Atlassian apps, sites, or Forge environments". https://developer.atlassian.com/platform/forge/build-an-app-compatible-with-confluence-and-jira/ ; one required app only, data pinned to the required app's location: https://developer.atlassian.com/platform/forge/app-compatibility/
- [D4] `rovo:mcp`: Preview; one module, ≤ 50 tools, name ≤ 30; `app.rovo` required from 5 Jan 2027; multi-app compatibility "also in Preview". https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/
- [D5] KVS/CE limits: key 500, value 240 KiB, 4,000 reads and writes per minute per installation in 10 KB units (rate limiting), 25-op transactions, 20 entities, 7 indexes, 50 attributes. https://developer.atlassian.com/platform/forge/limits-kvs-ce/
- [D6] Pricing: per app per month; functions 200,000 GB-s, KVS reads 0.1 GB ($0.055/GB), writes 0.1 GB ($1.09/GB); usage measured across all environments; reads billed by actual size, empty read = 1 KB. https://developer.atlassian.com/platform/forge/forge-platform-pricing/
- [D7] Developer Space billing: no payment method + over threshold → 14-day pre-dunning → enforcement on all apps in the space. https://developer.atlassian.com/platform/forge/developer-space/billing-for-developer-spaces/
- [D8] Distribution: sharing needs a production deploy; for Jira + Confluence the installer picks one app and must install on both; installers must be site admins. https://developer.atlassian.com/platform/forge/distribute-your-apps/
- [D9] `jira:issueContext`: collapsible, content loads on first expand; `render: native`; `dynamicProperties` / `status`. https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-issue-context/
- [D10] Custom entities: types, integer partitions allowed; entities and attributes not deletable after deploy; indexes deployed to staging or production not deletable. https://developer.atlassian.com/platform/forge/runtime-reference/custom-entities/
- [D11] Entities API: `keyPolicy: FAIL_IF_EXISTS`; TTL max 1 year; expired data may remain readable up to 48 h. https://developer.atlassian.com/platform/forge/storage-reference/entities-api/
- [D12] Confluence events: `read:confluence-content.summary` for page, live doc and blog events; trashed and deleted need `write:confluence-content`; payload has `content.version` and `atlassianId`. https://developer.atlassian.com/platform/forge/events-reference/confluence/
- Async events: `concurrency {key, limit}` scoped per installation; 50 events and 200 KB per push; delay ≤ 900 s; consumer timeout ≤ 900 s; `InvocationError` `retryAfter`. https://developer.atlassian.com/platform/forge/runtime-reference/async-events-api/
- Bridge `rovo.open({type:'forge', agentName, agentKey, prompt})`, `rovo.isEnabled()`, all Jira and Confluence modules. https://developer.atlassian.com/platform/forge/apis-reference/ui-api-bridge/rovo/
- Authorize API: `onConfluenceContent(ids).canRead()` exists and checks the *current user*. The page says nothing about scopes, actions, MCP or deprecation (U3 stays open). https://developer.atlassian.com/platform/forge/runtime-reference/authorize-api/

**Community evidence (not official; weighed accordingly):**
- [C1] Codegeist 2026 entrant: Jira-required / Confluence-optional app gets 401 "scope does not match" on asApp Confluence calls from a Jira module; asUser consent loops (6–7 Dec 2026, unresolved). https://community.developer.atlassian.com/t/codegeist-2026-jira-required-app-gets-401-scope-does-not-match-calling-confluence-as-the-app/104572
- [C2] `rovo:mcp` asUser consent bug for apps with both Jira and Confluence scopes; staff-acknowledged; workaround via agent first. https://community.developer.atlassian.com/t/forge-rovo-asuser-tools-always-return-mcp-unauthenticated-user-consent-required-consent-does-not-persist/104088
- [C3] "Payment method needed before Jan 1, 2027" banner at USD 0.00; no staff answer (2–5 Dec 2026). https://community.developer.atlassian.com/t/forge-app-hosting-shows-payment-method-needed-before-jan-1-2027-at-usd-0-00-will-my-apps-be-deactivated/104441
- [C4] Staff: asApp only receives pages the app user can view; page restrictions apply; intended behaviour (July 2025). https://community.developer.atlassian.com/t/allow-forge-app-access-to-restricted-pages/93662
- [C5] No events for restricted content: https://jira.atlassian.com/browse/ECO-961
- [C6] `rovo.isEnabled()` returns true when Rovo isn't activated: https://community.developer.atlassian.com/t/rovo-isenabled-returns-true-even-when-rovo-is-not-activated-on-the-tenant/99270

**Not verified (left to the design's spikes):**
- v2 `POST /spaces` on typical sites (RBAC note);
- list-with-body at `limit=25` and cursor lifetime;
- remote-link JSON shapes;
- Jira macro ADF params;
- whether `confluence:globalSettings` is admin-only;
- Authorize API behaviour from actions, MCP and Jira modules;
- whether connecting Jira fires `avi:forge:installed:app`;
- whether the v2 pages endpoint returns live docs;
- whether Forge deletes storage on uninstall.

**Scaffold facts checked locally (`app/`):**
- `manifest.yml` has `jira:globalPage` and `jira:issuePanel` (to be replaced), `nodejs26.x`, `arm64`, `memoryMB: 256`, `app.id` set, no `compatibility` block (fine while there are zero installations);
- `package.json` has only `@forge/bridge`, `@forge/react`, `@forge/resolver`, `react`;
- `AGENTS.md` mandates vanilla JavaScript (M2).
