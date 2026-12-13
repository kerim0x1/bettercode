import { describe, expect, it } from "vitest"
import {
  codexAccountAppSnapshot,
  searchCodexAppDirectory,
} from "./CodexAppDirectory"

function directoryApp(name: string, slug = "example", id = "app_123") {
  return {
    name,
    id,
    installUrl: "https://chatgpt.com/apps/" + slug + "/" + id,
    isAccessible: false,
    isEnabled: true,
    distributionChannel: "ECOSYSTEM_DIRECTORY",
    description: "Bearer private",
    labels: ["private"],
    appMetadata: { email: "private" },
  }
}

describe("Codex public app directory", () => {
  it.each([
    "Example: Editor",
    "Plan, Inc.",
    "Données & café: “Essai” (β)",
    "文書・画像！",
    "CI/CD",
  ])("preserves %s across the change from public to connected", (name) => {
    const row = directoryApp(name)
    const before = codexAccountAppSnapshot([row])
    const after = codexAccountAppSnapshot([{ ...row, isAccessible: true }])
    expect(searchCodexAppDirectory(before, "", 0)?.items[0]?.name).toBe(name)
    expect(searchCodexAppDirectory(after, "", 0)?.total).toBe(0)
    expect(after.items).toMatchObject([{ name, status: "available" }])
  })

  it("only projects a short plain-text description from public directory entries", () => {
    const app = directoryApp("Docs")
    const description = "Review and export documents."
    const visible = codexAccountAppSnapshot([{ ...app, description }])
    expect(searchCodexAppDirectory(visible, "", 0)?.items[0]).toEqual({
      name: "Docs",
      slug: "example",
      id: app.id,
      description,
    })
    for (const invalid of [
      "x".repeat(221),
      "https://invalid.test",
      "file:///local",
      "foo@example.com",
      "Bearer private",
      "Key\u202eId",
      "a\nb",
      "<tag>text",
      {},
    ]) {
      const current = codexAccountAppSnapshot([
        { ...app, description: invalid },
      ])
      expect(
        searchCodexAppDirectory(current, "", 0)?.items[0]
      ).not.toHaveProperty("description")
    }
    expect(visible.items).toHaveLength(0)
  })
  it("only keeps public, unlinked, enabled apps, even across conflicting pages", () => {
    const app = directoryApp("Données & café: “Essai” (β)")
    const linked = directoryApp("Linked", "linked", "app_linked")
    const disabled = directoryApp("Disabled", "disabled", "app_off")
    const snapshot = codexAccountAppSnapshot([
      linked,
      app,
      { ...linked, isAccessible: true },
      linked,
      { ...disabled, isEnabled: false },
      disabled,
      app,
      {
        ...directoryApp("Unknown", "unknown", "app_missing"),
        isAccessible: undefined,
      },
      {
        ...directoryApp("Private", "hidden", "app_hidden"),
        distributionChannel: "WORKSPACE",
      },
      {
        ...directoryApp("Unknown", "missing", "app_null"),
        distributionChannel: null,
      },
      { ...directoryApp("Unknown", "missing", "app_flags"), isEnabled: "true" },
    ])
    expect(snapshot.items).toMatchObject([
      { name: "Linked", status: "available" },
    ])
    expect(searchCodexAppDirectory(snapshot, "cafe", 0)).toEqual({
      items: [{ name: app.name, slug: "example", id: app.id }],
      total: 1,
    })
    expect(searchCodexAppDirectory(snapshot, "", 0)?.total).toBe(1)
    expect(searchCodexAppDirectory({ ...snapshot }, "", 0)).toBeNull()
  })

  it("requires the exact provider-owned install path and the same public ID", () => {
    const app = directoryApp("Docs")
    const invalid = [
      app.installUrl + "?auth=private",
      app.installUrl + "#fragment",
      app.installUrl + "/",
      app.installUrl + "\n",
      " " + app.installUrl,
      app.installUrl.replace("https:", "http:"),
      app.installUrl.replace("chatgpt.com", "chatgpt.com.invalid"),
      app.installUrl.replace("chatgpt.com", "private@chatgpt.com"),
      app.installUrl.replace("example", "path/../example"),
      app.installUrl.replace("example", "%65xample"),
      app.installUrl.replace("example", "_example"),
      app.installUrl.replace("example", "INVALID"),
      app.installUrl.replace("example", "a".repeat(137)),
    ].map((installUrl) => ({ ...app, installUrl }))
    const snapshot = codexAccountAppSnapshot([
      ...invalid,
      { ...app, id: "app_mismatch" },
      { ...app, installUrl: null },
      ...["tiny", "a".repeat(146), "../bad", "sk-proj-secret"].map((id) =>
        directoryApp("Untrusted", "untrusted", id)
      ),
    ])
    expect(searchCodexAppDirectory(snapshot, "", 0)).toEqual({
      items: [],
      total: 0,
    })
  })

  it("rejects links, credential strings, controls and directional overrides in display names", () => {
    const invalid = [
      "",
      "   ",
      "a".repeat(101),
      "www.example.test",
      "https://private.test",
      "file:///private",
      "mailto:private@example.test",
      "private@example.test",
      "Private\u202eName",
      "Name\u200b",
      "A\tB",
      "A\n",
      "sk-short",
      "github_pat_private",
      "Bearer private",
      "Secret=private",
      "node --token secret",
      "/home/private",
      "C:/private/dir",
      "fileprivate://path",
    ]
    const snapshot = codexAccountAppSnapshot(
      invalid.map((name) => directoryApp(name))
    )
    expect(searchCodexAppDirectory(snapshot, "", 0)?.items).toEqual([])
    expect(
      codexAccountAppSnapshot(
        invalid.map((name) => ({ ...directoryApp(name), isAccessible: true }))
      ).items
    ).toEqual([])
  })

  it("ranks name matches ahead of slug matches and supports non-Latin names", () => {
    const snapshot = codexAccountAppSnapshot([
      directoryApp("Cloud Docs", "cloud-docs", "app_100"),
      directoryApp("Docs & Files", "files", "app_101"),
      directoryApp("Docs", "documents", "app_102"),
      directoryApp("文書・画像！", "docs-cn", "connector_cn"),
    ])
    expect(
      searchCodexAppDirectory(snapshot, " DoCS ", 0)?.items.map(
        (item) => item.name
      )
    ).toEqual(["Docs", "Docs & Files", "Cloud Docs", "文書・画像！"])
    expect(searchCodexAppDirectory(snapshot, "画像", 0)?.items).toMatchObject([
      { name: "文書・画像！" },
    ])
    expect(searchCodexAppDirectory(snapshot, "absent", 0)).toEqual({
      items: [],
      total: 0,
    })
  })

  it("pages a stable list with provider and familiar apps first", () => {
    const snapshot = codexAccountAppSnapshot([
      ...Array.from({ length: 48 }, (_, i) =>
        directoryApp("A " + i, "example", "app_a" + i)
      ),
      directoryApp("Spotify", "spotify", "app_spotify"),
      directoryApp("Tools", "tools", "connector_tools"),
      {
        ...directoryApp("Work", "work", "app_work"),
        distributionChannel: "DEFAULT_OAI_CATALOG",
      },
    ])
    const read = (offset: number) =>
      searchCodexAppDirectory(snapshot, "", offset)
    expect(
      read(0)
        ?.items.slice(0, 3)
        .map((item) => item.name)
    ).toEqual(["Work", "Tools", "Spotify"])
    const pages = [0, 24, 48].map(read)
    expect(pages.map((page) => page?.items.length)).toEqual([24, 24, 3])
    expect(
      new Set(pages.flatMap((page) => page?.items.map((item) => item.id) ?? []))
        .size
    ).toBe(51)
    expect(read(51)).toEqual({ items: [], total: 51 })
    expect(
      searchCodexAppDirectory(snapshot, "example", 24)?.items
    ).toHaveLength(24)
  })
})
