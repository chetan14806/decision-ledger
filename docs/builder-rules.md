# Builder rules

Every builder agent follows these rules. They override the builder's defaults. Also read `app/AGENTS.md` and `docs/01-design.md` (section d3 overrides older text).

## Commands (run from `D:\projects\codegeist\app`; Windows, PowerShell or Git Bash)
- **Run tests:** `npm test` (vitest run)
- **Type check:** `npm run typecheck` (tsc --noEmit)
- **Eval:** `npm run eval` (offline, fakes only)
- **Forge lint:** `forge.cmd lint` (prefix in PowerShell: `$env:ATL_FORGE_ATTRIBUTION_SKILL_NAME='forge-app-builder';`)
- **Full check before reporting:** `npm run check` (typecheck + test + eval), then `forge.cmd lint`

## Ownership
1. Edit only the files your work package owns. The design (`docs/01-design.md`, section m) lists them.
2. Need a change in a file you don't own? Add a request to `docs/integration-notes.md` under your WP. Don't make the change.
3. Tests live in `app/test/`, mirroring `app/src/`. Fakes: `app/test/fakes/core/` (WP0) and `app/test/fakes/<wp>/` (your own).
4. The independent tester's folder is `app/test/independent/` (inside the `npm test` include, so its tests run with the suite); its reports go in `docs/test/`. Builders don't edit it.

## Never
- Run `git stash`, `git checkout`, `git reset`, `git clean`, `git commit`, `git push` or rewrite history. Other builders share this tree.
- Add or upgrade dependencies, or edit `package.json` / lockfiles (WP0 only).
- Edit `manifest.yml` (WP0, then the orchestrator only).
- Run `forge deploy`, `forge install`, `forge create` or `forge register`. The orchestrator deploys.
- Weaken a safety rule, a validation, a test or an eval scenario to make something pass.
- Put secrets, real personal data or live endpoints in code, tests, fixtures or logs.
- Call Atlassian APIs from tests. Use the fakes.

## Always
- Code against the contracts in `app/src/contracts/`. Report contract gaps; don't invent private variants.
- Cover failure paths: timeouts, bad input, hostile input, dependency down.
- Run the full check before reporting, and report the exact pass/fail counts you saw.

## Report format
**WP**, **Changed files**, **Tests** (with command results), **Deviations from the design**, **Open issues**, **Needs from others**.

## Project-specific rules
- `@forge/*` imports only in `src/platform/**` and `src/handlers/**`. `src/core/**` is pure (no I/O, no Date.now: take a Clock).
- Viewer identity: resolvers use `context.accountId`; **actions use `context.principal.accountId`** (design d3). Never trust ids from payloads or LLM inputs.
- Show decisions only after the PermissionGate (Authorize API `canRead`, fallback asUser `pages?id=`); fail closed.
- Logs: one-line JSON, ids, counts, codes, durations only; no content, no account ids.
- UI Kit components only (`@forge/react`); no raw HTML.
