import { useState, useEffect, useMemo, useRef } from "react"
import { useConfirmModelChange } from "@/hooks/use-confirm-model-change"
import {
  Check,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  History,
  CircleAlert,
  Pause,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  X,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogTitle,
  DialogDescription,
  DialogContent,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu"
import { ProviderIcon } from "@/components/provider-icon"
import { useLiveElapsedMs } from "@/components/chat/live-elapsed-time"
import { ConfirmActionDialog } from "@/components/confirm-action-dialog"
import {
  useMarketplaceCatalog,
  type MarketplaceCatalog,
} from "@/components/marketplace/use-marketplace-catalog"
import { MarketplaceModal } from "@/components/marketplace-modal"
import { CreateSkillSection } from "@/components/marketplace/create-skill-section"
import {
  SettingsMcpSection,
  EMPTY_MCP_FORM,
} from "@/components/settings/mcp-section"
import { useChatStore } from "@/lib/chat-store"
import { getElectronApi } from "@/services/ipc-facade"
import {
  selectComposerModel,
  updateProviderComposerSelection,
} from "@/lib/composer-preferences"
import { useAppPreferences } from "@/hooks/use-app-preferences"
import {
  resolveProviderModelSelection,
  resolveProviderModelSwitchSelection,
} from "@/lib/provider-model-selection"
import { resolveThreadProviderSelection } from "@/lib/composer-settings"
import {
  refreshProviderStatus,
  refreshProviderInstances,
} from "@/lib/provider-catalog-store"
import { stringifyCliArgs } from "@/lib/cli-parse"
import { toast } from "sonner"
import { canManageRuntimeConfig, saveRuntimeSkill } from "@/lib/runtime-config"
import { useAppUiStore } from "@/lib/app-ui-store"
import type { UiProvider } from "@/lib/provider-types"
import {
  listProjectMcpServers,
  listProjectSkills,
  type WorkspaceProjectSkill,
  type WorkspaceProjectMcpServer,
} from "@/services/backend/workspaceApi"
import { closeLivePage, newLiveChat } from "./live-navigation"
import { detectOptions } from "./integrations"
import { AppBadge } from "./app-badge"
import { claudeAppLink } from "./claude-directory"
import { providerTitle } from "./integration-data"
import {
  catalogLink,
  directoryItems,
  directoryView,
  withCodexApps,
  type DirectoryFilter,
  type LiveItem,
} from "./live-catalog"
import { useProviderConnectors } from "./use-provider-connectors"
import { useProviderApps } from "./use-provider-apps"
import { Button as AffectButton } from "./affect/button"
import "./studio.css"
import "./integrations.css"
import "./skills.css"
import "./live-directory.css"

function settings(tab: string) {
  const ui = useAppUiStore.getState()
  ui.setSettingsTab(tab)
  ui.setSettingsOpen(true)
}

type Props = {
  page: "integrations" | "skills"
  providers: UiProvider[]
  cwd?: string | null
}
function ProviderBar({
  options,
  active,
  change,
  refresh,
  scanning,
  providers,
}: {
  options: UiProvider[]
  active: UiProvider
  change: (id: string) => void
  refresh: () => void
  scanning: boolean
  providers: UiProvider[]
}) {
  const prefs = useAppPreferences(null)
  const confirmChange = useConfirmModelChange()
  const current = resolveProviderModelSelection({
    providers,
    selectedProviderId: prefs.selectedProviderId,
    selectedModel: prefs.selectedModel,
  }).provider
  const usable =
    providers.includes(active) &&
    active.configured !== false &&
    active.availability !== "unavailable" &&
    active.status !== "disabled" &&
    active.status !== "error" &&
    !!active.models.length
  async function start() {
    const saved = resolveThreadProviderSelection(
      prefs.prefs,
      undefined,
      active.id
    )
    const model =
      active.models.find((m) => m.id === saved?.selectedModel) ??
      active.models[0]
    if (!model || !usable) return
    if (
      !(await confirmChange({
        provider: active,
        modelId: model.id,
        action: "new",
      }))
    )
      return
    const next = resolveProviderModelSwitchSelection({
      provider: active,
      modelId: model.id,
      thinkingMode:
        saved && "thinkingMode" in saved
          ? (saved.thinkingMode ?? null)
          : prefs.thinkingMode,
    })
    const previous = useChatStore.getState().activeThreadId
    newLiveChat()
    const chat = useChatStore.getState()
    const target = chat.activeThreadId
    if (!target || target === previous) {
      toast.error("Couldn’t open a new chat. Close a tab and try again.")
      return
    }
    selectComposerModel(target, next.modelId, active.id)
    updateProviderComposerSelection(target, active.id, {
      thinkingMode: next.thinkingMode,
      contextWindow: next.contextWindow,
    })
    chat.setThreadSetting(target, "thinkingMode", next.thinkingMode)
    chat.setThreadSetting(target, "contextWindow", next.contextWindow)
  }
  return (
    <div className="int-providers">
      {options.slice(0, 3).map((p) => (
        <button
          key={p.id}
          aria-pressed={p.id === active.id}
          onClick={() => change(p.id)}
        >
          <ProviderIcon provider={p} className="size-4" />
          {providerTitle(p)}
        </button>
      ))}
      {options.length > 3 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button aria-pressed={options.indexOf(active) > 2}>
              {options.indexOf(active) > 2 ? providerTitle(active) : "More"}
              <ChevronDown />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="preview-menu max-h-80 overflow-y-auto">
            {options.slice(3).map((p) => (
              <DropdownMenuItem key={p.id} onSelect={() => change(p.id)}>
                <ProviderIcon provider={p} className="size-4" />
                {p.name}
                {p.id === active.id && <Check />}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <span />
      <button onClick={refresh} disabled={scanning} aria-busy={scanning}>
        <RefreshCw
          className={scanning ? "motion-safe:animate-spin" : undefined}
        />{" "}
        {scanning ? "Syncing…" : "Sync"}
      </button>
      {usable ? (
        <button onClick={start}>
          {current?.id === active.id && <Check />} Use in new chat
        </button>
      ) : (
        <button onClick={() => settings("models")}>Set up provider</button>
      )}
    </div>
  )
}

// Authentication and consent are provider-owned. Only open a fixed directory
// after a click. Never pass a home path, connector name or account credentials.
function providerDirectory(provider: UiProvider, row?: LiveItem) {
  if (row?.channel === "server") return null
  switch (provider.providerKind ?? provider.id) {
    case "claude":
    case "claude-terminal": {
      const link =
        row &&
        (row.channel === "suggestion" ||
          row.connector?.status === "unavailable" ||
          row.connector?.status === "previous")
          ? claudeAppLink(row.name)
          : null
      return {
        account: "Claude",
        title: link ? "Open in Claude" : "Claude connectors",
        url: link ?? "https://claude.ai/customize/connectors",
      }
    }
    case "codex": {
      const link = catalogLink(row?.app)
      return {
        account: "ChatGPT",
        title: link ? "Open in ChatGPT" : "ChatGPT apps",
        url: link ?? "https://chatgpt.com/apps/",
      }
    }
    default:
      return null
  }
}

function openDirectory(url: string) {
  const api = getElectronApi()
  if (api?.openExternal) {
    void api.openExternal(url).catch(() =>
      toast.error("Couldn’t open the provider directory", {
        description: url,
      })
    )
  } else window.open(url, "_blank", "noopener,noreferrer")
}

function Details({
  row,
  provider,
  isSkill,
  catalog,
  close,
  configure,
  openApps,
}: {
  row: LiveItem
  provider: UiProvider
  isSkill: boolean
  catalog: MarketplaceCatalog
  close: () => void
  configure: () => void
  openApps: () => void
}) {
  const { item, server, skill } = row
  const directory = isSkill ? null : providerDirectory(provider, row)
  const desktop = canManageRuntimeConfig()
  const [saving, setSaving] = useState(false)
  async function toggleSkill() {
    if (!skill || typeof skill.content !== "string" || saving) return
    setSaving(true)
    try {
      const {
        id,
        name,
        version,
        description,
        content,
        source,
        sourcePath,
        sourceUrl,
        providerKinds,
        providerInstanceIds,
      } = skill
      await saveRuntimeSkill({
        id,
        name,
        version,
        description,
        content,
        source,
        sourcePath,
        sourceUrl,
        providerKinds,
        providerInstanceIds,
        isPublic: skill.public,
        enabled: skill.enabled === false,
      })
      await catalog.refresh()
      close()
    } catch {
      toast.error("Couldn’t update " + skill.name)
    } finally {
      setSaving(false)
    }
  }
  const busy =
    saving || catalog.busy.has(server?.id ?? skill?.id ?? item?.id ?? "")
  function manage() {
    close()
    settings(isSkill ? "skills" : "tools")
  }
  return (
    <>
      <DialogTitle className="flex items-center gap-2">
        {isSkill ? (
          <Sparkles className="size-4" />
        ) : (
          <AppBadge name={row.name} />
        )}
        {row.name}
      </DialogTitle>
      <DialogDescription>
        {row.description ||
          "Review this app’s permissions before connecting your account."}
      </DialogDescription>
      {row.source && !directory && (
        <p className="text-xs break-all text-muted-foreground">{row.source}</p>
      )}
      {row.auth && (
        <p className="text-xs text-muted-foreground capitalize">{row.auth}</p>
      )}
      {row.connector && (
        <div className="rounded-lg border border-border bg-muted/50 px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
          {row.connector.status === "available" &&
            providerTitle(provider) +
              " confirmed access to this app for the current account."}
          {row.connector.status === "unavailable" &&
            "Check access or reconnect this app in " +
              providerTitle(provider) +
              "."}
          {row.connector.status === "reported" &&
            "This app appeared in an earlier report. Sync to confirm access."}
          {row.connector.status === "configured" &&
            "The CLI has a configuration for this server. It may still require sign-in."}
          {row.connector.status === "disabled" &&
            "This integration is disabled in your provider settings."}
          {row.connector.status === "previous" &&
            "Open Claude to check the current sign-in or reconnect."}
          {row.connector.observedAt && (
            <div className="mt-1">
              Last reported{" "}
              {new Date(row.connector.observedAt).toLocaleString()}
            </div>
          )}
        </div>
      )}
      {row.content && (
        <pre className="max-h-64 overflow-auto rounded-lg bg-muted p-3 text-xs whitespace-pre-wrap">
          {row.content}
        </pre>
      )}
      {directory && (
        <p className="text-xs leading-relaxed text-muted-foreground">
          {row.connector?.status === "available"
            ? "Manage this connection in " + directory.account + "."
            : "Review access in " +
              directory.account +
              " using the same account you use here."}{" "}
          Your apps will sync when you return.
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        {!directory && (
          <Button
            variant="ghost"
            size="sm"
            onClick={
              row.connector
                ? () => {
                    close()
                    settings("models")
                  }
                : manage
            }
          >
            <Settings /> {row.connector ? "Provider settings" : "Manage"}
          </Button>
        )}
        {directory && (
          <Button size="sm" variant="default" onClick={openApps}>
            {directory.title}
            <ExternalLink aria-hidden="true" />
          </Button>
        )}
        {desktop && server && (
          <>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => {
                close()
                catalog.removeServer(server)
              }}
            >
              Remove
            </Button>
            <Button
              size="sm"
              disabled={busy}
              onClick={() => {
                void catalog.setServerEnabled(server, server.enabled === false)
                close()
              }}
            >
              {server.enabled === false ? "Enable" : "Disable"}
            </Button>
          </>
        )}
        {desktop && skill && (
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => {
              close()
              catalog.removeSkill(skill)
            }}
          >
            Delete skill
          </Button>
        )}
        {desktop && skill && typeof skill.content === "string" && (
          <Button size="sm" disabled={busy} onClick={() => void toggleSkill()}>
            {skill.enabled === false ? "Enable" : "Disable"}
          </Button>
        )}
        {desktop && item?.category === "skill" && row.enabled === undefined && (
          <Button
            disabled={busy}
            size="sm"
            onClick={() => {
              close()
              catalog.install(item)
            }}
          >
            Install skill
          </Button>
        )}
        {desktop && !directory && !isSkill && row.enabled === undefined && (
          <Button size="sm" onClick={configure}>
            Add server
          </Button>
        )}
      </div>
    </>
  )
}

function directoryStatus(row: LiveItem) {
  switch (row.connector?.status) {
    case "previous":
      return { label: null, icon: History }
    case "unavailable":
      return { label: "Check access", icon: CircleAlert }
    case "disabled":
      return { label: "Disabled", icon: Pause }
    case "reported":
      return { label: "Last seen", icon: History }
    case "available":
      return { label: "Connected", icon: Check }
  }
  if (row.enabled === false) return { label: "Disabled", icon: Pause }
  if (row.connector) return { label: null, icon: ChevronRight }
  return { label: null, icon: row.enabled ? Check : null }
}

function DirectoryGroups({
  groups,
  directoryTotal,
  skills,
  canInstall,
  onSelect,
}: {
  groups: Map<string, LiveItem[]>
  directoryTotal?: number
  skills: boolean
  canInstall: boolean
  onSelect: (row: LiveItem) => void
}) {
  return [...groups].map(([group, items]) => (
    <section className="int-category" key={group}>
      <h2>
        {group}
        <small>
          {items[0]?.app && directoryTotal
            ? directoryTotal.toLocaleString()
            : items.length}
        </small>
      </h2>
      <div>
        {items.map((row) => {
          const status = directoryStatus(row)
          const Action = status.icon ?? (canInstall ? Plus : ChevronRight)
          return (
            <button
              key={row.key}
              className="int-item"
              data-connected={
                row.enabled === true &&
                (!row.connector || row.connector.status === "available")
              }
              data-source={row.connector?.source}
              data-status={row.connector?.status}
              onClick={() => onSelect(row)}
              aria-haspopup="dialog"
            >
              {skills ? (
                <span className="app-badge">
                  <Sparkles />
                </span>
              ) : (
                <AppBadge name={row.name} />
              )}
              <span>
                <strong>
                  {row.name}
                  {status.label &&
                    (row.connector?.status === "available" ? (
                      <span className="sr-only">{status.label}</span>
                    ) : (
                      <small>{status.label}</small>
                    ))}
                </strong>
                {row.description && <span>{row.description}</span>}
              </span>
              <span>
                <Action />
              </span>
            </button>
          )
        })}
      </div>
    </section>
  ))
}

function DirectoryTools({
  page,
  view,
  filter,
  select,
  loading,
  query,
  search,
  directory,
  openApps,
  add,
}: {
  page: Props["page"]
  view: ReturnType<typeof directoryView>
  filter: DirectoryFilter
  select: (filter: DirectoryFilter) => void
  loading: boolean
  query: string
  search: (term: string) => void
  directory: ReturnType<typeof providerDirectory>
  openApps: () => void
  add?: () => void
}) {
  const { filters, connected, installed, servers } = view
  function selectFilter(next: DirectoryFilter) {
    if ((filter === "Servers") !== (next === "Servers")) search("")
    select(next)
  }
  return (
    <div className="int-tools">
      <div role="group" aria-label={"Filter " + page}>
        {filters.map((f) => (
          <button
            key={f}
            aria-pressed={filter === f}
            onClick={() => selectFilter(f)}
          >
            {f}
            {f === "Connected" && !loading && <small>{connected}</small>}
            {f === "Installed" && <small>{installed}</small>}
            {f === "Servers" && <small>{servers}</small>}
          </button>
        ))}
      </div>
      <label>
        <Search />
        <input
          maxLength={160}
          placeholder={
            filter === "Servers" ? "Search servers" : "Search " + page
          }
          aria-label={"Search " + page}
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        {query && (
          <button aria-label="Clear search" onClick={() => search("")}>
            <X />
          </button>
        )}
      </label>
      {directory && (
        <AffectButton icon={<ExternalLink />} size="sm" onClick={openApps}>
          {directory.title}
        </AffectButton>
      )}
      {add && !directory && (
        <AffectButton icon={<Plus />} size="sm" onClick={add}>
          {page === "skills" ? "New skill" : "Add server"}
        </AffectButton>
      )}
    </div>
  )
}

function DirectoryFooter({
  directory,
  empty,
  clear,
  emptyText,
}: {
  directory: ReturnType<typeof useProviderApps>
  empty: boolean
  clear: () => void
  emptyText: string
}) {
  if (directory.loading)
    return (
      <p className="int-note" role="status">
        Loading apps…
      </p>
    )
  if (directory.failed)
    return (
      <p className="int-note" role="status">
        The app directory couldn’t load.
        <Button variant="link" onClick={directory.loadMore}>
          Try again
        </Button>
      </p>
    )
  if (directory.page && directory.more)
    return (
      <div className="int-page-more">
        <span>
          {directory.page.items.length.toLocaleString()} of{" "}
          {directory.page.total.toLocaleString()} apps
        </span>
        <Button variant="ghost" size="sm" onClick={directory.loadMore}>
          Show more <ChevronDown />
        </Button>
      </div>
    )
  if (!empty) return null
  return (
    <p className="py-12 text-center text-sm text-muted-foreground">
      {emptyText}{" "}
      <Button variant="link" onClick={clear}>
        Clear filters
      </Button>
    </p>
  )
}

function SyncProgress({ name, cached }: { name: string; cached: boolean }) {
  const [start] = useState(() => Date.now())
  const seconds = Math.floor((useLiveElapsedMs(start, true, 1000) ?? 0) / 1000)
  return (
    <>
      <strong>Checking {name} apps…</strong>
      {seconds > 0 && (
        <span className="tabular-nums" aria-hidden="true">
          {" · "}
          {seconds}s
        </span>
      )}
      {cached
        ? " · Showing the last report while we sync."
        : seconds >= 10 && " · A large directory can take a minute to load."}
    </>
  )
}

function AccountSummary({
  name,
  enabled,
  discovery,
  connected,
  reported,
  needsAccess,
}: {
  name: string
  enabled: boolean
  discovery: ReturnType<typeof useProviderConnectors>
  connected: number
  reported: number
  needsAccess: number
}) {
  if (!enabled) return <>Set up {name} to see your connected apps.</>
  if (discovery.syncing)
    return (
      <SyncProgress
        key={discovery.key}
        name={name}
        cached={reported + connected > 0}
      />
    )
  if (discovery.failed)
    return <>Couldn’t reach {name}. Check your sign-in and sync again.</>
  const updated = discovery.items.find(
    (item) => item.source !== "mcp" && item.status === "available"
  )?.observedAt
  const time = updated && Date.parse(updated)
  return (
    <>
      {time && Number.isFinite(time) ? (
        <span className="int-synced">
          <Check aria-hidden="true" /> Synced at{" "}
          <time dateTime={updated}>
            {new Date(time).toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            })}
          </time>
        </span>
      ) : (
        <strong>
          {connected} {connected === 1 ? "app" : "apps"} connected
        </strong>
      )}
      {needsAccess > 0 &&
        " · " +
          needsAccess +
          (needsAccess === 1 ? " needs attention" : " need attention")}
      {reported > 0 && " · " + reported + " last seen"}
      {discovery.partial && " · Sync incomplete. Check your sign-in and retry."}
    </>
  )
}

function useProjectDirectory(
  skills: boolean,
  revision: number,
  cwd?: string | null
) {
  const [error, warn] = useState(false)
  const [project, setProject] = useState<{
    skills: WorkspaceProjectSkill[]
    servers: WorkspaceProjectMcpServer[]
  }>({ skills: [], servers: [] })
  useEffect(() => {
    let stale = false
    setProject({ skills: [], servers: [] })
    warn(false)
    if (!cwd) return
    const load = skills
      ? listProjectSkills(cwd).then((rows) => ({ skills: rows, servers: [] }))
      : listProjectMcpServers(cwd).then((rows) => ({
          skills: [],
          servers: rows,
        }))
    void load
      .then((data) => {
        if (!stale) setProject(data)
      })
      .catch(() => {
        if (!stale) warn(true)
      })
    return () => {
      stale = true
    }
  }, [cwd, skills, revision])
  return { project, error }
}

export default function LiveDirectory({ page, providers, cwd }: Props) {
  const skills = page === "skills"
  const title = skills ? "Skills" : "Integrations"
  const desktop = canManageRuntimeConfig()
  const catalog = useMarketplaceCatalog({ includeSkills: skills })
  const options = useMemo(() => detectOptions(providers), [providers])
  const prefs = useAppPreferences(null)
  const [picked, pick] = useState(prefs.selectedProviderId)
  const active = options.find((p) => p.id === picked) ?? options[0]!
  const [query, search] = useState("")
  const [filter, select] = useState<DirectoryFilter>("All")
  const [revision, reload] = useState(0)
  const providerEnabled =
    providers.includes(active) && active.status !== "disabled"
  const discovery = useProviderConnectors(
    active,
    !skills && providerEnabled,
    revision,
    cwd
  )
  const { project, error } = useProjectDirectory(skills, revision, cwd)
  const [dialog, show] = useState<"new" | "catalog" | LiveItem | null>(null)
  const [preset, prefill] = useState<LiveItem | null>(null)
  function refresh() {
    void catalog.refresh()
    refreshProviderStatus()
    refreshProviderInstances(cwd)
    reload((n) => n + 1)
  }
  const directory = skills ? null : providerDirectory(active)
  const apps = !!directory && filter !== "Servers"
  const codexApps =
    apps &&
    (active.providerKind ?? active.id) === "codex" &&
    (filter === "All" || filter === "Available")
  const availableApps = useProviderApps(
    codexApps && providerEnabled && !discovery.syncing && !discovery.failed
      ? active.providerInstanceId || active.id
      : null,
    discovery.key,
    query,
    cwd
  )
  const localRows = directoryItems(
    page,
    catalog,
    active,
    project,
    discovery.items,
    providerEnabled
  )
  const rows = codexApps
    ? withCodexApps(localRows, availableApps.page)
    : localRows
  const modal =
    dialog && typeof dialog === "object"
      ? rows.find((row) => row.key === dialog.key)
      : dialog
  useEffect(() => {
    if (dialog && !modal) show(null)
  }, [dialog, modal])
  const view = directoryView(
    rows,
    filter,
    query,
    skills ? "skills" : directory ? "apps" : "tools"
  )
  const { groups, connected, servers, reported, needsAccess } = view
  const content = useRef<HTMLElement>(null)
  const syncOnReturn = useRef<string | null>(null)
  useEffect(() => {
    const onFocus = () => {
      if (syncOnReturn.current !== active.id) return
      syncOnReturn.current = null
      // A linked app leaves Available, and an account row has no catalog
      // slug. Show the refreshed account even after a slug-only search.
      select("All")
      search("")
      if (content.current) content.current.scrollTop = 0
      reload((n) => n + 1)
    }
    window.addEventListener("focus", onFocus)
    return () => window.removeEventListener("focus", onFocus)
  }, [active.id])
  function openApps() {
    const target =
      modal && typeof modal === "object"
        ? providerDirectory(active, modal)
        : directory
    if (!target) return
    show(null)
    syncOnReturn.current = active.id
    openDirectory(target.url)
  }
  const close = () => {
    show(null)
    prefill(null)
  }
  const finish = () => {
    close()
    refresh()
  }
  return (
    <main
      ref={content}
      className="int-page skill-library live-directory"
      aria-label={title}
    >
      <div className="int-content">
        <div className="int-top">
          <h2>{title}</h2>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={"Close " + page}
            onClick={closeLivePage}
          >
            <X />
          </Button>
        </div>
        <p data-slot="dialog-description">
          {skills
            ? "Find reusable instructions from your provider, project and skill library."
            : "Choose a provider to see its connected apps and manage access."}
        </p>
        <ProviderBar
          providers={providers}
          options={options}
          active={active}
          refresh={refresh}
          scanning={discovery.syncing}
          change={(id) => {
            syncOnReturn.current = null
            pick(id)
            select("All")
            search("")
          }}
        />
        <DirectoryTools
          page={page}
          query={query}
          search={search}
          view={view}
          filter={filter}
          select={select}
          loading={discovery.syncing && !connected}
          directory={apps ? directory : null}
          openApps={openApps}
          add={desktop ? () => show("new") : undefined}
        />
        <div className="live-directory-actions">
          <span role="status" aria-live="polite">
            {skills ? (
              "Installed skills include your project and provider libraries."
            ) : apps ? (
              <AccountSummary
                name={providerTitle(active)}
                enabled={providerEnabled}
                discovery={discovery}
                connected={connected}
                reported={reported}
                needsAccess={needsAccess}
              />
            ) : (
              <>
                <strong>
                  {servers} {servers === 1 ? "server" : "servers"} configured
                </strong>
                {error && " · Project access unavailable."}
                {discovery.failed && " · Provider settings unavailable."}
                {!desktop && " · Manage servers in the desktop app."}
              </>
            )}
          </span>
          {desktop && !apps && (
            <button onClick={() => show("catalog")}>
              Browse catalog <ChevronRight />
            </button>
          )}
          {!apps && (
            <button onClick={() => settings(skills ? "skills" : "tools")}>
              Manage <Settings />
            </button>
          )}
        </div>
        {apps && discovery.syncing && !groups.size && (
          <div
            className="int-skeleton motion-safe:animate-pulse"
            aria-hidden="true"
          >
            {Array.from({ length: 8 }, (_, i) => (
              <span key={i} />
            ))}
          </div>
        )}
        <DirectoryGroups
          groups={groups}
          directoryTotal={availableApps.page?.total}
          skills={skills}
          canInstall={desktop || apps}
          onSelect={show}
        />
        <DirectoryFooter
          directory={availableApps}
          empty={!groups.size && !(discovery.syncing && apps)}
          emptyText={
            filter === "Connected" && !query
              ? "No confirmed apps for " + providerTitle(active) + "."
              : codexApps && availableApps.page === null
                ? "Open ChatGPT apps to explore the directory."
                : "No matching " + page + "."
          }
          clear={() => {
            select("All")
            search("")
          }}
        />
      </div>
      <Dialog
        open={!!modal && modal !== "catalog"}
        onOpenChange={(open) => {
          if (!open) close()
        }}
      >
        <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-xl">
          {modal === "new" ? (
            <>
              <DialogTitle>
                {skills ? "Create skill" : "Add server"}
              </DialogTitle>
              <DialogDescription>
                {skills
                  ? "Save reusable instructions for your agents."
                  : "Review the server and its permissions before saving."}
              </DialogDescription>
              {skills ? (
                <CreateSkillSection onSaved={finish} />
              ) : (
                <SettingsMcpSection
                  create={{
                    form: {
                      ...EMPTY_MCP_FORM,
                      name: preset?.name ?? "",
                      command: preset?.item?.command ?? "",
                      args: stringifyCliArgs(preset?.item?.args),
                      envText: (preset?.item?.env ?? [])
                        .map((key) => key + "=")
                        .join("\n"),
                    },
                    onClose: finish,
                  }}
                />
              )}
            </>
          ) : modal && modal !== "catalog" ? (
            <Details
              row={modal}
              provider={active}
              isSkill={skills}
              catalog={catalog}
              close={close}
              openApps={openApps}
              configure={() => {
                prefill(modal)
                show("new")
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
      <MarketplaceModal open={modal === "catalog"} onClose={finish} />
      <ConfirmActionDialog
        request={catalog.confirmRequest}
        onClose={() => catalog.setConfirmRequest(null)}
      />
    </main>
  )
}
