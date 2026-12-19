# Spikes: results and decisions

Throwaway app: `spikes/s1/` (same App ID, development environment, no entities). Site: one-atlas-zlrr.atlassian.net. Times IST.

## 17 Dec: S1 multi-app (Confluence required, Jira optional)

Deployed as development 2.0.0, then 2.1.0. Installed into Confluence, then Jira. `forge install list` shows **one installation** (927b0a82-…) with Confluence (required) and Jira as connections.

Verified by me from the probe output (browser pane) and `forge logs`:

| Gate | Check | Result |
|---|---|---|
| G1 / U24 | Storage shared across products | **PASS.** The Confluence global page read the key written by the Jira issue panel, and the reverse |
| G2 / U2 | Jira module → Confluence | **PASS.** From `jira:issueContext`: asApp `GET /wiki/api/v2/pages` 200, asUser 200 |
| G3 | Confluence module → Jira | **PASS.** From `confluence:globalPage`: asApp and asUser `project/search` 200 |
| G5 | Action (invoked from Jira issue via Rovo) → both products | **PASS.** asApp and asUser to Confluence and Jira all 200 |
| U5 | Action carries the caller's accountId | **PASS, but not where the design assumed.** Function `context` has `principal`, `installContext`, `installation`, `workspaceId`; `context.accountId` is **absent**. Use `context.principal.accountId`. `payload.context.accountId` matches it but comes in the payload, so it's not trusted |
| — | Action gets the Jira issue key | **PASS.** `payload.context.jira.issueKey` = `"MC-53"` (string; the docs example shows a number). Also present: `payload.context.userAccess` = `{enabled:false, hasAccess:true}`, `agentId`, `cloudId`, `moduleKey` |
| U14 | `rovo.open` from the Jira issue panel | **PASS.** Opened the spike agent with the prompt and MC-53 as context. In a narrow window the chat opened behind the panel, so it looked like nothing happened |
| — | `rovo.isEnabled()` | `true` in both products (Rovo is on here, so this doesn't test the "always true" report) |
| U8 | v2 list with `body-format=atlas_doc_format`, limit 10 | **PASS.** 10 of 10 pages carried an ADF body; a next cursor was returned |
| U25 | Live docs returned by the v2 pages list | **PASS (list).** Subtypes seen: `none` and `live`. Live-doc *events* are not yet tested |
| — | asUser visible spaces `GET /wiki/api/v2/spaces` | 200 (asUser) |
| — | Jira "can view issue" | asUser and asApp `GET /rest/api/3/issue/MC-53?fields=summary`, both 200 |
| H6 | `jira:issueContext` collapsed by default | Confirmed: the panel shows collapsed on first view |

### Page event and permission checks (owner asked me to make the test page)
- Created "Decision Ledger test page (safe to delete)" (id 4718593) in the Mobile Development (MD) space through the REST API from the browser pane. It has one decision item and mentions MC-53.
- **Page events PASS:** `avi:confluence:created:page` reached the trigger within about 1 s of creation; `content.version` = 1; `subType` null. The trigger read the body asApp (200, 433 bytes) and counted 1 `decisionItem`.
- **ADF shape:** decisionItem `attrs.state` = `"DECIDED"`, `localId` kept. **Caveat:** I wrote this ADF myself, so it doesn't prove what the Confluence editor produces (U6/U7: editor-made decisions, Jira macros, smart links). That still needs one page made in the editor.
- **Permission checks, positive case (admin user A), from both the Confluence global page and the Jira issue panel:**
  - `authorize().onConfluenceContent(id).canRead()` returned `true`.
  - asUser `GET /wiki/api/v2/pages?id=` returned 200.
  - asApp `POST /wiki/rest/api/content/{id}/permission/check` returned 200 (the probe records status only, not the `hasPermission` value).

  So all three variants work from a Jira module.

### Restricted content (owner approved creating the test content)
- Created the private space **FINDL** "Finance (Decision Ledger test)" via `POST /wiki/rest/api/space/_private`, so only the owner has access. Created page 4849665 in it with one decision.
- Created page 4784139 in MD with one decision, then set read and update restrictions to the owner only (`PUT …/restriction` returned 200; read-back shows owner only).
- **No page events arrived for either page**, after more than a minute. The open MD page's event had arrived in about 1 s. Deployed 2.2.0 with direct reads:

| Page | asApp | asUser (owner) |
|---|---|---|
| open (4718593) | 200 | 200 |
| private space (4849665) | **404** | 200 |
| view-restricted (4784139) | **404** | 200 |

- **Findings:**
  - **H2 confirmed** from the API: the app can't read view-restricted pages, and it gets no events for them.
  - **New:** the app also can't read a *private space* (one created without app access), and gets no events there either.
  - Upside: Decision Ledger cannot index, and so cannot leak, anything the app itself can't see.
  - **U26 is partly wrong as stated:** "the app can read a space user B can't open" holds only if the space's permissions include the app. To demo the permission check (decision 9), the Finance space needs the app granted access (Space settings → Permissions → Apps) while user B has none.

- **Owner approved granting access.**
  - The app's user is `decision-ledger` (accountType `app`); I found it via `search/user`.
  - Added the space permission `read` on FINDL (`POST /wiki/rest/api/space/FINDL/permission`, 200). Confluence paired it with `export_content`.
  - FINDL now holds the owner and apps only: decision-ledger plus three apps Confluence added automatically (Microsoft Teams for Confluence Cloud, Chat Notifications, Atlassian Integrations). No other people.
  - Re-probe: asApp on the private-space page returns **200** (was 404). The view-restricted page is still 404 as the app, as expected.
  - The FINDL page was created before access, so it produced no event; the real app's backfill scan will pick it up.

- **Per-page gate probe (2.3.0), user A (admin) baseline**, viewer hash `6bfa7f91`, from the Confluence global page:
  - On the open, private-space and view-restricted pages, `authorize().canRead()` returned `true`, the asUser `pages?id=` list returned 1 result, and the asApp v1 `permission/check` returned `hasPermission: true`. All correct for an admin.
  - The asApp permission check also answers for the view-restricted page, even though the app itself gets 404 on that page.
  - The probe logs a hash of the viewer id, not the id, so the two users' runs can be told apart.
  - Expected for user B: open page true/1/true; private-space and view-restricted false/0/false.

Not yet run:
- The **negative case** (user B on a space they can't open; a view-restricted page; U26), the real go/no-go check for S2. Needs the second account and the test space.
- The permission check inside the action (the probe ran there before a page id existed).
- An editor-made decision page (U6/U7) and live-doc events (U25).

### Decisions so far
- **Plan A stays on track:** all three S1 gates pass. Go/no-go waits only on S2 (a working permission check in the Jira resolver and the action).
- **Design change (U5):** actions read the caller from `context.principal.accountId`; the issue key comes from `payload.context.jira.issueKey`, validated with a regex. To be routed to the architect for the contracts.
