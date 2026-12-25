import { create } from "zustand"
import {
  getCliStatus,
  type CliStatusResponse,
} from "@/services/backend/providersApi"
import { handleError } from "@/lib/errors/handle"
import { toast } from "@/lib/toast"
import { getElectronApi } from "@/services/ipc-facade"

export interface McpServer {
  id: string
  name: string
  source: "claude" | "codex"
  type: "oauth" | "command" | "http"
  url?: string | null
  command?: string | null
  args?: string[]
  env?: Record<string, string>
  headers?: Record<string, string>
  headerEnv?: Record<string, string>
  authenticated?: boolean
  enabled?: boolean
  scope?: "user" | "project"
  sourcePath?: string
}

export interface Skill {
  id: string
  name: string
  source: "claude" | "codex"
  path?: string
  providerKinds?: string[]
  providerInstanceIds?: string[]
}

export interface CliPlugin {
  id: string
  name: string
  source: "claude"
  marketplace?: string
}

export interface ScanResult {
  projectScope?: {
    status: "not-selected" | "invalid" | "unavailable" | "untrusted" | "trusted"
    projectPath: string | null
    workspaceTrusted: boolean
  }
  claude: {
    found: boolean
    plugins: CliPlugin[]
    mcpServers: McpServer[]
    skills: Skill[]
    agents: { id: string; name: string; source: string; path?: string }[]
    commands?: { id: string; name: string; source: string; path?: string }[]
    skippedMcpServers?: Array<{
      id: string
      name: string
      reason: string
      unsupportedKeys: string[]
    }>
    configSources?: string[]
  }
  codex: {
    found: boolean
    mcpServers: McpServer[]
    skills: Skill[]
    agents: { id: string; name: string; source: string }[]
    commands?: { id: string; name: string; source: string; path?: string }[]
    skippedMcpServers?: Array<{
      id: string
      name: string
      reason: string
      unsupportedKeys: string[]
    }>
    configSources?: string[]
    model?: string | null
    features?: Record<string, boolean>
  }
}

export interface CliStatusInfo {
  installed: boolean
  version: string | null
  authenticated: boolean
  authType: string | null
  binaryPath: string | null
}

/** Every CLI the backend's `/cli/status` `cli` map can carry, keyed by the
 *  provider catalog id (`apps/backend/src/provider/catalog/`). Entries are
 *  optional because an older backend may not report the newer CLIs. */
export interface CliStatusMap {
  claude?: CliStatusInfo
  codex?: CliStatusInfo
  antigravity?: CliStatusInfo
  "grok-cli"?: CliStatusInfo
  cursor?: CliStatusInfo
}

/** Claude and Codex can have entries with the same id, so select by both. */
export const importKey = (item: { id: string; source: string }) =>
  `${item.source}:${item.id}`

interface OnboardingState {
  step: number
  cliStatus: CliStatusMap | null
  scanResult: ScanResult | null
  selectedMcp: Set<string>
  selectedSkills: Set<string>
  selectedAgents: Set<string>
  selectedPlugins: Set<string>
  scanning: boolean
  /** The CLI probe runs on its own and may end without a result. */
  cliScanning: boolean
  importing: boolean
  done: boolean
  checked: boolean

  checkDone: () => Promise<void>
  startScan: () => Promise<void>
  toggleMcp: (key: string) => void
  toggleSkill: (key: string) => void
  toggleAgent: (key: string) => void
  togglePlugin: (key: string) => void
  selectAllMcp: () => void
  selectAllSkills: () => void
  selectAllAgents: () => void
  selectAllPlugins: () => void
  importSelected: () => Promise<void>
  complete: () => Promise<void>
  nextStep: () => void
  prevStep: () => void
}

const api = () => getElectronApi()

/** `cli` is the authoritative per-provider map; `claude`/`codex` remain as
 *  top-level shortcuts for older backends that predate it. */
function toCliStatusMap(res: CliStatusResponse): CliStatusMap {
  const cli = res.cli ?? {}
  return {
    claude: cli.claude ?? res.claude,
    codex: cli.codex ?? res.codex,
    antigravity: cli.antigravity,
    "grok-cli": cli["grok-cli"],
    cursor: cli.cursor,
  }
}

export const useOnboardingStore = create<OnboardingState>((set, get) => ({
  step: 0,
  cliStatus: null,
  scanResult: null,
  selectedMcp: new Set(),
  selectedSkills: new Set(),
  selectedAgents: new Set(),
  selectedPlugins: new Set(),
  scanning: false,
  cliScanning: false,
  importing: false,
  done: false,
  checked: false,

  checkDone: async () => {
    const bridge = api()
    if (!bridge?.onboardingIsDone) {
      set({ done: true, checked: true })
      return
    }
    try {
      const isDone = await bridge.onboardingIsDone()
      set({ done: isDone, checked: true })
    } catch {
      set({ done: true, checked: true })
    }
  },

  startScan: async () => {
    set({ scanning: true, cliScanning: true })
    // CLI binary detection (backend spawns `claude --version` etc.) is the
    // slow half of this scan — it used to run BEFORE the config scan, so
    // the "Import from CLI" list sat on a spinner for the full probe
    // duration. It only feeds the Detect step's status cards, so let it
    // resolve on its own; `scanning` now gates the config scan alone.
    void getCliStatus()
      .catch(() => null)
      .then((res) =>
        set({
          cliStatus: res ? toCliStatusMap(res) : null,
          cliScanning: false,
        })
      )
    try {
      // Config file scanning via Electron IPC (MCP servers, plugins, skills)
      const bridge = api()
      if (bridge?.onboardingScan) {
        const res = (await bridge.onboardingScan()) as
          | {
              ok?: boolean
              claude: ScanResult["claude"]
              codex: ScanResult["codex"]
              projectScope?: ScanResult["projectScope"]
            }
          | undefined
        if (res?.ok) {
          const scan = {
            claude: res.claude,
            codex: res.codex,
            projectScope: res.projectScope,
          } as ScanResult
          const mcpIds = new Set<string>()
          const skillIds = new Set<string>()
          const agentIds = new Set<string>()
          const pluginIds = new Set<string>()
          for (const s of [
            ...(scan.claude?.mcpServers || []),
            ...(scan.codex?.mcpServers || []),
          ])
            mcpIds.add(importKey(s))
          for (const s of [
            ...(scan.claude?.skills || []),
            ...(scan.codex?.skills || []),
          ])
            skillIds.add(importKey(s))
          for (const agent of [
            ...(scan.claude?.agents || []),
            ...(scan.codex?.agents || []),
          ])
            agentIds.add(importKey(agent))
          for (const p of scan.claude?.plugins || [])
            pluginIds.add(importKey(p))
          set({
            scanResult: scan,
            selectedMcp: mcpIds,
            selectedSkills: skillIds,
            selectedAgents: agentIds,
            selectedPlugins: pluginIds,
          })
        }
      }
    } catch {
      // Ignore scan/bootstrap failures and continue with whatever data is available.
    }
    set({ scanning: false })
  },

  toggleMcp: (key) =>
    set((s) => {
      const next = new Set(s.selectedMcp)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return { selectedMcp: next }
    }),

  toggleSkill: (key) =>
    set((s) => {
      const next = new Set(s.selectedSkills)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return { selectedSkills: next }
    }),

  toggleAgent: (key) =>
    set((s) => {
      const next = new Set(s.selectedAgents)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return { selectedAgents: next }
    }),

  togglePlugin: (key) =>
    set((s) => {
      const next = new Set(s.selectedPlugins)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return { selectedPlugins: next }
    }),

  selectAllMcp: () => {
    const scan = get().scanResult
    if (!scan) return
    const all = [
      ...(scan.claude?.mcpServers || []),
      ...(scan.codex?.mcpServers || []),
    ]
    set({ selectedMcp: new Set(all.map(importKey)) })
  },

  selectAllSkills: () => {
    const scan = get().scanResult
    if (!scan) return
    const all = [...(scan.claude?.skills || []), ...(scan.codex?.skills || [])]
    set({ selectedSkills: new Set(all.map(importKey)) })
  },

  selectAllAgents: () => {
    const scan = get().scanResult
    if (!scan) return
    const all = [...(scan.claude?.agents || []), ...(scan.codex?.agents || [])]
    set({ selectedAgents: new Set(all.map(importKey)) })
  },

  selectAllPlugins: () => {
    const scan = get().scanResult
    if (!scan) return
    set({
      selectedPlugins: new Set((scan.claude?.plugins || []).map(importKey)),
    })
  },

  importSelected: async () => {
    const bridge = api()
    if (!bridge?.onboardingImport) return
    const {
      scanResult,
      selectedMcp,
      selectedSkills,
      selectedAgents,
      selectedPlugins,
    } = get()
    if (!scanResult) return
    set({ importing: true })
    try {
      const allMcp = [
        ...(scanResult.claude?.mcpServers || []),
        ...(scanResult.codex?.mcpServers || []),
      ]
      const allSkills = [
        ...(scanResult.claude?.skills || []),
        ...(scanResult.codex?.skills || []),
      ]
      const allAgents = [
        ...(scanResult.claude?.agents || []),
        ...(scanResult.codex?.agents || []),
      ]
      const allPlugins = scanResult.claude?.plugins || []

      const result = (await bridge.onboardingImport({
        mcpServers: allMcp.filter((s) => selectedMcp.has(importKey(s))),
        skills: allSkills.filter((s) => selectedSkills.has(importKey(s))),
        agents: allAgents.filter((a) => selectedAgents.has(importKey(a))),
        plugins: allPlugins.filter((p) => selectedPlugins.has(importKey(p))),
      })) as { ok?: boolean; error?: string } | undefined
      if (!result?.ok) throw new Error(result?.error || "The import failed.")
    } catch (err) {
      const { message } = handleError(err, {
        source: "onboarding-import",
        silent: true,
      })
      toast.error("Couldn't import everything from Claude Code and Codex", {
        description: `${message} Try again with Sync from CLI in the settings.`,
        duration: 15_000,
      })
    } finally {
      set({ importing: false })
    }
  },

  complete: async () => {
    await get().importSelected()
    const bridge = api()
    if (bridge?.onboardingComplete) {
      await bridge.onboardingComplete()
    }
    set({ done: true })
  },

  // Done is the seventh step (`STEPS` in components/onboarding/shared.tsx).
  nextStep: () => set((s) => ({ step: Math.min(6, s.step + 1) })),
  prevStep: () => set((s) => ({ step: Math.max(0, s.step - 1) })),
}))
