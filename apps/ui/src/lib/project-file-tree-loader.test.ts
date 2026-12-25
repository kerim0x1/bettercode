import { describe, expect, it, vi } from "vitest"
import { ProjectFileTreeLoader } from "./project-file-tree-loader"
import type { ListEntry, ListResult } from "@/services/backend/filesystem"

function entry(path: string, isDir = false): ListEntry {
  return {
    path,
    name: path.split("/").at(-1)!,
    isDir,
    isSymlink: false,
    size: null,
    mtime: null,
  }
}
function listing(entries: ListEntry[], nextOffset?: number): ListResult {
  return {
    path: "/repo",
    parent: "/",
    entries,
    truncated: nextOffset !== undefined,
    nextOffset,
  }
}
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

describe("ProjectFileTreeLoader", () => {
  it("loads only the root initially, and reaches more than 5,000 entries across folders", async () => {
    const read = vi.fn(async (path: string) =>
      path === "/repo"
        ? listing([entry("/repo/a", true), entry("/repo/z", true)])
        : listing(
            Array.from({ length: 3000 }, (_, i) =>
              entry(`${path}/file-${i}.ts`)
            )
          )
    )
    const loader = new ProjectFileTreeLoader("/repo", read)
    await loader.load("")
    expect(read.mock.calls.map(([path]) => path)).toEqual(["/repo"])
    await loader.load("a")
    await loader.load("z")
    expect(loader.getSnapshot().totalCount).toBe(6002)
    expect(loader.getSnapshot().entries[1].children).toHaveLength(3000)
    expect(loader.getSnapshot().moreDirectoryPaths.size).toBe(0)
  })

  it("retains nested children during refresh and includes newly created files", async () => {
    let changed = false
    const read = vi.fn(async (path: string) => {
      if (path === "/repo") return listing([entry("/repo/src", true)])
      if (path === "/repo/src") return listing([entry("/repo/src/deep", true)])
      return listing([entry(`/repo/src/deep/${changed ? "new" : "old"}.ts`)])
    })
    const loader = new ProjectFileTreeLoader("/repo", read)
    await loader.load("")
    await loader.load("src")
    await loader.load("src/deep")
    changed = true
    await loader.refresh(new Set(["src", "src/deep"]))
    expect(
      loader.getSnapshot().entries[0].children?.[0].children?.[0].name
    ).toBe("new.ts")
  })

  it("loads continuation pages, deduplicates concurrent requests, and retains pages on refresh", async () => {
    const read = vi.fn(async (_path: string, options?: { offset?: number }) =>
      options?.offset
        ? listing([entry("/repo/z.ts")])
        : listing([entry("/repo/a.ts")], 5000)
    )
    const loader = new ProjectFileTreeLoader("/repo", read)
    await Promise.all([loader.load(""), loader.load("")])
    expect(read).toHaveBeenCalledTimes(1)
    expect(loader.getSnapshot().moreDirectoryPaths.has("")).toBe(true)
    await Promise.all([
      loader.load("", { more: true }),
      loader.load("", { more: true }),
    ])
    expect(loader.getSnapshot().entries.map((row) => row.name)).toEqual([
      "a.ts",
      "z.ts",
    ])
    expect(loader.getSnapshot().moreDirectoryPaths.size).toBe(0)
    await loader.refresh(new Set())
    expect(read.mock.calls.map(([, options]) => options?.offset)).toEqual([
      0, 5000, 0, 5000,
    ])
    expect(loader.getSnapshot().totalCount).toBe(2)
  })

  it("reveals a file through unloaded ancestors on later pages", async () => {
    const read = vi.fn(async (path: string, options?: { offset?: number }) => {
      if (path === "/repo")
        return options?.offset
          ? listing([entry("/repo/z", true)])
          : listing([entry("/repo/a.ts")], 5000)
      if (path === "/repo/z") return listing([entry("/repo/z/deep", true)])
      return listing([entry("/repo/z/deep/file.ts")])
    })
    const loader = new ProjectFileTreeLoader("/repo", read)
    await loader.reveal("z/deep/file.ts")
    expect(
      loader.getSnapshot().entries[0].children?.[0].children?.[0].path
    ).toBe("z/deep/file.ts")
  })

  it("ignores a slow response replaced by a newer refresh", async () => {
    const slow = deferred<ListResult>()
    const read = vi
      .fn()
      .mockImplementationOnce(() => slow.promise)
      .mockResolvedValue(listing([entry("/repo/new.ts")]))
    const loader = new ProjectFileTreeLoader("/repo", read)
    const oldLoad = loader.load("")
    await loader.refresh(new Set())
    slow.resolve(listing([entry("/repo/stale.ts")]))
    await oldLoad
    expect(loader.getSnapshot().entries.map((row) => row.name)).toEqual([
      "new.ts",
    ])
  })

  it("keeps cached files after a failed refresh and retries the folder", async () => {
    const read = vi
      .fn()
      .mockResolvedValueOnce(listing([entry("/repo/a.ts")]))
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(listing([entry("/repo/b.ts")]))
    const loader = new ProjectFileTreeLoader("/repo", read)
    await loader.load("")
    await loader.refresh(new Set())
    expect(loader.getSnapshot().entries[0].name).toBe("a.ts")
    expect(loader.getSnapshot().loadError).toBe(true)
    await loader.load("")
    expect(loader.getSnapshot().entries[0].name).toBe("b.ts")
    expect(loader.getSnapshot().loadError).toBe(false)
  })

  it("does not treat an incomplete page without a cursor as a complete folder", async () => {
    const read = vi.fn(async () => ({
      ...listing([entry("/repo/a.ts")]),
      truncated: true,
    }))
    const loader = new ProjectFileTreeLoader("/repo", read)
    await loader.load("")
    expect(loader.getSnapshot().loadError).toBe(true)
  })

  it("stops an in-flight reveal when its project is left", async () => {
    const slow = deferred<ListResult>()
    const read = vi.fn(() => slow.promise)
    const loader = new ProjectFileTreeLoader("/repo", read)
    const revealing = loader.reveal("src/file.ts")
    loader.cancel()
    slow.resolve(listing([entry("/repo/src", true)]))
    await revealing
    expect(read).toHaveBeenCalledTimes(1)
    expect(loader.getSnapshot().entries).toEqual([])
  })

  describe("background refresh", () => {
    /** `/repo` with folders `a` (1 file) and `b` (2 files), both loaded. */
    async function openTree() {
      const disk: Record<string, ListEntry[]> = {
        "/repo": [entry("/repo/a", true), entry("/repo/b", true)],
        "/repo/a": [entry("/repo/a/1.ts")],
        "/repo/b": [entry("/repo/b/1.ts"), entry("/repo/b/2.ts")],
      }
      const gates = new Map<string, Promise<void>>()
      const read = vi.fn(async (path: string) => {
        await gates.get(path)
        if (!disk[path]) throw new Error("gone")
        return listing([...disk[path]])
      })
      const loader = new ProjectFileTreeLoader("/repo", read)
      await loader.load("")
      await loader.load("a")
      await loader.load("b")
      const publishes = vi.fn()
      loader.subscribe(publishes)
      return { disk, gates, loader, publishes }
    }
    const opened = new Set(["a", "b"])

    it("does not touch the tree when nothing changed on disk", async () => {
      const { loader, publishes } = await openTree()
      const before = loader.getSnapshot()
      await loader.refresh(opened)
      expect(publishes).not.toHaveBeenCalled()
      expect(loader.getSnapshot()).toBe(before)
    })

    it("never marks an open folder as loading, also when a sibling changes first", async () => {
      const { disk, gates, loader, publishes } = await openTree()
      const slow = deferred<void>()
      gates.set("/repo/b", slow.promise)
      disk["/repo/a"].push(entry("/repo/a/new.ts"))
      const loading: string[] = []
      loader.subscribe(() =>
        loading.push(...loader.getSnapshot().loadingDirectoryPaths)
      )
      const refreshing = loader.refresh(opened)
      await vi.waitFor(() => expect(publishes).toHaveBeenCalled())
      slow.resolve()
      await refreshing
      expect(loader.getSnapshot().entries[0].children).toHaveLength(2)
      expect(publishes).toHaveBeenCalledTimes(1)
      expect(loading).toEqual([])
      expect(loader.getSnapshot().loadingDirectoryPaths.size).toBe(0)
    })

    it("drops the files of a collapsed folder from the count", async () => {
      const { loader, publishes } = await openTree()
      expect(loader.getSnapshot().totalCount).toBe(5)
      await loader.refresh(new Set(["a"]))
      expect(loader.getSnapshot().totalCount).toBe(3)
      expect(publishes).toHaveBeenCalledTimes(1)
    })

    it("keeps a folder that is expanded again during its refresh", async () => {
      const { gates, loader } = await openTree()
      const slow = deferred<void>()
      gates.set("/repo/b", slow.promise)
      const single = loader.load("b", { refresh: true })
      await loader.refresh(new Set(["a"]))
      const expanding = loader.load("b")
      slow.resolve()
      await Promise.all([single, expanding])
      expect(loader.getSnapshot().entries[1].children).toHaveLength(2)
    })

    it("settles after an expanded folder was deleted on disk", async () => {
      const { disk, loader, publishes } = await openTree()
      disk["/repo"].pop()
      delete disk["/repo/b"]
      await loader.refresh(opened)
      expect(loader.getSnapshot().entries.map((row) => row.name)).toEqual(["a"])
      publishes.mockClear()
      await loader.refresh(opened)
      expect(publishes).not.toHaveBeenCalled()
    })

    it("reports a failed folder and clears the failure when it recovers", async () => {
      const { disk, loader } = await openTree()
      const files = disk["/repo/b"]
      delete disk["/repo/b"]
      await loader.refresh(opened)
      expect([...loader.getSnapshot().failedDirectoryPaths]).toEqual(["b"])
      expect(loader.getSnapshot().entries[1].children).toHaveLength(2)
      disk["/repo/b"] = files
      await loader.refresh(opened)
      expect(loader.getSnapshot().failedDirectoryPaths.size).toBe(0)
    })

    it("shows that the project is read again after the root failed", async () => {
      const slow = deferred<ListResult>()
      const read = vi
        .fn()
        .mockRejectedValueOnce(new Error("offline"))
        .mockImplementationOnce(() => slow.promise)
      const loader = new ProjectFileTreeLoader("/repo", read)
      await loader.load("")
      expect(loader.getSnapshot().loadError).toBe(true)
      const retry = loader.refresh(new Set())
      expect(loader.getSnapshot().loadError).toBe(false)
      expect(loader.getSnapshot().loadingDirectoryPaths.has("")).toBe(true)
      slow.resolve(listing([entry("/repo/a.ts")]))
      await retry
      expect(loader.getSnapshot().entries).toHaveLength(1)
    })

    it("loads the next page when asked during a refresh, unless the project was left", async () => {
      const gates: Array<() => void> = []
      const read = vi.fn(
        async (_path: string, options?: { offset?: number }) => {
          if (gates.length || read.mock.calls.length > 1)
            await new Promise<void>((done) => gates.push(done))
          return options?.offset
            ? listing([entry("/repo/z.ts")])
            : listing([entry("/repo/a.ts")], 5000)
        }
      )
      const loader = new ProjectFileTreeLoader("/repo", read)
      await loader.load("")

      const refreshing = loader.refresh(new Set())
      const more = loader.load("", { more: true })
      gates.shift()!()
      await refreshing
      await vi.waitFor(() => expect(gates).toHaveLength(1))
      expect(loader.getSnapshot().loadingDirectoryPaths.has("")).toBe(true)
      gates.shift()!()
      await more
      expect(loader.getSnapshot().entries.map((row) => row.name)).toEqual([
        "a.ts",
        "z.ts",
      ])

      const reads = read.mock.calls.length
      const left = new ProjectFileTreeLoader("/repo", read)
      const first = left.load("")
      await vi.waitFor(() => expect(gates).toHaveLength(1))
      gates.shift()!()
      await first
      void left.refresh(new Set())
      const lateMore = left.load("", { more: true })
      left.cancel()
      gates.shift()!()
      await lateMore
      expect(read).toHaveBeenCalledTimes(reads + 2)
    })
  })
})
