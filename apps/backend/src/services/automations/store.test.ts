import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { AUTOMATIONS_FILE, FileAutomationStore } from "./store"

describe("an automations.json with an entry that cannot be read", () => {
  let home: string

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "bc-automations-"))
  })
  afterEach(() => {
    fs.rmSync(home, { recursive: true, force: true })
  })

  const copies = () =>
    fs
      .readdirSync(home)
      .filter((name) => name.startsWith(`${AUTOMATIONS_FILE}.unreadable-`))
  const write = (automations: unknown[]) => {
    const content = JSON.stringify({ version: 1, automations })
    fs.writeFileSync(path.join(home, AUTOMATIONS_FILE), content)
    return content
  }

  it("keeps one copy however often the app starts", () => {
    const content = write([{ id: "from-a-newer-version" }])
    for (let start = 0; start < 3; start++)
      expect(new FileAutomationStore(home).load().automations).toEqual([])
    expect(copies()).toHaveLength(1)
    expect(fs.readFileSync(path.join(home, copies()[0]!), "utf8")).toBe(content)
    expect(fs.readFileSync(path.join(home, AUTOMATIONS_FILE), "utf8")).toBe(
      content
    )
  })

  it("keeps a copy of every different content", () => {
    write([{ id: "first" }])
    new FileAutomationStore(home).load()
    write([{ id: "second" }])
    new FileAutomationStore(home).load()
    expect(copies()).toHaveLength(2)
  })
})
