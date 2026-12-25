# Develop BetterC0de

[Project home](../../README.md) · [Contributing](../../CONTRIBUTING.md) · [Architecture](../architecture/overview.md)

For a first-time installation, supported Node versions, `mise`, npm registry errors, and native dependency troubleshooting, start with the [installation and setup guide](../../INSTALL.md).

## Requirements

- Node.js **22.23.2**, pinned in `.nvmrc` and `.node-version`; CI and releases use exactly this version. Node 22.15+ and Node 24 are supported for development. npm 10.9 or newer.
- Git and a desktop environment for running Electron.
- A supported AI provider account or API connection to use AI features. Building and running the test suites does not require provider credentials.
- Native build tools: Python 3.10+ with Visual Studio 2022 Build Tools (Desktop development with C++) on Windows, Xcode Command Line Tools on macOS, or `build-essential`/`gcc-c++`, `make` and Python 3 on Linux. Linux packaging also needs `rpm` and `xvfb`.

[INSTALL.md](../../INSTALL.md#requirements-for-a-source-checkout) has the full list with install commands.

## Install and run

```sh
git clone https://github.com/kerim0x1/bettercode.git
cd bettercode
npm ci
npm run dev
```

Run commands from the repository root. `npm ci` uses the committed lockfile. The postinstall hook aligns SQLite's native binding with your local Node runtime. Development builds the schema and backend, then starts the schema and backend watchers, Vite, and Electron.

The package manifests keep `private: true` to prevent accidental npm publishing. This setting does not control the GitHub repository's visibility or its source-code license.

If you have a dependency checkout from another Node version, reinstall using the supported runtime. Avoid copying `node_modules` between operating systems or between unrelated checkouts.

### Git worktrees

A new `git worktree` has no packages. `npm run worktree:link` links those of the main checkout and builds the shared schema in a few seconds, without a second install of about 5 GB. It refuses when the branch needs other package versions, and on Windows it needs Developer Mode for symbolic links. In both cases run `npm ci` in the worktree instead, also before you package or change a dependency there.

Do not link or junction the whole `node_modules` folder: `@betterc0de/schema` then comes from the main checkout, so you test another branch. On Windows, `git worktree remove` also deletes the files behind a junction, which empties the main checkout's `node_modules`. If a worktree has junctions, delete them first (`npm run worktree:link unlink`). Use one worktree per person or agent that edits at the same time.

## Repository layout

| Directory | Purpose |
| --- | --- |
| `apps/ui` | React desktop interface, editor, agent views, and canvas. |
| `apps/shell` | Electron main process, preload bridges, desktop integrations, and packaging resources. |
| `apps/backend` | Node backend, persistence, providers, orchestration, and HTTP/WebSocket APIs. |
| `apps/mobile` | Expo companion app for connecting to the desktop. |
| `packages/schema` | Shared types, validation, and public contracts. |
| `packages/util` | Shared utilities. |
| `scripts` | Build, packaging, verification, and smoke-test tools. |
| `evals` | Small tasks that measure how well a [coding agent](../../evals/agents/README.md) works with the instructions in this repository. |
| `remotion` | Optional local video/demo compositions; the directory is Git-ignored, while its supporting scripts stay tracked. |
| `docs` | Architecture, remote-access, development, and release documentation. |

The source export intentionally excludes installed dependencies, build outputs, local agent configurations, reference checkouts, private runtime data, and internal audit work files.

## Verify a change

```sh
npm run verify:source    # fast: versions, type-checks, format check, lint, all test suites
npm run release:check    # full gate: clean install through installers (see below)
```

The source gate checks workspace versions, builds the backend and shared schema, checks desktop/backend/shell/mobile/demo types, runs the format check on changed TS/TSX files, runs lint, and executes packaging, UI, backend, and mobile tests.

`npm run release:check` is what every release passes, on Linux, Windows and both Mac architectures. CI runs the same steps on every push and pull request, split over jobs with `--scope` ([ci.md](ci.md)):

| Step | What it runs |
| --- | --- |
| preflight | Node version against `.nvmrc`/`engines`, npm, git, platform packaging tools, and that no BetterC0de is running when the packaged app will be started |
| install | `npm ci` from the lockfile |
| versions, format, lint | `check:versions`, `format:check`, `lint` |
| typecheck | schema/backend build, then UI, backend, shell, mobile and demo type-checks |
| test | packaging (`node:test`), UI, backend and mobile suites, and the phone app's network client against a real backend (`test:e2e:remote`) |
| build | production build with bundle budgets, backend start-up/memory budgets (`perf:backend`), mobile app config, native-dependency and bundle checks (`mobile:check`) |
| mobile-android | the phone app's APK (throwaway key), its checks, and the device tests on an emulator; skipped without JDK 17 and the Android SDK |
| mobile-ios | the phone app for the iOS simulator, its checks, and the device tests; macOS with Xcode only |
| package | Electron native rebuild, unpacked package, package size budgets |
| smoke | launches the packaged app: backend health, renderer mounted, no fatal diagnostics |
| installers | installers built from that exact app, plus checksums |
| installer-smoke | install → launch → uninstall on the host (CI only by default) |

`--list`, `--until <step>`, `--from <step>`, `--mobile <auto|android|ios|all|none>`, `--scope <static|tests|platform>`, `--skip-install` and `--installer-smoke` control a run; see `npm run release:check -- --help`. The scripts live in `scripts/release-check.mjs`, `scripts/packaged-startup-smoke.mjs` and `scripts/installer-smoke.mjs`; the phone app's in `scripts/mobile-android.mjs` and `scripts/mobile-ios.mjs` ([mobile.md](mobile.md)).

While you work, `npm run check:changed` checks only what your change can break: format and lint of the changed files, the types of their projects and the tests nearest to them, usually in about a minute. `npm run check:changed <file>…` limits it to some files, `npm run check:changed all-tests` runs every test that reaches the change. It ends with a list of what it left to the full gate.

One test file of any app runs with `npx vitest run <path>` in the repository root; a phone component test (`.test.tsx`) with `npm run test:components -w @betterc0de/mobile src/__tests__/<name>.test.tsx`.

For a focused edit, use the relevant scripts: `npm test`, `npm run test:backend`, `npm run test:mobile`, `npm run test:e2e:remote` (the phone app's network client against a real backend), or `npm run test:packaging`. The optional local video compositions have a separate `npm run typecheck:remotion` check; it skips cleanly when the ignored `remotion/` directory is absent.

## Build desktop packages

| Build host | Command | Outputs |
| --- | --- | --- |
| Windows | `npm run build:win` | Windows installer. |
| macOS | `npm run build:mac` | macOS DMG and ZIP targets. |
| Linux | `npm run build:linux` | Configured Linux packages. |

Each command runs `npm run build`, then the `package`, `smoke` and `installers` steps of `release:check`: the same pipeline CI uses, without the clean install, tests or phone app. The packaged app is launched before its installers are built. `npm run package` does the same for whichever OS it runs on, and `npm run package:dir` stops after the launch, without installers.

Artifacts are written to `release/`. These local commands explicitly disable publishing. Packaging rebuilds native modules for Electron and then restores the development dependency setup. Close apps using this checkout before packaging so native files are not locked.

Build and test on the target operating system and architecture: packaging always targets the host, so `build:mac` on Windows fails in preflight instead of producing the wrong packages, and a Mac build packages only its own architecture. Releases are unsigned by decision; see [code signing](code-signing.md). See the [release checklist](../release-checklist.md) for the maintainer workflow.

Fork maintainers must change the repository/publishing target in `package.json` and review app IDs, mobile bundle identifiers, diagnostic endpoints, and branding before distributing their own builds. The current package metadata points to `kerim0x1/bettercode`.

### AppImage catalog image

Linux packaging copies `apps/shell/build/com.betterc0de.ide.metainfo.xml` into the AppDir at `usr/share/metainfo/com.betterc0de.ide.metainfo.xml`, outside `app.asar`. The AppImage catalog reads the default image URL from this AppStream metadata. It points to the owner's `assets/betterc0de-website.png`, captioned as the website and project overview.

To change the catalog image, update the default screenshot URL in the metainfo file and keep the image publicly accessible. Publish a new AppImage with the metadata, then comment `/retest` on the catalog pull request. Updating the source or posting an image in a comment does not change metadata inside an existing release. The bot's test capture still records the application's actual startup window.

## Environment and local data

The app runs without a local environment file. `.env.example` documents optional settings; it is not automatically loaded into every Electron or backend process. Set variables in the shell or process launcher that starts the application.

The default desktop profile is `~/.betterc0de-dev` in development and `~/.betterc0de` in packaged builds. `BETTERC0DE_HOME` selects an alternative absolute profile directory. Use a separate profile when testing migrations or destructive scenarios.

### Diagnostics during development

Automatic crash reports and the usage ping are off unless turned on in **Settings → Privacy & Diagnostics**. Two environment variables force them off even when they are turned on there, for example in CI or on managed machines. Set them before starting the app.

PowerShell:

```powershell
$env:BETTERC0DE_DISABLE_PING = "1"
$env:BETTERC0DE_DISABLE_CRASH_REPORTS = "1"
npm run dev
```

macOS or Linux:

```sh
BETTERC0DE_DISABLE_PING=1 BETTERC0DE_DISABLE_CRASH_REPORTS=1 npm run dev
```

Manual **Send Report** remains available. The [product guide](../../PRODUCT_GUIDE.md#diagnostics-and-data) describes the payloads. CI sets these controls at workflow level.

The app keeps a redacted, rotating log in `<data dir>/logs/app.log` (`~/.betterc0de-dev/userdata/logs` during development); **Open logs folder** in the same settings section opens it.

Packaged builds keep DevTools closed. Start the app with `BETTERC0DE_ENABLE_DEVTOOLS=1` to allow them (F12 or Ctrl/Cmd+Shift+I). Development runs always allow them and open them at the start only with that variable: open DevTools make React's development build several times slower, so close them before you judge how fast the app feels.

## Mobile and optional demos

See [the mobile README](../../apps/mobile/README.md) for Expo development. The app configuration names the published app's Expo project; forks set `BETTERC0DE_EXPO_OWNER` and `BETTERC0DE_EAS_PROJECT_ID` for their own project and use their own bundle identifiers for distribution.

The `remotion/` source is intentionally kept local and ignored by Git. The tracked Remotion commands and typecheck helper remain in `package.json` and `scripts/` for maintainers who keep that optional project locally. Its dependencies have their own licensing requirements; see [third-party notices](../../THIRD_PARTY_NOTICES.md).

The [workspace reference](workspace-reference.md) preserves the detailed feature and implementation notes from the desktop source repository. This guide is the primary source for current contributor setup.
