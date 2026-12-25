import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { toast } from "sonner"
import type { ConfirmActionRequest } from "@/components/confirm-action-dialog"
import type { MarketplaceItem } from "@/lib/marketplace-data"
import { getElectronApi } from "@/services/ipc-facade"

/** A skill saved by BetterC0de (`skill:list`). */
export interface InstalledSkill {
  id: string
  name: string
  version?: string
  description?: string
  content?: string
  sourceUrl?: string
  source?: string
  sourcePath?: string
  public?: boolean
  providerKinds?: string[]
  providerInstanceIds?: string[]
  enabled?: boolean
}

/** An MCP server from `mcp:list` (secrets are redacted by the shell). */
export interface InstalledServer {
  id: string
  name?: string
  command?: string
  args?: string[]
  url?: string
  source?: string
  authenticated?: boolean
  enabled?: boolean
}

function asSkills(list: unknown): InstalledSkill[] {
  if (!Array.isArray(list)) return []
  return list
    .filter(
      (entry): entry is InstalledSkill =>
        Boolean(entry) &&
        typeof entry === "object" &&
        typeof (entry as InstalledSkill).id === "string"
    )
    .map((skill) => ({
      ...skill,
      name:
        typeof skill.name === "string" && skill.name ? skill.name : skill.id,
    }))
}

function asServers(list: unknown): InstalledServer[] {
  if (!Array.isArray(list)) return []
  return list.filter(
    (entry): entry is InstalledServer =>
      Boolean(entry) &&
      typeof entry === "object" &&
      typeof (entry as InstalledServer).id === "string"
  )
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** The server a catalog entry installed: same id, or the same command and arguments. */
export function serverForItem(
  item: MarketplaceItem,
  servers: readonly InstalledServer[]
): InstalledServer | null {
  const args = (item.args ?? []).join(" ")
  return (
    servers.find((server) => server.id === item.id) ??
    servers.find(
      (server) =>
        Boolean(item.command) &&
        server.command === item.command &&
        (server.args ?? []).join(" ") === args
    ) ??
    null
  )
}

/**
 * What is installed from the catalog (BetterC0de skills and MCP servers)
 * and the actions on it. Skill installs from skills.sh run remote code, so
 * they ask first; the confirmation is rendered by the caller from
 * `confirmRequest`.
 */
export function useMarketplaceCatalog({ includeSkills = true } = {}) {
  const [skills, setSkills] = useState<InstalledSkill[]>([])
  const [servers, setServers] = useState<InstalledServer[]>([])
  /** skills.sh installs land in the CLIs' folders, not in `skill:list`. */
  const [installedNow, setInstalledNow] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState<Set<string>>(new Set())
  const [confirmRequest, setConfirmRequest] =
    useState<ConfirmActionRequest | null>(null)
  const alive = useRef(true)

  const refresh = useCallback(async () => {
    const api = getElectronApi()
    const [skillList, serverList] = await Promise.all([
      includeSkills
        ? (api?.skillList?.().catch(() => []) ?? Promise.resolve([]))
        : [],
      api?.mcpList?.().catch(() => []) ?? Promise.resolve([]),
    ])
    if (!alive.current) return
    setSkills(asSkills(skillList))
    setServers(asServers(serverList))
  }, [includeSkills])

  useEffect(() => {
    alive.current = true
    void refresh()
    return () => {
      alive.current = false
    }
  }, [refresh])

  const mark = useCallback((id: string, on: boolean) => {
    setBusy((current) => {
      const next = new Set(current)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })
  }, [])

  const skillNames = useMemo(
    () =>
      new Set(skills.flatMap((skill) => [skill.id, skill.name.toLowerCase()])),
    [skills]
  )

  const isInstalled = useCallback(
    (item: MarketplaceItem): boolean => {
      if (installedNow.has(item.id)) return true
      if (item.category === "mcp") return serverForItem(item, servers) !== null
      return (
        skillNames.has(item.id) ||
        skillNames.has(item.name.toLowerCase()) ||
        Boolean(item.skillName && skillNames.has(item.skillName.toLowerCase()))
      )
    },
    [installedNow, servers, skillNames]
  )

  const runInstall = useCallback(
    async (item: MarketplaceItem) => {
      const api = getElectronApi()
      mark(item.id, true)
      try {
        if (item.category === "mcp") {
          if (!item.command) throw new Error("This server has no command yet")
          const env: Record<string, string> = {}
          for (const key of item.env ?? []) env[key] = ""
          const res = await api?.mcpInstall?.({
            id: item.id,
            name: item.name,
            command: item.command,
            args: item.args ?? [],
            env,
          })
          if (res && !res.ok) throw new Error(res.error || "Install failed")
        } else {
          if (!item.source) throw new Error("This skill has no source repo")
          const res = await api?.skillsShAdd?.(item.source, item.skillName)
          if (!res?.ok)
            throw new Error(res?.error || "skills.sh install failed")
        }
        if (!alive.current) return
        if (item.category === "skill")
          setInstalledNow((current) => new Set(current).add(item.id))
        toast.success(`${item.name} installed`)
        await refresh()
      } catch (error) {
        const message = errorText(error)
        if (!message.toLowerCase().includes("cancelled")) {
          toast.error(`Couldn't install ${item.name}`, { description: message })
        }
      } finally {
        if (alive.current) mark(item.id, false)
      }
    },
    [mark, refresh]
  )

  const install = useCallback(
    (item: MarketplaceItem) => {
      if (item.category !== "skill") {
        void runInstall(item)
        return
      }
      setConfirmRequest({
        title: `Install ${item.name} from ${item.source}?`,
        description:
          `Runs \`npx skills add ${item.source}\`, which downloads and runs the skills CLI and copies the skill into ~/.claude/skills and ~/.codex/skills.\n\n` +
          "Skills shape every later turn of those CLIs. Only install from sources you trust.",
        confirmLabel: "Install",
        onConfirm: () => void runInstall(item),
      })
    },
    [runInstall]
  )

  const removeServer = useCallback(
    (server: InstalledServer) => {
      setConfirmRequest({
        title: `Remove ${server.name || server.id}?`,
        description:
          "The server is taken out of BetterC0de's MCP list. Its package stays wherever npx cached it.",
        confirmLabel: "Remove",
        destructive: true,
        onConfirm: async () => {
          mark(server.id, true)
          try {
            const res = await getElectronApi()?.mcpRemove?.(server.id)
            if (res && !res.ok) throw new Error(res.error || "Remove failed")
            void refresh()
          } catch (error) {
            toast.error("Couldn't remove the server", {
              description: errorText(error),
            })
          } finally {
            if (alive.current) mark(server.id, false)
          }
        },
      })
    },
    [mark, refresh]
  )

  const setServerEnabled = useCallback(
    async (server: InstalledServer, enabled: boolean) => {
      mark(server.id, true)
      setServers((current) =>
        current.map((entry) =>
          entry.id === server.id ? { ...entry, enabled } : entry
        )
      )
      try {
        const res = await getElectronApi()?.mcpSetEnabled?.(server.id, enabled)
        if (res && !res.ok) throw new Error(res.error || "Update failed")
      } catch (error) {
        toast.error("Couldn't change the server", {
          description: errorText(error),
        })
        void refresh()
      } finally {
        if (alive.current) mark(server.id, false)
      }
    },
    [mark, refresh]
  )

  const removeSkill = useCallback(
    (skill: InstalledSkill) => {
      setConfirmRequest({
        title: `Delete ${skill.name}?`,
        description:
          "Removes the skill from BetterC0de and from the copies it keeps in the CLIs' skill folders.",
        confirmLabel: "Delete",
        destructive: true,
        onConfirm: async () => {
          mark(skill.id, true)
          try {
            const res = await getElectronApi()?.skillDelete?.(skill.id)
            if (res && !res.ok) throw new Error(res.error || "Delete failed")
            void refresh()
          } catch (error) {
            toast.error("Couldn't delete the skill", {
              description: errorText(error),
            })
          } finally {
            if (alive.current) mark(skill.id, false)
          }
        },
      })
    },
    [mark, refresh]
  )

  return {
    skills,
    servers,
    busy,
    isInstalled,
    install,
    removeServer,
    setServerEnabled,
    removeSkill,
    refresh,
    confirmRequest,
    setConfirmRequest,
  }
}

export type MarketplaceCatalog = ReturnType<typeof useMarketplaceCatalog>
