import { useEffect, useRef, type KeyboardEvent } from "react"

/** Match browser and terminal tab navigation. Move focus only, so pressing
 * Enter can hand focus to the selected page or terminal when it opens. */
export function useWorkspaceTabs(activeId: string | null, enabled: boolean) {
  const activeTab = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (enabled)
      activeTab.current?.scrollIntoView?.({
        block: "nearest",
        inline: "nearest",
      })
  }, [activeId, enabled])

  const moveFocus = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const current = event.target
    if (!(current instanceof HTMLButtonElement) || current.role !== "tab")
      return
    const tabs = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')
    )
    const index = tabs.indexOf(current)
    if (index < 0) return
    const target = new Map([
      ["Home", 0],
      ["End", tabs.length - 1],
      ["ArrowLeft", (index - 1 + tabs.length) % tabs.length],
      ["ArrowRight", (index + 1) % tabs.length],
    ]).get(event.key)
    if (target === undefined) return
    event.preventDefault()
    tabs[target]?.focus()
  }
  return { activeTab, onKeyDown: enabled ? moveFocus : undefined }
}
