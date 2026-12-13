import { PaneGrid } from "@/components/layout/panes/pane-grid"
import type { PaneChatBag } from "@/components/layout/panes/pane"
import { flattenColumns, normalizePlacement } from "@/lib/pane-layout"
import {
  activateSamplePane,
  closeSamplePane,
  openFleetChat,
  openPanel,
  selectChat,
  useDemo,
  type View,
} from "./demo"
import { sampleId } from "./sample-panes"

const workspace = {
  files: "Files",
  git: "Git",
  diff: "Changes",
  plan: "Plan",
  terminal: "Terminal",
} satisfies Record<string, View>

export function SampleGrid({ chatBag }: { chatBag: PaneChatBag }) {
  const grid = useDemo((s) => s.grid)
  const panes = flattenColumns(grid.columns)
  return (
    <PaneGrid
      sample
      layout={{ ...grid, panes }}
      chatBag={chatBag}
      setActivePane={activateSamplePane}
      closePane={closeSamplePane}
      closeTab={closeSamplePane}
      setActiveTab={(_, tabId) => selectChat(sampleId(tabId))}
      addTab={(paneId, kind) => {
        if (kind === "chat") selectChat(null, "into", paneId)
        else openPanel(workspace[kind])
      }}
      moveTabToPane={(from, tabId, to, mode) => {
        if (panes.find((p) => p.id === from)?.tabs.some((t) => t.id === tabId))
          selectChat(sampleId(tabId), normalizePlacement(mode), to)
      }}
      openThreadOnPane={(threadId, _, to, mode) => {
        if (typeof threadId === "string" && threadId.startsWith("fleet:"))
          return openFleetChat(threadId.slice(6), normalizePlacement(mode), to)
        if (typeof threadId === "string" && /^sample:\d+$/.test(threadId))
          selectChat(sampleId(threadId), normalizePlacement(mode), to)
      }}
    />
  )
}
