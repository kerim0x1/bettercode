/**
 * The Marketplace: one sidebar for where you are (Skills, MCP servers and
 * Plugins to browse; Installed and Create skill for your own), one header
 * with the place's title, its search and its action, and the place itself.
 * The places live in `components/marketplace/`; CLI plugins keep their own
 * file because Installed shares its cards.
 */

import { useEffect, useState } from "react"
import {
  PackageCheckIcon,
  PackageIcon,
  PlusIcon,
  PuzzleIcon,
  RefreshCwIcon,
  SearchIcon,
  ServerIcon,
  SparklesIcon,
  SquarePenIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { ConfirmActionDialog } from "@/components/confirm-action-dialog"
import { useCliPlugins } from "@/hooks/use-cli-plugins"
import { useAppearanceStore } from "@/lib/appearance-store"
import { affectUI } from "@/lib/ui-preview"
import type { MarketplaceSection } from "@/lib/marketplace-view"
import { cn } from "@/lib/utils"
import {
  createPluginActions,
  PluginsSection,
} from "@/components/marketplace-cli-plugins-tab"
import {
  McpSection,
  SkillsSection,
} from "@/components/marketplace/catalog-sections"
import { CreateSkillSection } from "@/components/marketplace/create-skill-section"
import {
  InstalledSection,
  installedCount,
} from "@/components/marketplace/installed-section"
import { useMarketplaceCatalog } from "@/components/marketplace/use-marketplace-catalog"

const SECTIONS: Record<
  MarketplaceSection,
  { label: string; icon: LucideIcon; subtitle: string; search?: string }
> = {
  skills: {
    label: "Skills",
    icon: SparklesIcon,
    subtitle:
      "Instructions Claude Code and Codex load when a task calls for them.",
    search: "Search skills and skills.sh",
  },
  mcp: {
    label: "MCP servers",
    icon: ServerIcon,
    subtitle: "Tools and data sources for every chat in BetterC0de.",
    search: "Search MCP servers",
  },
  plugins: {
    label: "Plugins",
    icon: PuzzleIcon,
    subtitle:
      "Bundles of skills, agents, commands and servers for the Claude Code and Codex CLIs.",
    search: "Search plugins",
  },
  installed: {
    label: "Installed",
    icon: PackageCheckIcon,
    subtitle: "Everything added here, with its switch.",
    search: "Search installed",
  },
  create: {
    label: "Create skill",
    icon: SquarePenIcon,
    subtitle: "Write a skill of your own, or let the agent draft it.",
  },
}

const NAV_GROUPS: Array<{ label: string; sections: MarketplaceSection[] }> = [
  {
    label: "Browse",
    sections: affectUI ? ["mcp"] : ["skills", "mcp", "plugins"],
  },
  {
    label: "Yours",
    sections: affectUI ? ["installed"] : ["installed", "create"],
  },
]

function NavItem({
  section,
  active,
  count,
  onSelect,
}: {
  section: MarketplaceSection
  active: boolean
  count?: number
  onSelect: () => void
}) {
  const { label, icon: Icon } = SECTIONS[section]
  return (
    <button
      type="button"
      aria-current={active ? "page" : undefined}
      onClick={onSelect}
      className={cn(
        "flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] transition-colors duration-100 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground/40",
        active
          ? "bg-foreground/[0.07] font-medium text-foreground"
          : "text-muted-foreground hover:bg-foreground/[0.04] hover:text-foreground"
      )}
    >
      <Icon className="size-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {count ? (
        <span className="text-[11px] font-normal text-muted-foreground tabular-nums">
          {count}
        </span>
      ) : null}
    </button>
  )
}

export function MarketplaceBody({ onClose }: { onClose: () => void }) {
  const [section, setSection] = useState<MarketplaceSection>(
    affectUI ? "mcp" : "skills"
  )
  const [query, setQuery] = useState("")
  const [addingSkill, setAddingSkill] = useState(false)
  const plugins = useCliPlugins(!affectUI)
  const catalog = useMarketplaceCatalog({ includeSkills: !affectUI })
  const actions = createPluginActions(plugins, catalog.setConfirmRequest)
  const { loadAvailable } = plugins
  const info = SECTIONS[section]
  const installed = installedCount(plugins, catalog)

  // The marketplaces are local files now, so the offer loads with the window.
  useEffect(() => {
    if (!affectUI) void loadAvailable()
  }, [loadAvailable])

  return (
    <div
      className="flex h-full min-h-0 w-full"
      data-integration-catalog={affectUI ? "" : undefined}
    >
      <nav
        aria-label="Marketplace"
        className="flex w-52 shrink-0 flex-col gap-4 border-r border-border/50 px-2 py-4"
      >
        <div className="flex items-center gap-2 px-2.5">
          <PackageIcon className="size-4 text-foreground" />
          <span className="text-sm font-semibold">
            {affectUI ? "Integrations" : "Marketplace"}
          </span>
        </div>
        {NAV_GROUPS.map((group) => (
          <div key={group.label} className="space-y-0.5">
            <p className="px-2.5 pb-1 text-[11px] font-medium text-muted-foreground/70">
              {group.label}
            </p>
            {group.sections.map((entry) => (
              <NavItem
                key={entry}
                section={entry}
                active={section === entry}
                count={entry === "installed" ? installed : undefined}
                onSelect={() => {
                  setSection(entry)
                  setQuery("")
                }}
              />
            ))}
          </div>
        ))}
      </nav>

      <div className="flex min-w-0 flex-1 flex-col bg-background">
        <header className="flex h-16 shrink-0 items-center gap-3 border-b border-border/50 pr-4 pl-6">
          <div className="min-w-0 flex-1">
            <h2 className="text-[15px] font-semibold text-foreground">
              {info.label}
            </h2>
            <p className="truncate text-xs text-muted-foreground">
              {info.subtitle}
            </p>
          </div>
          {info.search && (
            <div className="relative w-64 shrink-0">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={info.search}
                aria-label={info.search}
                className="h-8 rounded-lg pl-8 text-xs"
              />
            </div>
          )}
          {section === "skills" && (
            <Button
              variant="outline"
              size="sm"
              className="h-8 rounded-lg"
              aria-pressed={addingSkill}
              onClick={() => setAddingSkill((value) => !value)}
            >
              {addingSkill ? <XIcon /> : <PlusIcon />}
              {addingSkill ? "Close" : "Add from repo"}
            </Button>
          )}
          {section === "plugins" && (
            <Button
              variant="ghost"
              size="icon-sm"
              className="text-muted-foreground"
              title="Read the plugins again"
              aria-label="Read the plugins again"
              disabled={plugins.loading}
              onClick={() => {
                void plugins.refresh(true)
                void loadAvailable()
              }}
            >
              <RefreshCwIcon
                className={cn(plugins.loading && "animate-spin")}
              />
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground"
            title="Close"
            aria-label="Close Marketplace"
            onClick={onClose}
          >
            <XIcon />
          </Button>
        </header>

        {section === "skills" && (
          <SkillsSection query={query} catalog={catalog} adding={addingSkill} />
        )}
        {section === "mcp" && <McpSection query={query} catalog={catalog} />}
        {section === "plugins" && (
          <PluginsSection query={query} plugins={plugins} actions={actions} />
        )}
        {section === "installed" && (
          <InstalledSection
            query={query}
            plugins={plugins}
            actions={actions}
            catalog={catalog}
          />
        )}
        {section === "create" && (
          <CreateSkillSection
            onSaved={() => {
              void catalog.refresh()
              setSection("installed")
            }}
          />
        )}
      </div>

      <ConfirmActionDialog
        request={catalog.confirmRequest}
        onClose={() => catalog.setConfirmRequest(null)}
      />
    </div>
  )
}

export function MarketplaceModal({
  open,
  onClose,
}: {
  open: boolean
  onClose: () => void
}) {
  const isSimple = useAppearanceStore((s) => s.chatUiStyle === "simple")
  if (!open) return null

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!value) onClose()
      }}
    >
      <DialogContent
        data-marketplace=""
        showCloseButton={false}
        className={cn(
          "flex w-[96vw] max-w-[96vw] gap-0 overflow-hidden rounded-2xl p-0",
          isSimple ? "h-[80vh] sm:max-w-5xl" : "h-[86vh] sm:max-w-6xl"
        )}
      >
        <DialogTitle className="sr-only">Marketplace</DialogTitle>
        <MarketplaceBody onClose={onClose} />
      </DialogContent>
    </Dialog>
  )
}
