import { useMemo, useState } from "react"
import { useProviders } from "@/hooks/use-providers"
import {
  useLmStudioModelsSync,
  type LmStudioModel,
} from "@/hooks/use-lm-studio-models"
import {
  useOpenRouterCustomModelsSync,
  useOpenRouterModelsSync,
} from "@/hooks/use-openrouter-models"
import {
  buildOpenRouterGroupModels,
  openRouterCustomUiModels,
} from "@/lib/openrouter-live-models"
import type { OpenRouterLiveModel } from "@/services/backend/providersApi"
import type { UiProvider } from "@/lib/provider-types"

function needsSetup(provider: UiProvider, hint: string): UiProvider {
  return {
    ...provider,
    configured: false,
    status: "warning",
    setupHint: hint,
    statusMessage: hint,
    modelsReady: true,
    models: [],
  }
}

// Keep a saved choice alive while discovery is pending. A hard "false" here
// would make useSelectedProvider persist a different account during startup.
function awaitingSetup(provider: UiProvider, hint: string): UiProvider {
  return {
    ...provider,
    configured: undefined,
    status: undefined,
    statusMessage: undefined,
    setupHint: hint,
    modelsReady: false,
  }
}

/**
 * Returns the app's provider list with the live model lists merged in.
 *
 * The regular `useProviders()` hook returns static builtin providers
 * plus plugin providers; two provider families need live data on top:
 *
 *  - LM Studio's `models: []` starts empty because the actual list lives
 *    on the local server at `localhost:1234`.
 *  - The OpenRouter picker groups (or-qwen, or-deepseek, …) carry curated
 *    fallback ids that rot as OpenRouter rotates its catalog; when the
 *    backend's cached live catalog is available it replaces them.
 *
 * Both polling effects share the same `active` gate (user selected the
 * provider or has the model picker open), and `useMemo` splices the live
 * lists in so the merged result is a drop-in replacement for
 * `useProviders()`.
 */
export function useProvidersWithLmStudio(active: boolean, cwd?: string | null) {
  const baseProviders = useProviders(cwd)
  const [lmModels, setLmModels] = useState<LmStudioModel[]>([])
  const lmRunning = useLmStudioModelsSync(active, setLmModels)
  const [orModels, setOrModels] = useState<OpenRouterLiveModel[] | null>(null)
  useOpenRouterModelsSync(active, setOrModels)
  const [orCustomModels, setOrCustomModels] = useState<string[]>([])
  const orEnabled = useOpenRouterCustomModelsSync(setOrCustomModels)
  const providers = useMemo(() => {
    const orGroups =
      orModels && orModels.length > 0
        ? buildOpenRouterGroupModels(orModels)
        : null
    return baseProviders.map((p) => {
      // The keyless adapter is always configured. Only local discovery tells
      // us whether it actually has a model to offer. Preserve a stored choice
      // until the first probe completes.
      if (p.id === "lmstudio") {
        if (lmRunning === undefined)
          return awaitingSetup(p, "Checking the local server in LM Studio…")
        if (!lmRunning)
          return needsSetup(
            p,
            "Start the local server in LM Studio under Developer → Start Server."
          )
        if (lmModels.length === 0)
          return needsSetup(
            p,
            "The local server is running. Load a model in LM Studio."
          )
        return { ...p, models: lmModels, modelsReady: true }
      }
      if (
        orEnabled === false &&
        (p.id === "openrouter" || p.providerKind === "openrouter")
      )
        return needsSetup(p, "OpenRouter is disabled in Settings → Providers.")
      // The dedicated OpenRouter entry mirrors Settings → Custom models.
      // A key alone still lets the separate vendor groups use their catalogs.
      if (p.id === "openrouter") {
        if (p.configured === false)
          return needsSetup(
            p,
            p.setupHint ||
              "Add an API key in Settings → Providers → OpenRouter."
          )
        if (orEnabled === "unavailable")
          return awaitingSetup(
            p,
            "Couldn’t load the model list. Check Settings → Providers → OpenRouter."
          )
        if (orEnabled === undefined || p.configured === undefined)
          return awaitingSetup(
            p,
            "Waiting for OpenRouter settings and API key status…"
          )
        const models = openRouterCustomUiModels(orCustomModels)
        if (models.length === 0)
          return needsSetup(
            p,
            "Add a model ID in Settings → Providers → OpenRouter → Custom Models."
          )
        return { ...p, models, modelsReady: true }
      }
      const live = orGroups?.get(p.id)
      return live && live.length > 0 ? { ...p, models: live } : p
    })
  }, [baseProviders, lmModels, lmRunning, orModels, orCustomModels, orEnabled])
  return providers
}
