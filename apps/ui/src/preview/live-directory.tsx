import { useState, useEffect, useMemo } from "react"
import {
  Check,
  ChevronDown,
  ChevronRight,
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
  providers,
}: {
  options: UiProvider[]
  active: UiProvider
  change: (id: string) => void
  refresh: () => void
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
      <button onClick={refresh}>
        <RefreshCw /> Detect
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

function Details({
  row,
  isSkill,
  catalog,
  close,
  configure,
}: {
  row: LiveItem
  isSkill: boolean
  catalog: MarketplaceCatalog
  close: () => void
  configure: () => void
}) {
  const { item, server, skill } = row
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
      {row.content && (
        <pre className="max-h-64 overflow-auto rounded-lg bg-muted p-3 text-xs whitespace-pre-wrap">
          {row.content}
        </pre>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={manage}>
          <Settings /> Manage
        </Button>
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

export default function LiveDirectory({ page, providers, cwd }: Props) {
  const skills = page === "skills"
  const title = skills ? "Skills" : "Integrations"
  const desktop = canManageRuntimeConfig()
  const catalog = useMarketplaceCatalog()
  const options = useMemo(() => detectOptions(providers), [providers])
  const prefs = useAppPreferences(null)
  const [picked, pick] = useState(prefs.selectedProviderId)
  const active = options.find((p) => p.id === picked) ?? options[0]!
  const [query, search] = useState("")
  const [filter, select] = useState("All")
  const [revision, reload] = useState(0)
  const [error, warn] = useState(false)
  const [project, setProject] = useState<{
    skills: WorkspaceProjectSkill[]
    servers: WorkspaceProjectMcpServer[]
  }>({ skills: [], servers: [] })
  const [modal, show] = useState<"new" | "catalog" | LiveItem | null>(null)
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
  const filters = skills
    ? ["All", "Installed", "Available"]
    : ["All", "Configured", "Available"]
  const groups = new Map<string, LiveItem[]>()
  for (const row of directoryItems(page, catalog, active, project)) {
    if (
      filter !== "All" &&
      (filter === "Available") !== (row.enabled === undefined)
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
            {error
              ? "Project discovery failed. Check access and try Detect again."
              : !desktop
                ? "Local installations and credentials are managed in the desktop app."
                : skills
                  ? "Installed skills include your project and provider libraries."
                  : "Configured servers may still require sign-in."}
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
        {[...groups].map(([group, items]) => (
          <section className="int-category" key={group}>
            <h2>
              {group}
              <small>{items.length}</small>
            </h2>
            <div>
              {items.map((row) => (
                <button
                  key={row.key}
                  className="int-item"
                  data-connected={row.enabled === true}
                  onClick={() => show(row)}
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
                      {row.enabled === false && <small>Disabled</small>}
                    </strong>
                    <span>{row.description}</span>
                  </span>
                  <span>
                    {row.enabled === undefined ? (
                      desktop ? (
                        <Plus />
                      ) : (
                        <ChevronRight />
                      )
                    ) : row.enabled ? (
                      <Check />
                    ) : (
                      <Pause />
                    )}
                  </span>
                </button>
              ))}
            </div>
          </section>
        ))}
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
