// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { RepoMap, type RepoAgent, type RepoFile } from "./repo-map"
import { repoMapLayout } from "./repo-map-layout"
import { RepoMapPanel } from "./repo-map-panel"

describe("repo map layout", () => {
  it("uses the wider editor for file names without stretching narrow splits", () => {
    const files = Array.from({ length: 24 }, (_, i) => ({
      path: "src/feature-" + (i % 5) + "/my-file-" + i + ".tsx",
      lines: 20 + i,
    }))
    expect(repoMapLayout(files, 320, "editor")).toEqual(
      repoMapLayout(files, 320)
    )
    for (const width of [640, 760, 960, 1200]) {
      const { folders, height } = repoMapLayout(files, width, "editor")
      for (const { box, tiles } of folders) {
        expect(box.left + box.width).toBeLessThanOrEqual(width)
        expect(box.top + box.height).toBeLessThanOrEqual(height)
        for (const tile of tiles) {
          expect(tile.box.width).toBeGreaterThanOrEqual(128)
          expect(tile.box.height).toBeGreaterThanOrEqual(72)
          expect(tile.box.top).toBeGreaterThanOrEqual(32)
        }
      }
    }
  })

  it("uses the next directory after a shared package prefix in a large checkout", () => {
    const files = Array.from({ length: 12 }, (_, i) => ({
      path:
        "apps/ui/src/" + (i % 2 ? "chat" : "preview") + "/file-" + i + ".tsx",
      lines: 30,
    }))
    const { folders } = repoMapLayout(files, 640)
    expect(folders.map((folder) => folder.path)).toEqual([
      "apps/ui/src/preview",
      "apps/ui/src/chat",
    ])
    expect(folders.flatMap((folder) => folder.tiles)).toHaveLength(12)
  })

  it("uses lines for relative area, groups two levels deep and deduplicates paths", () => {
    const { folders } = repoMapLayout(
      [
        { path: "src/app/a/page.tsx", lines: 100 },
        { path: "src/app/b/page.tsx", lines: 200 },
        { path: "src\\app\\a\\page.tsx", lines: 100 },
      ],
      520
    )
    expect(folders).toHaveLength(1)
    expect(folders[0].path).toBe("src/app")
    const tiles = folders[0].tiles
    expect(tiles).toHaveLength(2)
    const area = tiles.map(({ box }) => box.width * box.height)
    expect(area[1] / area[0]).toBeCloseTo(2, 1)
  })

  it.each([208, 240, 280, 320, 420, 425, 720, 1000])(
    "keeps all tiles in bounds at %d px",
    (width) => {
      const files = Array.from({ length: 25 }, (_, i) => ({
        path: i ? "folder-" + (i % 7) + "/f" + i + ".js" : "index.js",
        sizeBytes: i === 3 ? 10000000 : i * 120,
      }))
      const { folders, height } = repoMapLayout(files, width)
      const tiles = folders.flatMap(({ box, tiles }) =>
        tiles.map(({ box: tile }) => ({
          x: box.left + tile.left,
          y: box.top + tile.top,
          w: tile.width,
          h: tile.height,
        }))
      )
      expect(tiles).toHaveLength(files.length)
      for (const tile of tiles) {
        expect(tile.x).toBeGreaterThanOrEqual(0)
        expect(tile.y).toBeGreaterThanOrEqual(0)
        expect(tile.x + tile.w).toBeLessThanOrEqual(width)
        expect(tile.y + tile.h).toBeLessThanOrEqual(height)
        expect(tile.w).toBeGreaterThanOrEqual(98)
        expect(tile.h).toBeGreaterThanOrEqual(58)
        const collision = tiles.some(
          (other) =>
            other !== tile &&
            other.x < tile.x + tile.w &&
            other.x + other.w > tile.x &&
            other.y < tile.y + tile.h &&
            other.y + other.h > tile.y
        )
        expect(collision).toBe(false)
      }
    }
  )
})

const files: RepoFile[] = [
  {
    path: "src/lib/api.ts",
    lines: 140,
    added: 5,
    removed: 1,
    status: "unstaged",
    agentIds: ["a", "b"],
  },
  { path: "src/lib/empty.ts", lines: 0 },
  { path: "public/logo.png", sizeBytes: 2048, status: "untracked" },
]
const agents: RepoAgent[] = [
  {
    id: "a",
    name: "Auth agent",
    file: "src/lib/api.ts",
    task: "Rotating keys",
  },
  { id: "b", name: "UI agent", file: "public/logo.png", action: "read" },
]

describe("RepoMap", () => {
  let host: HTMLDivElement
  let root: Root
  const open = vi.fn()
  const review = vi.fn()
  const file = (path: string) =>
    Array.from(
      host.querySelectorAll<HTMLButtonElement>("[data-repo-file]")
    ).find((tile) => tile.dataset.repoFile === path)!
  const key = async (key: string, shiftKey = false) =>
    act(async () => {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", {
          key,
          shiftKey,
          bubbles: true,
          cancelable: true,
        })
      )
    })
  const render = async (people = agents, shown = files) =>
    act(async () => {
      root.render(
        <RepoMap
          title="demo/app"
          branch="feat/session"
          files={shown}
          agents={people}
          onOpenFile={open}
          onReviewFile={review}
          totalFiles={51}
          changedFiles={4}
        />
      )
    })

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    )
    host = document.createElement("div")
    document.body.append(host)
    root = createRoot(host)
  })
  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    vi.clearAllMocks()
    vi.unstubAllGlobals()
  })

  it("shows each file's Material icon on the tile, including path-specific and compound matches", async () => {
    const icons = [
      ["src/components/login.tsx", "react_ts"],
      ["src/style.css", "css"],
      ["src/types.d.ts", "typescript-def"],
      ["index.html", "html"],
      ["package.json", "nodejs"],
      [".github\\FUNDING.yml", "github-sponsors"],
      [".gitattributes", "git"],
    ]
    await render(
      [],
      icons.map(([path]) => ({ path, lines: 12 }))
    )
    for (const [path, icon] of icons) {
      const tile = file(path)
      const image = tile.querySelector("img")!
      expect(image.getAttribute("src")).toBe(`/file-icons/${icon}.svg`)
      expect(image.alt).toBe("")
      expect(image.draggable).toBe(false)
      expect(tile.getAttribute("aria-label")).toContain(path)
      expect(tile.querySelector("strong")?.textContent).toBe(
        path.split(/[/\\]/).at(-1)
      )
    }
    const folder = host.querySelector(
      '.repo-map-folder-label[title="src/components"] img'
    )
    expect(folder?.getAttribute("src")).toBe(
      "/file-icons/folder-components-open.svg"
    )
    expect(
      host.querySelector(".repo-map-project img")?.getAttribute("src")
    ).toBe("/file-icons/folder-app-open.svg")
  })

  it("distinguishes known editors, passive reads, live editing collisions and unknown file lengths", async () => {
    await render()
    expect(host.textContent).toContain("4 of 51 files changed")
    expect(host.textContent).toContain("feat/session")
    const api = file(files[0].path)
    expect(api.textContent).toContain("+5−1")
    expect(api.dataset.conflict).toBeUndefined()
    expect(api.getAttribute("aria-label")).toContain(
      "Auth agent editing, UI agent edited"
    )
    expect(file(files[1].path).textContent).toContain("0 lines")
    expect(file(files[2].path).dataset.live).toBe("read")
    expect(file(files[2].path).getAttribute("aria-label")).toContain("2 KiB")
    expect(host.querySelectorAll("[data-repo-review]")).toHaveLength(1)
    await render([
      agents[0],
      { ...agents[1], file: files[0].path, action: "edit" },
    ])
    expect(api.dataset.conflict).toBe("true")
    expect(api.getAttribute("aria-label")).toContain("Multiple agents editing")
    await render([])
    expect(api.dataset.live).toBeUndefined()
    expect(host.querySelector(".repo-map-agents")).toBeNull()
  })

  it("keeps the scroll position for live updates and returns to the top when navigating", async () => {
    const page = Array.from({ length: 28 }, (_, index) => ({
      ...files[0],
      path: "src/part-" + index + ".ts",
    }))
    const show = (activity: RepoAgent[]) =>
      act(async () =>
        root.render(
          <RepoMapPanel
            title="my-workspace"
            files={page}
            agents={activity}
            onOpenFile={open}
          />
        )
      )
    await show([])
    expect(
      host.querySelector(".repo-map-project .project-folder-icon")
    ).not.toBeNull()
    const viewport = host.querySelector("[data-repo-map]")!.parentElement!
    viewport.scrollTop = 320
    await show([{ ...agents[0], file: page[0].path }])
    expect(viewport.scrollTop).toBe(320)
    const button = (label: string) =>
      host.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!
    await act(async () => button("Next files").click())
    expect(viewport.scrollTop).toBe(0)
    expect(file(page[24].path)).toBeDefined()
    viewport.scrollTop = 44
    await act(async () => button("Changed files only").click())
    expect(viewport.scrollTop).toBe(0)
    expect(file(page[0].path)).toBeDefined()
  })

  it("keeps the editor search and review target across map and list layouts", async () => {
    const docs: RepoFile[] = [
      { path: "src/app/page.tsx", lines: 20 },
      { path: "src/app/user/page.tsx", lines: 12, status: "staged" },
      { path: "package.json", lines: 35 },
    ]
    await act(async () =>
      root.render(
        <RepoMapPanel
          editorViewport={{ current: host }}
          title="atlas"
          files={docs}
          agents={[]}
          onOpenFile={open}
          onReviewFile={review}
          changedFiles={1}
        />
      )
    )
    const layout = () =>
      host.querySelector("[data-repo-layout]")?.getAttribute("data-repo-layout")
    const click = async (label: string) =>
      act(async () =>
        host
          .querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!
          .click()
      )
    expect(layout()).toBe("map")
    expect(host.querySelector(".repo-map-summary")).toBeNull()
    expect(file("src/app/user/page.tsx").textContent).toContain("user/")
    expect(
      file("package.json").querySelector(".repo-map-subdirectory")
    ).toBeNull()
    const input = host.querySelector("input")!
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )!.set!.call(input, "page.tsx")
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
    host.scrollTop = 420
    await click("File list")
    expect(host.scrollTop).toBe(0)
    expect(layout()).toBe("list")
    expect(host.querySelectorAll("[data-repo-file]")).toHaveLength(2)
    await click("Changed files only")
    await click("Repo Map")
    expect(layout()).toBe("map")
    expect(input.value).toBe("page.tsx")
    expect(host.querySelectorAll("[data-repo-file]")).toHaveLength(1)
    input.focus()
    await key("Enter", true)
    expect(review).toHaveBeenCalledWith("src/app/user/page.tsx")
    await key("Enter")
    expect(open).toHaveBeenCalledWith("src/app/user/page.tsx")
  })

  it("toggles only the matching agent's files and clears the highlight with Escape", async () => {
    await render()
    const chip = host.querySelector<HTMLButtonElement>('[data-repo-agent="b"]')!
    expect(chip.getAttribute("aria-label")).toBe("UI agent, 2 files")
    await act(async () => {
      chip.focus()
      chip.click()
    })
    expect(chip.getAttribute("aria-pressed")).toBe("true")
    expect(file(files[0].path).dataset.faded).toBeUndefined()
    expect(file(files[0].path).dataset.tone).toBe(chip.dataset.tone)
    expect(file(files[1].path).dataset.faded).toBe("true")
    expect(file(files[2].path).dataset.faded).toBeUndefined()
    await key("Escape")
    expect(chip.getAttribute("aria-pressed")).toBe("false")
    expect(host.querySelector("[data-faded]")).toBeNull()
    expect(file(files[0].path).dataset.tone).toBe("0")
  })

  it("roves one tab stop across folders and separates opening from reviewing", async () => {
    await render()
    const api = file(files[0].path)
    await act(async () => api.focus())
    await key("ArrowDown")
    expect(document.activeElement).toBe(file(files[1].path))
    await key("End")
    expect(document.activeElement).toBe(file(files[2].path))
    expect(
      host.querySelectorAll('[data-repo-file][tabindex="0"]')
    ).toHaveLength(1)
    await key("Home")
    expect(document.activeElement).toBe(api)
    await key("Enter", true)
    expect(review).toHaveBeenCalledWith(files[0].path)
    expect(open).not.toHaveBeenCalled()
    await act(async () => api.click())
    expect(open).toHaveBeenCalledWith(files[0].path)
    await render([], files.slice(1))
    expect(file(files[1].path).tabIndex).toBe(0)
    await render([], [])
    expect(host.querySelector("[role=status]")?.textContent).toBe(
      "No files to display."
    )
  })
})
