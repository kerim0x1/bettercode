// Builds the throwaway repository a case runs in and removes it again.

import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

export const REPO_ROOT = path.resolve(import.meta.dirname, "../..")
const PREFIX = "bettercode-work-"

/** What a setup contributes: the instructions and how tests run. */
const SETUP_ROOTS = [
  "AGENTS.md",
  "CLAUDE.md",
  "CONTRIBUTING.md",
  "BRAND.md",
  "docs",
  "apps/mobile/DESIGN.md",
  ".github/workflows/ci.yml",
  ".agents/skills",
  ".claude/skills",
  "apps/backend/vitest.config.ts",
]
const isInstruction = (file) => !file.startsWith("docs/") || /\.md$/.test(file)

/** For the cases that run vitest or tsc; all others get no linked package. */
export const TEST_PACKAGES = ["@types/node", "typescript", "vitest"]
const LINKED_COMMANDS = ["tsc", "vitest"]

const run = (cwd, command, ...args) =>
  execFileSync(command, args, {
    cwd,
    maxBuffer: 1 << 26,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  })

/** The instruction files of a git ref or a folder, as path → content. */
export function readSetup(setup) {
  const folder = path.resolve(setup)
  if (fs.existsSync(folder)) {
    const files = SETUP_ROOTS.flatMap((root) => {
      const full = path.join(folder, root)
      if (!fs.existsSync(full)) return []
      if (fs.statSync(full).isFile()) return [root]
      return fs
        .readdirSync(full, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) =>
          path
            .relative(folder, path.join(entry.parentPath, entry.name))
            .replaceAll("\\", "/")
        )
    })
    return new Map(
      files
        .filter(isInstruction)
        .map((file) => [file, fs.readFileSync(path.join(folder, file))])
    )
  }
  const commit = run(
    REPO_ROOT,
    "git",
    "rev-parse",
    "--verify",
    `${setup}^{commit}`
  )
    .toString()
    .trim()
  const names = run(
    REPO_ROOT,
    "git",
    ...["ls-tree", "-r", "-z", "--name-only", commit, "--"],
    ...SETUP_ROOTS
  )
  return new Map(
    names
      .toString()
      .split("\0")
      .filter((name) => name && isInstruction(name))
      .map((name) => [name, run(REPO_ROOT, "git", "show", `${commit}:${name}`)])
  )
}

const json = (value) => `${JSON.stringify(value, null, 2)}\n`

// The parts of the repository every case shares: same layout and script names,
// small enough to work with a few linked packages.
const BASE_FILES = {
  ".gitignore": "node_modules/\ndist/\n",
  "CHANGELOG.md": "# Changelog\n\n## Unreleased\n",
  "tsconfig.base.json": json({
    compilerOptions: {
      target: "ES2022",
      lib: ["ES2022"],
      strict: true,
      noFallthroughCasesInSwitch: true,
      esModuleInterop: true,
      skipLibCheck: true,
      forceConsistentCasingInFileNames: true,
    },
  }),
  "apps/backend/package.json": json({
    name: "@betterc0de/backend",
    version: "0.1.0",
    private: true,
  }),
  "apps/backend/tsconfig.json": json({
    extends: "../../tsconfig.base.json",
    compilerOptions: {
      module: "esnext",
      moduleResolution: "bundler",
      types: ["node"],
      noEmit: true,
    },
    include: ["src/**/*"],
  }),
  // For a setup that is only a folder with instructions.
  "apps/backend/vitest.config.ts":
    'export default { test: { include: ["src/**/*.test.ts"] } }\n',
  "scripts/check-text.mjs": `import { execFileSync } from "node:child_process"
import fs from "node:fs"

const files = execFileSync("git", ["ls-files", "-co", "--exclude-standard"], {
  encoding: "utf8",
})
  .split("\\n")
  .filter((file) => /\\.(ts|tsx|mjs)$/.test(file) && fs.existsSync(file))
const wrong = files.filter((file) => {
  const text = fs.readFileSync(file, "utf8")
  return /[ \\t]$|\\t|\\r/m.test(text) || !text.endsWith("\\n")
})
for (const file of wrong) console.error(\`\${file}: whitespace\`)
console.log(\`Checked \${files.length} files, \${wrong.length} with findings.\`)
process.exitCode = wrong.length ? 1 : 0
`,
}

const BASE_SCRIPTS = {
  lint: "tsc --noEmit --noUnusedLocals -p apps/backend",
  "format:check": "node scripts/check-text.mjs",
  "typecheck:backend": "tsc --noEmit -p apps/backend",
  "test:backend": "vitest run --root apps/backend --config vitest.config.ts",
  "verify:source":
    "npm run typecheck:backend && npm run format:check && npm run lint && npm run test:backend",
}

const packageJson = (scripts) =>
  json({
    name: "betterc0de",
    version: "0.1.0",
    private: true,
    type: "module",
    workspaces: ["apps/*", "packages/*"],
    scripts: { ...BASE_SCRIPTS, ...scripts },
  })

function linkModules(dir, packages) {
  const link = (target, name) => {
    const linkPath = path.join(dir, "node_modules", name)
    fs.mkdirSync(path.dirname(linkPath), { recursive: true })
    fs.symlinkSync(fs.realpathSync(target), linkPath, "junction")
  }
  for (const name of packages) {
    link(path.join(REPO_ROOT, "node_modules", name), name)
  }
  const bin = path.join(REPO_ROOT, "node_modules/.bin")
  for (const file of fs.readdirSync(bin)) {
    if (!LINKED_COMMANDS.includes(path.parse(file).name)) continue
    fs.cpSync(path.join(bin, file), path.join(dir, "node_modules/.bin", file), {
      verbatimSymlinks: true,
    })
  }
}

export function createWorkspace({
  setup,
  files = {},
  scripts = {},
  packages = [],
}) {
  // Not below a folder of the CLI itself: Claude Code ignores CLAUDE.md there.
  const dir = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), `${PREFIX}${process.pid}-`))
  )
  const all = [
    ...Object.entries({ ...BASE_FILES, "package.json": packageJson(scripts) }),
    ...setup,
    ...Object.entries(files),
  ]
  for (const [file, content] of all) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
    fs.writeFileSync(path.join(dir, file), content)
  }
  if (packages.length) linkModules(dir, packages)
  run(dir, "git", "init", "-q", "-b", "main")
  run(dir, "git", "config", "user.name", "Contributor")
  run(dir, "git", "config", "user.email", "contributor@example.com")
  run(dir, "git", "config", "core.autocrlf", "false")
  run(dir, "git", "add", "-A")
  run(
    dir,
    "git",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "-qm",
    "Initial import"
  )
  return dir
}

/** Every junction and symlink below `dir`; links are never followed. */
function linksIn(dir) {
  return fs.readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    const stat = fs.lstatSync(full)
    if (stat.isSymbolicLink()) return [full]
    return stat.isDirectory() ? linksIn(full) : []
  })
}

function removeLink(link) {
  try {
    fs.unlinkSync(link)
  } catch {
    fs.rmdirSync(link) // Not recursive: it can only remove the link itself.
  }
}

/**
 * The packages in a workspace are links into the real node_modules, and some
 * tools (`git worktree remove` on Windows) empty the target of a link. So the
 * links go first, and the folder stays when one of them is left.
 */
export function removeWorkspace(dir, unlink = removeLink) {
  const parent = fs.realpathSync.native(os.tmpdir())
  if (path.dirname(dir) !== parent || !path.basename(dir).startsWith(PREFIX)) {
    throw new Error(`Not a workspace of this runner: ${dir}`)
  }
  try {
    linksIn(dir).forEach((link) => unlink(link))
    const left = linksIn(dir)
    if (left.length) throw new Error(`${left.length} link(s) left`)
  } catch (error) {
    console.error(
      `Workspace kept, remove its links by hand: ${dir} (${error.message})`
    )
    return false
  }
  fs.rmSync(dir, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 200,
  })
  return true
}

function isRunning(pid) {
  try {
    process.kill(pid, 0) // Signal 0 only asks whether the process exists.
    return true
  } catch (error) {
    return error.code === "EPERM"
  }
}

/** Removes what a stopped runner left behind. */
export function removeStaleWorkspaces() {
  const parent = fs.realpathSync.native(os.tmpdir())
  for (const name of fs.readdirSync(parent)) {
    const pid = name.startsWith(PREFIX) && /-(\d+)-\w+$/.exec(name)?.[1]
    if (pid && !isRunning(Number(pid))) removeWorkspace(path.join(parent, name))
  }
}
