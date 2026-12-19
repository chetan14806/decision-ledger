# Decision Ledger: instructions for coding agents

This is a Forge app for the Codegeist 2026 hackathon. It is already created and registered (`app.id` in `manifest.yml`). Do not run `forge create` or `forge register`, and never change `app.id`.

Read before writing code:
- `../docs/01-design.md`: the design (the source of truth: contracts, modules, scopes, data model, work packages and file ownership).
- `../docs/builder-rules.md`: rules every builder follows, and the test, type-check and lint commands.
- `../docs/integration-notes.md`: where to ask for a change to a file you do not own.

# Code style

- **TypeScript** everywhere (`.ts`, `.tsx`), strict mode. Code against the shared types in `src/contracts/`; do not redefine them locally.
- Layering: `src/core` is pure (no `@forge/*` imports, no clock reads, deterministic). `src/services` depends only on ports from `src/contracts`. Only `src/platform` and `src/handlers` import `@forge/*`.
- Short comments that explain *why*, written for an intermediate developer new to Forge. No commented-out code.
- Only edit files your work package owns (listed in the design). Anything else goes through `docs/integration-notes.md`.

# Imports and libraries

- Runtime dependencies: Atlassian `@forge/*` packages and React only. Dev: TypeScript, vitest. Ask the orchestrator before adding any other package.
- UI: only components from `@forge/react` (UI Kit). Never import React components from `react` or third-party packages, and never use HTML elements such as `<div>` or `<strong>`. The deprecated `@forge/ui` must not be used.
- There is no UI Kit `Table`: use `DynamicTable`.
- UI Kit components include: Badge, Box, Button, ButtonGroup, Checkbox, Code, CodeBlock, DynamicTable, EmptyState, ErrorMessage, Form, FormFooter, FormHeader, FormSection, Heading, HelperMessage, Icon, Inline, Label, Link, LinkButton, List, ListItem, LoadingButton, Lozenge, Modal (+ ModalBody, ModalFooter, ModalHeader, ModalTitle, ModalTransition), Popup, ProgressBar, SectionMessage, SectionMessageAction, Select, Spinner, Stack, Strong, Em, Tab, TabList, TabPanel, Tabs, Tag, TagGroup, Text, TextArea, Textfield, Toggle, Tooltip, User, UserGroup, AdfRenderer. Check the Forge MCP UI Kit reference when unsure.

# Security (this overrides the generic Forge advice to "prefer asUser")

- Background work (events, queue consumers, scheduled triggers) runs **asApp**: no user exists there.
- Anything shown to a user (UI resolvers, Rovo actions, MCP tools) reads asApp and then passes the page ids through the **PermissionGate** for the viewer's accountId, as in design section f8. The gate fails closed: on any error, show nothing from unverified pages.
- The accountId always comes from the platform context, never from a payload or an LLM input. In the issue panel the issue key comes from the extension context, never from the payload.
- Validate every resolver payload and action input (`src/lib/validate.ts`). Never return raw upstream error bodies.
- No egress, no secrets, no Forge LLM. Do not add scopes or storage entities: the manifest is owned by the orchestrator (see the design), and new scopes after the first production install force an admin upgrade on judges' sites.
- Storage (KVS, custom entities) is backend-only, through `src/platform/kvsStore.ts`.

# Forge CLI (Windows)

- Run the CLI as `forge.cmd` from the app root (`D:\projects\codegeist\app`). Builders may run `forge.cmd lint` at any time.
- `deploy`, `install`, `environments`: only the orchestrator, with `--non-interactive`, and never to production without the owner's yes. Never use `--no-verify`.
- After any manifest change: `forge.cmd lint`. After a scope change: redeploy and reinstall with `--upgrade`.
- Logs: `forge.cmd logs -e development --since 15m`.

# Tests

- `npm test` (vitest), `npm run typecheck` (`tsc --noEmit`), `npm run eval`, `npm run check` (all of them). A work package is done only when these pass and its acceptance tests in the design pass.
