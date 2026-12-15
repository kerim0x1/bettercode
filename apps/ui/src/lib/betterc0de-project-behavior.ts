import { useEffect, useState } from "react"
import {
  listProjectConfigSettings,
  type WorkspaceProjectConfigSetting,
} from "@/services/backend/workspaceApi"

export interface BetterC0deImageAttachmentPolicy {
  autoResize: boolean
  maxWidth: number
  maxHeight: number
  maxBase64Bytes: number
}

export const DEFAULT_BETTERC0DE_IMAGE_ATTACHMENT_POLICY: BetterC0deImageAttachmentPolicy =
  {
    autoResize: true,
    maxWidth: 2000,
    maxHeight: 2000,
    maxBase64Bytes: 5 * 1024 * 1024,
  }

export function imageAttachmentPolicyFromProjectConfig(
  settings: ReadonlyArray<Pick<WorkspaceProjectConfigSetting, "key" | "value">>,
  fallback: BetterC0deImageAttachmentPolicy = DEFAULT_BETTERC0DE_IMAGE_ATTACHMENT_POLICY
): BetterC0deImageAttachmentPolicy {
  const map = new Map(settings.map((setting) => [setting.key, setting.value]))
  return {
    autoResize: readConfigBoolean(
      map.get("attachment.image.auto_resize"),
      fallback.autoResize
    ),
    maxWidth: readConfigPositiveInt(
      map.get("attachment.image.max_width"),
      fallback.maxWidth
    ),
    maxHeight: readConfigPositiveInt(
      map.get("attachment.image.max_height"),
      fallback.maxHeight
    ),
    maxBase64Bytes: readConfigPositiveInt(
      map.get("attachment.image.max_base64_bytes"),
      fallback.maxBase64Bytes
    ),
  }
}

const PROJECT_CONFIG_CACHE_TTL_MS = 30_000
const projectConfigCache = new Map<
  string,
  { settings: WorkspaceProjectConfigSetting[]; fetchedAt: number }
>()
const projectConfigInFlight = new Map<
  string,
  Promise<WorkspaceProjectConfigSetting[]>
>()

export function loadProjectConfigCached(
  cwd: string
): Promise<WorkspaceProjectConfigSetting[]> {
  const cached = projectConfigCache.get(cwd)
  if (cached && Date.now() - cached.fetchedAt < PROJECT_CONFIG_CACHE_TTL_MS) {
    return Promise.resolve(cached.settings)
  }
  const existing = projectConfigInFlight.get(cwd)
  if (existing) return existing
  const promise = listProjectConfigSettings(cwd)
    .then((settings) => {
      projectConfigCache.set(cwd, { settings, fetchedAt: Date.now() })
      return settings
    })
    .finally(() => {
      projectConfigInFlight.delete(cwd)
    })
  projectConfigInFlight.set(cwd, promise)
  return promise
}

export function useBetterC0deProjectBehavior(
  projectPath: string | null | undefined,
  fallback: {
    imageAttachmentPolicy?: BetterC0deImageAttachmentPolicy
  } = {}
): {
  imageAttachmentPolicy: BetterC0deImageAttachmentPolicy
  loaded: boolean
} {
  const normalizedCwd = projectPath?.trim() || null
  const initialCached = normalizedCwd
    ? projectConfigCache.get(normalizedCwd)
    : undefined
  const [state, setState] = useState<{
    projectPath: string | null
    settings: WorkspaceProjectConfigSetting[]
    loaded: boolean
  }>(() => ({
    projectPath: normalizedCwd,
    settings: initialCached?.settings ?? [],
    loaded: !normalizedCwd || initialCached !== undefined,
  }))

  useEffect(() => {
    let cancelled = false
    const cwd = projectPath?.trim() || null
    if (!cwd) {
      setState((current) =>
        current.projectPath === null && current.loaded
          ? current
          : { projectPath: null, settings: [], loaded: true }
      )
      return
    }
    const cached = projectConfigCache.get(cwd)
    if (cached && Date.now() - cached.fetchedAt < PROJECT_CONFIG_CACHE_TTL_MS) {
      setState((current) =>
        current.projectPath === cwd &&
        current.loaded &&
        current.settings === cached.settings
          ? current
          : { projectPath: cwd, settings: cached.settings, loaded: true }
      )
      return
    }
    if (cached) {
      setState((current) =>
        current.projectPath === cwd && current.settings === cached.settings
          ? current
          : { projectPath: cwd, settings: cached.settings, loaded: true }
      )
    }
    void loadProjectConfigCached(cwd)
      .then((settings) => {
        if (!cancelled) setState({ projectPath: cwd, settings, loaded: true })
      })
      .catch(() => {
        if (!cancelled)
          setState({ projectPath: cwd, settings: [], loaded: true })
      })
    return () => {
      cancelled = true
    }
  }, [projectPath])

  return {
    loaded: state.loaded,
    imageAttachmentPolicy: imageAttachmentPolicyFromProjectConfig(
      state.settings,
      fallback.imageAttachmentPolicy
    ),
  }
}

function isTruthyConfigValue(value: string): boolean {
  return /^(1|true|yes|on)$/i.test(value.trim())
}

function readConfigBoolean(
  value: string | undefined,
  fallback: boolean
): boolean {
  if (value === undefined) return fallback
  if (isTruthyConfigValue(value)) return true
  if (/^(0|false|no|off)$/i.test(value.trim())) return false
  return fallback
}

function readConfigPositiveInt(
  value: string | undefined,
  fallback: number
): number {
  if (value === undefined) return fallback
  const parsed = Number.parseInt(value.trim(), 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}
