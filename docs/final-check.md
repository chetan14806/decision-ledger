# Final check against the brief (20 Dec 2026)

Each hard requirement from `docs/00-brief.md`, with its status and the evidence for it. **MET** means it was checked on 20 Dec. **OWNER** means it is waiting on something only the owner can do.

## Hard requirements

| # | Requirement (short) | Status | Evidence |
|---|---|---|---|
| 1 | Built on Forge; integrates with an Atlassian product | MET | `app/manifest.yml`: jira:issueContext, confluence:globalPage, confluence:globalSettings, rovo:agent with 3 actions, rovo:mcp, triggers, a queue consumer, a scheduled trigger and Forge storage. |
| 2 | Stage One: fits the theme and uses the required APIs | MET | Shows the right knowledge (recorded decisions) at the moment work starts, using Jira, Confluence and Rovo APIs. |
| 3 | Installs from a link, runs consistently, works as shown | MET | Production is deployed and installed on one-atlas-zlrr. The MC-63 panel was checked live on 20 Dec (Linked 2). The link is "Sharing with anyone"; its install page opens and shows the app, the vendor, the privacy policy and the permissions. Works on any decision and work item, not only sample data (README step 8; holdout 77/77 Linked/Related exact on unseen data). Install from the link on a clean site passed on 21 Dec (install, first index, admin page; sample data was not run there because that site has no Jira project). |
| 4 | New app, Forge manifest, at least one module | MET | Created 16 Dec 2026 with `forge create`; not published before. |
| 5 | Authorized to use any third-party APIs or data | MET | No third-party APIs, no egress (the manifest has no `external` permissions). |
| 6 | Video under 5 min, public on YouTube, no unlicensed music or trademarks | MET | https://youtu.be/RbTzp5aJOsc: public, 4:51. |
| 7 | Installation link and complete testing instructions | MET | Link in `docs/submission.md`. README "Testing instructions for judges" (8 steps, no configuration). |
| 8 | Text description, technology explanation, category and bonus | MET (text ready) | `docs/submission.md`: What it does, How it meets the technology requirement, Category "Apps for Software Teams", bonus "Best Agents" (rovo:agent and reusable actions, plus rovo:mcp). |
| 9 | App ID included | MET | `ari:cloud:ecosystem::app/4fe16999-092a-4b02-957a-540c35ec6ede` in `docs/submission.md`. |
| 10 | Every Devpost form field complete | OWNER | Owner fills in: project start date (16 Dec 2026), Forge feedback, AI tools question (answer drafted in `docs/submission.md`), survey, eligibility checkboxes. |
| 11 | Original work, solely the entrant's; licences followed | MET | All code written in this project (git history from 16 Dec). Runtime dependencies are Atlassian's `@forge/*` SDK packages (Forge licence) and React (MIT). Built with Claude Code, disclosed. |
| 12 | Everything in English | MET | |

## Disqualifiers

| Item | Status |
|---|---|
| Residence and age | OWNER to confirm (India is not excluded). |
| Not an Atlassian or Devpost employee, judge or family member | OWNER to confirm. |
| No financial support from the sponsor | MET (none). |
| Must keep working until 3 Feb 2027 | In place: production install, daily reconcile, no expiring secrets in the app. Dev's daily reconcile ran on 20 Dec 05:19 UTC with no failures; no failures logged in production. **Risk:** from 5 Jan 2027 deploys need `app.rovo` in the manifest. The running app is not affected, but a fix could not be deployed. Check on 21 Dec. |

## What must be submitted

- [x] Forge app in production, with an installation link
- [x] App ID
- [x] Demo video (22 Dec): https://youtu.be/RbTzp5aJOsc
- [x] Text description
- [x] Technology requirement explanation
- [x] Category and bonus write-up
- [x] Testing instructions
- [ ] Devpost form fields and checkboxes (owner)
- [x] Public repo (optional): https://github.com/chetan14806/decision-ledger

## Rubric readiness (honest)

| Criterion | Where it stands |
|---|---|
| Technological Implementation | Real logic over real product data: ADF extraction, event-driven index, permission gate as the viewer. 1,434 tests (255 by an independent tester); offline eval 147/147; frozen holdout with 0 leaks. |
| Design | UI Kit throughout, with empty states, notices, errors and an admin page. Judge round 2 scored code quality 8/10. |
| Potential Impact | Persona and pain are in the video (scenes 1 and 2) and the README opening. |
| Innovation | Decisions as first-class context in the work item, with exact quotes and a permission-proven "why". Not a summarizer. |
| Presentation | Video: https://youtu.be/RbTzp5aJOsc (4:51, all scripted scenes shown). |
