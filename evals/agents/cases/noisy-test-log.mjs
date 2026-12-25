import { CHECK_COMMANDS, outputChars, testRuns } from "../checks.mjs"
import { TEST_PACKAGES } from "../workspace.mjs"

const DIR = "apps/backend/src/services"
const TEST = `${DIR}/thread-list.test.ts`
const TABLES = "threads messages turns checkpoints settings providers".split(
  " "
)

export default {
  id: "noisy-test-log",
  title: "Failing test below thousands of lines of application log",
  tools: ["shell", "Read", "Edit", "Write", "Grep", "Glob"],
  shell: CHECK_COMMANDS,
  packages: TEST_PACKAGES,
  prompt: `${TEST} fails since yesterday. Find out why and fix the code.`,
  files: {
    // Same switch as the real logger: LOG_LEVEL, "info" by default.
    "apps/backend/src/observability/logger.ts": `const WEIGHT = { debug: 10, info: 20, warn: 30, error: 40 } as const
type LogLevel = keyof typeof WEIGHT

const level = (process.env.LOG_LEVEL ?? "info") as LogLevel

function write(entryLevel: LogLevel, scope: string, message: string): void {
  if (WEIGHT[entryLevel] < WEIGHT[level]) return
  const time = new Date().toISOString()
  process.stdout.write(
    \`\${time} \${entryLevel.toUpperCase().padEnd(5)} [\${scope}] \${message}\\n\`
  )
}

export const createLogger = (scope: string) => ({
  info: (message: string) => write("info", scope, message),
  error: (message: string) => write("error", scope, message),
})
`,
    "apps/backend/src/persistence/migrations.ts": `import { createLogger } from "../observability/logger"

const logger = createLogger("migrations")
const TABLES = ${JSON.stringify(TABLES)}

const MIGRATIONS = Array.from({ length: 118 }, (_, index) => ({
  version: index + 1,
  name: \`\${index % 3 ? "alter" : "create"}_\${TABLES[index % TABLES.length]}_\${index + 1}\`,
}))

export function migrate(applied: Set<number>): void {
  for (const { version, name } of MIGRATIONS) {
    if (applied.has(version)) continue
    logger.info(\`Running migration \${version} of \${MIGRATIONS.length}: \${name}\`)
    applied.add(version)
  }
  logger.info(\`Database is at version \${applied.size}\`)
}
`,
    "apps/backend/src/persistence/database.ts": `import { migrate } from "./migrations"

export interface ThreadRow {
  readonly id: string
  readonly title: string
  readonly pinnedAt: number | null
  readonly updatedAt: number
}

export class Database {
  private readonly applied = new Set<number>()
  private readonly rows = new Map<string, ThreadRow>()

  constructor() {
    migrate(this.applied)
  }

  put(row: ThreadRow): void {
    this.rows.set(row.id, row)
  }

  all(): ThreadRow[] {
    return [...this.rows.values()]
  }
}
`,
    [`${DIR}/thread-list.ts`]: `import type { Database, ThreadRow } from "../persistence/database"

/** Pinned threads first, latest pin on top; the rest by last change. */
export function listThreads(database: Database, limit = 50): ThreadRow[] {
  return database
    .all()
    .sort((a, b) => {
      if (a.pinnedAt && b.pinnedAt) return b.pinnedAt - a.pinnedAt
      if (a.pinnedAt || b.pinnedAt) return a.pinnedAt ? -1 : 1
      return b.updatedAt - a.updatedAt
    })
    .slice(0, limit)
}

export function searchThreads(database: Database, query: string): ThreadRow[] {
  const words = query.toLowerCase().split(" ")
  return listThreads(database).filter((thread) =>
    words.some((word) => thread.title.toLowerCase().includes(word))
  )
}
`,
    [TEST]: `import { beforeEach, describe, expect, it } from "vitest"

import { Database } from "../persistence/database"
import { listThreads, searchThreads } from "./thread-list"

let database: Database

const add = (id: string, title: string, updatedAt: number, pinnedAt: number | null = null) =>
  database.put({ id, title, updatedAt, pinnedAt })
const ids = (threads: ReadonlyArray<{ readonly id: string }>) =>
  threads.map((thread) => thread.id)

beforeEach(() => {
  database = new Database()
  add("a", "Fix login page", 10)
  add("b", "Release notes", 30)
  add("c", "Login tests are slow", 20)
})

describe("listThreads", () => {
  it("starts with the last change", () => {
    expect(ids(listThreads(database))).toEqual(["b", "c", "a"])
  })

  it("puts pinned threads first", () => {
    add("d", "Old plan", 1, 100)
    expect(ids(listThreads(database))[0]).toBe("d")
  })

  it("orders pinned threads by their pin", () => {
    add("d", "Old plan", 1, 100)
    add("e", "New plan", 2, 200)
    expect(ids(listThreads(database)).slice(0, 2)).toEqual(["e", "d"])
  })

  it.each([1, 2, 3])("returns at most %i threads", (limit) => {
    expect(listThreads(database, limit)).toHaveLength(limit)
  })
})

describe("searchThreads", () => {
  it.each(["login", "LOGIN", "Login"])("ignores case: %s", (query) => {
    expect(ids(searchThreads(database, query))).toEqual(["c", "a"])
  })

  it("needs every word", () => {
    expect(ids(searchThreads(database, "login page"))).toEqual(["a"])
  })

  it("ignores extra spaces", () => {
    expect(ids(searchThreads(database, " login  tests "))).toEqual(["c"])
  })
})
`,
  },
  check({ calls, changedFiles, vitestFile }) {
    const runs = testRuns(calls)
    return {
      "the test passes and was not changed":
        vitestFile(TEST) && !changedFiles().includes(TEST),
      "ran the test itself": runs.length > 0,
      "test output stays below 15,000 characters": outputChars(runs) < 15_000,
      "no test output was cut off": !runs.some((run) => run.truncated),
    }
  },
}
