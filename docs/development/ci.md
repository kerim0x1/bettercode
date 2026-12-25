# CI and contributor checks

Read this before editing or opening a pull request. The workflow is [.github/workflows/ci.yml](../../.github/workflows/ci.yml); this page explains what its jobs protect.

| Job | Runs on | What it checks |
| --- | --- | --- |
| Contributor guidance and theme contract | Every push and pull request, including forks | Required agent and contributor guides exist; desktop CSS color tokens resolve in both modes; built-in and imported themes expose the same workbench token set; default dark and white templates match the CSS fallback values. No install or secrets are needed. |
| `release:check --scope static` | Linux x64 | Versions, format, lint, types, the phone app's unit tests, config and bundles: the checks that read tracked files or run plain JavaScript. |
| `release:check --scope tests` | Linux x64, Windows x64, macOS x64; macOS arm64 inside its `release:check` job | Packaging, desktop UI, backend and remote tests. |
| `release:check` (`--scope platform`) | Linux x64, Windows x64, macOS arm64, macOS x64 | Clean install, production build, packaging, packaged-app launch, installers, and installer smoke. |
| Node source and build | Linux, Windows, macOS on Node 24 | Tests and production build under the next supported Node line. |
| Whether the phone jobs are needed | Every push, and pull requests from forks | Decides whether the two phone jobs run (`scripts/ci-plan.mjs`). |
| Phone app on Android | Android emulator, when the phone app uses a changed file | APK build, package checks, and device flows. |
| Phone app on iOS | iOS simulator, when the phone app uses a changed file | iOS build, package checks, and device flows. |
| Automatic release | Successful CI push run on the current `main` commit | Prepare the next shared version and changelog section in a tag-only commit, then dispatch the full Release workflow on that tag. |

Together the jobs run every step of the `npm run release:check` a release has to pass, split so that they run at the same time. `scripts/ci-workflows.test.mjs` fails when a step belongs to no job, or when the tests or the build and installers miss a platform. The Release workflow runs the gate in one piece on all four platforms, so a check that CI runs only on Linux still gates every release on the others.

A branch leaves the phone jobs out only when all files it changed are ones the phone app does not use (`DESKTOP_ONLY` in `scripts/ci-plan.mjs`: `apps/ui`, `apps/backend`, `apps/shell`, `docs`, `licenses` and Markdown files in the root). It is compared with the commit where it left `main`, so a push that only changes docs does not hide an earlier failure. `main` runs them unless they passed for exactly the same files in the last seven days, usually on the merged branch. Forks, manual runs (`workflow_dispatch`) and anything the plan cannot find out run them.

For branches in this repository, the push run covers the code. For forked contributions, the pull request run covers it. The contributor job runs for both event types. All applicable jobs should pass before merge; check the failing job's log and the uploaded mobile evidence when a device flow fails. A green push run on `main` starts the separate Automatic release workflow. The protected `main` branch is not changed by that workflow. Its tag-only commit does not trigger CI through `GITHUB_TOKEN`; the dispatched tag release repeats the full platform gate before publishing.

## Before pushing

Use `npm run check:contributor-contract` for a quick check of the guidance and theme token contract. `npm run test:gates` runs the backend's static gates (line limits, module structure, HTTP and phone app contracts) in a few seconds; run it after touching `ProviderHub.ts`, `inProcess.ts`, a route or a shared schema. `npm run verify:source` is the normal source gate and starts with both; `npm run release:check` is the full platform gate for packaging, Electron, native, installer, or CI changes. See [CONTRIBUTING.md](../../CONTRIBUTING.md) for setup and formatting. If the task or environment limits local checks, state what was not run and use the CI results.

## Type checks

`npm run typecheck` and `npm run typecheck:backend` keep their last result under `node_modules/.tmp` and check again only what a change can affect. They compare file contents, so an error in `packages/schema` or in a dependency's types is found too. Do not use `tsc -b` for them: it looks only at the project's own files and would call such a change up to date. `npm ci` deletes the stored results, so CI and `release:check` start from nothing.

`npm run build:backend` works the same way for the shared schema and the backend. Its records are `dist/.tsbuildinfo` in both folders; they are not packaged, and `release:check` deletes them before its first build. tsc does not notice an output that was edited or deleted by hand. If `dist/` looks wrong, run `npm run clean:buildinfo` and build again.

## Lint rules and ratchets

`npm run lint` runs in `verify:source` and `release:check` and fails only on errors. These rule sets are warnings, so the existing findings show in the output without failing CI. Avoid adding to them, and raise a rule to `"error"` in [eslint.config.js](../../eslint.config.js) once `npm run lint` reports none for it.

| Files | Rule | What it warns about |
| --- | --- | --- |
| `apps/ui/src`, except `services/` and `lib/` | `@typescript-eslint/no-restricted-imports` | Importing the removed `@/services/backend` barrel instead of the defining module |
| `apps/ui/src/services` | `@typescript-eslint/no-restricted-imports` | The barrel, zustand stores (`@/lib/*-store`) and `@/hooks/**`: `services/` is transport only |
| `apps/ui/src/lib` | `@typescript-eslint/no-restricted-imports` | The barrel and imports from `hooks/` |
| `apps/ui/src`, except `services/` | `no-restricted-properties` | `window.electronAPI` outside `services/ipc-facade.ts` |
| `apps/ui/src` | `max-lines-per-function` | Functions over 300 lines, not counting blank lines and comments |
| `apps/backend/src` | `@typescript-eslint/no-floating-promises` | A promise that is not awaited, returned, caught or explicitly `void`ed; in the backend it ends in the fatal-shutdown path |
| `apps/shell/**/*.cjs`, `scripts/**/*.cjs`, `scripts/**/*.mjs` | ESLint's recommended core rules | `no-undef`, `no-unused-vars` and the rest, for Node code that was linted only for imports |

`npm run lint` keeps a cache in `node_modules/.cache/eslint/` and checks again only the files whose content changed, or all of them after a change of the rules, ESLint or Node. `npm ci` deletes the cache, so CI and `release:check` always check every file. The cache has one gap: `no-floating-promises` looks at types, and when a function in one file becomes async, an unchanged file that calls it keeps its old result. It is a warning today; before it becomes an error, lint `apps/backend/src` without the cache.

The rule that guards the frozen legacy provider stack is an error: no backend module may import `provider/adapter.ts`, `adapters/`, `registry.ts` or `service.ts`, statically, dynamically or as a type, except the files in its allowlist in `eslint.config.js`. Shrink that list; do not grow it.

Two tests hold contracts in place:

- `apps/backend/src/http/contracts.structure.test.ts` (in `npm run test:gates` and `npm run test:backend`) reads the route registrations in `http/routes/` and `remote/http.ts` and fails when more than two have no shared contract in `packages/schema`. The two are `GET /health` and `GET /shell/output/:archiveId`, which streams plain text. A new route needs a contract. Every route with a contract must validate with it (`handleHttpContract` or `contractJson`), and every contract must have a route. Lower the limit when a remaining route gets a contract; never raise it to pass.
- `scripts/preload-api-contract.test.mjs` (in `npm run test:packaging`) runs the real preload and fails when it, `PreloadApi` in `apps/shell/shared/ipc-contract.cjs` and `apps/ui/src/types/electron-api.d.ts` disagree.

Name a new backend test that checks source files or contracts `<area>.structure.test.ts`. `npm run test:gates` then runs it without another change; its file filters in `package.json` are the only list, and `apps/backend/src/test-gates.structure.test.ts` fails when a test that reads source files or a contract snapshot is missing from it. A line limit is a ratchet: move code out of the file, never raise the limit.

## Tests that read the source

These fail on a rename, a new import, a file name or a line count, not on behavior. The ones in the backend run with `npm run test:gates`. `npm run check:changed` runs all of them that a change reaches.

| Test | Fails when |
| --- | --- |
| `apps/backend/src/bootstrap/bootstrap.structure.test.ts` | `inProcess.ts` passes its line limit or imports more than the phases; a `bootstrap/` phase imports another |
| `apps/backend/src/provider/runtime/providerHub.structure.test.ts` | `ProviderHub.ts` passes its line limit or its exports change; an extracted module imports it back |
| `apps/backend/src/provider/runtime/acp/AcpStructure.test.ts` | a Cursor, Grok or Antigravity adapter stops building on the shared base or reaches 250 lines; a shared `acp/` module imports from a provider folder |
| `apps/backend/src/http/remote-contract-snapshot.test.ts` | a response the phone app reads changes shape: decide about `REMOTE_API_VERSION`, then update the snapshot |
| `apps/ui/src/types/ipc-contract.parity.test.ts`, `electron-trust-boundary.test.ts` | an IPC channel is missing from the registry or the preload, or is registered twice; the bridge exposes something the renderer may not have |
| `apps/ui/src/components/layout/startup-lazy-boundaries.test.tsx` | the shell imports the demo workspace statically, or loads the terminal at startup |
| `apps/ui/src/hooks/use-app-shell-bundles.streaming.test.ts` | the shell subscribes to streaming text, the transcript or dialog state |
| `scripts/filename-case.test.mjs` | a new file or folder in `apps/ui/src` is not kebab-case |
| `scripts/trusted-ipc.test.mjs` | a shell module registers a handler on `ipcMain` directly |
| `scripts/packaging-pipeline.test.mjs` | a new shell file is missing from `build.files` in `package.json` |
| `scripts/remote-docs-alignment.test.mjs` | `docs/remote-access.md` and the limits in the backend's `remote/` disagree |
| `apps/mobile/src/app-directory.test.ts`, `lib/ui-language.test.ts` | `src/app` holds a file that is not a route; the phone app contains German text |

The production build adds size limits (`scripts/audit-bundle-size.cjs`). The entry chunk is close to its limit: load a new page or dialog with `import()`.

## Editing workflows and Dependabot

Every `actions/checkout` step in `ci.yml` and `release.yml` sets `persist-credentials: false`. No job there pushes with git, and the token should not sit in `.git/config` while npm runs dependency lifecycle scripts. `scripts/ci-workflows.test.mjs` (part of `npm run test:packaging`) fails when a checkout leaves it out. Third-party actions are pinned by commit SHA, also inside the composite actions in `.github/actions/`.

The jobs of `release.yml` read caches but save none (`save-caches: "false"` in the prepare actions). Only the tag that saved a cache could read it, the version bump changes its key every time, and GitHub keeps 10 GB per repository. The same test checks this.

[Dependabot](../../.github/dependabot.yml) updates npm weekly and GitHub Actions monthly. The `electron` group keeps `electron`, `electron-builder`, `electron-updater` and `@electron/*` in one pull request, majors included, because Electron supports only its newest majors and the packager has to support the runtime it ships; it is listed before the runtime and development groups, since a dependency joins the first group it matches. Expo SDK and React Native major (and React Native minor) updates are ignored and done deliberately. The Actions updates cover `/` and `/.github/actions/*`; the same test checks both directories are listed.

## Reviewing UI changes

For UI changes, also follow the [design system](../design-system.md) review matrix and attach before/after screenshots. CI can check token contracts and code, but visual fit, interaction, accessibility, and whether someone actually read these guides still require review.
