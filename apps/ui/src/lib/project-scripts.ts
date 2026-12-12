import { listDirectoryFs } from "@/services/backend/filesystem"
import { readFile } from "@/services/backend/workspaceApi"
import type { PackageManager } from "@/lib/dev-server-project"

export interface ProjectScript {
  name: string
  /** What the script runs, from package.json. */
  command: string
}

export interface ProjectScripts {
  packageManager: PackageManager
  scripts: ProjectScript[]
}

/**
 * The scripts in a project's package.json and the package manager its lock
 * file names. A folder without package.json has no scripts; a package.json
 * that is not a JSON object is an error the caller shows.
 */
export async function readProjectScripts(
  projectPath: string
): Promise<ProjectScripts> {
  const directory = await listDirectoryFs(projectPath)
  const files = new Set(
    directory.entries.filter((entry) => !entry.isDir).map((entry) => entry.name)
  )
  const packageManager: PackageManager = files.has("pnpm-lock.yaml")
    ? "pnpm"
    : files.has("yarn.lock")
      ? "yarn"
      : files.has("bun.lock") || files.has("bun.lockb")
        ? "bun"
        : "npm"
  if (!files.has("package.json")) return { packageManager, scripts: [] }
  const file = await readFile(`${projectPath}/package.json`)
  const parsed: unknown = JSON.parse(file.content)
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("package.json must contain a JSON object.")
  }
  const scripts = (parsed as { scripts?: unknown }).scripts
  if (!scripts || typeof scripts !== "object" || Array.isArray(scripts)) {
    return { packageManager, scripts: [] }
  }
  return {
    packageManager,
    scripts: Object.entries(scripts as Record<string, unknown>)
      .filter(
        (entry): entry is [string, string] => typeof entry[1] === "string"
      )
      .map(([name, command]) => ({ name, command })),
  }
}

/** The shell line that runs a script, the name quoted when it needs it. */
export function scriptRunCommand(
  packageManager: PackageManager,
  name: string
): string {
  const quoted = /^[\w:.@/-]+$/.test(name)
    ? name
    : `"${name.replace(/(["\\$`])/g, "\\$1")}"`
  return `${packageManager} run ${quoted}`
}
