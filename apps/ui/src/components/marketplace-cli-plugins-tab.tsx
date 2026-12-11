/**
 * The Plugins place of the Marketplace: plugins of the Claude Code and
 * Codex CLIs, installed ones with their switch and the ones their
 * marketplaces offer. The CLIs stay the source of truth; every change goes
 * through them (see `apps/shell/cli-plugins.cjs`).
 */

import { useMemo, useState } from "react"
import { toast } from "sonner"
import type { CliPlugin } from "@betterc0de/schema"
import {
  AlertCircleIcon,
  FolderOpenIcon,
  Loader2Icon,
  Trash2Icon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { BrandMark } from "@/components/settings/brand-mark"
import type { ConfirmActionRequest } from "@/components/confirm-action-dialog"
import type { useCliPlugins } from "@/hooks/use-cli-plugins"
import {
  CLI_LABEL,
  pluginComponentSummary,
  pluginDisplayName,
  pluginMatches,
  pluginSummary,
} from "@/lib/marketplace-view"
import { cn } from "@/lib/utils"
import { getElectronApi } from "@/services/ipc-facade"
import {
  CardGroup,
  DetailFacts,
  DetailList,
  DetailPanel,
  ItemTile,
  MarketplaceCard,
  MarketplaceNote,
} from "@/components/marketplace/marketplace-parts"

export type CliPlugins = ReturnType<typeof useCliPlugins>
type CliFilter = "all" | CliPlugin["source"]

/** Available plugins shown before "Show all": the marketplaces list hundreds. */
const AVAILABLE_PAGE = 48

export function pluginKey(plugin: CliPlugin): string {
  return `${plugin.source}:${plugin.id}`
}

function isCancelled(error: string | undefined): boolean {
  return Boolean(error && error.toLowerCase().includes("cancelled"))
}

/** Toggle, install and uninstall with their feedback, shared by Plugins and Installed. */
export function createPluginActions(
  plugins: CliPlugins,
  confirm: (request: ConfirmActionRequest) => void
) {
  const run = async (
    mutation: "toggle" | "install" | "uninstall",
    plugin: CliPlugin,
    enabled?: boolean
  ) => {
    const name = pluginDisplayName(plugin)
    const result = await plugins.mutate(
      mutation,
      plugin.source,
      plugin.id,
      enabled
    )
    if (result.ok) {
      if (mutation === "install") toast.success(`${name} installed`)
      if (mutation === "uninstall") toast.success(`${name} uninstalled`)
      return true
    }
    if (!isCancelled(result.error)) {
      const verb =
        mutation === "toggle" ? (enabled ? "turn on" : "turn off") : mutation
      toast.error(`Couldn't ${verb} ${name}`, {
        description: result.error || "The CLI reported an error",
      })
    }
    return false
  }

  return {
    toggle: (plugin: CliPlugin, enabled: boolean) =>
      void run("toggle", plugin, enabled),
    // The main process asks in a native dialog that names the command.
    install: (plugin: CliPlugin) => void run("install", plugin),
    uninstall: (plugin: CliPlugin, onDone?: () => void) =>
      confirm({
        title: `Uninstall ${pluginDisplayName(plugin)}?`,
        description: `Runs \`${plugin.source} plugin ${plugin.source === "claude" ? "uninstall" : "remove"} ${plugin.id}\`. ${CLI_LABEL[plugin.source]} stops loading it in every session.`,
        confirmLabel: "Uninstall",
        destructive: true,
        onConfirm: async () => {
          if (await run("uninstall", plugin)) onDone?.()
        },
      }),
  }
}

export type PluginActions = ReturnType<typeof createPluginActions>

function PluginSwitch({
  plugin,
  busy,
  actions,
}: {
  plugin: CliPlugin
  busy: boolean
  actions: PluginActions
}) {
  if (busy) {
    return <Loader2Icon className="size-4 animate-spin text-muted-foreground" />
  }
  return (
    <Switch
      size="sm"
      checked={plugin.enabled}
      onCheckedChange={(enabled) => actions.toggle(plugin, enabled)}
      aria-label={`${plugin.enabled ? "Turn off" : "Turn on"} ${pluginDisplayName(plugin)}`}
    />
  )
}

function InstallPluginButton({
  plugin,
  busy,
  actions,
}: {
  plugin: CliPlugin
  busy: boolean
  actions: PluginActions
}) {
  if (busy) {
    return (
      <span className="inline-flex h-6 items-center gap-1.5 px-1 text-xs text-muted-foreground">
        <Loader2Icon className="size-3.5 animate-spin" />
        Installing
      </span>
    )
  }
  return (
    <Button
      variant="outline"
      size="xs"
      className="rounded-md"
      onClick={() => actions.install(plugin)}
    >
      Install
    </Button>
  )
}

export function PluginCard({
  plugin,
  installed,
  busy,
  selected,
  actions,
  onOpen,
}: {
  plugin: CliPlugin
  installed: boolean
  busy: boolean
  selected: boolean
  actions: PluginActions
  onOpen: () => void
}) {
  const name = pluginDisplayName(plugin)
  const meta = installed
    ? pluginComponentSummary(plugin) || plugin.marketplace
    : [plugin.interface?.category, plugin.marketplace]
        .filter(Boolean)
        .join(" · ")
  return (
    <MarketplaceCard
      tile={<ItemTile kind="plugin" name={plugin.name} />}
      title={name}
      badge={<BrandMark id={plugin.source} className="[&_img]:size-3" />}
      description={pluginSummary(plugin)}
      meta={meta}
      dimmed={installed && !plugin.enabled}
      selected={selected}
      onOpen={onOpen}
      action={
        installed ? (
          <PluginSwitch plugin={plugin} busy={busy} actions={actions} />
        ) : (
          <InstallPluginButton plugin={plugin} busy={busy} actions={actions} />
        )
      }
    />
  )
}

export function PluginDetail({
  plugin,
  installed,
  busy,
  actions,
  onClose,
}: {
  plugin: CliPlugin
  installed: boolean
  busy: boolean
  actions: PluginActions
  onClose: () => void
}) {
  const c = plugin.components
  return (
    <DetailPanel
      tile={<ItemTile kind="plugin" name={plugin.name} size="lg" />}
      title={pluginDisplayName(plugin)}
      subtitle={
        <>
          <BrandMark id={plugin.source} className="[&_img]:size-3" />
          <span className="truncate">
            {CLI_LABEL[plugin.source]} plugin
            {installed ? (plugin.enabled ? " · on" : " · off") : ""}
          </span>
        </>
      }
      onClose={onClose}
      actions={
        installed ? (
          <>
            <label className="inline-flex items-center gap-2 text-xs text-muted-foreground">
              <PluginSwitch plugin={plugin} busy={busy} actions={actions} />
              {plugin.enabled ? "On" : "Off"}
            </label>
            <div className="ml-auto flex items-center gap-1">
              {plugin.installPath && (
                <Button
                  variant="ghost"
                  size="icon-xs"
                  className="text-muted-foreground"
                  title="Open folder"
                  aria-label="Open folder"
                  onClick={() =>
                    void getElectronApi()?.openPath?.(plugin.installPath)
                  }
                >
                  <FolderOpenIcon />
                </Button>
              )}
              <Button
                variant="ghost"
                size="xs"
                className="rounded-md text-muted-foreground hover:text-destructive"
                disabled={busy}
                onClick={() => actions.uninstall(plugin, onClose)}
              >
                <Trash2Icon />
                Uninstall
              </Button>
            </div>
          </>
        ) : (
          <InstallPluginButton plugin={plugin} busy={busy} actions={actions} />
        )
      }
    >
      <p className="text-[13px] leading-relaxed text-foreground/90">
        {plugin.description || pluginSummary(plugin)}
      </p>
      <DetailFacts
        facts={[
          { label: "Marketplace", value: plugin.marketplace },
          {
            label: "Version",
            value: plugin.version === "unknown" ? "" : plugin.version,
            mono: true,
          },
          { label: "Category", value: plugin.interface?.category ?? "" },
          {
            label: "Scope",
            value: plugin.scope === "project" ? "This project" : "",
          },
          { label: "Id", value: plugin.id, mono: true },
        ]}
      />
      {installed && !pluginComponentSummary(plugin) ? (
        <p className="text-xs text-muted-foreground">
          No skills, agents, commands or servers found in its folder.
        </p>
      ) : null}
      <DetailList title="Skills" items={c.skills} />
      <DetailList title="Agents" items={c.agents} />
      <DetailList title="Commands" items={c.commands} />
      <DetailList
        title="MCP servers"
        items={c.mcpServers.map((server) => ({
          name: server.name,
          description: server.url || server.command,
        }))}
      />
      <DetailList title="Hooks" items={c.hooks.map((name) => ({ name }))} />
    </DetailPanel>
  )
}

/** The CLI chooser above the lists: All, Claude Code or Codex. */
function CliFilterBar({
  value,
  onChange,
}: {
  value: CliFilter
  onChange: (value: CliFilter) => void
}) {
  const options: Array<[CliFilter, string]> = [
    ["all", "All"],
    ["claude", CLI_LABEL.claude],
    ["codex", CLI_LABEL.codex],
  ]
  return (
    <div
      role="group"
      aria-label="Show plugins for"
      className="flex items-center gap-0.5"
    >
      {options.map(([option, label]) => (
        <button
          key={option}
          type="button"
          aria-pressed={value === option}
          onClick={() => onChange(option)}
          className={cn(
            "inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors duration-100 focus-visible:outline-2 focus-visible:outline-foreground/40",
            value === option
              ? "bg-foreground/[0.08] text-foreground"
              : "text-muted-foreground hover:bg-foreground/[0.04] hover:text-foreground"
          )}
        >
          {option === "all" ? (
            label
          ) : (
            <BrandMark id={option} label className="[&_img]:size-3.5" />
          )}
        </button>
      ))}
    </div>
  )
}

export function PluginsSection({
  query,
  plugins,
  actions,
}: {
  query: string
  plugins: CliPlugins
  actions: PluginActions
}) {
  const [cli, setCli] = useState<CliFilter>("all")
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [showAll, setShowAll] = useState(false)
  const { inventory, available } = plugins

  const inCli = (plugin: CliPlugin) => cli === "all" || plugin.source === cli
  const installed = useMemo(
    () =>
      inventory
        ? [...inventory.claude.plugins, ...inventory.codex.plugins].filter(
            (plugin) =>
              (cli === "all" || plugin.source === cli) &&
              pluginMatches(plugin, query)
          )
        : [],
    [inventory, cli, query]
  )
  const offered = useMemo(
    () =>
      available
        ? [...available.claude, ...available.codex].filter(
            (plugin) =>
              (cli === "all" || plugin.source === cli) &&
              pluginMatches(plugin, query)
          )
        : [],
    [available, cli, query]
  )
  const offeredShown = showAll ? offered : offered.slice(0, AVAILABLE_PAGE)

  const all = [...installed, ...offered]
  const selected = all.find((plugin) => pluginKey(plugin) === selectedKey)
  const selectedInstalled = installed.some(
    (plugin) => pluginKey(plugin) === selectedKey
  )

  const notes = inventory
    ? (["claude", "codex"] as const)
        .filter((source) => cli === "all" || cli === source)
        .map((source) => {
          const state = inventory[source]
          if (!state.cliDetected) {
            return (
              <MarketplaceNote key={source} icon={<AlertCircleIcon />}>
                {CLI_LABEL[source]} isn't set up on this computer, so its
                plugins can't be listed or installed.
              </MarketplaceNote>
            )
          }
          if (state.error) {
            return (
              <MarketplaceNote
                key={source}
                icon={<AlertCircleIcon />}
                tone="warning"
              >
                {CLI_LABEL[source]}: {state.error}
              </MarketplaceNote>
            )
          }
          return null
        })
    : []

  return (
    <div className="flex min-h-0 flex-1">
      <div className="min-w-0 flex-1 space-y-7 overflow-y-auto px-6 py-5">
        <CliFilterBar
          value={cli}
          onChange={(value) => {
            setCli(value)
            setShowAll(false)
          }}
        />
        {notes}
        {plugins.error && (
          <MarketplaceNote icon={<AlertCircleIcon />} tone="warning">
            {plugins.error}
          </MarketplaceNote>
        )}
        {plugins.loading && !inventory ? (
          <MarketplaceNote icon={<Loader2Icon className="animate-spin" />}>
            Reading the CLIs' plugins…
          </MarketplaceNote>
        ) : (
          installed.length > 0 && (
            <CardGroup title="Installed" count={installed.length}>
              {installed.map((plugin) => (
                <PluginCard
                  key={pluginKey(plugin)}
                  plugin={plugin}
                  installed
                  busy={plugins.mutating === pluginKey(plugin)}
                  selected={pluginKey(plugin) === selectedKey}
                  actions={actions}
                  onOpen={() => setSelectedKey(pluginKey(plugin))}
                />
              ))}
            </CardGroup>
          )
        )}
        {plugins.availableLoading && !available ? (
          <MarketplaceNote icon={<Loader2Icon className="animate-spin" />}>
            Reading the marketplaces…
          </MarketplaceNote>
        ) : (
          offered.length > 0 && (
            <CardGroup title="Available" count={offered.length}>
              {offeredShown.map((plugin) => (
                <PluginCard
                  key={pluginKey(plugin)}
                  plugin={plugin}
                  installed={false}
                  busy={plugins.mutating === pluginKey(plugin)}
                  selected={pluginKey(plugin) === selectedKey}
                  actions={actions}
                  onOpen={() => setSelectedKey(pluginKey(plugin))}
                />
              ))}
            </CardGroup>
          )
        )}
        {offered.length > offeredShown.length && (
          <div className="flex justify-center">
            <Button
              variant="outline"
              size="sm"
              className="rounded-lg"
              onClick={() => setShowAll(true)}
            >
              Show all {offered.length}
            </Button>
          </div>
        )}
        {!plugins.loading &&
          !plugins.availableLoading &&
          installed.length === 0 &&
          offered.length === 0 && (
            <MarketplaceNote>
              {query.trim()
                ? `No plugins match "${query.trim()}".`
                : `No plugins for ${cli === "all" ? "either CLI" : CLI_LABEL[cli]} yet.`}
            </MarketplaceNote>
          )}
      </div>
      {selected && inCli(selected) && (
        <PluginDetail
          plugin={selected}
          installed={selectedInstalled}
          busy={plugins.mutating === pluginKey(selected)}
          actions={actions}
          onClose={() => setSelectedKey(null)}
        />
      )}
    </div>
  )
}
