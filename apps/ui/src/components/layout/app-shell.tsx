import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react"
import { TooltipProvider } from "@/components/ui/tooltip"
import { Onboarding } from "@/components/onboarding"
import { ErrorBoundary } from "@/components/error-boundary"
import { Titlebar } from "@/components/layout/titlebar"
import { selectWorkspaceMode } from "@/components/sidebar/sidebar-footer"
import { LeftSidebar } from "@/components/layout/left-sidebar"
import { MainArea } from "@/components/layout/main-area"
import { WorkspaceRightPanel } from "@/components/layout/workspace-right-panel"
import { useAppUiStore } from "@/lib/app-ui-store"
import { affectUI } from "@/lib/ui-preview"
import { useStudio } from "@/preview/studio-store"
import { useDemo, showOverlay, showReport, showDirectory } from "@/preview/demo"
import { SidebarRestore } from "@/preview/sidebar"
import {
  useLiveNavigation,
  openLivePage,
  closeLivePage,
  newLiveChat,
} from "@/preview/live-navigation"
import { PreviewNavigation } from "@/preview/navigation"
import type {
  TitlebarProps,
  LeftSidebarProps,
  MainAreaProps,
  WorkspaceRightPanelProps,
} from "@/hooks/use-app-shell-bundles"
import type { UsageView } from "@/components/usage-page"
import { useAutomationRunChats } from "@/hooks/use-automation-run-chats"
import { OPEN_AUTOMATIONS_EVENT } from "@/lib/automations-page"
import {
  OPEN_PULL_REQUESTS_EVENT,
  pullRequestsPageTarget,
  type PullRequestsPageTarget,
} from "@/lib/pull-requests-page"

// The usage page is a whole dashboard that only appears once the user asks
// for it, so a static import parked it in the entry chunk and pushed it past
// the pre-first-paint budget. Lazy keeps it off the critical path.
const UsagePage = lazy(() =>
  import("@/components/usage-page").then((m) => ({ default: m.UsagePage }))
)
const Studio = lazy(() => import("@/preview/studio"))
const SampleWorkspace = lazy(() =>
  import("@/preview/workspace").then((m) => ({
    default: m.SampleWorkspace,
  }))
)
const LiveDirectory = lazy(() => import("@/preview/live-directory"))
const LiveAgents = lazy(() => import("@/preview/live-agents"))
const PreviewDirectory = lazy(() => import("@/preview/directory"))
const FleetPage = lazy(() => import("@/preview/fleet"))
const DemoUsagePage = lazy(() => import("@/preview/usage-page"))
const SettingsPage = lazy(() =>
  import("@/components/settings/settings-page").then((m) => ({
    default: m.SettingsPage,
  }))
)
const AutomationsPage = lazy(() =>
  import("@/components/automations/automations-page").then((m) => ({
    default: m.AutomationsPage,
  }))
)
const PullRequestsPage = lazy(() =>
  import("@/components/pull-requests/pull-requests-page").then((m) => ({
    default: m.PullRequestsPage,
  }))
)

/** Escape closes a page, but not from a field or a menu that took it. */
function closesPage(event: KeyboardEvent): boolean {
  if (event.key !== "Escape" || event.defaultPrevented) return false
  if (
    affectUI &&
    (useDemo.getState().overlay ||
      document.querySelector('[role="dialog"][data-state="open"]'))
  )
    return false
  const target = event.target as HTMLElement | null
  return !target?.closest(
    'input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="dialog"], [role="menu"], [role="listbox"]'
  )
}

function useSettingsPage() {
  // Settings is a page in the main area like Usage; its open state and tab
  // stay in the app UI store, where every "open Settings" call sets them.
  const settingsOpen = useAppUiStore((s) => s.settingsOpen)
  const settingsTab = useAppUiStore((s) => s.settingsTab)
  const setSettingsOpen = useAppUiStore((s) => s.setSettingsOpen)
  const setSettingsTab = useAppUiStore((s) => s.setSettingsTab)
  const closeSettings = useCallback(() => {
    setSettingsOpen(false)
    setSettingsTab("general")
  }, [setSettingsOpen, setSettingsTab])
  useEffect(() => {
    if (!affectUI) return
    const view = new URLSearchParams(window.location.search).get("view")
    if (view === "settings" || view === "appearance" || view === "layout") {
      setSettingsTab(view === "settings" ? "general" : view)
      setSettingsOpen(true)
    }
  }, [setSettingsOpen, setSettingsTab])
  return { settingsOpen, settingsTab, setSettingsTab, closeSettings }
}

/**
 * Top-level app layout shell. Composes:
 *  - `<TooltipProvider>` + `<Onboarding>` providers/overlays.
 *  - Titlebar (frameless Electron mode).
 *  - Three-column body: `<LeftSidebar>` (collapsible), `<MainArea>` (chat
 *    column + dialogs), `<WorkspaceRightPanel>` (agent mode only).
 *
 * Passed prop bags rather than destructured individually because the
 * three child components each need ~30 props — laying them out
 * individually here would just duplicate the long prop lists. The
 * indirection keeps `App.tsx` focused on hook wiring rather than JSX
 * plumbing.
 */
export function AppShell({
  titlebarProps,
  sidebarOpen,
  leftSidebarProps,
  mainAreaProps,
  workspaceRightPanelProps,
  showWorkspaceRightPanel,
}: {
  titlebarProps: TitlebarProps
  sidebarOpen: boolean
  leftSidebarProps: LeftSidebarProps
  mainAreaProps: MainAreaProps
  workspaceRightPanelProps: WorkspaceRightPanelProps
  showWorkspaceRightPanel: boolean
}) {
  const lastMode = useRef(leftSidebarProps.appMode)
  const livePage = useLiveNavigation((s) => s.page)
  const [initialUsage] = useState<UsageView | null>(() => {
    if (!affectUI || useDemo.getState().enabled) return null
    const view = new URLSearchParams(window.location.search).get("view")
    if (view === "usage" || view === "tokens") return "tokens"
    if (view === "costs" || view === "cost") return "cost"
    return view === "limits" ? "limits" : null
  })
  const [usageOpen, setUsageOpen] = useState(initialUsage !== null)
  const directory = useDemo((s) => (s.enabled ? s.directory : null))
  const report = useDemo((s) => (s.enabled ? s.report : null))
  // Cost, Tokens or Limits; "open Limits" opens Usage on its Limits view.
  const [usageView, setUsageView] = useState<UsageView>(initialUsage ?? "cost")
  const { settingsOpen, settingsTab, setSettingsTab, closeSettings } =
    useSettingsPage()
  // Automations is a page too (sidebar "Scheduled", Ctrl+Shift+A).
  const [automationsOpen, setAutomationsOpen] = useState(false)
  // Chats that automation runs start in the background join the chat list.
  useAutomationRunChats()

  useEffect(() => {
    const openAutomations = () => {
      if (affectUI && useDemo.getState().enabled)
        return showOverlay("Scheduled")
      closeLivePage()
      setAutomationsOpen(true)
      setUsageOpen(false)
      closeSettings()
    }
    // Opening a chat (the sidebar, a run's "Open chat") leaves the page.
    const leaveAutomations = () => setAutomationsOpen(false)
    window.addEventListener(OPEN_AUTOMATIONS_EVENT, openAutomations)
    window.addEventListener("betterc0de:open-thread", leaveAutomations)
    return () => {
      window.removeEventListener(OPEN_AUTOMATIONS_EVENT, openAutomations)
      window.removeEventListener("betterc0de:open-thread", leaveAutomations)
    }
  }, [closeSettings])

  useEffect(() => {
    const openUsage = (event: Event) => {
      const requested = (event as CustomEvent<{ view?: UsageView }>).detail
        ?.view
      if (affectUI && useDemo.getState().enabled)
        return showReport(
          requested === "cost" || requested === "limits" ? requested : "tokens"
        )
      closeLivePage()
      setUsageView((view) =>
        requested === "tokens" || requested === "cost" || requested === "limits"
          ? requested
          : view === "limits"
            ? "cost"
            : view
      )
      setUsageOpen(true)
      setAutomationsOpen(false)
      closeSettings()
    }
    const openLimits = () => {
      if (affectUI && useDemo.getState().enabled) return showReport("limits")
      closeLivePage()
      setUsageView("limits")
      setUsageOpen(true)
      setAutomationsOpen(false)
      closeSettings()
    }
    window.addEventListener("betterc0de:open-usage", openUsage)
    window.addEventListener("betterc0de:open-limits", openLimits)
    return () => {
      window.removeEventListener("betterc0de:open-usage", openUsage)
      window.removeEventListener("betterc0de:open-limits", openLimits)
    }
  }, [closeSettings])

  // Pull Requests is a page too (sidebar, command palette, a chat's pull
  // request chip); the target is the pull request it shows, if any.
  const [pullRequestsOpen, setPullRequestsOpen] = useState(false)
  const [pullRequestTarget, setPullRequestTarget] =
    useState<PullRequestsPageTarget | null>(null)
  useEffect(() => {
    const openPullRequests = (event: Event) => {
      if (
        affectUI &&
        useDemo.getState().enabled &&
        !pullRequestsPageTarget(event)
      )
        return showOverlay("Pull requests")
      closeLivePage()
      setPullRequestTarget(pullRequestsPageTarget(event))
      setPullRequestsOpen(true)
      setUsageOpen(false)
      setAutomationsOpen(false)
      closeSettings()
    }
    // Opening a chat (a row, "Work on this PR") leaves the page.
    const leavePullRequests = () => setPullRequestsOpen(false)
    window.addEventListener(OPEN_PULL_REQUESTS_EVENT, openPullRequests)
    window.addEventListener("betterc0de:open-thread", leavePullRequests)
    return () => {
      window.removeEventListener(OPEN_PULL_REQUESTS_EVENT, openPullRequests)
      window.removeEventListener("betterc0de:open-thread", leavePullRequests)
    }
  }, [closeSettings])
  // Any other page takes its place.
  useEffect(() => {
    if (settingsOpen || usageOpen || automationsOpen) setPullRequestsOpen(false)
  }, [settingsOpen, usageOpen, automationsOpen])
  // Escape steps back: from a pull request to the list, then to the chat.
  useEffect(() => {
    if (!pullRequestsOpen) return
    const stepBack = (event: KeyboardEvent) => {
      if (!closesPage(event)) return
      if (pullRequestTarget) setPullRequestTarget(null)
      else setPullRequestsOpen(false)
    }
    window.addEventListener("keydown", stepBack)
    return () => window.removeEventListener("keydown", stepBack)
  }, [pullRequestsOpen, pullRequestTarget])

  // One page at a time: opening Settings closes Usage and Automations.
  useEffect(() => {
    if (!report && !livePage) return
    closeSettings()
    setUsageOpen(false)
    setPullRequestsOpen(false)
    setAutomationsOpen(false)
  }, [report, livePage, closeSettings])

  useEffect(() => {
    if (!affectUI) return
    const leavePage = () => {
      closeLivePage()
      closeSettings()
      setUsageOpen(false)
      setPullRequestsOpen(false)
      setAutomationsOpen(false)
    }
    window.addEventListener("betterc0de:open-thread", leavePage)
    window.addEventListener("betterc0de:show-workspace", leavePage)
    if (lastMode.current !== leftSidebarProps.appMode) {
      lastMode.current = leftSidebarProps.appMode
      leavePage()
    }
    return () => {
      window.removeEventListener("betterc0de:open-thread", leavePage)
      window.removeEventListener("betterc0de:show-workspace", leavePage)
    }
  }, [closeSettings, leftSidebarProps.appMode])

  useEffect(() => {
    if (!settingsOpen) return
    closeLivePage()
    if (affectUI)
      useDemo.setState({ directory: null, report: null, mobile: "main" })
    setUsageOpen(false)
    setAutomationsOpen(false)
  }, [settingsOpen])

  useEffect(() => {
    if (
      !usageOpen &&
      !settingsOpen &&
      !automationsOpen &&
      !report &&
      !directory &&
      !livePage
    )
      return
    const closeOnEscape = (event: KeyboardEvent) => {
      if (!closesPage(event)) return
      if (settingsOpen) closeSettings()
      else if (livePage) closeLivePage()
      else if (directory) showDirectory(null)
      else if (report) showReport(null)
      else if (usageOpen) setUsageOpen(false)
      else setAutomationsOpen(false)
    }
    window.addEventListener("keydown", closeOnEscape)
    return () => window.removeEventListener("keydown", closeOnEscape)
  }, [
    usageOpen,
    livePage,
    directory,
    report,
    settingsOpen,
    automationsOpen,
    closeSettings,
  ])

  const mainBody = settingsOpen ? (
    <Suspense fallback={<div className="min-h-0 flex-1 bg-background" />}>
      <ErrorBoundary label="Settings">
        <SettingsPage
          tab={settingsTab}
          onTabChange={setSettingsTab}
          onClose={closeSettings}
        />
      </ErrorBoundary>
    </Suspense>
  ) : livePage ? (
    <Suspense fallback={<div className="min-h-0 flex-1 bg-background" />}>
      <ErrorBoundary label="Workspace tools" key={livePage}>
        {livePage === "integrations" || livePage === "skills" ? (
          <LiveDirectory
            page={livePage}
            providers={leftSidebarProps.providers}
            cwd={
              leftSidebarProps.activeThread?.worktreePath ||
              leftSidebarProps.activeThread?.projectPath
            }
          />
        ) : (
          <LiveAgents
            page={livePage}
            providers={leftSidebarProps.providers}
            onPage={openLivePage}
            onClose={closeLivePage}
            onNewThread={newLiveChat}
          />
        )}
      </ErrorBoundary>
    </Suspense>
  ) : affectUI && directory ? (
    <Suspense fallback={<div className="min-h-0 flex-1 bg-background" />}>
      <ErrorBoundary label="Workspace tools">
        {directory === "fleet" ? (
          <FleetPage />
        ) : (
          <PreviewDirectory
            page={directory}
            providers={leftSidebarProps.providers}
            cwd={leftSidebarProps.activeThread?.projectPath}
          />
        )}
      </ErrorBoundary>
    </Suspense>
  ) : affectUI && report ? (
    <Suspense fallback={<div className="min-h-0 flex-1 bg-background" />}>
      <ErrorBoundary label="Usage">
        <DemoUsagePage view={report} />
      </ErrorBoundary>
    </Suspense>
  ) : usageOpen ? (
    <Suspense fallback={<div className="min-h-0 flex-1 bg-background" />}>
      <ErrorBoundary label="Usage">
        <UsagePage
          onClose={() => setUsageOpen(false)}
          view={usageView}
          onViewChange={setUsageView}
        />
      </ErrorBoundary>
    </Suspense>
  ) : automationsOpen ? (
    <Suspense fallback={<div className="min-h-0 flex-1 bg-background" />}>
      <ErrorBoundary label="Automations">
        <AutomationsPage onClose={() => setAutomationsOpen(false)} />
      </ErrorBoundary>
    </Suspense>
  ) : pullRequestsOpen ? (
    <Suspense fallback={<div className="min-h-0 flex-1 bg-background" />}>
      <ErrorBoundary label="Pull Requests">
        <PullRequestsPage
          onClose={() => setPullRequestsOpen(false)}
          target={pullRequestTarget}
          onTargetChange={setPullRequestTarget}
        />
      </ErrorBoundary>
    </Suspense>
  ) : (
    <ErrorBoundary label="Main Area">
      <MainArea {...mainAreaProps} />
    </ErrorBoundary>
  )

  // Codex-style shell in agent mode: the main body floats as its own
  // rounded card on the dark sidebar surface (gap all around), and the
  // right workspace panel floats next to it as a second card.
  //
  // Canvas gets the same frame next to the same flush sidebar. Editor keeps
  // the flush IDE layout, whose panels bring their own rounded frames —
  // except for the Settings and Usage pages, which have no frame of their
  // own and would otherwise sit edge to edge against the sidebar.
  const studioOpen = useStudio((s) => Boolean(s.page || s.integrations))
  const demo = useDemo((s) => s.enabled)
  const useSampleWorkspace =
    affectUI && demo && !workspaceRightPanelProps.activeThread
  const workspacePanel = useSampleWorkspace ? (
    <Suspense fallback={null}>
      <SampleWorkspace {...workspaceRightPanelProps} />
    </Suspense>
  ) : (
    <WorkspaceRightPanel {...workspaceRightPanelProps} />
  )
  const page = settingsOpen
    ? "settings"
    : (livePage ??
      directory ??
      (usageOpen || report
        ? "usage"
        : automationsOpen
          ? "automations"
          : pullRequestsOpen
            ? "pull-requests"
            : "workspace"))
  const pageOpen = page !== "workspace"
  const floatingShell =
    pageOpen ||
    leftSidebarProps.appMode === "agent" ||
    leftSidebarProps.appMode === "design"
  return (
    <TooltipProvider>
      <Onboarding />
      {affectUI && demo && studioOpen && (
        <Suspense fallback={null}>
          <ErrorBoundary label="Agent workspace">
            <Studio
              providers={leftSidebarProps.providers}
              cwd={leftSidebarProps.activeThread?.projectPath}
            />
          </ErrorBoundary>
        </Suspense>
      )}
      <div
        data-workbench={leftSidebarProps.appMode}
        data-page={page}
        className="flex h-svh flex-col overflow-hidden bg-background text-foreground"
      >
        <ErrorBoundary label="Titlebar">
          <Titlebar {...titlebarProps} />
        </ErrorBoundary>
        {affectUI && (
          <PreviewNavigation
            pageOpen={pageOpen}
            key={leftSidebarProps.appMode}
            onSelectMode={(mode) =>
              selectWorkspaceMode(
                mode,
                leftSidebarProps,
                demo || Boolean(leftSidebarProps.activeThread?.projectPath)
              )
            }
            appMode={leftSidebarProps.appMode}
            sidebarOpen={sidebarOpen}
            setSidebarOpen={leftSidebarProps.setSidebarOpen}
            rightSidebarOpen={workspaceRightPanelProps.rightSidebarOpen}
            setRightSidebarOpen={workspaceRightPanelProps.setRightSidebarOpen}
          />
        )}
        <div
          data-panels=""
          className="flex min-h-0 flex-1 overflow-hidden bg-sidebar"
        >
          {affectUI && <SidebarRestore />}
          <ErrorBoundary label="Left Sidebar">
            <LeftSidebar {...leftSidebarProps} collapsed={!sidebarOpen} />
          </ErrorBoundary>
          {floatingShell ? (
            <div className="flex min-h-0 min-w-0 flex-1 gap-2 overflow-hidden p-2 pl-1">
              {/* Main body card — every direct child stretches to fill it
                  (MainArea's root has no flex-1 of its own). */}
              <div
                data-workspace-frame=""
                className="flex min-h-0 min-w-0 flex-1 overflow-hidden rounded-xl border border-border/40 bg-background shadow-[0_18px_50px_-32px_rgba(0,0,0,0.9)] [&>*]:min-w-0 [&>*]:flex-1 [&>*]:bg-background"
              >
                {mainBody}
              </div>
              {showWorkspaceRightPanel && !(affectUI && pageOpen) && (
                <ErrorBoundary label="Workspace Right Panel">
                  {workspacePanel}
                </ErrorBoundary>
              )}
            </div>
          ) : (
            <>
              {mainBody}
              {showWorkspaceRightPanel && (
                <ErrorBoundary label="Workspace Right Panel">
                  {workspacePanel}
                </ErrorBoundary>
              )}
            </>
          )}
        </div>
      </div>
      {/* Sidebar search, new tasks and pending approvals stay available on every page. */}
      <Suspense fallback={null}>
        <ErrorBoundary label="Workspace dialogs">
          {mainAreaProps.appModals}
        </ErrorBoundary>
      </Suspense>
    </TooltipProvider>
  )
}
