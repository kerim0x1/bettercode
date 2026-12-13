import {
  canSplit,
  flattenColumns,
  insertPaneAt,
  mapPanes,
  removePane,
  type PaneLayoutState,
  type PanePlacement,
  type PaneTab,
  type Pane,
} from "@/lib/pane-layout"

// A sample owns its tab. Keep threadId null so demo IDs never reach live stores.
export function sampleTab(id: number | null, title = "New Chat"): PaneTab {
  return { id: "sample:" + (id ?? "new"), kind: "chat", threadId: null, title }
}

export function sampleId(tabId: string): number | null {
  return tabId === "sample:new" ? null : Number(tabId.slice("sample:".length))
}

function makePane(id: string, tab: PaneTab): Pane {
  return { id, tabs: [tab], activeTabId: tab.id, primaryThreadId: null }
}

export function sampleLayout(tab: PaneTab): PaneLayoutState {
  return {
    columns: [[makePane("demo-1", tab)]],
    activePaneId: "demo-1",
    maximizedPaneId: null,
  }
}

export function activeSample(layout: PaneLayoutState) {
  return sampleId(
    flattenColumns(layout.columns).find((p) => p.id === layout.activePaneId)!
      .activeTabId
  )
}

export function closeSample(
  layout: PaneLayoutState,
  paneId: string,
  tabId?: string
): PaneLayoutState {
  const panes = flattenColumns(layout.columns)
  const pane = panes.find((p) => p.id === paneId)
  if (!pane || (tabId && !pane.tabs.some((t) => t.id === tabId))) return layout
  if (tabId && pane.tabs.length > 1) {
    const tabs = pane.tabs.filter((t) => t.id !== tabId)
    const activeTabId =
      pane.activeTabId === tabId ? tabs[tabs.length - 1]!.id : pane.activeTabId
    return {
      ...layout,
      columns: mapPanes(layout.columns, (p) =>
        p === pane ? { ...p, tabs, activeTabId } : p
      ),
    }
  }
  if (panes.length === 1) return sampleLayout(sampleTab(null))
  const columns = removePane(layout.columns, paneId)
  const activePaneId =
    layout.activePaneId === paneId
      ? flattenColumns(columns)[Math.max(0, panes.indexOf(pane) - 1)]!.id
      : layout.activePaneId
  return { ...layout, columns, activePaneId }
}

// Sidebar clicks focus an open chat or replace the focused tab. Explicit drops
// can also move an existing tab, without ever creating two owners of a draft.
export function placeSample(
  layout: PaneLayoutState,
  tab: PaneTab,
  target = layout.activePaneId,
  placement: PanePlacement | "replace" = "replace"
): PaneLayoutState {
  const panes = flattenColumns(layout.columns)
  if (!panes.some((p) => p.id === target)) return layout
  const source = panes.find((p) => p.tabs.some((t) => t.id === tab.id))
  if (
    source &&
    (placement === "replace" ||
      (source.id === target &&
        (source.tabs.length === 1 || placement === "into")))
  ) {
    return {
      ...layout,
      activePaneId: source.id,
      columns: mapPanes(layout.columns, (p) =>
        p === source ? { ...p, activeTabId: tab.id } : p
      ),
    }
  }
  const { columns } = source ? closeSample(layout, source.id, tab.id) : layout
  if (
    placement !== "replace" &&
    placement !== "into" &&
    canSplit(columns, target, placement)
  ) {
    let n = 1
    while (panes.some((p) => p.id === "demo-" + n)) n++
    const pane = makePane("demo-" + n, tab)
    return {
      ...layout,
      activePaneId: pane.id,
      columns: insertPaneAt(columns, target, pane, placement),
    }
  }
  return {
    ...layout,
    activePaneId: target,
    columns: mapPanes(columns, (p) => {
      if (p.id !== target) return p
      const tabs =
        placement === "replace"
          ? p.tabs.map((t) => (t.id === p.activeTabId ? tab : t))
          : [...p.tabs, tab]
      return { ...p, tabs, activeTabId: tab.id }
    }),
  }
}
