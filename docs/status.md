# Status

**Updated:** 22 Dec 2026 (IST), after the final re-check
**Phase:** 8 Submission prep. App finished, judged twice, fixed, deployed to production and installed on one-atlas-zlrr. Video public. Waiting on the owner's Devpost form. Full history: `docs/project-log.md`.
**Deadline:** 22 Dec 2026 12:00 PT = **23 Dec 2026 01:30 IST**. Our target: submitted by **22 Dec 20:00 IST**. Manifest freeze: **22 Dec 12:00 IST**.

## Live
| Environment | Version | Deployed | Checked |
|---|---|---|---|
| Production | 2.4.0 | 22 Dec, 11:31 UTC | New-site fixes live. Admin page, register (10 decisions) and MC-63 (Linked 2) load; decision-ledger-judge admin page loads; only Info lines in the logs since the deploy |
| Development | 4.10.0 | 22 Dec, 11:29 UTC | Same code as production; deploy succeeded, not walked through separately |

- Distribution: "Sharing with anyone". The installation link is in `docs/submission.md`. Never press "Generate new link".
- Code: https://github.com/chetan14806/decision-ledger (public). See `git log` for the latest commit.

## Verified numbers (20 Dec)
- **Tests:** 1434/1434 pass (70 files, including 255 independent black-box tests); typecheck clean. Verified 22 Dec.
- **Independent test round (21 Dec):** 0 blocker, 0 major, 3 minor (flaky timing test and stale comment fixed; test-only Jira fake mismatch left). Mutation check: 23 of 23 rule breaks caught. Report: `docs/test/2026-12-21-full-1.md`.
- **Lint:** `forge lint` 0 errors, 1 warning (app.rovo, see Risks).
- **Eval (dev set):** 147/147; leaks 0.
- **Holdout** (independent author, frozen by hash, not tuned on): 0 leaks in 589 probes. Linked/Related 77/77 exact. Suggested precision 81%, recall 58%. Topic precision 96%, recall 72%. Runner check 2/2.
- **Judge round 1:** concept 7, correctness 7, safety 6, reliability 6, scalability 7, tests 8, code quality 8, submission 5. 5 major findings, all fixed.
- **Judge round 2:** about 7.5/10. Concept 8, correctness 7, safety 8, reliability 8, scalability 7, tests 7, code quality 8, submission 7. 1 major and 6 minor findings confirmed, all fixed and deployed; 1 finding rejected.
- **Two-account privacy test** (live, 19 Dec): passed. The second account sees only the decisions it can read.

## Waiting on the owner
- [x] New-site fixes (project-key cache, sample-page title clash) deployed by the owner on 22 Dec (dev 4.10.0, prod 2.4.0). Production pages checked live; the project-list fix is also confirmed live on the clean site; the title-clash message is covered by tests only.
- [x] Video recorded (22 Dec).
- [x] Video on YouTube as Public: https://youtu.be/RbTzp5aJOsc (4:51).
- [ ] **22 Dec:** fill in the Devpost form. Text is in `docs/submission.md`. Start date: 16 Dec 2026. Also the Forge feedback, the AI tools answer, the survey and the eligibility checkboxes.
- [ ] **22 Dec, by 20:00 IST:** submit.
- [x] Clean-site fix deployed by the owner on 21 Dec (dev 4.9.0, prod 2.3.0) and verified live.
- Clean-site install test (21 Dec, decision-ledger-judge.atlassian.net): install from the link and first index work; found that a new Jira site has no project, so the sample-data picker was empty with no hint. Fixed in code and README; deployed and verified. Walkthrough finished on 22 Dec: sample data, Jira panel and register all work (Rovo is off on that site).
- Decided 21 Dec: no payment method for now (owner). Revisit if Atlassian shows a billing banner.

## Claude's next checks
- Done 21 Dec: both daily reconciles ran and started the one-time 'upgrade' scan (production 20 Dec 09:10 UTC, development 21 Dec 05:19 UTC). Each finished 568 pages, 10 decisions, not capped. No 'fail' log lines in either environment in the last week.
- Done 22 Dec, 10:35 IST: latest @forge/cli is still 16.2.0 (@forge/manifest 13.11.0), so `app.rovo` still cannot be added. No manifest change before the freeze.
- Done 22 Dec: video link added to `docs/submission.md`; checked signed out (public, plays, 4:51).

## Done
- Rules and brief (`docs/00-brief.md`), idea, design v1.1, critic review, spikes.
- Build waves 1 and 2, the offline eval and an independent holdout.
- Judge rounds 1 and 2, with a fix round after each.
- Personal data removed from storage. `PRIVACY.md` written. Repo made public with a clean history.
- Production deploy, distribution form, installation link.
- README, `docs/submission.md`, `docs/video-script.md`, `docs/final-check.md` (every hard requirement is met except the owner items above).

## Deploying (if needed)
The Forge CLI cannot save its login on this machine. The owner runs these in their own PowerShell window:
1. `cd D:\projects\codegeist\app`
2. Set `FORGE_EMAIL`.
3. Read the API token with `Read-Host -AsSecureString` into `FORGE_API_TOKEN`.
4. Run `forge.cmd lint`.
5. Run `forge.cmd deploy -e <env> --non-interactive`.

After 23 Dec 01:30 IST, nothing changes in production until judging ends.

## Risks
- **Billing:** the official Forge pricing FAQ says a payment method is needed to avoid service interruption. A 2 Dec forum report shows a banner with a deadline of 1 Jan 2027. No payment method is on file (owner's decision, 21 Dec). If one is required, production could stop during judging (5 Jan to 3 Feb 2027).
- **app.rovo:** the docs say it is required for `rovo:mcp` and `rovo:skill` from 5 Jan 2027. The latest CLI (16.2.0, re-checked 22 Dec) still rejects it. This blocks only new deploys after that date; the running app is not affected.
- The app must keep working unattended on judges' own sites until 3 Feb 2027. It has no external servers.
- Rovo may not be on every site. The panel, the register and the admin page work without it.
- Holdout recall for Suggested is 58%: a word-based matcher misses unseen wording. The README states this.
