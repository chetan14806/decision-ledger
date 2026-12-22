# Decision Ledger: user guide

How to install, set up and use Decision Ledger from start to finish. To see it first, [watch the demo video](https://youtu.be/RbTzp5aJOsc) (under 5 minutes).

**In a hurry?** Do sections 1 to 3, then open the Jira work item "[Sample] Add tenant_id filter to the reports query". It takes about 5 minutes.

## Contents
1. [What you need](#1-what-you-need)
2. [Install the app](#2-install-the-app)
3. [Create sample data](#3-create-sample-data)
4. [See decisions in Jira](#4-see-decisions-in-jira)
5. [Check for conflicts with Rovo](#5-check-for-conflicts-with-rovo)
6. [Browse the Decision Register](#6-browse-the-decision-register)
7. [Record your own decisions](#7-record-your-own-decisions)
8. [Test the permissions (optional)](#8-test-the-permissions-optional)
9. [Troubleshooting](#9-troubleshooting)
10. [Remove the app](#10-remove-the-app)

---

## 1. What you need
- An Atlassian Cloud site where you are an admin.
- **Confluence** (required) and **Jira** (recommended).
- At least one Jira project. A new site has none, so create one first (any template, for example Scrum).
- A site with **Rovo**, for the AI agent only. Everything else works without it. Free Cloud Developer Bundle sites do not seem to include Rovo; a [Forge demo site](https://developer.atlassian.com/platform/forge/provision-a-demo-development-site/) should.

You do **not** need an API key, a password for another service, or any configuration file.

## 2. Install the app
1. Open the installation link at the top of the [README](../README.md).
2. Choose your site and approve the permissions. Install it for both Confluence and Jira.
3. In Confluence, open **Settings** (gear icon). Type **Decision** in the **Jump to setting** box, open **Apps**, then click **Decision Ledger**.
4. Look at **Index status**. The first index starts by itself. Wait until **Index** says **Done**. If it says "Not started", click **Rescan now**.
5. Check that **Jira** says **Connected**.

## 3. Create sample data
On the same settings page:
1. Under **Sample data**, choose a Confluence space and a Jira project.
2. Click **Create sample data**. It takes about 10 to 30 seconds.
3. Use the links under **What was created** to open the sample items.

This adds 4 work items and 3 pages under one parent page. They all have "[Sample]" in the title and are safe to delete. Nothing that already exists is changed.

## 4. See decisions in Jira
Open the work item **[Sample] Add tenant_id filter to the reports query**, then **Apps → Decisions that apply here**. On a new site the **Apps** section may be closed, so click it first.

| Group | What it means |
|---|---|
| **Linked** | The decision names this work item, or this work item links the page |
| **Related** | Found through the parent work item, or a page that mentions this one |
| **Suggested** | Shares meaningful words. This is only a suggestion, so check it |

Each decision shows its exact words, whether it is decided, the source page, the space, the date, and **Why** it matched. Click the page title to open the source.

**You should see:** 2 Linked and 2 Related decisions. Click **Show** next to a group to open it.

Now open **[Sample] Cache currency exchange rates for invoices**. **You should see:** 1 Suggested decision, with the words it shares.

## 5. Check for conflicts with Rovo
This step needs Rovo. If you do not see the **Ask Decision Keeper** and **Check for conflicts** buttons in the panel, Rovo is not available on your site and the app hides them. Free Cloud Developer Bundle sites do not seem to include Rovo. Use a site that already has Rovo, or a [Forge demo site](https://developer.atlassian.com/platform/forge/provision-a-demo-development-site/).

1. Go back to **[Sample] Add tenant_id filter to the reports query**.
2. In the panel, click **Check for conflicts**. Rovo opens an agent called **Decision Keeper**.
3. Wait 10 to 20 seconds.

**You should see:** a possible conflict. The work item adds a tenant filter, but the team decided on "no tenant filters in application code". The wording can vary, because the answer is written by AI. The agent quotes the decision and links its page so you can check it.

You can also ask Decision Keeper:
- What have we decided about caching?
- Which decisions apply to this work item?
- Does this work item conflict with a recorded decision?

## 6. Browse the Decision Register
In Confluence, open **Apps → Decision Register**.
- **All decisions** lists every decision you can see.
- **Search** finds words in the decision or page title. Part of a word works: "cach" finds "caching".
- **Space** limits the list to one space.
- **Without linked work** lists decisions that no work item points to yet.

## 7. Record your own decisions
1. Edit any Confluence page and type **/decision**.
2. Write the decision and mention the work item, for example: "We will cache reports for 24 hours (ABC-12)". Use a real key from your site.
3. Publish the page.
4. Open that work item in Jira. The decision appears under **Linked**, usually within a few minutes.

Use the **/decision** element. Decisions written as ordinary text are not picked up.

## 8. Test the permissions (optional)
People only see decisions from pages they can open. To test this you need a second user who can open Jira but not one of your Confluence spaces.

1. In that space, add a decision that names a work item, and publish it.
2. In the space's permissions, check that the second user has **no** access and that the app user **decision-ledger** can **view** the space. Confluence does not give apps access to private spaces by default.
3. On the app's settings page, click **Rescan now** and wait for **Done**.
4. Open the work item as yourself: you see the decision.
5. Open it as the second user: the decision is not there, and nothing shows that one is hidden.

Do not use a page restriction for this test. The app cannot read pages with view restrictions, so it never shows those decisions to anyone.

## 9. Troubleshooting

| What you see | What to do |
|---|---|
| "No Jira project found" | Create a project in Jira, then click **Check again** |
| "Jira is not connected" | Open the installation link again and choose the same site, then reload the page |
| Index says "Not started" | Click **Rescan now** |
| "Indexing in progress" | Wait a few minutes, then reopen the panel |
| "No decisions found for this work item" | Check that the decision uses **/decision** and names the work item. Then wait a few minutes or click **Rescan now** |
| A decision never appears | The page may be restricted, or in a private space the app cannot view. See section 8 |
| Sample pages cannot be created | The space may already have them. Delete the old "[Sample]" pages or choose another space |
| "Rovo isn't available on this site", or no **Check for conflicts** button | Rovo is off. See section 5. The panel and register still work |
| "Decisions are hidden" | The app could not confirm your access, so it hides them to be safe. Try again shortly |

Still stuck? [Open an issue](https://github.com/chetan14806/decision-ledger/issues).

## 10. Remove the app
1. Delete the "[Sample]" work items and pages if you created them.
2. In Atlassian Administration, open your site's connected apps and uninstall **Decision Ledger**.

What happens to the stored data is explained in the [privacy policy](../PRIVACY.md).
