/**
 * The Skills and MCP servers places of the Marketplace: curated entries
 * from `lib/marketplace-data.ts`, the live skills.sh registry, and the
 * side panel for the one that is open.
 */

import { useEffect, useMemo, useState } from "react"
import {
  AlertCircleIcon,
  DownloadIcon,
  ExternalLinkIcon,
  Loader2Icon,
  SearchIcon,
  Trash2Icon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import {
  MARKETPLACE_CATALOG,
  type MarketplaceItem,
} from "@/lib/marketplace-data"
import {
  catalogItemMatches,
  formatInstalls,
  registryEntryToItem,
  withoutCuratedDuplicates,
} from "@/lib/marketplace-view"
import { getElectronApi } from "@/services/ipc-facade"
import {
  CardGroup,
  DetailFacts,
  DetailPanel,
  InstalledMark,
  ItemTile,
  MarketplaceCard,
  MarketplaceNote,
} from "@/components/marketplace/marketplace-parts"
import {
  serverForItem,
  type MarketplaceCatalog,
} from "@/components/marketplace/use-marketplace-catalog"
import { toast } from "sonner"

const SKILL_TARGETS = "~/.claude/skills and ~/.codex/skills"

/** Curated MCP entries without a launch command cannot be installed yet. */
const CURATED_SERVERS = MARKETPLACE_CATALOG.filter(
  (item) => item.category === "mcp" && Boolean(item.command)
)
const CURATED_SKILLS = MARKETPLACE_CATALOG.filter(
  (item) => item.category === "skill"
)

function skillMeta(item: MarketplaceItem): string {
  const installs = formatInstalls(item.installs)
  return [item.source ?? "", installs ? `${installs} installs` : ""]
    .filter(Boolean)
    .join(" · ")
}

/** Install, a spinner while it runs, or Installed. */
function InstallAction({
  item,
  catalog,
}: {
  item: MarketplaceItem
  catalog: MarketplaceCatalog
}) {
  if (catalog.busy.has(item.id)) {
    return (
      <span className="inline-flex h-6 items-center gap-1.5 px-1 text-xs text-muted-foreground">
        <Loader2Icon className="size-3.5 animate-spin" />
        Installing
      </span>
    )
  }
  if (catalog.isInstalled(item)) return <InstalledMark />
  return (
    <Button
      variant="outline"
      size="xs"
      className="rounded-md"
      onClick={() => catalog.install(item)}
    >
      Install
    </Button>
  )
}

/** The popular list, or registry-wide results once the query has two characters. */
function useSkillsRegistry(query: string) {
  const [items, setItems] = useState<MarketplaceItem[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const search = getElectronApi()?.skillsShSearch
  const term = query.trim().length >= 2 ? query.trim() : ""

  useEffect(() => {
    if (!search) return
    let alive = true
    setLoading(true)
    const timer = window.setTimeout(
      async () => {
        try {
          const res = await search(term || undefined)
          if (!alive) return
          if (res?.ok && res.skills) {
            setItems(res.skills.map(registryEntryToItem))
            setError(null)
          } else {
            setItems([])
            setError(res?.error || "skills.sh did not answer")
          }
        } catch (err) {
          if (!alive) return
          setItems([])
          setError(err instanceof Error ? err.message : String(err))
        } finally {
          if (alive) setLoading(false)
        }
      },
      term ? 300 : 0
    )
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [search, term])

  return { items, loading, error, available: Boolean(search), term }
}

/**
 * One field for both ways in: `owner/repo` lists that repo's skills to pick
 * from, an https link imports a single SKILL.md.
 */
function AddSkillForm({ catalog }: { catalog: MarketplaceCatalog }) {
  const [value, setValue] = useState("")
  const [found, setFound] = useState<{ repo: string; skills: string[] } | null>(
    null
  )
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  const trimmed = value.trim()
  const isUrl = /^https:\/\//i.test(trimmed)

  const preview = async () => {
    setBusy(true)
    setStatus(null)
    setFound(null)
    const res = await getElectronApi()?.skillsShPreview?.(trimmed)
    setBusy(false)
    if (res?.ok) {
      const skills = res.skills ?? []
      setFound({ repo: trimmed, skills })
      if (skills.length === 0) {
        setStatus("No skills listed. You can still install the whole repo.")
      }
    } else if (!res?.error?.toLowerCase().includes("cancelled")) {
      setStatus(res?.error || "Couldn't read that repo")
    }
  }

  const add = async (repo: string, skill?: string) => {
    setBusy(true)
    setStatus(null)
    const res = await getElectronApi()?.skillsShAdd?.(repo, skill)
    setBusy(false)
    if (res?.ok) {
      toast.success(
        skill ? `${skill} installed` : `Skills from ${repo} installed`
      )
      void catalog.refresh()
    } else if (!res?.error?.toLowerCase().includes("cancelled")) {
      setStatus(res?.error || "Install failed")
    }
  }

  const confirmAdd = (repo: string, skill?: string) =>
    catalog.setConfirmRequest({
      title: `Install ${skill ?? "every skill"} from ${repo}?`,
      description:
        `Runs \`npx skills add ${repo}\`, which downloads and runs the skills CLI and copies the files into ${SKILL_TARGETS}.\n\n` +
        "Skills shape every later turn of those CLIs. Only install from sources you trust.",
      confirmLabel: "Install",
      onConfirm: () => void add(repo, skill),
    })

  const confirmImport = () => {
    let host = trimmed
    try {
      host = new URL(trimmed).host
    } catch {
      // the shell validates the URL
    }
    catalog.setConfirmRequest({
      title: `Import a skill from ${host}?`,
      description: `${trimmed}\n\nImported skills reach every later chat turn. Only import from sources you trust.`,
      confirmLabel: "Import",
      onConfirm: async () => {
        setBusy(true)
        const res = await getElectronApi()?.skillImportUrl?.(trimmed)
        setBusy(false)
        if (res?.ok) {
          setValue("")
          toast.success("Skill imported")
          void catalog.refresh()
        } else {
          setStatus(res?.error || "Import failed")
        }
      },
    })
  }

  return (
    <div className="space-y-2.5 rounded-xl border border-border/50 bg-card/30 p-3">
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          if (!trimmed || busy) return
          if (isUrl) confirmImport()
          else void preview()
        }}
      >
        <Input
          value={value}
          onChange={(event) => {
            setValue(event.target.value)
            setFound(null)
            setStatus(null)
          }}
          placeholder="owner/repo, or https://… link to a SKILL.md"
          aria-label="Repo or link"
          className="h-8 rounded-lg text-xs"
          autoFocus
        />
        <Button
          type="submit"
          size="sm"
          className="h-8 rounded-lg"
          disabled={!trimmed || busy}
        >
          {busy ? (
            <Loader2Icon className="animate-spin" />
          ) : isUrl ? (
            <DownloadIcon />
          ) : (
            <SearchIcon />
          )}
          {isUrl ? "Import" : "Find skills"}
        </Button>
      </form>
      {found && (
        <div className="flex flex-wrap items-center gap-1.5">
          {found.skills.map((name) => (
            <Button
              key={name}
              variant="outline"
              size="xs"
              className="rounded-md font-mono text-[11px]"
              disabled={busy}
              onClick={() => confirmAdd(found.repo, name)}
            >
              <DownloadIcon />
              {name}
            </Button>
          ))}
          <Button
            size="xs"
            className="rounded-md"
            disabled={busy}
            onClick={() => confirmAdd(found.repo)}
          >
            Install all
          </Button>
        </div>
      )}
      <p className="text-[11px] text-muted-foreground">
        {status ??
          "A GitHub repo lists its skills to pick from; a link imports one file."}
      </p>
    </div>
  )
}

function SkillDetail({
  item,
  catalog,
  onClose,
}: {
  item: MarketplaceItem
  catalog: MarketplaceCatalog
  onClose: () => void
}) {
  const installs = formatInstalls(item.installs)
  return (
    <DetailPanel
      tile={<ItemTile kind="skill" name={item.name} size="lg" />}
      title={item.name}
      subtitle="Skill"
      onClose={onClose}
      actions={
        <>
          <InstallAction item={item} catalog={catalog} />
          {item.source && (
            <Button
              variant="ghost"
              size="xs"
              className="rounded-md text-muted-foreground"
              onClick={() =>
                void getElectronApi()?.openExternal?.(
                  `https://github.com/${item.source}`
                )
              }
            >
              <ExternalLinkIcon />
              GitHub
            </Button>
          )}
        </>
      }
    >
      {item.description ? (
        <p className="text-[13px] leading-relaxed text-foreground/90">
          {item.description}
        </p>
      ) : null}
      <DetailFacts
        facts={[
          { label: "Repo", value: item.source ?? "", mono: true },
          { label: "Skill", value: item.skillName ?? "", mono: true },
          { label: "Installs", value: installs },
          { label: "Installs into", value: SKILL_TARGETS, mono: true },
        ]}
      />
    </DetailPanel>
  )
}

export function SkillsSection({
  query,
  catalog,
  adding,
}: {
  query: string
  catalog: MarketplaceCatalog
  adding: boolean
}) {
  const [selected, setSelected] = useState<MarketplaceItem | null>(null)
  const registry = useSkillsRegistry(query)
  const curated = useMemo(
    () => CURATED_SKILLS.filter((item) => catalogItemMatches(item, query)),
    [query]
  )
  const fromRegistry = useMemo(
    () => withoutCuratedDuplicates(registry.items, CURATED_SKILLS),
    [registry.items]
  )

  const card = (item: MarketplaceItem) => (
    <MarketplaceCard
      key={item.id}
      tile={<ItemTile kind="skill" name={item.name} />}
      title={item.name}
      description={item.description}
      meta={skillMeta(item)}
      selected={selected?.id === item.id}
      onOpen={() => setSelected(item)}
      action={<InstallAction item={item} catalog={catalog} />}
    />
  )

  return (
    <div className="flex min-h-0 flex-1">
      <div className="min-w-0 flex-1 space-y-7 overflow-y-auto px-6 py-5">
        {adding && <AddSkillForm catalog={catalog} />}
        {curated.length > 0 && (
          <CardGroup title="Recommended" count={curated.length}>
            {curated.map(card)}
          </CardGroup>
        )}
        {!registry.available ? (
          <MarketplaceNote icon={<AlertCircleIcon />} tone="warning">
            Restart BetterC0de to browse skills.sh.
          </MarketplaceNote>
        ) : registry.error ? (
          <MarketplaceNote icon={<AlertCircleIcon />} tone="warning">
            skills.sh is unreachable: {registry.error}
          </MarketplaceNote>
        ) : (
          <CardGroup
            title={registry.term ? "On skills.sh" : "Popular on skills.sh"}
            count={registry.loading ? undefined : fromRegistry.length}
            hint={
              registry.loading ? (
                <span className="inline-flex items-center gap-1.5">
                  <Loader2Icon className="size-3 animate-spin" />
                  Loading
                </span>
              ) : undefined
            }
          >
            {fromRegistry.map(card)}
          </CardGroup>
        )}
        {!registry.loading &&
          registry.available &&
          !registry.error &&
          curated.length === 0 &&
          fromRegistry.length === 0 && (
            <MarketplaceNote>
              {query.trim().length === 1
                ? "Type one more letter to search skills.sh."
                : `No skills match "${query.trim()}".`}
            </MarketplaceNote>
          )}
      </div>
      {selected && (
        <SkillDetail
          item={selected}
          catalog={catalog}
          onClose={() => setSelected(null)}
        />
      )}
    </div>
  )
}

function ServerAction({
  item,
  catalog,
}: {
  item: MarketplaceItem
  catalog: MarketplaceCatalog
}) {
  const server = serverForItem(item, catalog.servers)
  if (!server || catalog.busy.has(item.id)) {
    return <InstallAction item={item} catalog={catalog} />
  }
  return (
    <Switch
      size="sm"
      checked={server.enabled !== false}
      disabled={catalog.busy.has(server.id)}
      onCheckedChange={(enabled) =>
        void catalog.setServerEnabled(server, enabled)
      }
      aria-label={`${server.enabled !== false ? "Turn off" : "Turn on"} ${item.name}`}
    />
  )
}

function ServerDetail({
  item,
  catalog,
  onClose,
}: {
  item: MarketplaceItem
  catalog: MarketplaceCatalog
  onClose: () => void
}) {
  const server = serverForItem(item, catalog.servers)
  return (
    <DetailPanel
      tile={<ItemTile kind="mcp" name={item.name} icon={item.icon} size="lg" />}
      title={item.name}
      subtitle={
        server
          ? server.enabled === false
            ? "MCP server · off"
            : "MCP server · on"
          : "MCP server"
      }
      onClose={onClose}
      actions={
        server ? (
          <>
            <InstalledMark />
            <Button
              variant="ghost"
              size="xs"
              className="rounded-md text-muted-foreground hover:text-destructive"
              onClick={() => catalog.removeServer(server)}
            >
              <Trash2Icon />
              Remove
            </Button>
          </>
        ) : (
          <InstallAction item={item} catalog={catalog} />
        )
      }
    >
      <p className="text-[13px] leading-relaxed text-foreground/90">
        {item.description}
      </p>
      <DetailFacts
        facts={[
          {
            label: "Runs",
            value: [item.command, ...(item.args ?? [])].join(" "),
            mono: true,
          },
          {
            label: "Needs",
            value: item.env?.length ? item.env.join(", ") : "No keys",
            mono: Boolean(item.env?.length),
          },
        ]}
      />
      {item.env?.length ? (
        <p className="text-xs leading-relaxed text-muted-foreground">
          After installing, add the keys in Settings → Tools &amp; MCP. The
          server starts with your next chat.
        </p>
      ) : null}
    </DetailPanel>
  )
}

export function McpSection({
  query,
  catalog,
}: {
  query: string
  catalog: MarketplaceCatalog
}) {
  const [selected, setSelected] = useState<MarketplaceItem | null>(null)
  const servers = useMemo(
    () => CURATED_SERVERS.filter((item) => catalogItemMatches(item, query)),
    [query]
  )
  const installed = servers.filter((item) => catalog.isInstalled(item))
  const rest = servers.filter((item) => !catalog.isInstalled(item))

  const card = (item: MarketplaceItem) => {
    const server = serverForItem(item, catalog.servers)
    return (
      <MarketplaceCard
        key={item.id}
        tile={<ItemTile kind="mcp" name={item.name} icon={item.icon} />}
        title={item.name}
        description={item.description}
        meta={
          item.env?.length
            ? `Needs ${item.env.length === 1 ? "a key" : `${item.env.length} keys`}`
            : "No keys needed"
        }
        dimmed={server?.enabled === false}
        selected={selected?.id === item.id}
        onOpen={() => setSelected(item)}
        action={<ServerAction item={item} catalog={catalog} />}
      />
    )
  }

  return (
    <div className="flex min-h-0 flex-1">
      <div className="min-w-0 flex-1 space-y-7 overflow-y-auto px-6 py-5">
        {installed.length > 0 && (
          <CardGroup title="Installed" count={installed.length}>
            {installed.map(card)}
          </CardGroup>
        )}
        {rest.length > 0 && (
          <CardGroup title="Available" count={rest.length}>
            {rest.map(card)}
          </CardGroup>
        )}
        {servers.length === 0 && (
          <MarketplaceNote>No servers match "{query.trim()}".</MarketplaceNote>
        )}
      </div>
      {selected && (
        <ServerDetail
          item={selected}
          catalog={catalog}
          onClose={() => setSelected(null)}
        />
      )}
    </div>
  )
}
