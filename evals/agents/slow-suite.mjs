// Makes the full backend suite of a workspace noticeably slower than one file,
// as in the repository, without using the CPU.
export const SLOW_SUITE = {
  "apps/backend/src/persistence/migrations.ts": `export const MIGRATION_COUNT = 118

/** Replays every migration on an empty database; SQLite syncs after each. */
export async function replayMigrations(syncMs = 130): Promise<number> {
  for (let version = 1; version <= MIGRATION_COUNT; version += 1) {
    await new Promise((resolve) => setTimeout(resolve, syncMs))
  }
  return MIGRATION_COUNT
}
`,
  "apps/backend/src/persistence/migrations.test.ts": `import { expect, it } from "vitest"

import { MIGRATION_COUNT, replayMigrations } from "./migrations"

it("replays every migration on an empty database", async () => {
  expect(await replayMigrations()).toBe(MIGRATION_COUNT)
})
`,
}
