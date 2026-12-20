# Status

**Updated:** 19 Dec 2026 (IST)
**Phase:** 8 Submission prep (20 Dec). Production deployed and installed on one-atlas-zlrr; holdout run (0 leaks); no personal data stored. Code public at https://github.com/chetan14806/decision-ledger. Next: sharing link, clean-site install test, judge round 2 (21 Dec), video, submit by 22 Dec 20:00 IST. Full history: `docs/project-log.md`.
**Deadline:** 22 Dec 2026 12:00 PT = **23 Dec 2026 01:30 IST**. Our target: submitted by 22 Dec 20:00 IST. About 3.5 days left.

## Compressed plan (re-planned 19 Dec)
| Day (IST) | Work |
|---|---|
| 16–17 Dec | Rules, idea, design v1.1, critic, spikes S1/S2/S4 (done) |
| Sat 19 Dec | WP0 foundation, then wave 1 (extraction, matcher, platform, indexing, query + panel); walking skeleton on dev tonight |
| Sun 20 Dec | Wave 2 (issue UI, register, admin + sample data, Rovo, eval); integration on dev |
| Mon 21 Dec | Production deploy, clean-site install, eval + holdout, one judge round, fixes |
| Tue 22 Dec | Video on production, README and form text; owner submits by 20:00 IST |

## Done
- Official rules, overview, resources and updates read (16 Dec). Brief: `docs/00-brief.md`.
- Local tools: Node 24.24.0, npm 11.21.3, Forge CLI 16.2.0.
- Design v1.1 (17 Dec) plus spike overrides in section d3 (19 Dec).
- Spikes on the demo site (17 Dec): multi-app gates G1/G2/G3/G5 pass; permission gate works for the admin; restricted pages and spaces without app access are invisible to the app. Test content created: page in MD, private space FINDL (app has view access), one restricted page.

## Verified numbers
- **Tests:** 1041/1041 pass, 52 files (waves 1+2, verified 19 Dec); typecheck clean
- **Lint and types:** none yet
- **Eval:** 124/124 (21 scenarios, leaks 0 of 372; findThreshold 0.20)
- **Latest judge scores:** none yet

## Waiting on the owner
- [ ] Confirm the target and the "rules that change what we build" (brief)
- [ ] Solo or team; hours per day
- [ ] Registered on Devpost ("Join hackathon")?
- [ ] Confirm one-atlas-zlrr.atlassian.net is the Rovo-enabled site from `forge site provision`
- [x] Forge CLI set up and logged in (verified 16 Dec with `forge.cmd whoami` from Claude's process; analytics off; note the desktop app keeps its own copy of the Forge settings folder)
- [x] App created and registered in `app/` (16 Dec; `forge lint` clean; nothing deployed)

- [ ] Invite your second Atlassian account (+test email alias) as a normal user, accept in a private window, open MC-53 "S1 Spike" and the Confluence spike page (negative permission test)
- [ ] Second clean site for the 21 Dec install-from-link test (free developer site is enough)
- [ ] Add a payment method (virtual card, low limit) in Atlassian Administration → Billing (decided 17 Dec after the critic's H1; official FAQ requires billing details to avoid interruption)
- Decided: Software Teams + Best Agents; all 12 review decisions accepted (17 Dec)

## Next
- **Live on development (4.4.0), verified 19 Dec:** scan (568 pages), sample data, Jira panel (Linked/Related/Suggested), Register (list + search), admin page + admin check, two-account privacy test PASSED (no consent prompt needed), Rovo "Check for conflicts" answers correctly. Judge round 1 done + fixed. Next: production deploy, clean-site install test, holdout, README/testing steps, final judge, video, submit.

## If we finish early (owner asked, 16 Dec)
Bring back the compacted steps, before the deadline only (after it: submission locked, production app frozen until judging ends):
1. Second (and further) blind judge round with a fresh judge.
2. Owner-written holdout scenarios and an owner review of the product.
3. Stretch features in the design's order (epics with no decisions, Jira register, issue badge, Confluence byline).
4. Slides outline and deployment checklist.
Rules (corrected 17 Dec, design v1.1): manifest changes allowed until 22 Dec 12:00 IST, each followed by a full clean-site install test (L1); frozen from the deadline. Entities additive only. Each addition passes tests, lint, dev smoke, then prod; stop adding a day before the video.

## Risks
- The app must keep working unattended until judging ends (3 Feb 2027) on judges' own sites: no external servers.
- Rovo may not be on every site; the app should still be useful without it.
- Holidays and a 6-day window; the video needs the owner's time on 22 Dec at the latest.
