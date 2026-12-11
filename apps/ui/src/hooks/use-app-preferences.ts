import { useCallback, useEffect } from "react"
import { usePreferencesStore } from "@/lib/preferences-store"
import { useChatStore } from "@/lib/chat-store"
import type {
  EditorSidebarView,
  PermissionLevel,
} from "@/lib/preferences-store"
import type { ProviderComposerSelection } from "@/lib/provider-composer-selection"
import {
  resolveComposerPreferences,
  selectComposerModel,
  updateProviderComposerSelection,
} from "@/lib/composer-preferences"
import { setComposerUltrafastMode } from "@/lib/composer-speed"

/**
 * Returns the entire persisted preferences store as `[value, setter]`
 * pairs on a single object — saves ~50 lines of boilerplate in App.tsx
 * where each field would otherwise need its own `prefs.xxx` read + a
 * wrapped `setXxx` via `useCallback`.
 *
 * Each setter is memoized against the shared `prefs` reference so the
 * identity is stable as long as the store itself doesn't swap.
 *
 * **Per-thread scoping** (Plan-mode tab-leak fix): the seven composer
 * settings (chatMode, thinkingMode, selectedModel, selectedProviderId,
 * contextWindow, permissionLevel, specialMode) read from
 * `settingsByThread[activeThreadId]` with fall-through to the global
 * preferences as the "default for new threads". Setters write to the active
 * thread's overrides, so flipping one tab to Plan no longer flips the other
 * tabs. Provider/model setters additionally refresh the global new-thread
 * default, which makes the next chat start with the last-used model. The
 * non-chat fields (sidebar, console panel, etc.) stay global because they're
 * window-scoped UI chrome, not per-conversation.
 */
export function useAppPreferences(threadId?: string | null) {
  const prefs = usePreferencesStore()
  const activeThreadId = useChatStore((s) =>
    threadId === undefined ? s.activeThreadId : threadId
  )
  const threadSettings = useChatStore((s) =>
    activeThreadId ? s.settingsByThread[activeThreadId] : undefined
  )
  useEffect(() => {
    if (activeThreadId)
      useChatStore.getState().initializeThreadModelSettings(activeThreadId)
  }, [activeThreadId])
  const selection = resolveComposerPreferences(prefs, threadSettings)

  const updateProviderSelection = useCallback(
    (providerId: string | undefined, patch: ProviderComposerSelection) => {
      updateProviderComposerSelection(activeThreadId, providerId, patch)
    },
    [activeThreadId]
  )

  return {
    prefs,
    sidebarOpen: prefs.sidebarOpen,
    setSidebarOpen: useCallback(
      (v: boolean) => usePreferencesStore.getState().set("sidebarOpen", v),
      []
    ),
    selectedModel: selection.selectedModel,
    setSelectedModel: useCallback(
      (v: string, providerId?: string) => {
        selectComposerModel(activeThreadId, v, providerId)
      },
      [activeThreadId]
    ),
    selectedProviderId: selection.selectedProviderId,
    setSelectedProviderId: useCallback(
      (v: string) => {
        usePreferencesStore.getState().set("selectedProviderId", v)
        if (activeThreadId)
          useChatStore
            .getState()
            .setThreadSetting(activeThreadId, "selectedProviderId", v)
      },
      [activeThreadId]
    ),
    // Pinned to the model's maximum ("1m" where the model exposes the
    // descriptor; models without it ignore the value). The 200k/1M dropdown
    // was removed — stale persisted "200k" selections are overridden here.
    contextWindow: "1m" as const,
    setContextWindow: useCallback(
      (v: "200k" | "1m", providerId?: string) => {
        updateProviderSelection(providerId, { contextWindow: v })
        if (activeThreadId)
          useChatStore
            .getState()
            .setThreadSetting(activeThreadId, "contextWindow", v)
        else usePreferencesStore.getState().set("contextWindow", v)
      },
      [activeThreadId, updateProviderSelection]
    ),
    thinkingMode: selection.thinkingMode,
    setThinkingMode: useCallback(
      (v: string | null, providerId?: string) => {
        updateProviderSelection(providerId, { thinkingMode: v })
        if (activeThreadId)
          useChatStore
            .getState()
            .setThreadSetting(activeThreadId, "thinkingMode", v)
        else usePreferencesStore.getState().set("thinkingMode", v)
      },
      [activeThreadId, updateProviderSelection]
    ),
    webSearch: prefs.webSearch,
    setWebSearch: useCallback(
      (v: boolean) => usePreferencesStore.getState().set("webSearch", v),
      []
    ),
    // Codex / Claude CLI Fast Mode (priority compute). BetterC0de models it as a
    // provider/model option, so keep the legacy global value as fallback
    // while storing the active provider's explicit choice in the scoped map.
    fastMode: selection.fastMode,
    setFastMode: useCallback(
      (v: boolean) => {
        updateProviderSelection(undefined, { fastMode: v })
        // Codex Ultrafast rides on Fast mode: Fast off means standard speed.
        if (!v) setComposerUltrafastMode(activeThreadId, undefined, false)
        usePreferencesStore.getState().set("fastMode", v)
      },
      [activeThreadId, updateProviderSelection]
    ),
    chatMode: selection.chatMode,
    setChatMode: useCallback(
      (v: string) => {
        if (activeThreadId)
          useChatStore
            .getState()
            .setThreadSetting(activeThreadId, "chatMode", v)
        else usePreferencesStore.getState().set("chatMode", v)
      },
      [activeThreadId]
    ),
    specialMode: selection.specialMode,
    agentWindowMode: prefs.agentWindowMode,
    setAgentWindowMode: useCallback(
      (v: "sidebar" | "tab" | "popout" | "fullscreen") =>
        usePreferencesStore.getState().set("agentWindowMode", v),
      []
    ),
    terminalOpen: prefs.terminalOpen,
    setTerminalOpen: useCallback(
      (v: boolean) => usePreferencesStore.getState().set("terminalOpen", v),
      []
    ),
    diffOpen: prefs.diffOpen,
    setDiffOpen: useCallback(
      (v: boolean) => usePreferencesStore.getState().set("diffOpen", v),
      []
    ),
    consolePanelOpen: prefs.consolePanelOpen,
    setConsolePanelOpen: useCallback(
      (v: boolean) => usePreferencesStore.getState().set("consolePanelOpen", v),
      []
    ),
    consolePanelHeight: prefs.consolePanelHeight,
    setConsolePanelHeight: useCallback(
      (v: number) =>
        usePreferencesStore.getState().set("consolePanelHeight", v),
      []
    ),
    editorSplitRatio: prefs.editorSplitRatio,
    setEditorSplitRatio: useCallback(
      (v: number) => usePreferencesStore.getState().set("editorSplitRatio", v),
      []
    ),
    editorWordWrap: prefs.editorWordWrap,
    setEditorWordWrap: useCallback(
      (v: boolean) => usePreferencesStore.getState().set("editorWordWrap", v),
      []
    ),
    editorMinimap: prefs.editorMinimap,
    setEditorMinimap: useCallback(
      (v: boolean) => usePreferencesStore.getState().set("editorMinimap", v),
      []
    ),
    editorStickyScroll: prefs.editorStickyScroll,
    setEditorStickyScroll: useCallback(
      (v: boolean) =>
        usePreferencesStore.getState().set("editorStickyScroll", v),
      []
    ),
    editorRenderWhitespace: prefs.editorRenderWhitespace,
    setEditorRenderWhitespace: useCallback(
      (v: boolean) =>
        usePreferencesStore.getState().set("editorRenderWhitespace", v),
      []
    ),
    editorInlayHints: prefs.editorInlayHints,
    setEditorInlayHints: useCallback(
      (v: boolean) => usePreferencesStore.getState().set("editorInlayHints", v),
      []
    ),
    editorLineNumbers: prefs.editorLineNumbers,
    setEditorLineNumbers: useCallback(
      (v: boolean) =>
        usePreferencesStore.getState().set("editorLineNumbers", v),
      []
    ),
    explorerWidth: prefs.explorerWidth,
    setExplorerWidth: useCallback(
      (v: number) => usePreferencesStore.getState().set("explorerWidth", v),
      []
    ),
    chatPanelWidth: prefs.chatPanelWidth,
    setChatPanelWidth: useCallback(
      (v: number) => usePreferencesStore.getState().set("chatPanelWidth", v),
      []
    ),
    permissionLevel: selection.permissionLevel,
    setPermissionLevel: useCallback(
      (v: PermissionLevel) => {
        if (activeThreadId)
          useChatStore
            .getState()
            .setThreadSetting(activeThreadId, "permissionLevel", v)
        else usePreferencesStore.getState().set("permissionLevel", v)
      },
      [activeThreadId]
    ),
    workspaceTab: prefs.workspaceTab,
    setWorkspaceTab: useCallback(
      (v: "overview" | "plan" | "files" | "git" | "diff" | "browser") =>
        usePreferencesStore.getState().set("workspaceTab", v),
      []
    ),
    appMode: prefs.appMode,
    setAppMode: useCallback(
      (v: "agent" | "editor" | "design") =>
        usePreferencesStore.getState().set("appMode", v),
      []
    ),
    sidebarWidth: prefs.sidebarWidth,
    setSidebarWidth: useCallback(
      (v: number) => usePreferencesStore.getState().set("sidebarWidth", v),
      []
    ),
    rightSidebarWidth: prefs.rightSidebarWidth,
    setRightSidebarWidth: useCallback(
      (v: number) => usePreferencesStore.getState().set("rightSidebarWidth", v),
      []
    ),
    rightSidebarOpen: prefs.rightSidebarOpen,
    setRightSidebarOpen: useCallback(
      (v: boolean) => usePreferencesStore.getState().set("rightSidebarOpen", v),
      []
    ),
    workspaceSidebarOpen: prefs.workspaceSidebarOpen,
    setWorkspaceSidebarOpen: useCallback(
      (v: boolean) =>
        usePreferencesStore.getState().set("workspaceSidebarOpen", v),
      []
    ),
    fileTreeOpen: prefs.fileTreeOpen,
    setFileTreeOpen: useCallback(
      (v: boolean) => usePreferencesStore.getState().set("fileTreeOpen", v),
      []
    ),
    editorSidebarView: prefs.editorSidebarView,
    setEditorSidebarView: useCallback(
      (v: EditorSidebarView) =>
        usePreferencesStore.getState().set("editorSidebarView", v),
      []
    ),
  }
}
