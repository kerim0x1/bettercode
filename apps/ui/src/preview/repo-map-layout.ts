export type RepoFile = {
  path: string
  lines?: number
  sizeBytes?: number
  added?: number
  removed?: number
  status?: "staged" | "unstaged" | "untracked" | "changed"
  agentIds?: readonly string[]
}

type Rect = { left: number; top: number; width: number; height: number }
type Weighted<T> = { value: T; weight: number }
type Tile<T> = { box: Rect; value: T }

export function repoPath(path: string) {
  return path.replaceAll("\\", "/").replace(/^\.\//, "")
}

// Bisect along the longer axis, keeping adjacent files together. Reserve a
// readable minimum for each side before apportioning the available pixels.
function partition<T>(
  items: Weighted<T>[],
  box: Rect,
  minWidth: number,
  minHeight: number
): Tile<T>[] {
  if (!items.length) return []
  if (items.length === 1) return [{ box, value: items[0].value }]

  const horizontal = box.width / minWidth > box.height / minHeight
  const side = horizontal ? "width" : "height"
  const offset = horizontal ? "left" : "top"
  const across = Math.max(
    1,
    Math.floor(horizontal ? box.height / minHeight : box.width / minWidth)
  )
  const minimum = (n: number) =>
    Math.ceil(n / across) * (horizontal ? minWidth : minHeight)
  const span = box[side]
  const total = items.reduce((sum, item) => sum + item.weight, 0)
  let weight = 0
  let split = 1
  let cut = 0
  let best = Infinity
  for (let i = 1; i < items.length; i++) {
    weight += items[i - 1].weight
    const a = minimum(i)
    const b = minimum(items.length - i)
    if (a + b > span) continue
    const target = span * (weight / total)
    const pixels = Math.max(a, Math.min(span - b, target))
    const score = Math.abs(target - pixels) + Math.abs(pixels - span / 2)
    if (score < best) {
      best = score
      split = i
      cut = Math.round(pixels)
    }
  }

  return [
    ...partition(
      items.slice(0, split),
      { ...box, [side]: cut },
      minWidth,
      minHeight
    ),
    ...partition(
      items.slice(split),
      { ...box, [side]: span - cut, [offset]: box[offset] + cut },
      minWidth,
      minHeight
    ),
  ]
}

function median(values: (number | undefined)[]) {
  const sizes = values
    .filter((x): x is number => x !== undefined && x > 0)
    .sort((a, b) => a - b)
  return sizes[Math.floor(sizes.length / 2)] ?? 1
}

// In a monorepo the first two path segments often name one package. Split
// a crowded package on its next meaningful directory (e.g. src/ui vs src/lib).
function packageGroups(path: string, entries: Weighted<RepoFile>[]) {
  const grouped = new Map<string, Weighted<RepoFile>[]>()
  const single = [[path, entries]] as const
  if (path === "/" || entries.length < 8) return single
  const dirs = entries.map(({ value }) =>
    repoPath(value.path).split("/").slice(0, -1)
  )
  const first = dirs[0]
  let depth = path.split("/").length
  while (
    depth < first.length &&
    dirs.every((dir) => dir[depth] === first[depth])
  )
    depth++
  for (const [i, dir] of dirs.entries()) {
    const key = dir.slice(0, depth + 1).join("/")
    const group = grouped.get(key) ?? []
    group.push(entries[i])
    grouped.set(key, group)
  }
  return grouped.size <= 6 ? [...grouped] : single
}

function groupFiles(files: readonly RepoFile[]) {
  const unique = [
    ...new Map(files.map((file) => [repoPath(file.path), file])).values(),
  ]
  const lines = median(unique.map((file) => file.lines))
  const bytes = median(unique.map((file) => file.sizeBytes))
  const folders = new Map<string, Weighted<RepoFile>[]>()
  for (const file of unique) {
    const parts = repoPath(file.path).split("/")
    const path = parts.slice(0, -1).slice(0, 2).join("/") || "/"
    const entries = folders.get(path) ?? []
    // Keep an outlying bundle from swallowing the smaller files. A file with
    // no count uses its relative byte size; never present estimates as lines.
    const size =
      file.lines !== undefined
        ? file.lines / lines
        : (file.sizeBytes ?? bytes) / bytes
    entries.push({ value: file, weight: Math.min(3.5, Math.max(0.3, size)) })
    folders.set(path, entries)
  }
  return Array.from(folders)
    .flatMap(([path, entries]) => packageGroups(path, entries))
    .map(([path, entries]) => ({
      value: { path, entries },
      weight: entries.reduce((sum, entry) => sum + entry.weight, 0.3),
    }))
}

export function repoMapLayout(
  files: readonly RepoFile[],
  width: number,
  surface: "panel" | "editor" = "panel"
) {
  const groups = groupFiles(files)
  const count = groups.reduce(
    (sum, group) => sum + group.value.entries.length,
    0
  )
  if (!count) return { folders: [], height: 0 }
  const available = Math.max(1, Math.floor(width))
  // Give long filenames more horizontal space without resizing short names
  // or letting a single generated file control the whole layout.
  const typicalName = median(
    files.map(({ path }) => repoPath(path).split("/").at(-1)?.length)
  )
  // The main editor can afford wider filenames and a distinct folder heading.
  // Narrow splits use the panel dimensions so two files still fit together.
  const roomy = surface === "editor" && available >= 640
  const tileWidth = Math.round(
    roomy
      ? Math.min(152, Math.max(128, typicalName * 6 + 38))
      : Math.min(114, Math.max(98, typicalName * 5 + 32))
  )
  const tileHeight = roomy ? 72 : 58
  const header = roomy ? 32 : 24
  const inset = roomy ? 5 : 3
  const folderWidth = Math.max(112, tileWidth + 2 * inset)
  const folderHeight = header + tileHeight + inset
  const columns = Math.max(1, Math.floor(available / folderWidth))
  const height = Math.round(
    Math.max(
      112,
      Math.min(338, 48 + count * 22),
      Math.ceil(groups.length / columns) * folderHeight,
      (count * tileWidth * 86 + groups.length * 3400) / Math.max(available, 320)
    )
  )
  const area = { left: 0, top: 0, width: available, height }
  const groupsByArea = partition(groups, area, folderWidth, folderHeight)
  // Stretch shared horizontal edges just enough to fit each folder's rows.
  // A folder full of tiny files needs room for their icons and stats too.
  const edges = new Map([[0, 0]])
  for (const { box, value } of [...groupsByArea].sort(
    (a, b) => a.box.top - b.box.top
  )) {
    const across = Math.max(1, Math.floor((box.width - 2 * inset) / tileWidth))
    const rows = Math.ceil(value.entries.length / across)
    const bottom = box.top + box.height
    const required = Math.max(box.height, header + rows * tileHeight + inset)
    edges.set(
      bottom,
      Math.max(edges.get(bottom) ?? 0, edges.get(box.top)! + required)
    )
  }
  const folders = groupsByArea.map(({ box, value: { path, entries } }) => {
    const top = edges.get(box.top)!
    const height = edges.get(box.top + box.height)! - top
    const tiles = partition(
      entries,
      {
        left: inset,
        top: header,
        width: Math.max(1, box.width - 2 * inset),
        height: height - header - inset,
      },
      tileWidth,
      tileHeight
    )
    return { path, box: { ...box, top, height }, tiles }
  })
  return { folders, height: edges.get(height)! }
}
