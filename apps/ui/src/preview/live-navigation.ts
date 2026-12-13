import { create } from "zustand"
import { affectUI, demoAvailable } from "@/lib/ui-preview"
import { useAppUiStore } from "@/lib/app-ui-store"
import { useDemo } from "./demo"

const pages = ["integrations", "skills", "agents", "fleet", "workflow"] as const
export type LivePage = (typeof pages)[number]
const requested =
  affectUI && !demoAvailable
    ? new URLSearchParams(window.location.search).get("view")
    : null
const initialPage = pages.find((page) => page === requested) ?? null

// A directory replaces only the main panel. The panes, thread selection,
// settings and pending drafts continue to be owned by their normal stores.
export const useLiveNavigation = create<{
  page: LivePage | null
  fleet: boolean
}>(() => ({
  page: initialPage,
  fleet: initialPage === "fleet",
}))

export function openLivePage(page: LivePage | null) {
  useLiveNavigation.setState({ page, ...(page === "fleet" && { fleet: true }) })
  useDemo.setState({ mobile: "main" })
  if (page) useAppUiStore.getState().setSettingsOpen(false)
}
export function closeLivePage() {
  openLivePage(null)
}
export function newLiveChat() {
  window.dispatchEvent(
    new CustomEvent("betterc0de:open-thread", { detail: { newTab: true } })
  )
}
export function openLiveUsage(view: "tokens" | "cost" | "limits") {
  window.dispatchEvent(
    new CustomEvent("betterc0de:open-usage", { detail: { view } })
  )
}
