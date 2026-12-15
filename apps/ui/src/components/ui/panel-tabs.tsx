import type { LucideIcon } from "lucide-react"
import { TabsList, TabsTrigger } from "@/components/ui/tabs"
import { cn } from "@/lib/utils"
import "./panel-tabs.css"

interface PanelTab {
  value: string
  label: string
  icon: LucideIcon
  count?: number
}

/** Line tabs with optional counts for workspace panels. */
export function PanelTabs({
  label,
  items,
  className,
}: {
  label: string
  items: readonly PanelTab[]
  className?: string
}) {
  return (
    <TabsList
      variant="line"
      aria-label={label}
      className={cn("panel-tabs", className)}
    >
      {items.map(({ value, label, icon: Icon, count }) => (
        <TabsTrigger key={value} value={value}>
          <Icon className="size-3.5" aria-hidden="true" />
          {label}
          {count !== undefined && <span className="panel-count">{count}</span>}
        </TabsTrigger>
      ))}
    </TabsList>
  )
}
