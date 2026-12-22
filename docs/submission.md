# Devpost submission draft: Decision Ledger

Paste-ready text for the Devpost form. The owner fills in and submits the form; nothing here is submitted automatically. Fields marked TODO need the owner.

---

## Project name
Decision Ledger

## Tagline (short description)
Every Jira work item shows the Confluence decisions that already apply to it, quoted word for word, and only to people allowed to read them.

## Category / bonus
- Category: **Apps for Software Teams**
- Bonus prize: **Best Agents**

## App ID
`ari:cloud:ecosystem::app/4fe16999-092a-4b02-957a-540c35ec6ede`

## Code repository
https://github.com/chetan14806/decision-ledger

## Installation link
https://developer.atlassian.com/console/install/4fe16999-092a-4b02-957a-540c35ec6ede?signature=AYABeCl6O80XWO7Q1V3ZllCESRcAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBu1XMj9zFmNsGbmWfRZ1p6gAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDOfJcZi%2Bz2e6%2BHMNagIBEIA7VagZHtr6shSoe7BdRiBj3k89%2B3G0SbvOhUOBKBAoL7WBA4jhpPXNaVVXWcbeaPdBnrgfJ1NCWZEHMK8AB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgGMipoGQy4Yj9eUmhBou8%2FyAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMW3nCaRiB602lB%2FXtAgEQgDujvJIg%2Bs%2FcGzpPM3yBfIgSQ9VV8axJo9bljEMNP2k01AVsdwvs6wzSD%2BqEp6SKWQ8D5%2FEMngAvuxFFWAAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAaoDYjUUApsc2GHuoKnmMdIAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAxoGyj2k3h49UTnOJ4CARCAO0gnd7eZ6xQBdtOg6nujJnqfRPRYTdnB12hScwySJiM%2BPnDxLRqC3kp6vgHLvakwIZ9TfmlnD0CeDOGOAgAAAAAMAAAQAAAAAAAAAAAAAAAAANIAHlq6DSYuiCPEyE3Ca4b%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKizcVX64fVIozD8qPsl3wE9VpMDlI0azKkT3OIygMHMH%2FBYAIdDKGlK%2ByR7Jv5kDxwqVbHNiDTRx%2BD7dok76F33O8%3D&product=confluence&product=jira

(Sharing with anyone, production, Confluence + Jira. Generated 20 Dec 2026. Do not click "Generate new link": that would invalidate this one.)

## Demo video
https://youtu.be/RbTzp5aJOsc

(Public, 4:51. Keep it public until judging ends.)

---

## Inspiration
Teams already write their decisions down. Confluence even has a decision element for it. But decisions live in pages and work lives in Jira, so three weeks later someone picks up a work item that quietly contradicts what the team agreed. Nobody did anything wrong; the context just wasn't where the work was. We wanted the right decision to show up at the moment someone starts the work, without anyone having to search for it.

## What it does
Decision Ledger indexes Confluence decision elements across a site and shows the ones that apply wherever work happens:

- **In every Jira work item ("Decisions that apply here")**, in three clearly labelled groups:
  - **Linked**: the decision names this work item, or the work item links the page.
  - **Related**: found through the parent or epic, or a page that mentions this work item.
  - **Suggested**: shares enough meaningful words, marked as a suggestion to check.

  Each row shows the exact quote, page, space, date and *why* it matched.
- **Decision Keeper, a Rovo agent**: ask "Does MC-63 conflict with any recorded decision?" or "What have we decided about caching?". The agent answers only from what the app's actions return, quotes decisions word for word, links the source page, and says when it cannot verify something. The Jira panel opens it in one click with **Check for conflicts**.
- **Decision Register** in Confluence: every decision you can see, with search, a space filter and a **Without linked work** view, which lists decisions no work item points to.
- **MCP server**: the same three actions are exposed through `rovo:mcp`, so other agents can reuse them.
- **Zero-configuration setup**: a settings page with index status, Rescan, and **Create sample data**, which builds a small demo set ("[Sample] … safe to delete") in any space and project so judges can try everything in two minutes.

**Permissions are part of the product.** A decision is only shown to someone who can open its page. Every request checks each page as that user and hides anything it cannot verify. A hidden decision leaves no title, space name or count behind. We verified this live with two accounts.

## How we built it
- **Forge, UI Kit, TypeScript**, one app across Confluence (required) and Jira (optional) sharing one Forge storage. Modules:
  - `jira:issueContext`, `confluence:globalPage`, `confluence:globalSettings`;
  - `rovo:agent` with three actions, `rovo:mcp`;
  - page event triggers, an install trigger, a Forge queue consumer and a daily scheduled reconcile;
  - KVS custom entities with indexes.
- **Extraction** reads Confluence's ADF directly. It finds decision elements anywhere (tables, panels, layouts) with their state and inline dates, plus issue keys from text, links and smart links. It ignores code and template placeholders.
- **Matching is deterministic and explainable.** Linked and Related follow fixed rules with stated reasons. Suggested uses stemmed term overlap, with thresholds chosen on an offline evaluation. The app makes no LLM calls of its own; Rovo is the only AI surface, and it only sees permission-checked results.
- **Permission gate:** the Forge Authorize API, called per page as the viewing user, with a fallback read as that user. Fail closed. Identity comes only from the platform context, never from the request.
- **Least privilege:** read scopes, plus write scopes used only by Create sample data. No external egress.
- **Built with Claude Code.** A written design, then an independent critic review before coding, then parallel builder agents per work package with tests, then a blind AI judge review whose findings we fixed. The app was tested on live Atlassian sites along the way.

## Challenges we ran into
- **Content the app can't see.** Forge apps get no events for view-restricted pages, and private spaces return 404 to the app. We designed the index and the gate around that, so the app never claims "no decisions" when some may only be hidden.
- **Identity in Rovo actions** comes from `context.principal`, not `context.accountId`. We found this in a spike before building.
- **Live surprises:**
  - Rovo adds its own fields to action payloads, and our strict validator rejected them. Fixed: unknown fields are now ignored and logged by name only.
  - Confluence's meeting-notes template hint was being indexed as a decision. Fixed: extraction ignores placeholders.

## Accomplishments we're proud of
- On a real site:
  - the full flow works: index 568 pages in under a minute, sample data, all three groups, register search;
  - the Rovo agent correctly flags that "Add tenant_id filter to the reports query" conflicts with "no tenant filters in application code".
- A two-account test proved that a user without access to a Finance space never sees its decision, and nothing hints that it exists.
- 1,434 automated tests (255 of them black-box tests by an independent tester), an offline evaluation over 22 scenarios, and a frozen holdout written by an independent author: 0 permission leaks in both, and Linked/Related exact on all 77 holdout queries.

## What we learned
Most of the value is in *where* and *how* a decision is shown, with its reason and source attached. A stated reason ("This work item links the page") builds more trust than a clever score. Permission checks have to be designed in from the first line, not added later.

## What's next
- Semantic matching for synonyms the word-based Suggested group misses.
- Decisions from Jira comments and Loom.
- Notifying the decision owner when new work may contradict a decision.

---

## How it meets the technology requirement
Built entirely on **Atlassian Forge** (manifest, UI Kit modules, Forge functions, triggers, queue, scheduled trigger, Forge storage with custom entities). It integrates **Confluence** (content and permissions), **Jira** (work items, parents, remote links) and **Rovo** (an agent with actions, and an MCP server).

## Testing instructions (for the form)
Full end-to-end guide: https://github.com/chetan14806/decision-ledger/blob/main/docs/USER-GUIDE.md. Short version:
1. Install from the link (Confluence required; connect Jira when asked).
2. Confluence Settings → type "Decision" in Jump to setting → Apps → Decision Ledger → Create sample data (pick any space and project; on a new site, create a Jira project first).
3. Open "[Sample] Add tenant_id filter to the reports query" → Apps → Decisions that apply here (Linked and Related) → Check for conflicts (Rovo).
4. Confluence → Apps → Decision Register.

## AI tools question (answer honestly)
Yes. The app was built with Claude Code (Anthropic) as the coding agent: design, review, implementation, tests and evaluation, directed and checked by the entrant. The app itself makes no AI calls of its own; its AI features are a Rovo agent and an MCP server on Atlassian's platform.

## Owner checklist before submitting
- [x] Production deploy done and installation link copied
- [x] Link tested on a clean site (21 Dec: install and first index; 22 Dec: sample data, Jira panel and register; Rovo is off on that site)
- [x] Video uploaded to YouTube as public (22 Dec, https://youtu.be/RbTzp5aJOsc)
- [ ] Project start date: 16 Dec 2026
- [ ] Forge feedback, AI tools and survey questions answered; eligibility boxes checked
- [ ] Submitted before 22 Dec 12:00 PT (23 Dec 01:30 IST); our target is 22 Dec 20:00 IST
