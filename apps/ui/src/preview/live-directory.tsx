import { useState, useEffect, useMemo } from "react"
import {
  Check,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  History,
  Plug,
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
import { AppBadge, detectOptions } from "./integrations"
import { providerTitle } from "./integration-data"
import { directoryItems, type LiveItem } from "./live-catalog"
import { useProviderConnectors } from "./use-provider-connectors"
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
  function start() {
    const saved = resolveThreadProviderSelection(
      prefs.prefs,
      undefined,
      active.id
    )
    const model =
      active.models.find((m) => m.id === saved?.selectedModel) ??
      active.models[0]
    if (!model || !usable) return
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
        {scanning ? "Detecting…" : "Detect"}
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
function providerDirectory(provider: UiProvider) {
  switch (provider.providerKind ?? provider.id) {
    case "claude":
    case "claude-terminal":
      return {
        title: "Claude connectors",
        url: "https://claude.ai/customize/connectors",
      }
    case "codex":
      return { title: "ChatGPT apps", url: "https://chatgpt.com/apps/" }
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
}: {
  row: LiveItem
  provider: UiProvider
  isSkill: boolean
  catalog: MarketplaceCatalog
  close: () => void
  configure: () => void
}) {
  const { item, server, skill } = row
  const directory =
    !isSkill &&
    (row.connector?.source === "claude-ai" ||
      row.connector?.source === "codex-app" ||
      row.enabled === undefined)
      ? providerDirectory(provider)
      : null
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
      <DialogDescription>{row.description}</DialogDescription>
      {row.source && (
        <p className="text-xs break-all text-muted-foreground">{row.source}</p>
      )}
      {row.auth && (
        <p className="text-xs text-muted-foreground capitalize">{row.auth}</p>
      )}
      {row.connector && (
        <div className="rounded-lg border border-border bg-muted/50 px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
          {row.connector.status === "available" &&
            "The provider confirmed this tool in its last session."}
          {row.connector.status === "unavailable" &&
            "The provider could not use this tool. Check its connection in the provider and try again."}
          {row.connector.status === "reported" &&
            "The provider listed this app in its local tool catalog. Access can change when you switch accounts."}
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
          Review access in {directory.title} using the same account as your CLI.
          After reconnecting, start a new session and choose Detect.
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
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
        {directory && (
          <Button
            size="sm"
            variant={row.connector ? "default" : "outline"}
            onClick={() => openDirectory(directory.url)}
          >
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
        {desktop && !isSkill && row.enabled === undefined && (
          <Button size="sm" onClick={configure}>
            Configure MCP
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
      return { label: "Unavailable", icon: Pause }
    case "disabled":
      return { label: "Disabled", icon: Pause }
    case "reported":
      return { label: "Detected", icon: Plug }
    case "available":
      return { label: "Connected", icon: Check }
  }
  if (row.enabled === false) return { label: "Disabled", icon: Pause }
  if (row.connector) return { label: null, icon: Plug }
  return { label: null, icon: row.enabled ? Check : null }
}

function DirectoryGroups({
  groups,
  skills,
  canInstall,
  onSelect,
}: {
  groups: Map<string, LiveItem[]>
  skills: boolean
  canInstall: boolean
  onSelect: (row: LiveItem) => void
}) {
  return [...groups].map(([group, items]) => (
    <section className="int-category" key={group}>
      <h2>
        {group}
        <small>{items.length}</small>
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
                  {status.label && <small>{status.label}</small>}
                </strong>
                <span>{row.description}</span>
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
  const [filter, select] = useState("All")
  const [revision, reload] = useState(0)
  const providerEnabled =
    providers.includes(active) && active.status !== "disabled"
  const discovery = useProviderConnectors(
    active,
    !skills && providerEnabled,
    revision,
    cwd
  )
  const [error, warn] = useState(false)
  const [project, setProject] = useState<{
    skills: WorkspaceProjectSkill[]
    servers: WorkspaceProjectMcpServer[]
  }>({ skills: [], servers: [] })
  const [dialog, show] = useState<"new" | "catalog" | LiveItem | null>(null)
  const [preset, prefill] = useState<LiveItem | null>(null)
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
  function refresh() {
    void catalog.refresh()
    refreshProviderStatus()
    refreshProviderInstances(cwd)
    reload((n) => n + 1)
  }
  const groups = new Map<string, LiveItem[]>()
  const rows = directoryItems(
    page,
    catalog,
    active,
    project,
    discovery.items,
    providerEnabled
  )
  const modal =
    dialog && typeof dialog === "object"
      ? rows.find((row) => row.key === dialog.key)
      : dialog
  useEffect(() => {
    if (dialog && !modal) show(null)
  }, [dialog, modal])
  const detected = rows.filter(
    (row) => row.enabled !== undefined && row.connector?.status !== "previous"
  ).length
  const history = rows.filter(
    (row) => row.connector?.status === "previous"
  ).length
  const filters = skills
    ? ["All", "Installed", "Available"]
    : [
        "All",
        "Detected",
        ...(history || filter === "Previous" ? ["Previous"] : []),
        "Available",
      ]
  for (const row of rows) {
    const previous = row.connector?.status === "previous"
    if (
      filter !== "All" &&
      (filter === "Previous"
        ? !previous
        : filter === "Available"
          ? row.enabled !== undefined
          : previous || row.enabled === undefined)
    )
      continue
    if (
      ![row.name, row.description, row.source]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase())
    )
      continue
    if (!groups.has(row.group)) groups.set(row.group, [])
    groups.get(row.group)!.push(row)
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
    <main className="int-page skill-library live-directory" aria-label={title}>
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
            : "See which tools each provider reports and configure MCP servers for your workspace."}
        </p>
        <ProviderBar
          providers={providers}
          options={options}
          active={active}
          refresh={refresh}
          scanning={discovery.loading}
          change={(id) => {
            pick(id)
            select("All")
            search("")
          }}
        />
        <div className="int-tools">
          <div role="group" aria-label={"Filter " + page}>
            {filters.map((f) => (
              <button
                key={f}
                aria-pressed={filter === f}
                onClick={() => select(f)}
              >
                {f}
                {f === "Detected" && !discovery.loading && (
                  <small>{detected}</small>
                )}
                {f === "Previous" && !discovery.loading && (
                  <small>{history}</small>
                )}
              </button>
            ))}
          </div>
          <label>
            <Search />
            <input
              placeholder={"Search " + page}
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
          {desktop && (
            <AffectButton icon={<Plus />} size="sm" onClick={() => show("new")}>
              {skills ? "New skill" : "Add server"}
            </AffectButton>
          )}
        </div>
        <div className="live-directory-actions">
          <span role="status">
            {skills ? (
              "Installed skills include your project and provider libraries."
            ) : discovery.loading ? (
              "Checking " + providerTitle(active) + "…"
            ) : (
              <>
                <strong>
                  {detected} {detected === 1 ? "integration" : "integrations"}{" "}
                  detected
                </strong>
                {history > 0 && " · " + history + " previously connected"}
                {!providerEnabled
                  ? " · This provider is unavailable in this workspace."
                  : discovery.failed
                    ? " · Couldn’t read this CLI’s catalog. Check the desktop connection and retry Detect."
                    : discovery.partial
                      ? " · Some CLI files could not be read."
                      : null}
                {error && " · Project access unavailable."}
                {!desktop && " · Manage connections in the desktop app."}
              </>
            )}
          </span>
          {desktop && (
            <button onClick={() => show("catalog")}>
              Browse catalog <ChevronRight />
            </button>
          )}
          <button onClick={() => settings(skills ? "skills" : "tools")}>
            Manage <Settings />
          </button>
        </div>
        <DirectoryGroups
          groups={groups}
          skills={skills}
          canInstall={desktop}
          onSelect={show}
        />
        {!groups.size && (
          <p className="py-12 text-center text-sm text-muted-foreground">
            No matching {page}.{" "}
            <Button
              variant="link"
              onClick={() => {
                select("All")
                search("")
              }}
            >
              Clear filters
            </Button>
          </p>
        )}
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
                {skills ? "Create skill" : "Configure MCP server"}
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
