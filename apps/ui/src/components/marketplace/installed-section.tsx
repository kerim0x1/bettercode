/**
 * Installed: everything the Marketplace manages that is on this computer,
 * in one place: CLI plugins with their switch, BetterC0de's MCP servers,
 * and the skills saved in BetterC0de.
 */

import { useMemo, useState } from "react"
import { Trash2Icon } from "lucide-react"
import type { CliPlugin } from "@betterc0de/schema"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { affectUI } from "@/lib/ui-preview"
import { pluginMatches } from "@/lib/marketplace-view"
import {
  PluginCard,
  PluginDetail,
  pluginKey,
  type CliPlugins,
  type PluginActions,
} from "@/components/marketplace-cli-plugins-tab"
import {
  CardGroup,
  DetailFacts,
  DetailPanel,
  ItemTile,
  MarketplaceCard,
  MarketplaceNote,
} from "@/components/marketplace/marketplace-parts"
import type {
  InstalledServer,
  InstalledSkill,
  MarketplaceCatalog,
} from "@/components/marketplace/use-marketplace-catalog"

type Selection =
  | { kind: "plugin"; key: string }
  | { kind: "server"; id: string }
  | { kind: "skill"; id: string }

function matches(query: string, ...fields: Array<string | undefined>) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return true
  const haystack = fields.filter(Boolean).join(" ").toLowerCase()
  return words.every((word) => haystack.includes(word))
}

function commandLine(server: InstalledServer): string {
  if (server.url) return server.url
  return [server.command, ...(server.args ?? [])].filter(Boolean).join(" ")
}

/** The first line of prose in a SKILL.md, past the front matter and headings. */
function skillBlurb(skill: InstalledSkill): string {
  if (skill.description) return skill.description
  const body = (skill.content ?? "").replace(/^---[\s\S]*?\n---\s*/, "")
  const line = body
    .split("\n")
    .map((entry) => entry.trim())
    .find((entry) => entry && !entry.startsWith("#"))
  return line ?? ""
}

/** Number of things installed, for the sidebar. */
export function installedCount(
  plugins: CliPlugins,
  catalog: MarketplaceCatalog
): number {
  const inventory = plugins.inventory
  const pluginCount = inventory
    ? inventory.claude.plugins.length + inventory.codex.plugins.length
    : 0
  return pluginCount + catalog.servers.length + catalog.skills.length
}

export function InstalledSection({
  query,
  plugins,
  actions,
  catalog,
}: {
  query: string
  plugins: CliPlugins
  actions: PluginActions
  catalog: MarketplaceCatalog
}) {
  const [selection, setSelection] = useState<Selection | null>(null)
  const installedPlugins = useMemo<CliPlugin[]>(
    () =>
      plugins.inventory
        ? [
            ...plugins.inventory.claude.plugins,
            ...plugins.inventory.codex.plugins,
          ].filter((plugin) => pluginMatches(plugin, query))
        : [],
    [plugins.inventory, query]
  )
  const servers = catalog.servers.filter((server) =>
    matches(query, server.name, server.id, server.command, server.url)
  )
  const skills = catalog.skills.filter((skill) =>
    matches(query, skill.name, skill.id, skill.description)
  )

  const selectedPlugin =
    selection?.kind === "plugin"
      ? installedPlugins.find((plugin) => pluginKey(plugin) === selection.key)
      : undefined
  const selectedServer =
    selection?.kind === "server"
      ? servers.find((server) => server.id === selection.id)
      : undefined
  const selectedSkill =
    selection?.kind === "skill"
      ? skills.find((skill) => skill.id === selection.id)
      : undefined
  const close = () => setSelection(null)
  const nothing =
    installedPlugins.length === 0 && servers.length === 0 && skills.length === 0

  return (
    <div className="flex min-h-0 flex-1">
      <div className="min-w-0 flex-1 space-y-7 overflow-y-auto px-6 py-5">
        {installedPlugins.length > 0 && (
          <CardGroup title="Plugins" count={installedPlugins.length}>
            {installedPlugins.map((plugin) => (
              <PluginCard
                key={pluginKey(plugin)}
                plugin={plugin}
                installed
                busy={plugins.mutating === pluginKey(plugin)}
                selected={
                  selection?.kind === "plugin" &&
                  selection.key === pluginKey(plugin)
                }
                actions={actions}
                onOpen={() =>
                  setSelection({ kind: "plugin", key: pluginKey(plugin) })
                }
              />
            ))}
          </CardGroup>
        )}
        {servers.length > 0 && (
          <CardGroup title="MCP servers" count={servers.length}>
            {servers.map((server) => (
              <MarketplaceCard
                key={server.id}
                tile={<ItemTile kind="mcp" name={server.name || server.id} />}
                title={server.name || server.id}
                description={commandLine(server)}
                dimmed={server.enabled === false}
                selected={
                  selection?.kind === "server" && selection.id === server.id
                }
                onOpen={() => setSelection({ kind: "server", id: server.id })}
                action={
                  <Switch
                    size="sm"
                    checked={server.enabled !== false}
                    disabled={catalog.busy.has(server.id)}
                    onCheckedChange={(enabled) =>
                      void catalog.setServerEnabled(server, enabled)
                    }
                    aria-label={`${server.enabled !== false ? "Turn off" : "Turn on"} ${server.name || server.id}`}
                  />
                }
              />
            ))}
          </CardGroup>
        )}
        {skills.length > 0 && (
          <CardGroup title="Skills" count={skills.length}>
            {skills.map((skill) => (
              <MarketplaceCard
                key={skill.id}
                tile={<ItemTile kind="skill" name={skill.name} />}
                title={skill.name}
                description={skillBlurb(skill)}
                meta={skill.version ? `v${skill.version}` : undefined}
                selected={
                  selection?.kind === "skill" && selection.id === skill.id
                }
                onOpen={() => setSelection({ kind: "skill", id: skill.id })}
              />
            ))}
          </CardGroup>
        )}
        {nothing && (
          <MarketplaceNote>
            {query.trim()
              ? `Nothing installed matches "${query.trim()}".`
              : affectUI
                ? "MCP servers you add will appear here."
                : "Nothing installed yet. Skills, MCP servers and plugins you add show up here."}
          </MarketplaceNote>
        )}
      </div>

      {selectedPlugin && (
        <PluginDetail
          plugin={selectedPlugin}
          installed
          busy={plugins.mutating === pluginKey(selectedPlugin)}
          actions={actions}
          onClose={close}
        />
      )}
      {selectedServer && (
        <DetailPanel
          tile={
            <ItemTile
              kind="mcp"
              name={selectedServer.name || selectedServer.id}
              size="lg"
            />
          }
          title={selectedServer.name || selectedServer.id}
          subtitle={
            selectedServer.enabled === false
              ? "MCP server · off"
              : "MCP server · on"
          }
          onClose={close}
          actions={
            <Button
              variant="ghost"
              size="xs"
              className="rounded-md text-muted-foreground hover:text-destructive"
              onClick={() => catalog.removeServer(selectedServer)}
            >
              <Trash2Icon />
              Remove
            </Button>
          }
        >
          <DetailFacts
            facts={[
              { label: "Runs", value: commandLine(selectedServer), mono: true },
              { label: "Id", value: selectedServer.id, mono: true },
            ]}
          />
          <p className="text-xs leading-relaxed text-muted-foreground">
            Keys and arguments are edited in Settings → Tools &amp; MCP.
          </p>
        </DetailPanel>
      )}
      {selectedSkill && (
        <DetailPanel
          tile={<ItemTile kind="skill" name={selectedSkill.name} size="lg" />}
          title={selectedSkill.name}
          subtitle={
            selectedSkill.version
              ? `Skill · v${selectedSkill.version}`
              : "Skill"
          }
          onClose={close}
          actions={
            <Button
              variant="ghost"
              size="xs"
              className="rounded-md text-muted-foreground hover:text-destructive"
              onClick={() => catalog.removeSkill(selectedSkill)}
            >
              <Trash2Icon />
              Delete
            </Button>
          }
        >
          {selectedSkill.sourceUrl ? (
            <DetailFacts
              facts={[
                { label: "From", value: selectedSkill.sourceUrl, mono: true },
              ]}
            />
          ) : null}
          <pre className="rounded-lg bg-muted/30 p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-foreground/85">
            {selectedSkill.content || "This skill has no content."}
          </pre>
        </DetailPanel>
      )}
    </div>
  )
}
