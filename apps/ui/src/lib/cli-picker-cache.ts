import {
  providerInstanceSnapshotSchema,
  type ProviderInstanceSnapshot,
} from "@betterc0de/schema"

// Two bounded slots: the start screen and the last open workspace. These
// contain only picker data, never the provider's environment or account.
const ROOT = "betterc0de.cli-picker.v1"
const LIMIT = 128 * 1024
const MAX_AGE = 24 * 60 * 60 * 1000
const drivers = new Set([
  "codex",
  "claude",
  "antigravity",
  "grok-cli",
  "cursor",
])
const slot = (cwd: string) => (cwd ? ROOT + ".workspace" : ROOT)

function pickerRow(row: ProviderInstanceSnapshot) {
  if (
    !drivers.has(row.driver) ||
    row.instanceId !== row.driver ||
    !row.enabled ||
    !row.configured ||
    !row.installed ||
    row.status !== "ready" ||
    row.auth.status === "unauthenticated" ||
    row.availability !== "available" ||
    row.unavailableReason
  )
    return null
  const age = Date.now() - Date.parse(row.checkedAt)
  if (!Number.isFinite(age) || age < 0 || age > MAX_AGE) return null
  const models = row.models
    .filter((model) => !model.isCustom)
    .map(({ slug, name, capabilities }) => ({
      slug,
      name,
      capabilities,
      isCustom: false,
    }))
  if (!models.length) return null
  return {
    driver: row.driver,
    instanceId: row.driver,
    checkedAt: row.checkedAt,
    models,
    enabled: true,
    installed: true,
    configured: true,
    status: "ready",
    auth: { status: "unknown" },
  }
}

export function saveCliPicker(
  cwd: string,
  rows: readonly ProviderInstanceSnapshot[]
) {
  try {
    const items = rows.map(pickerRow).filter(Boolean)
    const text = JSON.stringify({ cwd, items })
    if (items.length && text.length <= LIMIT)
      window.localStorage.setItem(slot(cwd), text)
    else window.localStorage.removeItem(slot(cwd))
  } catch {
    /* A full or disabled storage area cannot block live discovery. */
  }
}

export function readCliPicker(cwd: string): ProviderInstanceSnapshot[] {
  try {
    const text = window.localStorage.getItem(slot(cwd))
    if (!text || text.length > LIMIT) return []
    const { cwd: source, items } = JSON.parse(text)
    if (source !== cwd || !Array.isArray(items) || items.length > drivers.size)
      return []
    const rows: ProviderInstanceSnapshot[] = []
    for (const item of items) {
      if (typeof item?.checkedAt !== "string") continue
      const parsed = providerInstanceSnapshotSchema.safeParse(item)
      if (!parsed.success) continue
      const safe = pickerRow(parsed.data)
      if (safe) rows.push(providerInstanceSnapshotSchema.parse(safe))
    }
    return rows
  } catch {
    return []
  }
}

export function clearCliPicker() {
  try {
    window.localStorage.removeItem(ROOT)
    window.localStorage.removeItem(ROOT + ".workspace")
  } catch {
    /* No local storage in some browser contexts. */
  }
}
