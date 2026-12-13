import { createContext, useContext } from "react"
import { create } from "zustand"
import type { useAppPreferences } from "@/hooks/use-app-preferences"

// Only the browser preview provides this context. Each pane can use the
// existing composer while keeping sample text out of the user's draft store.
export const SampleTabContext = createContext<string | undefined>(undefined)
export const sampleDrafts = new Map<string, string>()

type Preferences = ReturnType<typeof useAppPreferences>
type Selection = Partial<
  Pick<
    Preferences,
    "selectedModel" | "selectedProviderId" | "thinkingMode" | "fastMode"
  >
>
const useSampleSelections = create<Record<string, Selection>>(() => ({}))

export function useSampleSelection(tab: string | undefined) {
  return useSampleSelections((s) => (tab ? s[tab] : undefined))
}

export function initializeSampleSelection(tab: string, selection: Selection) {
  useSampleSelections.setState({ [tab]: selection })
}

// A model/effort change in one sample must not edit another sample's defaults.
export function useSampleComposer(defaults: Preferences): Preferences {
  const key = useContext(SampleTabContext)
  const selection = useSampleSelection(key)
  if (!key) return defaults
  function save(patch: Selection) {
    if (key)
      useSampleSelections.setState((s) => ({ [key]: { ...s[key], ...patch } }))
  }
  return {
    ...defaults,
    ...selection,
    setSelectedProviderId: (selectedProviderId) => save({ selectedProviderId }),
    setSelectedModel: (selectedModel) => save({ selectedModel }),
    setThinkingMode: (thinkingMode) => save({ thinkingMode }),
    setFastMode: (fastMode) => save({ fastMode }),
    // The sample catalog uses the fixed, maximum context of the selected model.
    setContextWindow: () => {},
  }
}

export function finishSampleDraft(tab: string, createdTab: string) {
  sampleDrafts.delete(tab)
  const choices = useSampleSelections.getState()[tab]
  if (choices)
    useSampleSelections.setState({ [createdTab]: choices, [tab]: {} })
}
