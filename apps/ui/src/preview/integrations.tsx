import { initializeSampleSelection, useSampleSelection } from "./sample-context"
import { useConfirmModelChange } from "@/hooks/use-confirm-model-change"
import { sampleTab } from "./sample-panes"
import { useDemo } from "./demo"
import { Button as AffectButton } from "./affect/button"
import { useRef, useState } from "react"
import {
  Check,
  ChevronDown,
  ChevronRight,
  FolderOpen,
  Pause,
  Plug,
  Plus,
  Search,
  X,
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
import { builtinProviders } from "@/lib/builtin-providers"
import { resolveThreadProviderSelection } from "@/lib/composer-settings"
import {
  resolveProviderModelSelection,
  resolveProviderModelSwitchSelection,
} from "@/lib/provider-model-selection"
import type { UiProvider } from "@/lib/provider-types"
import {
  closeIntegrations,
  toggleConnection,
  useStudio,
  type Detection,
} from "./studio-store"
import {
  groups,
  providerTitle,
  readServerNames,
  toolsFor,
} from "./integration-data"
import { AppBadge } from "./app-badge"
import "./studio.css"
import "./integrations.css"
import "./skills.css"
import "./live-directory.css"

export { AppBadge }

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
const filters = ["All", "Connected", "Available", "Servers"] as const
type Filter = (typeof filters)[number]
type Row = {
  name: string
  description: string
  connected: boolean
  server?: Detection
}
const catalog = new Map(Object.values(groups).flat())
const serverScope = (provider: string) => "servers:" + provider

function accountTitle(provider: UiProvider) {
  switch (provider.providerKind ?? provider.id) {
    case "claude":
    case "claude-terminal":
      return "Claude connectors"
    case "codex":
      return "Codex apps"
    default:
      return providerTitle(provider) + " apps"
  }
}

function IntegrationGroup({
  title,
  items,
  choose,
  compact,
}: {
  title: string
  items: Row[]
  choose: (row: Row) => void
  compact: boolean
}) {
  const [expanded, expand] = useState(false)
  const extra = compact && items.length > 7 ? items.slice(6) : []
  if (!items.length) return null
  return (
    <section className="int-category">
      <h2>
        {title}
        <small>{items.length}</small>
      </h2>
      <div>
        {(expanded || !extra.length ? items : items.slice(0, 6)).map((row) => {
          const { name, description, connected, server } = row
          const inspect = server?.disabled || server?.authenticated
          return (
            <button
              key={name}
              className="int-item"
              data-connected={connected}
              onClick={() => choose(row)}
              aria-haspopup="dialog"
              aria-label={
                (inspect ? "View " : connected ? "Manage " : "Connect ") + name
              }
              aria-description={
                server?.disabled
                  ? "Disabled"
                  : connected
                    ? "Connected"
                    : description
              }
            >
              <AppBadge name={name} />
              <span>
                <strong>
                  {name}
                  {server?.disabled && <small>Disabled</small>}
                </strong>
                <span>{description}</span>
              </span>
              <span>
                {server?.disabled ? (
                  <Pause />
                ) : connected ? (
                  <Check />
                ) : (
                  <Plus />
                )}
              </span>
            </button>
          )
        })}
      </div>
      {extra.length > 0 && (
        <button
          className="int-expand"
          aria-expanded={expanded}
          onClick={() => expand(!expanded)}
        >
          <span>
            {extra.slice(0, 3).map(({ name }) => (
              <AppBadge key={name} name={name} />
            ))}
          </span>
          {expanded ? "Show less" : "Show " + extra.length + " more"}
          <ChevronRight />
        </button>
      )}
    </section>
  )
}

function demoDirectory(
  active: UiProvider,
  { connections, reported, detected }: ReturnType<typeof useStudio.getState>,
  filter: Filter,
  query: string
) {
  const id = active.id
  // Server access is separate from simulated account access even for a
  // same-named entry in a file. Never scan a workspace from the preview.
  const serverKey = serverScope(id)
  const servers = new Map<string, Detection>()
  for (const server of [
    ...toolsFor(active),
    ...(reported[id] ?? []),
    ...(detected[id] ?? []),
  ])
    servers.set(server.name, server)
  const connected = (connections[id] ?? []).filter((name) => catalog.has(name))
  const list = new Map<string, Row[]>()
  const needle = query.trim().toLowerCase()
  function add(title: string, row: Row) {
    if (
      ![row.name, row.description, title]
        .join(" ")
        .toLowerCase()
        .includes(needle)
    )
      return
    if (!list.has(title)) list.set(title, [])
    list.get(title)!.push(row)
  }
  const showingServers = filter === "Servers"
  if (showingServers) {
    for (const server of servers.values()) {
      add(providerTitle(active) + " servers", {
        name: server.name,
        description: server.source,
        connected:
          !server.disabled &&
          (server.authenticated ||
            connections[serverKey]?.includes(server.name) === true),
        server,
      })
    }
  } else {
    if (filter !== "Available")
      for (const name of connected)
        add(accountTitle(active), {
          name,
          description: catalog.get(name)!,
          connected: true,
        })
    if (filter !== "Connected")
      for (const [title, rows] of Object.entries(groups))
        for (const [name, description] of rows)
          if (!connected.includes(name))
            add(title, { name, description, connected: false })
  }
  return { connected, servers, showingServers, serverKey, list, needle }
}

export default function Integrations({ providers, inline }: Props) {
  const confirmChange = useConfirmModelChange()
  const studio = useStudio()
  const { provider, target, connections, requests } = studio
  const prefs = useAppPreferences(null)
  const tab = useDemo((state) => sampleTab(state.id).id)
  const selection = useSampleSelection(tab)
  const current = resolveProviderModelSelection({
    providers,
    selectedProviderId:
      selection?.selectedProviderId ?? prefs.selectedProviderId,
    selectedModel: selection?.selectedModel ?? prefs.selectedModel,
  }).provider
  const options = detectOptions(providers)
  const active =
    options.find((p) => p.id === (provider || current?.id)) ?? options[0]!
  const id = active.id
  const [filter, setFilter] = useState<Filter>("All")
  const [query, search] = useState("")
  const [picked, choose] = useState<Row | "request" | null>(() =>
    target
      ? {
          name: target,
          description: catalog.get(target) ?? "",
          connected: connections[id]?.includes(target) ?? false,
        }
      : null
  )
  const contentRef = useRef<HTMLDivElement>(null)
  const opener = useRef<HTMLButtonElement | null>(null)
  function open(row: Row | "request") {
    opener.current =
      document.activeElement instanceof HTMLButtonElement
        ? document.activeElement
        : null
    choose(row)
  }
  function restoreFocus() {
    // A changed connection can move to another section or leave this filter.
    const element = opener.current
    if (element?.isConnected) element.focus()
    else
      contentRef.current
        ?.querySelector<HTMLButtonElement>('.int-tools [aria-pressed="true"]')
        ?.focus()
  }

  const { connected, servers, showingServers, serverKey, list, needle } =
    demoDirectory(active, studio, filter, query)
  const available =
    providers.some((p) => p.id === id) &&
    active.configured !== false &&
    active.availability !== "unavailable" &&
    active.status !== "disabled" &&
    active.status !== "error" &&
    active.models.length > 0
  function change(next: string) {
    useStudio.setState({ provider: next })
    setFilter("All")
    search("")
  }
  async function useInChat() {
    const saved = resolveThreadProviderSelection(prefs.prefs, undefined, id)
    const fallback = active.models[0]
    if (!fallback) return
    const model =
      active.models.find((m) => m.id === saved?.selectedModel) ?? fallback
    if (!(await confirmChange({ provider: active, modelId: model.id }))) return
    const next = resolveProviderModelSwitchSelection({
      provider: active,
      modelId: model.id,
      thinkingMode:
        saved && "thinkingMode" in saved
          ? (saved.thinkingMode ?? null)
          : (selection?.thinkingMode ?? prefs.thinkingMode),
    })
    initializeSampleSelection(tab, {
      ...selection,
      selectedProviderId: id,
      selectedModel: next.modelId,
      thinkingMode: next.thinkingMode,
    })
  }
  const activeTitle = providerTitle(active)
  const intro = "Choose a provider to see its connected apps and manage access."
  const content = (
    <>
      <div className="int-content" ref={contentRef}>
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
                  aria-label={
                    options.indexOf(active) > 2
                      ? activeTitle + ", more providers"
                      : "More providers"
                  }
                  aria-pressed={options.indexOf(active) > 2}
                >
                  {options.indexOf(active) > 2 ? activeTitle : "More"}
                  <ChevronDown />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent className="preview-menu max-h-80 overflow-y-auto">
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
          {current?.id === id ? (
            <small>
              <Check />
              In chat
            </small>
          ) : available ? (
            <button onClick={useInChat}>Use in chat</button>
          ) : (
            <small data-unavailable>Unavailable in demo</small>
          )}
        </div>
        <div className="int-tools">
          <div role="group" aria-label="Filter integrations">
            {filters.map((f) => (
              <button
                key={f}
                onClick={() => {
                  if (showingServers !== (f === "Servers")) search("")
                  setFilter(f)
                }}
                aria-label={f}
                aria-pressed={filter === f}
              >
                {f}
                {f === "Connected" && <small>{connected.length}</small>}
                {f === "Servers" && <small>{servers.size}</small>}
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
              <button
                aria-label="Clear search"
                onClick={(event) => {
                  search("")
                  event.currentTarget.parentElement
                    ?.querySelector("input")
                    ?.focus()
                }}
              >
                <X />
              </button>
            )}
          </label>
          {!showingServers && (
            <AffectButton
              size="sm"
              icon={<Plus />}
              aria-haspopup="dialog"
              onClick={() => open("request")}
            >
              Request
            </AffectButton>
          )}
        </div>
        <div className="live-directory-actions">
          <span role="status">
            <strong>Browser demo</strong> · Connections and requests are
            simulated.
          </span>
        </div>
        {showingServers && (
          <ConfigurationPanel
            active={active}
            options={options}
            clearSearch={() => search("")}
          />
        )}
        {[...list].map(([title, items]) => (
          <IntegrationGroup
            key={title}
            title={title}
            items={items}
            choose={open}
            compact={title === "Popular" && filter === "All" && !needle}
          />
        ))}
        {!list.size && (!showingServers || needle) && (
          <div className="int-empty">
            <Plug />
            {filter === "Connected" && !needle
              ? "No apps connected to " + activeTitle
              : "No matching integrations"}
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                search("")
                if (!showingServers) setFilter("All")
              }}
            >
              {showingServers ? "Clear search" : "Show all"}
            </Button>
          </div>
        )}
        {!showingServers && !!requests.length && (
          <p className="int-note" role="status">
            Requested in this preview · {requests.join(", ")}
          </p>
        )}
      </div>
      <IntegrationDialog
        active={active}
        picked={picked}
        close={() => choose(null)}
        restoreFocus={restoreFocus}
        toggle={(row) => {
          useStudio.setState({ provider: id })
          toggleConnection(row.server ? serverKey : id, row.name)
          choose(null)
          if (target) closeIntegrations()
        }}
      />
    </>
  )
  if (inline)
    return (
      <main
        className="int-page skill-library live-directory demo-integrations"
        aria-label="Integrations"
      >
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
      <DialogContent
        className="studio-dialog int-page skill-library live-directory demo-integrations"
        showCloseButton={false}
      >
        {content}
      </DialogContent>
    </Dialog>
  )
}

function ConfigurationPanel({
  active,
  options,
  clearSearch,
}: {
  active: UiProvider
  options: UiProvider[]
  clearSearch: () => void
}) {
  const [note, report] = useState("")
  const input = useRef<HTMLInputElement>(null)
  const browse = useRef<HTMLButtonElement>(null)
  const detected = useStudio((s) => s.detected)
  const id = active.id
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
        connections: { ...s.connections, [serverScope(dest)]: [] },
      }))
      report(
        result.items.length === 1
          ? "1 server found in this file."
          : result.items.length + " servers found in this file."
      )
      clearSearch()
    } catch {
      report("Choose a valid JSON or TOML configuration up to 5 MB.")
    }
  }

  return (
    <div className="int-detect">
      <strong>Preview a local configuration</strong>
      <p>
        Choose a Claude or Gemini JSON file or Codex config.toml. This tab keeps
        only server names and status. The file stays on your device.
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
          ref={browse}
          size="xs"
          variant="outline"
          onClick={() => input.current?.click()}
        >
          <FolderOpen />
          Choose config
        </Button>
        {detected[id]?.length ? (
          <Button
            size="xs"
            variant="ghost"
            onClick={() => {
              useStudio.setState((s) => ({
                detected: { ...s.detected, [id]: [] },
                connections: { ...s.connections, [serverScope(id)]: [] },
              }))
              report("")
              clearSearch()
              browse.current?.focus()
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
  close,
  restoreFocus,
  toggle,
}: {
  active: UiProvider
  picked: Row | "request" | null
  close: () => void
  restoreFocus: () => void
  toggle: (row: Row) => void
}) {
  const requests = useStudio((state) => state.requests)
  const activeTitle = providerTitle(active)
  return (
    <Dialog
      open={!!picked}
      onOpenChange={(v) => {
        if (!v) close()
      }}
    >
      <DialogContent
        className="preview-dialog int-detail"
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          restoreFocus()
        }}
      >
        {picked === "request" ? (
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
        ) : picked ? (
          <>
            <DialogTitle>
              <AppBadge name={picked.name} />
              {picked.name}
            </DialogTitle>
            <DialogDescription>{picked.description}</DialogDescription>
            <p>
              {picked.server?.disabled
                ? "This server is disabled in the selected configuration."
                : picked.server?.authenticated
                  ? "This server was reported as authenticated."
                  : "This changes the " +
                    activeTitle +
                    " demo only. No account data is accessed."}
            </p>
            {!picked.server?.authenticated && !picked.server?.disabled && (
              <div>
                <Button variant="ghost" size="sm" onClick={close}>
                  Cancel
                </Button>
                <AffectButton size="sm" onClick={() => toggle(picked)}>
                  {picked.connected ? "Disconnect demo" : "Connect demo"}
                </AffectButton>
              </div>
            )}
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
