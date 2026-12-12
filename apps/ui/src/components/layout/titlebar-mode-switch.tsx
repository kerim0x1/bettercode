import { useState, type MouseEvent } from "react"
import { AppWindowIcon, CheckIcon, ChevronDownIcon } from "lucide-react"
import {
  SimpleDropdown,
  SimpleDropdownItem,
} from "@/components/ui/simple-dropdown"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { APP_MODES, ModeIcon } from "@/components/sidebar/sidebar-mode-switch"
import { cn } from "@/lib/utils"

type AppMode = (typeof APP_MODES)[number]["id"]

/**
 * The Agent/Editor/Canvas picker in the title bar, in the title bar menus'
 * language and theme colours only: a 28px `rounded-md` trigger naming the
 * current mode, and a compact menu with one 32px row per mode, the current
 * one on the `accent` row with a check. Hovering a row shows a button that
 * opens the mode in a new window where the shell supports it; right-click
 * does the same.
 */
export function TitlebarModeSwitch({
  mode,
  onSelect,
  onOpenWindow,
}: {
  mode: AppMode
  onSelect: (mode: AppMode) => void
  onOpenWindow?: (event: MouseEvent, mode: AppMode) => void
}) {
  const [open, setOpen] = useState(false)
  const current = APP_MODES.find((entry) => entry.id === mode) ?? APP_MODES[0]!
  const openWindow = (event: MouseEvent, next: AppMode) => {
    onOpenWindow?.(event, next)
    setOpen(false)
  }

  return (
    <SimpleDropdown
      open={open}
      onOpenChange={setOpen}
      align="start"
      side="bottom"
      className="w-[176px] space-y-0.5 p-1"
      trigger={
        <button
          type="button"
          aria-label={`App mode: ${current.label}`}
          className={cn(
            "flex h-7 items-center gap-1.5 rounded-md pr-1.5 pl-2 text-[12px] font-medium text-foreground transition-colors hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-ring",
            open && "bg-muted/60"
          )}
        >
          <ModeIcon mode={current.id} />
          {current.label}
          <ChevronDownIcon
            aria-hidden="true"
            className="size-3 text-muted-foreground"
          />
        </button>
      }
    >
      {APP_MODES.map((entry) => {
        const active = entry.id === mode
        return (
          // The row and its new-window button share one surface.
          <div
            key={entry.id}
            className={cn(
              "group/mode flex items-center transition-colors",
              active ? "bg-accent text-accent-foreground" : "hover:bg-accent/50"
            )}
            style={{ borderRadius: "var(--radius)" }}
          >
            <SimpleDropdownItem
              aria-pressed={active}
              onClick={() => onSelect(entry.id)}
              onContextMenu={
                onOpenWindow
                  ? (event) => openWindow(event, entry.id)
                  : undefined
              }
              className="min-h-8 flex-1 gap-2 px-2 text-[12px] text-inherit hover:bg-transparent"
            >
              <ModeIcon
                mode={entry.id}
                className={active ? undefined : "text-muted-foreground"}
              />
              <span className="flex-1 font-medium">{entry.label}</span>
              {active && (
                <CheckIcon aria-hidden="true" className="size-3.5 shrink-0" />
              )}
            </SimpleDropdownItem>
            {onOpenWindow && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    aria-label={`Open ${entry.label} in a new window`}
                    onClick={(event) => openWindow(event, entry.id)}
                    className="mr-1 flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity group-hover/mode:opacity-100 hover:bg-muted hover:text-foreground focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-ring motion-reduce:transition-none"
                  >
                    <AppWindowIcon className="size-3.5" />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="right">New window</TooltipContent>
              </Tooltip>
            )}
          </div>
        )
      })}
    </SimpleDropdown>
  )
}
