# Requirements brief: Codegeist 2026

> Source of truth for the whole build. Quotes are exact, from the official pages below. Update this when the rules or the plan change.

## Target
- **Event:** Codegeist 2026: Build with context. Ship with confidence. (Atlassian hackathon, run on Devpost)
- **Official pages read** (16 Dec 2026, in the built-in browser; WebFetch got HTTP 403 from Devpost):
  - Overview: https://codegeist2026.devpost.com/
  - Official rules: https://codegeist2026.devpost.com/rules
  - Resources: https://codegeist2026.devpost.com/resources
  - Updates: https://codegeist2026.devpost.com/updates (incl. "One week left: your Codegeist submission checklist", posted 15 Dec)
  - Not read: the submission form itself (needs the owner's Devpost login), the Discussions forum.
- **Deadline:** "Tuesday, December 22, 2026 (12:00 pm Pacific Time)" (rules §1) = **Wednesday 23 Dec 2026, 01:30 IST**. Our own target: everything submitted by **22 Dec, 20:00 IST**, leaving 5.5 h of slack. The update says: "With the holidays coming up, submit early. You can keep editing until the deadline."
- **Judging:** "Tuesday, January 5, 2027 (1:00 pm Pacific Time) – Wednesday, February 3, 2027". Winners "on or around Monday, February 15, 2027".
- **Team:** the owner, solo (to confirm). Background mostly Python; Forge is JavaScript/TypeScript.
- **Demo site:** https://one-atlas-zlrr.atlassian.net (to confirm it is the Rovo-enabled site from `forge site provision`).

## The task in one paragraph
Build an app on Atlassian Forge that integrates with at least one Atlassian product or capability (Jira, Confluence, JSM, Bitbucket, Teamwork Graph, Rovo) and "uses that context to help teams ship with confidence – whether that's surfacing the right knowledge at the right moment, connecting work across silos, or turning organizational data into a decision that actually moves work forward." Enter it in one of three categories (Software Teams, Business Teams, Specialized Industries) and optionally one bonus prize. Judges install it in their own Atlassian site from an installation link and test it between 5 Jan and 3 Feb 2027.

## Hard requirements and gates

| # | Rule (quoted) | Source | How we satisfy it |
|---|---|---|---|
| 1 | "Entrants must build an app using Atlassian's Forge platform and integrate with at least one Atlassian product or platform capability (Jira, Confluence, Jira Service Management, Bitbucket, Teamwork Graph, Rovo)" | rules §4 Project Requirements | Forge app with modules in Jira and/or Confluence, plus Rovo. |
| 2 | "Stage One … pass/fail whether the ideas meet a baseline level of viability, in that the Project reasonably fits the theme and reasonably applies the required APIs/SDKs" | rules §6 | Idea must be about *context* (the theme), and use Forge plus product APIs visibly. |
| 3 | "The Project must be capable of being successfully installed in a judge's test environment via an installation link, it must run consistently on the platform for which it is intended, and it must function as depicted in the video and/or expressed in the text description." | rules §4 Functionality | Deploy to the Forge **production** environment, share with an installation link, test the link on a second site/clean install. Must work on a judge's own data, not only our demo data. |
| 4 | "Projects must be either newly created by the Entrant, not yet published prior to The Hackathon Submission Period … must have a Forge manifest file and include at least one Forge module." | rules §4 New & Existing | New app, created 16 Dec 2026. |
| 5 | "If a Project integrates any third-party SDK, APIs and/or data, Entrant must be authorized to use them" | rules §4 | Prefer no third-party APIs; any we use, check the terms. |
| 6 | Video "should be less than five (5) minutes … must be uploaded to and made publicly visible on YouTube … must not include third party trademarks, or copyrighted music or other material unless the Entrant has permission" | rules §4 Submission Requirements | Owner records and uploads; ≤ 4:30; no music or royalty-free only. |
| 7 | "Provide access to an installation link for the judges and review team to test your application" + "Include all necessary instructions … Detailed instructions must be provided for all configuration steps" | rules §4 | Installation link via Developer Console "Distribution"; step-by-step testing instructions. Aim for zero configuration. |
| 8 | "Include a text description that should explain the features and functionality" + "Explain how your project meets the main technology requirement" + "Select the Category and Bonus Prizes" | rules §4 | Written in Phase 8. |
| 9 | "App ID from the Developer Console is included" | update, 15 Dec checklist | From manifest `app.id`. |
| 10 | "Every required field is complete, including your project start date, the Forge feedback and AI tools questions, the survey questions, and the eligibility checkboxes" | update, 15 Dec checklist | Owner fills the form; we answer the AI-tools question honestly (built with Claude Code). |
| 11 | "Be the original work of the Entrant, be solely owned by the Entrant, and not violate the IP rights of any other person or entity." Open source allowed if licences are followed and the entry "enhances and builds upon" it. | rules §4 IP | All code written in this project; only permissively licensed npm packages. |
| 12 | "All Submission materials must be in English" | rules §4 Language | English. |

## Disqualifiers
- Residents of excluded places (Brazil, Quebec, Russia, Belarus, Crimea, Cuba, Iran, North Korea, Syria, Sudan, Myanmar, OFAC lists). India is not excluded. Owner must be at least the age of majority.
- Employees/agents of Atlassian or Devpost, judges, and their families.
- "A Project must not have been developed … with financial or preferential support from the Sponsor or Administrator."
- An app that does not install from the link, or does not work as shown (rule 3).
- After the deadline "you may not make any changes or alterations to your Submission". The app itself must keep working until judging ends (3 Feb 2027).

## Judging rubric
Stage Two, "equally weighted criteria" (rules §6). Ties broken by the first criterion, then the next.

| Criterion | Weight | What a top score needs |
|---|---|---|
| Technological Implementation | 20% (tie-break #1) | "genuine, working, non-trivial implementation when tested, not just a shallow wrapper or a single hardcoded demo path": real logic over real product data, works on the judge's site. |
| Design | 20% | "complete, coherent product experience — not just a technical proof of concept": polished UI Kit / Atlassian look, empty states, errors handled. |
| Potential Impact | 20% | "credible, specific case for solving a real problem for a real audience": a named persona and pain, shown solved in the demo. |
| Innovation/Idea | 20% | "creative and novel … differ from existing concepts": 11,084 registered participants, so avoid the obvious (generic summarizer, generic chatbot). |
| Presentation | 20% | video shows it "working end-to-end", says problem / who / why, easy to follow. |

## What must be submitted
- [ ] Forge app deployed to production, with an **installation link** (Developer Console > Distribution, "start sharing")
- [ ] **App ID**
- [ ] Demo video < 5 min, public on YouTube, shows the app working in the Atlassian product, calls out Forge use and bonus features
- [ ] Text description: features and functionality
- [ ] Explanation of how it meets the main technology requirement
- [ ] Category + short explanation; bonus prize + its write-up
- [ ] Testing instructions for every configuration step
- [ ] Devpost form fields: project start date, Forge feedback, AI tools question, survey, eligibility checkboxes
- [ ] (Optional) Public repo: not required by the rules, but helps judges see the implementation.

## What is allowed
- **Pre-existing code or tools:** open source under its licence; Forge sample apps for bootstrapping. The app itself must be new.
- **Models and APIs:** "Using Forge LLMs is completely optional … Codegeist does not provide credits for Forge LLM usage. Many AI-powered use cases can be built with Rovo instead." Third-party APIs only if authorized.
- **Team and outside help:** teams allowed; "An Entrant may contract with a third party for technical assistance … provided the Submission components are solely the Entrant's work product and the result of the Entrant's ideas and creativity". The form asks about AI tools: disclose.

## Bonus prizes (one per submission can win, plus one grand prize)
- **Best Agents:** "a Forge app including the rovo:agent module, the rovo:agentConnector module, or apps with reusable rovo:skill and rovo:action modules that other agents can invoke as tools." 6 × $1,500.
- **Best app with Atlassian MCP:** "exposes tools via the Atlassian MCP server using the rovo:mcp module". 6 × $1,500.
- **Teamwork Graph:** "connects data into the graph and/or consumes data from the Teamwork Graph API." 6 × $1,500.
- **Marketplace:** published or submitted for listing. 6 × $1,500. Needs a Marketplace partner account; likely out of scope in 6 days.

## Rules that change what we build
1. **The theme is a gate.** Stage One is pass/fail on fitting "context" and using the Forge APIs. The idea must be visibly about connecting context across work items, pages, people or decisions.
2. **Judges test it themselves, weeks later, on their own site.** It must install from a link, work on whatever data they have, and keep running unattended until 3 Feb 2027. So: Runs on Atlassian only (no external server we must keep alive), no API keys the judge must supply, sensible empty states, near-zero setup.
3. **"Not a single hardcoded demo path."** The core logic must work on arbitrary issues and pages; the demo data only makes the video look good.
4. **AI without paying for it:** Forge LLM costs money and has no credits; Rovo is free on the dev site and encouraged. AI features should go through Rovo agents/actions, and the app should still give value without Rovo.
5. **One bonus is enough.** A submission wins at most one grand plus one bonus prize. Target the bonus that the core idea uses anyway (likely Rovo agent/actions, or rovo:mcp).
6. **Presentation is 20% and the owner must record it.** Build the demo path early; leave a full day for the video.
7. **6 days, solo:** one product surface done well beats many half done (Design 20%).

## Constraints
- **Budget:** no money assumed. Forge free allowances only; no Forge LLM.
- **Hardware and OS:** Windows 11, Node 24.24.0, npm 11.21.3, Forge CLI 16.2.0 (run as `forge.cmd`). PC memory 15.6 GB, browsers open.
- **Time available per day:** to confirm with the owner.

## Chosen idea
**Decision Ledger** (chosen by the owner, 16 Dec 2026). Reads Confluence's structured Decision elements across the site, keeps a register of them in Forge storage, and ties each decision to the Jira work items it affects.
- Jira issue panel "Decisions that apply here" (firm matches: linked pages, pages mentioning the issue key, the epic; suggested matches: text overlap, labelled as suggestions).
- Decision Register page: every decision, who, when, source page, linked work; filters; gaps (decisions with no work, epics with no decisions).
- Rovo agent "Decision Keeper" + actions (find decisions on a topic, decisions for an issue, possible conflicts), answers with quotes and links.
- The same actions exposed through `rovo:mcp` for coding agents.
- Opt-in admin button to create a labelled sample space with decisions and linked work items, for judges whose sites have none.

**Category: Apps for Software Teams. Bonus: Best Agents** (confirmed by the owner, 16 Dec).

Why it wins on the rubric: the challenge text names "what's already been decided"; the core is deterministic and works on any site (Technological Implementation, no hardcoded path); Rovo for the AI layer at no cost; a clear demo story (Presentation). Bonus target: Best Agents (MCP as second string; only one bonus can be won).

Known limits: Decision elements exist only in Confluence (not Jira comments); CQL cannot filter pages that contain decisions, so the app scans page bodies within limits; "conflicts with this ticket" is a Rovo judgement shown as a suggestion; decision-log templates exist, so the novelty is the link to work items plus agent and MCP access.

Cut: plain-text decision mining in Jira comments (optional stretch via Rovo only), Marketplace listing, Teamwork Graph (stretch only if a spike shows it is cheap).

## Open questions for the owner / organisers
- Owner: solo or team? Registered on Devpost ("Join hackathon")? Hours per day?
- Owner: is one-atlas-zlrr.atlassian.net the site from `forge site provision` (Rovo enabled)? The organisers warn "Rovo may not be available on standard trials".
- Owner: Forge CLI needs a one-time choice before it runs non-interactively: `forge settings set usage-analytics <true|false>`.
- Organisers (only if needed): does a judge's test site have Rovo enabled? (Affects how much the app may depend on Rovo.)
