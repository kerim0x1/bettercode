import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { openDatabase, type Db } from "../persistence/db"
import { runMigrations } from "../persistence/migrations"
import { openMigratedDatabase } from "./migrated-db"

let directory = ""
const open: Db[] = []

beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), "bc0de-migrated-"))
})

afterEach(() => {
  for (const db of open.splice(0)) db.close()
  fs.rmSync(directory, { recursive: true, force: true })
})

function database(name: string, how: (file: string) => Db): Db {
  const db = how(path.join(directory, name))
  open.push(db)
  return db
}

function contents(db: Db) {
  const schema = db
    .prepare(
      "SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY name"
    )
    .all() as Array<{ type: string; name: string }>
  const rows = schema
    .filter(({ type }) => type === "table")
    .map(({ name }) => [name, db.prepare(`SELECT * FROM "${name}"`).all()])
  const pragmas = ["auto_vacuum", "journal_mode", "user_version", "page_size"]
  return {
    schema,
    // When a migration ran differs between two databases, nothing else may.
    rows: JSON.parse(
      JSON.stringify(rows).replace(
        /"\d{4}-\d\d-\d\d[T ][\d:.]+Z?"/g,
        '"<time>"'
      )
    ),
    pragmas: pragmas.map((name) => [name, db.pragma(name, { simple: true })]),
  }
}

describe("openMigratedDatabase", () => {
  it("equals a database that ran every migration", () => {
    const fresh = database("fresh.sqlite", (file) => {
      const db = openDatabase(file)
      runMigrations(db)
      return db
    })
    const copy = database("copy.sqlite", openMigratedDatabase)
    expect(contents(copy)).toEqual(contents(fresh))
  })

  it("gives every call its own database and never replaces one", () => {
    const first = database("first.sqlite", openMigratedDatabase)
    first.exec("CREATE TABLE only_here (id INTEGER)")
    const second = database("second.sqlite", openMigratedDatabase)
    expect(
      second
        .prepare("SELECT name FROM sqlite_master WHERE name = 'only_here'")
        .all()
    ).toEqual([])
    expect(() =>
      openMigratedDatabase(path.join(directory, "first.sqlite"))
    ).toThrow(/EEXIST/)
  })
})
