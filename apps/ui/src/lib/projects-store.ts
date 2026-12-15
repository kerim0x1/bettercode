import { listProjects, type ProjectSummary } from "@/services/backend/coreApi"

const PROJECTS_CACHE_TTL_MS = 30_000

let cachedProjects: ProjectSummary[] | null = null
let cachedAt = 0
let inFlight: Promise<ProjectSummary[]> | null = null

/** Synchronously peek the last loaded projects list (empty if never loaded). */
export function getCachedProjects(): ProjectSummary[] {
  return cachedProjects ?? []
}

/**
 * Load registered projects with a 30s cache and single-flight deduplication so
 * the folder switcher, search dialog and automations page share one read.
 */
export function loadProjectsCached(
  options: { force?: boolean } = {}
): Promise<ProjectSummary[]> {
  const { force = false } = options
  if (inFlight && !force) return inFlight
  if (
    !force &&
    cachedProjects !== null &&
    cachedAt > 0 &&
    Date.now() - cachedAt < PROJECTS_CACHE_TTL_MS
  ) {
    return Promise.resolve(cachedProjects)
  }
  const run: Promise<ProjectSummary[]> = listProjects()
    .then((rows) => {
      const normalized = Array.isArray(rows) ? rows : []
      // Only the most recent request can publish after a refresh or reset.
      if (inFlight !== run) return inFlight ?? cachedProjects ?? normalized
      cachedProjects = normalized
      cachedAt = Date.now()
      return normalized
    })
    .finally(() => {
      if (inFlight === run) inFlight = null
    })
  inFlight = run
  return run
}

/** Drop freshness so the next consumer reloads projects from the backend. */
export function invalidateProjectsCache(): void {
  inFlight = null
  cachedAt = 0
}

/** Reset cached projects state (for tests). */
export function resetProjectsCache(): void {
  cachedProjects = null
  cachedAt = 0
  inFlight = null
}
