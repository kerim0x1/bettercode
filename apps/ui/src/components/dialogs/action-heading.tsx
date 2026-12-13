import type { ReactNode } from "react"
import type { LucideIcon } from "lucide-react"
import "./action-dialogs.css"

/** Radix wraps Tab around the first and last tabbable elements. Give a
 * scrollable confirmation body a stop so keyboard users can read it all. */
export function focusScrollableDetails(node: HTMLDivElement | null) {
  if (!node || typeof ResizeObserver === "undefined") return
  const observer = new ResizeObserver(() => {
    node.tabIndex = node.scrollHeight > node.clientHeight ? 0 : -1
  })
  observer.observe(node)
  for (const child of node.children) observer.observe(child)
  return () => observer.disconnect()
}

/** Leave title and description to the host's Dialog or AlertDialog. */
export function ActionHeading({
  icon: Icon,
  children,
}: {
  icon: LucideIcon
  children: ReactNode
}) {
  return (
    <div data-action-heading="">
      <span aria-hidden="true">
        <Icon size={19} strokeWidth={1.85} />
      </span>
      <div className="min-w-0">{children}</div>
    </div>
  )
}
