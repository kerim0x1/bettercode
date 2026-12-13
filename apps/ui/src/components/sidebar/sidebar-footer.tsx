import { type MouseEvent } from "react"
import {
  CheckIcon,
  ChartNoAxesCombinedIcon,
  GaugeIcon,
  SettingsIcon as FileSettingsIcon,
  Volume2Icon,
} from "lucide-react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  FlashOffIcon as FlashOffHugeIcon,
  PaintBoardIcon,
  PaintBrush04Icon,
} from "@hugeicons/core-free-icons"
import { cn } from "@/lib/utils"
import { Account } from "@/preview/sidebar"
import { affectUI } from "@/lib/ui-preview"
import { useChatStore } from "@/lib/chat-store"
import { resolveThreadRuntimePath } from "@/lib/thread-context"
import { openAppWindow } from "@/lib/open-app-window"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Switch } from "@/components/ui/switch"
import { SidebarModeSwitch } from "@/components/sidebar/sidebar-mode-switch"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import {
  SimpleDropdown,
  SimpleDropdownItem,
  SimpleDropdownLabel,
  SimpleDropdownSeparator,
} from "@/components/ui/simple-dropdown"
import {
  SELECTABLE_THEME_TEMPLATES,
  useAppearanceStore,
} from "@/lib/appearance-store"
import { getElectronApi } from "@/services/ipc-facade"
import {
  COMPOSER_STYLES,
  ComposerStylePreview,
  setComposerStyle,
  useComposerStyle,
} from "@/components/chat/composer-style"

/**
 * Persistent bottom row of the left sidebar.
 *
 * Contents (left → right):
 *  - User avatar + name (sourced from the local git config; falls back
 *    to the GitHub avatar URL when the user has a `github.user` config).
 *  - Agent/Editor/Canvas switch (`SidebarModeSwitch`), one click per mode,
 *    only where the app has no title bar of its own (browser, remote): the
 *    desktop app shows the switch in the middle of its title bar instead.
 *    If no workspace is attached, Editor opens the shared system browser in
 *    editor-open-folder mode.
 *  - Appearance menu: Simple/Extended UI toggle, sound effects toggle,
 *    theme picker, the chat input style (Simple or Detailed composer), and
 *    a link out to full appearance settings.
 *  - Usage and Limits buttons, which open those pages in the main area.
 *  - Gear button for full settings.
 */
export function SidebarFooter({
  appMode,
  setAppMode,
  gitHubUser,
  gitUserName,
  activeProjectPath,
  setFileTreeOpen,
  setSystemBrowserOpen,
  setSystemBrowserIntent,
  uiSoundEnabled,
  setSettingsTab,
  setSettingsOpen,
}: {
  appMode: "agent" | "editor" | "design"
  setAppMode: (mode: "agent" | "editor" | "design") => void
  gitHubUser: string
  gitUserName: string
  activeProjectPath: string | null | undefined
  setFileTreeOpen: (open: boolean) => void
  setSystemBrowserOpen: (open: boolean) => void
  setSystemBrowserIntent: (
    intent: "agent-new-thread" | "editor-open-folder"
  ) => void
  uiSoundEnabled: boolean
  setSettingsTab: (tab: string) => void
  setSettingsOpen: (open: boolean) => void
}) {
  const canOpenWindow = Boolean(getElectronApi()?.windowOpenWith)
  // The frameless desktop window draws its own title bar, which carries the
  // mode switch (see `Titlebar`).
  const titlebarHasModeSwitch = Boolean(getElectronApi()?.windowMinimize)
  const windowHint = canOpenWindow
    ? "Right-click to open in a new window"
    : undefined
  const activeTemplate = useAppearanceStore((s) => s.template)
  const composerStyle = useComposerStyle()
  const displayName = gitUserName.trim() || gitHubUser.trim() || "User"
  const nameParts = displayName.split(/\s+/).filter(Boolean)
  const firstInitial = nameParts[0]?.charAt(0) || "U"
  const lastInitial =
    nameParts.length > 1 ? nameParts.at(-1)?.charAt(0) || "" : ""
  const initials = `${firstInitial}${lastInitial}`.toUpperCase()

  const openModeWindow = (
    event: MouseEvent,
    mode: "agent" | "editor" | "design"
  ) => {
    if (!getElectronApi()?.windowOpenWith) return
    event.preventDefault()
    event.stopPropagation()
    void openAppWindow(mode, activeProjectPath)
  }

  return (
    // The size container. Narrower, the footer gives up the mode's name
    // (below 400px), then the account name (below 340px), then the avatar
    // and some spacing (below 262px), so nothing overlaps or clips down to
    // the sidebar's 220px minimum.
    <div
      data-sidebar-footer=""
      className="@container flex shrink-0 items-center gap-1.5 px-2 py-3 @max-[262px]:gap-1"
    >
      {affectUI ? (
        <Account
          name={gitUserName.trim()}
          user={gitHubUser.trim()}
          settings={() => setSettingsOpen(true)}
        />
      ) : (
        <div
          data-profile={Boolean(gitUserName.trim() || gitHubUser.trim())}
          className="flex min-w-0 flex-1 items-center gap-2.5 @max-[262px]:hidden"
        >
          <Avatar size="sm">
            {gitHubUser ? (
              <AvatarImage
                src={`https://github.com/${gitHubUser}.png?size=56`}
                alt={`${displayName} avatar`}
              />
            ) : null}
            <AvatarFallback className="bg-gradient-to-br from-primary/60 to-primary/20 text-[10px] font-bold text-primary-foreground">
              {initials}
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1 @max-[340px]:hidden">
            <p className="truncate text-[11px] font-medium text-sidebar-foreground">
              {displayName}
            </p>
          </div>
        </div>
      )}

      {!affectUI && !titlebarHasModeSwitch && (
        <SidebarModeSwitch
          mode={appMode}
          onSelect={(mode) => {
            selectWorkspaceMode(
              mode,
              {
                setAppMode,
                setFileTreeOpen,
                setSystemBrowserIntent,
                setSystemBrowserOpen,
              },
              Boolean(activeProjectPath)
            )
          }}
          onOpenWindow={canOpenWindow ? openModeWindow : undefined}
          windowHint={windowHint}
          className="@max-[262px]:mr-auto"
        />
      )}

      {/* Appearance */}
      <SimpleDropdown
        align="end"
        side="top"
        className="min-w-[180px] p-1.5"
        trigger={
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label="Appearance"
                className="flex shrink-0 items-center justify-center rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground @max-[262px]:p-1"
              >
                <HugeiconsIcon
                  icon={PaintBrush04Icon}
                  strokeWidth={2}
                  className="size-3.5"
                />
              </button>
            </TooltipTrigger>
            <TooltipContent side="top">Appearance</TooltipContent>
          </Tooltip>
        }
      >
        {/* Simple Mode toggle is locked ON while Extended UI mode is
            temporarily disabled. The row stays visible (so the user knows
            the feature exists + they're already on the right setting) but
            the Switch + click handler are inert. */}
        <div
          className="flex items-center justify-between gap-3 px-2 py-1.5 opacity-60"
          style={{ borderRadius: "var(--radius)" }}
          title="Extended UI mode is temporarily disabled"
        >
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <HugeiconsIcon
              icon={FlashOffHugeIcon}
              strokeWidth={1.5}
              className="size-3.5 shrink-0 text-muted-foreground"
            />
            <span className="truncate text-xs">Simple Mode</span>
          </div>
          <Switch size="sm" checked disabled />
        </div>
        <div
          className="flex items-center justify-between gap-3 px-2 py-1.5"
          onClick={(e) => {
            e.stopPropagation()
            useAppearanceStore.getState().set("uiSoundEnabled", !uiSoundEnabled)
          }}
          style={{ borderRadius: "var(--radius)" }}
        >
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <Volume2Icon className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate text-xs">Sound Effects</span>
          </div>
          <Switch
            size="sm"
            checked={uiSoundEnabled}
            onCheckedChange={(v) =>
              useAppearanceStore.getState().set("uiSoundEnabled", v)
            }
          />
        </div>
        <SimpleDropdownSeparator />
        <SimpleDropdownLabel>Theme</SimpleDropdownLabel>
        {SELECTABLE_THEME_TEMPLATES.map((tmpl) => {
          const isActive = activeTemplate === tmpl.id
          return (
            <SimpleDropdownItem
              key={tmpl.id}
              onClick={() =>
                useAppearanceStore.getState().applyTemplate(tmpl.id)
              }
              active={isActive}
              className="my-0.5 gap-2.5 px-2 py-1.5"
            >
              <div
                className="flex h-5 w-9 shrink-0 items-center overflow-hidden border border-border/40 ring-1 ring-foreground/5 ring-inset"
                style={{
                  background: tmpl.preview.bg,
                  borderRadius: "var(--radius-sm)",
                }}
              >
                <div
                  className="h-full w-[32%] shrink-0"
                  style={{ background: tmpl.preview.sidebar }}
                />
                <div
                  className="ml-1 h-1 w-2 rounded-full"
                  style={{ background: tmpl.preview.accent }}
                />
              </div>
              <span className={cn("flex-1 text-xs", isActive && "font-medium")}>
                {tmpl.name}
              </span>
              {isActive && (
                <CheckIcon className="size-3.5 shrink-0 text-primary" />
              )}
            </SimpleDropdownItem>
          )
        })}
        {!affectUI && (
          <>
            <SimpleDropdownSeparator />
            <SimpleDropdownLabel>Input style</SimpleDropdownLabel>
            {COMPOSER_STYLES.map((option) => {
              const isActive = composerStyle === option.id
              return (
                <SimpleDropdownItem
                  key={option.id}
                  onClick={() => setComposerStyle(option.id)}
                  active={isActive}
                  aria-pressed={isActive}
                  className="my-0.5 gap-2.5 px-2 py-1.5"
                >
                  <div
                    className="h-5 w-9 shrink-0 overflow-hidden border border-border/40 ring-1 ring-foreground/5 ring-inset"
                    style={{ borderRadius: "var(--radius-sm)" }}
                  >
                    <ComposerStylePreview style={option.id} />
                  </div>
                  <span
                    className={cn("flex-1 text-xs", isActive && "font-medium")}
                  >
                    {option.label}
                  </span>
                  {isActive && (
                    <CheckIcon className="size-3.5 shrink-0 text-primary" />
                  )}
                </SimpleDropdownItem>
              )
            })}
          </>
        )}
        <SimpleDropdownSeparator />
        <SimpleDropdownItem
          onClick={() => {
            setSettingsTab("appearance")
            setSettingsOpen(true)
          }}
          className="gap-2.5 px-2 py-1.5"
        >
          <HugeiconsIcon
            icon={PaintBoardIcon}
            strokeWidth={1.5}
            className="size-3.5 text-muted-foreground"
          />
          <span className="flex-1 text-xs">Customize</span>
        </SimpleDropdownItem>
      </SimpleDropdown>

      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label="Usage"
            className="flex shrink-0 items-center justify-center rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground @max-[262px]:p-1"
            onClick={() =>
              window.dispatchEvent(new CustomEvent("betterc0de:open-usage"))
            }
          >
            <ChartNoAxesCombinedIcon className="size-3.5" />
          </button>
        </TooltipTrigger>
        <TooltipContent side="top">Usage</TooltipContent>
      </Tooltip>

      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label="Limits"
            className="flex shrink-0 items-center justify-center rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground @max-[262px]:p-1"
            onClick={() =>
              window.dispatchEvent(new CustomEvent("betterc0de:open-limits"))
            }
          >
            <GaugeIcon className="size-3.5" />
          </button>
        </TooltipTrigger>
        <TooltipContent side="top">Limits</TooltipContent>
      </Tooltip>

      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label="Settings"
            className="flex shrink-0 items-center justify-center rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground @max-[262px]:p-1"
            onClick={() => setSettingsOpen(true)}
          >
            <FileSettingsIcon className="size-3.5" />
          </button>
        </TooltipTrigger>
        <TooltipContent side="top">Settings</TooltipContent>
      </Tooltip>
    </div>
  )
}
/** Both the classic switch and the preview menu keep the same editor entry path. */
export function selectWorkspaceMode(
  mode: "agent" | "editor" | "design",
  actions: Pick<
    React.ComponentProps<typeof SidebarFooter>,
    | "setAppMode"
    | "setFileTreeOpen"
    | "setSystemBrowserIntent"
    | "setSystemBrowserOpen"
  >,
  hasProject: boolean
) {
  actions.setAppMode(mode)
  if (mode !== "editor") return
  actions.setFileTreeOpen(true)
  if (
    hasProject ||
    useChatStore
      .getState()
      .threads.some((thread) => resolveThreadRuntimePath(thread))
  )
    return
  actions.setSystemBrowserIntent("editor-open-folder")
  actions.setSystemBrowserOpen(true)
}
