# Demo video script: Decision Ledger

Target length **4:15** (hard limit: under 5:00). Public on YouTube. **No music**, or only music you own; no third-party logos except the Atlassian products being shown.

The rubric scores the video on whether it shows the app "working end-to-end" and makes the problem, the audience and the reason clear. The script follows that order: problem, the app working, why it can be trusted, how it is built.

## Before you record (10 minutes)

- [ ] Record on **one-atlas-zlrr.atlassian.net**, signed in as yourself (the admin).
- [ ] Use the **production** app only. Every app panel appears twice on MC-53 and MC-63: one plain, one marked **DEV**. Open only the plain one and keep the DEV one collapsed.
- [ ] Open these tabs in this order:
  1. Confluence page "[Sample] Architecture decisions: multi-tenancy"
  2. Jira **MC-63** "[Sample] Add tenant_id filter to the reports query"
  3. Jira **MC-64** "[Sample] Cache currency exchange rates for invoices" (Story B)
  4. Confluence → Apps → **Decision Register**
  5. Confluence settings → **Decision Ledger** (admin page)
  6. A private window signed in as the **+test** account, on **MC-53** (for the permission scene)
- [ ] Browser zoom 110 to 125% so text is readable. Hide bookmarks and close other tabs.
- [ ] Do one dry run of **Check for conflicts**. Rovo can take 10 to 20 seconds, so cut the wait in editing.
- [ ] Recorder: Windows **Snipping Tool → Record** (Win+Shift+R) or OBS. 1080p. Record the voice-over live or afterwards.

## Scenes

| # | Time | On screen | Say (voice-over) |
|---|---|---|---|
| 1 | 0:00–0:25 | Confluence architecture page. Highlight the decision "Use Postgres row-level security for tenant isolation; no tenant filters in application code." | "Teams write their decisions down. Here the platform team decided: tenant isolation lives in Postgres row-level security, never in application code. That decision is in Confluence." |
| 2 | 0:25–0:45 | Switch to Jira MC-63, "Add tenant_id filter to the reports query". Pause on the title. | "Three weeks later a developer picks up this work item: add a tenant_id filter to the reports query. It quietly contradicts what the team agreed. Nobody did anything wrong. The decision just wasn't where the work is." |
| 3 | 0:45–1:00 | Title card or plain text on screen: **Decision Ledger**: the decisions that apply to this work, quoted from Confluence, only for people allowed to read them. | "Decision Ledger puts those decisions inside the work item. It is a Forge app for Jira, Confluence and Rovo." |
| 4 | 1:00–1:50 | On MC-63 open **Apps → Decisions that apply here**. Point at **Linked**: the quote, the Decided badge, page, space, date and the "Why" line. Scroll to **Related**. | "Linked: decisions that name this work item, or pages it links. Every row is the exact quote from Confluence, with its page, space and date, and the reason it matched. Here: this work item links the page. Related: decisions found through the epic, from the meeting notes. No summaries and no paraphrasing, so you can trust what you read." |
| 5 | 1:50–2:35 | Click **Check for conflicts**. Rovo opens Decision Keeper and answers. Point at the quoted decision and the page link in the answer. | "One click hands the work item to Decision Keeper, our Rovo agent. It calls the app's actions and finds the conflict: the story adds a tenant filter in application code, while the decision says no tenant filters in application code. It quotes the decision and links the page, so a human can check it." |
| 6 | 2:35–2:55 | MC-64 (Story B): open **Decisions that apply here**, click **Show 1** under Suggested, and point at the "A suggestion only" note and the "Shares: …" explanation. | "When nothing links a decision, it can still be suggested by the meaningful words a work item shares with it. It's clearly marked as a suggestion and says which words matched." |
| 7 | 2:55–3:25 | The +test account (private window) on **MC-53**: Linked shows **1** decision. Then your own window on MC-53: **2**, including the Finance one. | "Permissions are the product. As an admin I see two decisions here, one from a Finance space. My colleague can't open that space, so they see one, and nothing hints that another exists. Every request checks, as that user, that each page is readable. If it can't verify a page, it shows nothing." |
| 8 | 3:25–3:45 | Decision Register: type "cach" in the search box, then open the **Without linked work** tab. | "In Confluence, the Decision Register lists every decision you can see across spaces, with search, and shows which decisions no work item points to yet." |
| 9 | 3:45–4:00 | Admin page: index status (pages and decisions), Rescan now, Jira connected, Sample data. | "Admins get a settings page: index status, a rescan, and sample data so anyone can try it in two minutes." |
| 10 | 4:00–4:15 | Text on screen: **Forge**: Jira issue panel, Confluence global page and settings, Rovo agent with 3 actions, Rovo MCP server, events, queue, daily trigger, Forge storage. **No external calls. No personal data stored.** | "It's built entirely on Forge: Jira and Confluence modules, a Rovo agent with three actions that other agents can reuse, an MCP server, and an event-driven index in Forge storage. No data leaves Atlassian, and no personal data is stored. Decision Ledger: the right decision, at the moment the work starts." |

## After recording

- [ ] Length under 5:00 (aim for 4:15).
- [ ] Upload to YouTube as **Public** (not Unlisted). Title: "Decision Ledger: Codegeist 2026 (Forge, Jira, Confluence, Rovo)".
- [ ] Paste the link into `docs/submission.md` (Demo video) and the Devpost form.
- [ ] Watch it once signed out, to confirm it plays for everyone.
