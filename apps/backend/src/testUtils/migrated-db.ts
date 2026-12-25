import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { openDatabase, type Db } from "../persistence/db"
import { runMigrations } from "../persistence/migrations"

let template: Buffer | null = null

/** One fully migrated database file, made on the first call in a test file. */
function migratedTemplate(): Buffer {
  if (template) return template
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "bc0de-template-"))
  try {
    const file = path.join(directory, "template.sqlite")
    const db = openDatabase(file)
    runMigrations(db)
    // Until the last connection closes, part of the data is in the -wal file.
    db.close()
    template = fs.readFileSync(file)
    return template
  } finally {
    fs.rmSync(directory, { recursive: true, force: true })
  }
}

/**
 * A new migrated database at `file`, from a copy instead of all migrations.
 * For tests that only need the current schema; a test about migrations or an
 * older schema calls `openDatabase` and `runMigrations` itself.
 */
export function openMigratedDatabase(file: string): Db {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, migratedTemplate(), { flag: "wx" })
  const db = openDatabase(file)
  runMigrations(db)
  return db
}
