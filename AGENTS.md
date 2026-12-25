# Agent instructions for BetterC0de

BetterC0de is a desktop AI coding app: an Electron shell, a Node backend, a React renderer and an Expo phone app. Read the guide that fits the task, not all of them.

| When you change | Read first |
| --- | --- |
| anything, if you do not know where it lives | [docs/architecture/code-map.md](docs/architecture/code-map.md) |
| desktop UI, a color token or a theme | [docs/design-system.md](docs/design-system.md) and the page it names for the area |
| the phone app | [apps/mobile/DESIGN.md](apps/mobile/DESIGN.md) |
| product name, logo or user-facing copy | [BRAND.md](BRAND.md) |
| CI, a lint rule, a structure test | [docs/development/ci.md](docs/development/ci.md), [.github/workflows/ci.yml](.github/workflows/ci.yml) |
| dependencies, or before a commit or pull request | [CONTRIBUTING.md](CONTRIBUTING.md) |

## Rules

- Follow the user's instructions about local verification; they come before the commands below. Report which checks ran and which are left to CI, and never claim a result you have not seen.
- Fix a failing test at its cause. Do not skip, delete or loosen a test, and do not raise a limit.
- Keep the change focused: no reformatting of other files, no dependency upgrade on the side, npm only.
- UI: reuse `apps/ui/src/components/ui` and nearby feature components, use semantic color tokens, and check light, dark, system and imported themes, keyboard focus, contrast and reduced motion. A new shared pattern goes into the design page of its area.
- The renderer reaches the backend only through `services/`. Contracts live in `packages/schema`; an IPC change goes into the preload, `ipc-contract.cjs` and `electron-api.d.ts`.
- A user-visible change needs a line under `## [Unreleased]` in `CHANGELOG.md`.

## Where things live

- `apps/backend/src`: `http/routes` → `services` → `provider/runtime` → `persistence`. New provider work goes to `provider/runtime`; `provider/adapters`, `adapter.ts`, `registry.ts` and `service.ts` are frozen.
- `apps/ui/src`: `components` and `hooks` → `lib` (logic and zustand stores) → `services` (transport). The shipped design is the `affectUI` branch (`lib/ui-preview.ts`) with its views in `preview/`. The classic UI, the other branch, shows only in development with `?ui=classic`, but a unit test renders it unless it mocks `@/lib/ui-preview`.
- `apps/shell`: Electron main and preload, CommonJS. Its tests are `scripts/*.test.mjs`.
- `apps/mobile/src`: has its own copy of some client logic. A fix in `apps/ui/src/lib` often has a twin in `apps/mobile/src/lib`.

Tests sit next to the source file as `<name>.test.ts`.

## Commands

Run them in the repository root, one heavy command at a time.

| Task | Command |
| --- | --- |
| Check your change: format, lint, types, nearest tests | `npm run check:changed` (about a minute; it says what it left out) |
| One test file of any app | `npx vitest run apps/ui/src/lib/chat-store.test.ts` |
| One phone component test (`.test.tsx`) | `npm run test:components -w @betterc0de/mobile src/__tests__/<name>.test.tsx` |
| One script or shell test | `node --test scripts/window-state.test.mjs` |
| Types | `npm run typecheck` (UI only), `typecheck:backend`, `typecheck:shell`, `typecheck:mobile` |
| Format the changed files | `npm run format:changed` |

`npm test` runs the UI suite only. `npm run verify:source` runs everything and takes 8 to 12 minutes; leave it to CI unless asked. `npm run test:gates` takes seconds and checks the backend's line limits and contracts. When several agents work on one machine, set `VITEST_MAX_WORKERS=2`.

Run `npm run worktree:link` in a new `git worktree`: it links the installed packages and builds the shared schema in seconds. Never link or junction `node_modules` yourself. `@betterc0de/schema` would come from the other checkout, and on Windows `git worktree remove` deletes the files behind a junction.

## Traps

- `Cannot find module '@betterc0de/schema'` or hundreds of type errors in the backend: run `npm run build:schema`. Vitest reads the schema's source; the backend's types and `scripts/*.test.mjs` read `packages/schema/dist`.
- Some tests read source text and fail on a rename, an import or a line count; see [Tests that read the source](docs/development/ci.md#tests-that-read-the-source).
- `editor-html.ts` and `terminal-html.ts` in `apps/mobile/src` are generated (`npm run mobile:pages`) and have lines of up to 650,000 characters. Do not print or edit them.
- PowerShell does not expand `dir/*.ts` for `rg`: use `rg -g "*.ts" pattern apps/ui`. `{a,b}` is a parser error there. Exit code 1 from `rg` means no match.
- Any Node version in `engines` is fine for local checks. Only packaging and `release:check` need the one in `.nvmrc`.
