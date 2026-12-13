import { useSampleComposer } from "./sample-context"
import { Button as AffectButton } from "./affect/button"
import { useEffect, useRef, useState } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  DiscordIcon,
  DropboxIcon,
  GitlabIcon,
  GoogleDocIcon,
  GoogleDriveIcon,
  GoogleSheetIcon,
  MicrosoftIcon,
  SpotifyIcon,
  TrelloIcon,
  WhatsappIcon,
  YoutubeIcon,
  ZoomIcon,
} from "@hugeicons/core-free-icons"
import {
  BadgeCheck,
  BarChart3,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  FileSpreadsheet,
  FolderOpen,
  Mail,
  MessageCircle,
  Network,
  Plug,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  X,
  type LucideIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { ProviderIcon } from "@/components/provider-icon"
import { useAppPreferences } from "@/hooks/use-app-preferences"
import { useAppUiStore } from "@/lib/app-ui-store"
import { builtinProviders } from "@/lib/builtin-providers"
import { resolveThreadProviderSelection } from "@/lib/composer-settings"
import {
  resolveProviderModelSelection,
  resolveProviderModelSwitchSelection,
} from "@/lib/provider-model-selection"
import {
  refreshProviderInstances,
  refreshProviderStatus,
} from "@/lib/provider-catalog-store"
import type { UiProvider } from "@/lib/provider-types"
import { canManageRuntimeConfig, listRuntimeMcps } from "@/lib/runtime-config"
import { listProjectMcpServers } from "@/services/backend/workspaceApi"
import {
  connectionActive,
  closeIntegrations,
  showStudio,
  toggleConnection,
  useStudio,
  type Detection,
} from "./studio-store"
import {
  groups,
  providerTitle,
  readServerNames,
  runtimeServers,
  toolsFor,
} from "./integration-data"
import { Mark } from "./marks"

const serviceIcons = {
  "Google Drive": GoogleDriveIcon,
  "Google Docs": GoogleDocIcon,
  "Google Sheets": GoogleSheetIcon,
  Dropbox: DropboxIcon,
  Discord: DiscordIcon,
  GitLab: GitlabIcon,
  "Microsoft 365": MicrosoftIcon,
  Spotify: SpotifyIcon,
  Trello: TrelloIcon,
  WhatsApp: WhatsappIcon,
  YouTube: YoutubeIcon,
  Zoom: ZoomIcon,
}

const symbols: Record<string, LucideIcon> = {
  "Google Calendar": CalendarDays,
  "Google Analytics": BarChart3,
  Gmail: Mail,
  HubSpot: Network,
  Intercom: MessageCircle,
  Calendly: CalendarDays,
  Typeform: FileSpreadsheet,
}
export function AppBadge({ name }: { name: string }) {
  const service = Object.hasOwn(serviceIcons, name)
    ? serviceIcons[name as keyof typeof serviceIcons]
    : undefined
  const Symbol =
    (Object.hasOwn(symbols, name) ? symbols[name] : null) ??
    (Object.values(groups).some((rows) => rows.some(([n]) => n === name))
      ? null
      : Plug)
  return (
    <span className="app-badge" data-name={name} aria-hidden>
      {service ? (
        <HugeiconsIcon icon={service} size={17} strokeWidth={1.8} />
      ) : Symbol ? (
        <Symbol />
      ) : (
        <Mark name={name} />
      )}
    </span>
  )
}

function settings(tab: string) {
  showStudio(null)
  const ui = useAppUiStore.getState()
  ui.setSettingsTab(tab)
  ui.setSettingsOpen(true)
}

type Props = { inline?: boolean; providers: UiProvider[]; cwd?: string | null }
export function detectOptions(providers: UiProvider[]) {
  const byId = new Map<string, UiProvider>()
  for (const id of ["claude", "codex", "antigravity"]) {
    const item =
      providers.find((p) => p.id === id) ??
      providers.find((p) => p.providerKind === id) ??
      builtinProviders.find((p) => p.id === id)
    if (item) byId.set(item.id, item)
  }
  for (const p of providers) if (!byId.has(p.id)) byId.set(p.id, p)
  return [...byId.values()]
}
function IntegrationGroup({
  title,
  items,
  connected,
  detected,
  choose,
  compact,
}: {
  title: string
  items: [string, string][]
  connected: string[]
  detected: Detection[]
  choose: (name: string) => void
  compact: boolean
}) {
  const [expanded, expand] = useState(false)
  const extra = compact ? items.slice(6) : []
  if (!items.length) return null
  return (
    <section className="int-category">
      <h2>{title}</h2>
      <div>
        {(expanded || !compact ? items : items.slice(0, 6)).map(
          ([name, detail]) => {
            const active = connected.includes(name)
            const source = detected.find((d) => d.name === name)
            return (
              <button
                key={name}
                className="int-item"
                data-connected={active}
                onClick={() => choose(name)}
                aria-label={(active ? "Manage " : "Connect ") + name}
              >
                <AppBadge name={name} />
                <span>
                  <strong>
                    {name}
                    {source ? (
                      <small>
                        {source.disabled
                          ? "Disabled"
                          : source.authenticated
                            ? "Authenticated"
                            : active
                              ? "Detected · Demo"
                              : "Detected"}
                      </small>
                    ) : title === "Popular" ? (
                      <BadgeCheck />
                    ) : null}
                  </strong>
                  <span>{detail}</span>
                </span>
                <span>{active ? <Check /> : <Plus />}</span>
              </button>
            )
          }
        )}
      </div>
      {extra.length > 0 && (
        <button
          className="int-expand"
          aria-expanded={expanded}
          onClick={() => expand(!expanded)}
        >
          <span>
            {extra.slice(0, 3).map(([name]) => (
              <AppBadge key={name} name={name} />
            ))}
          </span>
          {expanded
            ? "Show less"
            : extra[0]![0] +
              ", " +
              extra[1]![0] +
              " and " +
              (extra.length - 2) +
              " more"}
          <ChevronRight />
        </button>
      )}
    </section>
  )
}

export default function Integrations({ providers, cwd, inline }: Props) {
  const studio = useStudio()
  const { provider, target, detected, reported, requests } = studio
  const prefs = useSampleComposer(useAppPreferences(null))
  const current = resolveProviderModelSelection({
    providers,
    selectedProviderId: prefs.selectedProviderId,
    selectedModel: prefs.selectedModel,
  }).provider
  const options = detectOptions(providers)
  const active =
    options.find((p) => p.id === (provider || current?.id)) ?? options[0]!
  const id = active.id
  const [filter, setFilter] = useState("All")
  const [query, search] = useState("")
  const [picked, choose] = useState(target)
  const [request, ask] = useState(false)
  const [config, inspect] = useState(false)
  const [revision, reread] = useState(0)
  const servers = reported[id] ?? []
  useEffect(() => {
    let stale = false
    Promise.all([
      canManageRuntimeConfig() ? listRuntimeMcps() : [],
      cwd ? listProjectMcpServers(cwd).catch(() => []) : [],
    ]).then(([local, project]) => {
      if (stale) return
      const items = runtimeServers([...local, ...project], active)
      useStudio.setState((s) => ({ reported: { ...s.reported, [id]: items } }))
    })
    return () => {
      stale = true
    }
  }, [active, cwd, revision, id])
  const known: Detection[] = [
    ...servers,
    ...(detected[id] ?? []),
    ...toolsFor(active),
  ]
  const apps = new Set(
    Object.values(groups)
      .flat()
      .map((i) => i[0])
  )
  const connected = [...apps, ...known.map((server) => server.name)].filter(
    (name) => connectionActive(studio, id, name)
  )
  const extra: [string, string][] = [...new Set(known.map((d) => d.name))]
    .filter((name) => !apps.has(name))
    .map((name) => [name, "MCP server · " + providerTitle(active)])
  const list = Object.entries({
    ...(extra.length ? { "Detected servers": extra } : {}),
    ...groups,
  }).map(([title, rows]) => ({
    title,
    items: rows.filter(
      ([name, desc]) =>
        (name + " " + desc)
          .toLowerCase()
          .includes(query.trim().toLowerCase()) &&
        (filter === "All" ||
          (filter === "Connected"
            ? connected.includes(name)
            : filter === "Detected"
              ? known.some((d) => d.name === name)
              : !connected.includes(name)))
    ),
  }))
  const available =
    providers.some((p) => p.id === id) &&
    active.configured !== false &&
    active.availability !== "unavailable" &&
    active.status !== "disabled" &&
    active.status !== "error" &&
    active.models.length > 0
  function change(next: string) {
    useStudio.setState({ provider: next })
    inspect(false)
    setFilter("All")
    search("")
  }
  function useInChat() {
    const saved = resolveThreadProviderSelection(prefs.prefs, undefined, id)
    const fallback = active.models[0]
    if (!fallback) return
    const model =
      active.models.find((m) => m.id === saved?.selectedModel) ?? fallback
    const next = resolveProviderModelSwitchSelection({
      provider: active,
      modelId: model.id,
      thinkingMode:
        saved && "thinkingMode" in saved
          ? (saved.thinkingMode ?? null)
          : prefs.thinkingMode,
    })
    prefs.setSelectedModel(next.modelId, id)
    prefs.setThinkingMode(next.thinkingMode, id)
    prefs.setContextWindow(next.contextWindow, id)
  }
  const activeTitle = providerTitle(active)
  const intro =
    "Connect tools to your chat and manage access for each provider."
  const content = (
    <>
      <div className="int-content">
        <div className="int-top">
          {inline ? (
            <h2>Integrations</h2>
          ) : (
            <DialogTitle>Integrations</DialogTitle>
          )}
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Close integrations"
            onClick={closeIntegrations}
          >
            <X />
          </Button>
        </div>
        {inline ? (
          <p data-slot="dialog-description">{intro}</p>
        ) : (
          <DialogDescription>{intro}</DialogDescription>
        )}
        <div className="int-providers">
          {options.slice(0, 3).map((p) => (
            <button
              key={p.id}
              aria-label={providerTitle(p)}
              aria-pressed={p.id === id}
              onClick={() => change(p.id)}
            >
              <ProviderIcon provider={p} className="size-4" />
              {providerTitle(p)}
            </button>
          ))}
          {options.length > 3 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  aria-label="More providers"
                  aria-pressed={options.indexOf(active) > 2}
                >
                  {options.indexOf(active) > 2 ? activeTitle : "More"}
                  <ChevronDown />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent className="preview-menu">
                {options.slice(3).map((p) => (
                  <DropdownMenuItem key={p.id} onSelect={() => change(p.id)}>
                    <ProviderIcon provider={p} className="size-4" />
                    {p.name}
                    {p.id === id && <Check />}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <span />
          <button
            aria-label="Detect"
            onClick={() => inspect(!config)}
            aria-expanded={config}
          >
            <RefreshCw /> Detect{" "}
            {known.length ? new Set(known.map((d) => d.name)).size : null}
          </button>
          {current?.id === id ? (
            <small>
              <Check />
              In chat
            </small>
          ) : available ? (
            <button onClick={useInChat}>Use in chat</button>
          ) : (
            <button onClick={() => settings("models")}>Set up provider</button>
          )}
        </div>
        {config && (
          <ConfigurationPanel
            active={active}
            options={options}
            cwd={cwd}
            refresh={() => reread((r) => r + 1)}
            onFilter={(filter) => {
              setFilter(filter)
              search("")
            }}
          />
        )}
        <div className="int-tools">
          <div role="group" aria-label="Filter integrations">
            {["All", "Connected", "Available", "Detected"].map((f) => (
              <button
                key={f}
                onClick={() => setFilter(f)}
                aria-pressed={filter === f}
              >
                {f}
              </button>
            ))}
          </div>
          <label>
            <Search />
            <input
              placeholder="Search integrations"
              aria-label="Search integrations"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            {query && (
              <button aria-label="Clear search" onClick={() => search("")}>
                <X />
              </button>
            )}
          </label>
          <AffectButton size="sm" icon={<Plus />} onClick={() => ask(true)}>
            Request
          </AffectButton>
        </div>
        <p className="int-note">
          Browser preview · Connections and requests are simulated. Detected
          servers show their reported status.
        </p>
        {list.map((group) => (
          <IntegrationGroup
            key={group.title}
            {...group}
            choose={choose}
            compact={group.title === "Popular" && filter === "All" && !query}
            connected={connected}
            detected={known}
          />
        ))}
        {!list.some((g) => g.items.length) && (
          <div className="int-empty">
            <Plug />
            {filter === "Detected" && !query
              ? "No MCP servers reported for " + activeTitle
              : "No matching integrations"}
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                if (filter === "Detected") inspect(true)
                search("")
                setFilter("All")
              }}
            >
              {filter === "Detected" ? "Check configuration" : "Show all"}
            </Button>
          </div>
        )}
        {!!requests.length && (
          <p className="int-note">
            Requested in this preview · {requests.join(", ")}
          </p>
        )}
      </div>
      <IntegrationDialog
        active={active}
        picked={picked}
        linked={connected.includes(picked)}
        source={known.find((d) => d.name === picked)}
        request={request}
        close={() => {
          choose("")
          ask(false)
        }}
      />
    </>
  )
  if (inline)
    return (
      <main className="int-page" aria-label="Integrations">
        {content}
      </main>
    )
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v) closeIntegrations()
      }}
    >
      <DialogContent className="studio-dialog int-page" showCloseButton={false}>
        {content}
      </DialogContent>
    </Dialog>
  )
}

function ConfigurationPanel({
  active,
  options,
  cwd,
  refresh,
  onFilter,
}: {
  active: UiProvider
  options: UiProvider[]
  cwd?: string | null
  refresh: () => void
  onFilter: (filter: string) => void
}) {
  const [note, report] = useState("")
  const input = useRef<HTMLInputElement>(null)
  const detected = useStudio((s) => s.detected)
  const id = active.id
  const activeTitle = providerTitle(active)
  async function read(file: File) {
    try {
      if (file.size > 5_000_000) throw new Error()
      const result = readServerNames(file.name, await file.text(), id)
      const dest =
        (result.provider === active.providerKind
          ? active
          : options.find(
              (p) =>
                p.id === result.provider || p.providerKind === result.provider
            )
        )?.id ?? id
      useStudio.setState((s) => ({
        provider: dest,
        detected: { ...s.detected, [dest]: result.items },
      }))
      report(
        result.items.length + " MCP servers detected in the selected file."
      )
      onFilter("Detected")
    } catch {
      report("Choose a valid MCP JSON or Codex TOML file under 5 MB.")
    }
  }

  return (
    <div className="int-detect">
      <strong>
        {activeTitle} ·{" "}
        {active.configured === true
          ? "Configured"
          : active.configured === false
            ? "Setup needed"
            : "Status unavailable"}
      </strong>
      <p>
        Provider tools appear automatically. Select a local Claude or Gemini MCP
        JSON file or a Codex config.toml. Only server names and status stay in
        this tab.
      </p>
      <div>
        <input
          ref={input}
          hidden
          type="file"
          accept=".json,.toml"
          aria-label="Local MCP configuration"
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) void read(file)
            e.target.value = ""
          }}
        />
        <Button
          size="xs"
          variant="outline"
          onClick={() => input.current?.click()}
        >
          <FolderOpen />
          Choose config
        </Button>
        <Button
          size="xs"
          variant="outline"
          onClick={() => {
            refreshProviderStatus()
            refreshProviderInstances(cwd)
            refresh()
            report(
              "Refresh requested. The browser only sees tools reported by the provider."
            )
          }}
        >
          Refresh
        </Button>
        <Button size="xs" variant="ghost" onClick={() => settings("tools")}>
          <Settings2 />
          MCP settings
        </Button>
        {detected[id]?.length ? (
          <Button
            size="xs"
            variant="ghost"
            onClick={() => {
              useStudio.setState({
                detected: { ...detected, [id]: [] },
              })
              report("")
              onFilter("All")
            }}
          >
            Clear file
          </Button>
        ) : null}
      </div>
      {note && <p role="status">{note}</p>}
    </div>
  )
}
function IntegrationDialog({
  active,
  picked,
  source,
  linked,
  request,
  close,
}: {
  active: UiProvider
  picked: string
  source?: Detection
  linked: boolean
  request: boolean
  close: () => void
}) {
  const { requests, target } = useStudio()
  const id = active.id
  const activeTitle = providerTitle(active)
  return (
    <Dialog
      open={Boolean(picked) || request}
      onOpenChange={(v) => {
        if (!v) {
          close()
        }
      }}
    >
      <DialogContent className="preview-dialog int-detail">
        {request ? (
          <>
            <DialogTitle>Request an integration</DialogTitle>
            <DialogDescription>
              Save a suggestion in this preview. Nothing will be sent.
            </DialogDescription>
            <form
              onSubmit={(e) => {
                e.preventDefault()
                const name = String(
                  new FormData(e.currentTarget).get("app") ?? ""
                ).trim()
                if (name) {
                  useStudio.setState({
                    requests: [...new Set([...requests, name])],
                  })
                  close()
                }
              }}
            >
              <input
                name="app"
                placeholder="App name"
                aria-label="App name"
                maxLength={70}
                required
              />
              <Button size="sm">Save request</Button>
            </form>
          </>
        ) : (
          <>
            <DialogTitle>
              <AppBadge name={picked} />
              {picked}
            </DialogTitle>
            <DialogDescription>
              {activeTitle} ·{" "}
              {source
                ? source.source +
                  (source.authenticated
                    ? " · Authenticated"
                    : source.disabled
                      ? " · Disabled"
                      : " · Detected, authorization unverified")
                : "Demo connection"}
            </DialogDescription>
            <p>
              {source?.disabled
                ? "Enable this server in its original configuration first."
                : source?.authenticated
                  ? "Manage this connection in its original configuration."
                  : "This changes the preview for " +
                    activeTitle +
                    " only. No account data is accessed."}
            </p>
            <div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => settings("tools")}
              >
                MCP settings
              </Button>
              {!source?.authenticated && !source?.disabled && (
                <AffectButton
                  size="sm"
                  onClick={() => {
                    useStudio.setState({ provider: id })
                    toggleConnection(id, picked)
                    close()
                    if (target) closeIntegrations()
                  }}
                >
                  {linked ? "Disconnect demo" : "Connect demo"}
                </AffectButton>
              )}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
