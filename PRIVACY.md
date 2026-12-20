# Decision Ledger: privacy policy

Last updated: 20 December 2026

Decision Ledger is an Atlassian Forge app. It runs entirely on Atlassian's Forge platform. This page explains what it reads, what it keeps, and where.

## What the app reads
- Confluence pages, to find decision elements (`/decision`) and the Jira work item keys near them.
- Jira work items (summary, description, parent, remote links), to decide which decisions apply to a work item.
- Whether the person viewing can open a page or work item, so that nobody sees a decision from a page they can't open.

## What the app keeps
The app keeps an index in Forge storage, hosted by Atlassian inside your site's Forge app storage:
- the decision text, its state (decided or open), and its date;
- the page id, title, link and space key, and the work item keys found on the page;
- index status (when the last scan ran, how many pages were read).

**No personal data is stored.** The app keeps no account ids, names, email addresses or avatars. A person @mentioned in a decision is stored as "@someone". Decision text that people typed by hand is kept as written.

## Where data goes
Nowhere outside Atlassian. The app has no external egress: it doesn't call any third-party service and doesn't send your data to the developer. Its AI features (the Rovo agent and MCP server) run on Atlassian's Rovo platform and only receive results that have already been permission-checked for the person asking.

## How long data is kept
The index is kept while the app is installed, and is updated when pages change and checked again daily. When the app is uninstalled, Atlassian's Forge platform deletes the data: it is soft-deleted first and destroyed at the end of Atlassian's retention period (currently 28 days).

## Sample data
"Create sample data" writes 4 work items and 3 Confluence pages, all marked "[Sample]", only when a site admin asks for them. You can delete them at any time.

## Contact
Open an issue at https://github.com/chetan14806/decision-ledger/issues.
