import { useRef, useState } from "react"
import { create } from "zustand"
import {
  AppWindow,
  Blocks,
  BookOpen,
  Braces,
  ChartNoAxesCombined,
  Check,
  Database,
  FileSpreadsheet,
  FileText,
  FileType,
  Film,
  FlaskConical,
  FolderSearch,
  GitPullRequest,
  Inbox,
  Layers,
  ListChecks,
  MessagesSquare,
  PanelsTopLeft,
  Pause,
  PenLine,
  Plus,
  Presentation,
  ScanSearch,
  Search,
  SearchCheck,
  Sheet,
  Sparkles,
  SwatchBook,
  Trash2,
  WandSparkles,
  Waypoints,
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
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import {
  MARKETPLACE_CATALOG,
  type MarketplaceItem,
} from "@/lib/marketplace-data"
import { catalogItemMatches } from "@/lib/marketplace-view"
import { Button as AffectButton } from "./affect/button"
import { Checkbox } from "./affect/checkbox"
import { useStudio, type Agent } from "./studio-store"
import "./studio.css"
import "./integrations.css"
import "./skills.css"

type Skill = MarketplaceItem & { group: string; glyph: LucideIcon }
type Access = { enabled: boolean; agents: string[] }

const workspace: [string, string, LucideIcon, string][] = [
  [
    "Code review",
    "Engineering",
    GitPullRequest,
    "Review diffs for bugs and missing tests.",
  ],
  [
    "Migration checks",
    "Engineering",
    Database,
    "Check schema changes and rollback steps.",
  ],
  [
    "Regression checks",
    "Engineering",
    FlaskConical,
    "Find test cases for changed behavior.",
  ],
  [
    "Market research",
    "Research & writing",
    ChartNoAxesCombined,
    "Compare competitors and cite pricing sources.",
  ],
  [
    "Release notes",
    "Research & writing",
    FileText,
    "Turn merged changes into a short changelog.",
  ],
  [
    "Source checks",
    "Research & writing",
    SearchCheck,
    "Trace claims back to the original sources.",
  ],
  [
    "Social copy",
    "Research & writing",
    MessagesSquare,
    "Adapt an announcement for each channel.",
  ],
  [
    "Help center",
    "Research & writing",
    BookOpen,
    "Draft a guide from a resolved support issue.",
  ],
  [
    "Data cleanup",
    "Documents & data",
    Sheet,
    "Find duplicates and normalize imported data.",
  ],
  [
    "Account sync",
    "Automation",
    Waypoints,
    "Match customer accounts across connected apps.",
  ],
  [
    "Inbox triage",
    "Automation",
    Inbox,
    "Sort incoming requests by urgency and owner.",
  ],
  [
    "Task planning",
    "Automation",
    ListChecks,
    "Break a brief into steps and dependencies.",
  ],
]

const catalogDetails: Record<string, [string, LucideIcon, string]> = {
  "frontend-design": [
    "Design & media",
    PanelsTopLeft,
    "Build interfaces with deliberate visual details.",
  ],
  "web-design-guidelines": [
    "Design & media",
    ScanSearch,
    "Check layouts, keyboard access and contrast.",
  ],
  "remotion-best-practices": [
    "Design & media",
    Film,
    "Compose video sequences with React.",
  ],
  "tailwind-best-practices": [
    "Design & media",
    SwatchBook,
    "Organize styles and responsive layouts.",
  ],
  "vercel-react-best-practices": [
    "Engineering",
    Braces,
    "Find slow renders and unnecessary requests.",
  ],
  "nextjs-best-practices": [
    "Engineering",
    Layers,
    "Review routing, caching and server components.",
  ],
  "mcp-builder": [
    "Engineering",
    Blocks,
    "Build an MCP server for an external service.",
  ],
  "seo-audit": [
    "Research & writing",
    Search,
    "Find indexing and page metadata issues.",
  ],
  pdf: [
    "Documents & data",
    FileType,
    "Extract text and tables from PDF files.",
  ],
  pptx: [
    "Documents & data",
    Presentation,
    "Create a slide deck from a project brief.",
  ],
  docx: ["Documents & data", FileText, "Write and format Word documents."],
  xlsx: [
    "Documents & data",
    FileSpreadsheet,
    "Analyze spreadsheets and build formulas.",
  ],
  "find-skills": [
    "Automation",
    FolderSearch,
    "Look up skills for a specific task.",
  ],
  "agent-browser": ["Automation", AppWindow, "Test user flows in a browser."],
  "skill-creator": [
    "Automation",
    WandSparkles,
    "Turn a repeatable workflow into a skill.",
  ],
}
const library: Skill[] = [
  ...workspace.map(([name, group, glyph, description]) => ({
    id: name,
    name,
    group,
    glyph,
    description,
    category: "skill" as const,
    source: "Pulse",
  })),
  ...MARKETPLACE_CATALOG.filter((item) => item.category === "skill").map(
    (item) => {
      const [group, glyph, description] = catalogDetails[item.id] ?? [
        "Other",
        Sparkles,
        item.description,
      ]
      return { ...item, group, glyph, description }
    }
  ),
]

// Only the in-memory preview roster changes. Paused skills remember their
// agent assignments so turning them back on restores the previous selection.
const useLibrary = create<{
  custom: Skill[]
  access: Record<string, Access | undefined>
}>(() => ({ custom: [], access: {} }))

function accessFor(skill: Skill, roster: Agent[], saved: Access | undefined) {
  const assigned = roster
    .filter((a) => a.skills.includes(skill.name))
    .map((a) => a.name)
  return assigned.length ? { enabled: true, agents: assigned } : saved
}
function saveAccess(skill: Skill, access?: Access) {
  useLibrary.setState((s) => ({
    access: { ...s.access, [skill.id]: access },
    custom: access ? s.custom : s.custom.filter((item) => item.id !== skill.id),
  }))
  useStudio.setState(({ agents }) => ({
    agents: agents.map((agent) => {
      const assigned = !!access?.enabled && access.agents.includes(agent.name)
      if (assigned === agent.skills.includes(skill.name)) return agent
      const skills = assigned
        ? [...agent.skills, skill.name]
        : agent.skills.filter((name) => name !== skill.name)
      return { ...agent, skills }
    }),
  }))
}

function SkillIcon({ skill }: { skill: Skill }) {
  const Icon = skill.glyph
  return (
    <span
      className="skill-icon"
      data-skill-group={skill.group}
      aria-hidden="true"
    >
      <Icon />
    </span>
  )
}

function EditSkill({
  skill,
  access,
  roster,
  close,
}: {
  skill: Skill
  access: Access | undefined
  roster: Agent[]
  close: () => void
}) {
  const [enabled, toggle] = useState(access?.enabled ?? true)
  const [members, assign] = useState(access?.agents ?? [])
  return (
    <>
      <dl>
        <dt>Source</dt>
        <dd>{skill.source}</dd>
        <dt>Category</dt>
        <dd>{skill.group}</dd>
        <dt>Enabled</dt>
        <dd>
          <Switch
            size="sm"
            checked={enabled}
            onCheckedChange={toggle}
            aria-label="Enable skill"
          />
        </dd>
      </dl>
      <fieldset>
        <legend>Assign to agents</legend>
        <div>
          {roster.map((agent) => (
            <Checkbox
              key={agent.name}
              label={agent.name}
              disabled={!enabled}
              checked={members.includes(agent.name)}
              onChange={(event) =>
                assign(
                  event.target.checked
                    ? [...members, agent.name]
                    : members.filter((name) => name !== agent.name)
                )
              }
            />
          ))}
        </div>
      </fieldset>
      <p>
        {enabled
          ? "Assignments apply to this browser preview."
          : "Paused skills keep their agent assignments for later."}
      </p>
      <footer>
        {access && (
          <Button
            variant="ghost"
            size="sm"
            className="skill-remove"
            onClick={() => {
              saveAccess(skill)
              close()
            }}
          >
            <Trash2 />
            Remove
          </Button>
        )}
        <Button variant="ghost" size="sm" onClick={close}>
          Cancel
        </Button>
        <AffectButton
          size="sm"
          onClick={() => {
            saveAccess(skill, { enabled, agents: members })
            close()
          }}
        >
          {access ? "Save changes" : "Add skill"}
        </AffectButton>
      </footer>
    </>
  )
}

function NewSkill({
  items,
  createSkill,
  close,
}: {
  items: Skill[]
  createSkill: (skill: Skill) => void
  close: () => void
}) {
  const [error, warn] = useState("")
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        const fields = new FormData(event.currentTarget)
        const name = String(fields.get("name")).trim()
        const description = String(fields.get("description")).trim()
        if (!name || !description) return warn("Enter a name and instructions.")
        if (
          items.some((item) => item.name.toLowerCase() === name.toLowerCase())
        )
          return warn("Choose a name that isn’t already in the library.")
        createSkill({
          name,
          id: "custom:" + name,
          category: "skill",
          group: "My skills",
          source: "Personal",
          description,
          glyph: PenLine,
        })
      }}
    >
      <label>
        Name
        <Input
          name="name"
          placeholder="Weekly update"
          maxLength={54}
          required
        />
      </label>
      <label>
        Instructions
        <Textarea
          name="description"
          rows={5}
          maxLength={2000}
          placeholder="Summarize this week’s changes and list open decisions."
          required
        />
      </label>
      {error && <p role="alert">{error}</p>}
      <footer>
        <Button type="button" variant="ghost" size="sm" onClick={close}>
          Cancel
        </Button>
        <AffectButton type="submit" size="sm">
          Create skill
        </AffectButton>
      </footer>
    </form>
  )
}

const filters = ["All", "Installed", "Available", "Paused"] as const
export function Skills({ onClose }: { onClose: () => void }) {
  const { custom, access } = useLibrary()
  const roster = useStudio((s) => s.agents)
  const [filter, select] = useState<(typeof filters)[number]>("All")
  const [query, search] = useState("")
  const [detail, open] = useState<Skill | "new" | null>(null)
  const searchField = useRef<HTMLInputElement>(null)
  const previous = useRef<HTMLElement | null>(null)
  const items = [...custom, ...library]
  const groups = new Map<
    string,
    { skill: Skill; installed: Access | undefined }[]
  >()
  for (const skill of items) {
    const installed = accessFor(skill, roster, access[skill.id])
    if (
      (filter === "Installed" && !installed) ||
      (filter === "Available" && installed) ||
      (filter === "Paused" && installed?.enabled !== false)
    )
      continue
    const terms = [
      skill.description,
      skill.group,
      ...(installed?.agents ?? []),
    ].join(" ")
    if (!catalogItemMatches({ ...skill, description: terms }, query)) continue
    if (!groups.has(skill.group)) groups.set(skill.group, [])
    groups.get(skill.group)!.push({ skill, installed })
  }
  function show(item: Skill | "new", button: HTMLElement) {
    previous.current = button
    open(item)
  }
  function reset() {
    search("")
    select("All")
  }

  return (
    <main className="int-page skill-library" aria-label="Skills">
      <div className="int-content">
        <div className="int-top">
          <h2>Skills</h2>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Close skills"
            onClick={onClose}
          >
            <X />
          </Button>
        </div>
        <p data-slot="dialog-description">
          Give your agents reusable instructions for the work you do often.
        </p>
        <div className="int-tools">
          <div role="group" aria-label="Filter skills">
            {filters.map((label) => (
              <button
                key={label}
                aria-pressed={filter === label}
                onClick={() => select(label)}
              >
                {label}
              </button>
            ))}
          </div>
          <label>
            <Search />
            <input
              ref={searchField}
              placeholder="Search skills"
              aria-label="Search skills"
              value={query}
              onChange={(event) => search(event.target.value)}
            />
            {query && (
              <button
                aria-label="Clear search"
                onClick={() => {
                  search("")
                  searchField.current?.focus()
                }}
              >
                <X />
              </button>
            )}
          </label>
          <AffectButton
            size="sm"
            icon={<Plus />}
            onClick={(event) => show("new", event.currentTarget)}
          >
            New skill
          </AffectButton>
        </div>
        <p className="int-note">
          Browser preview · Changes apply to demo agents until you refresh.
        </p>
        {[...groups].map(([group, skills]) => (
          <section className="int-category" key={group}>
            <h2>
              {group}
              <small>{skills.length}</small>
            </h2>
            <div>
              {skills.map(({ skill, installed }) => (
                <button
                  key={skill.id}
                  className="int-item"
                  data-connected={installed?.enabled}
                  onClick={(event) => show(skill, event.currentTarget)}
                  aria-haspopup="dialog"
                >
                  <SkillIcon skill={skill} />
                  <span>
                    <strong>{skill.name}</strong>
                    <span>{skill.description}</span>
                  </span>
                  <span
                    aria-label={
                      installed
                        ? installed.enabled
                          ? "Installed"
                          : "Paused"
                        : "Available"
                    }
                    role="img"
                  >
                    {installed ? (
                      installed.enabled ? (
                        <Check />
                      ) : (
                        <Pause />
                      )
                    ) : (
                      <Plus />
                    )}
                  </span>
                </button>
              ))}
            </div>
          </section>
        ))}
        {!groups.size && (
          <div className="int-empty" role="status">
            <FolderSearch />
            {filter === "Paused" && !query
              ? "No paused skills"
              : "No matching skills"}
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                reset()
                searchField.current?.focus()
              }}
            >
              Show all skills
            </Button>
          </div>
        )}
      </div>
      <Dialog
        open={detail !== null}
        onOpenChange={(value) => {
          if (!value) open(null)
        }}
      >
        <DialogContent
          className="preview-dialog skill-sheet"
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            const target = previous.current
            if (target?.isConnected) target.focus()
            else searchField.current?.focus()
          }}
        >
          <DialogTitle>
            {detail === "new"
              ? "New skill"
              : detail && (
                  <>
                    <SkillIcon skill={detail} />
                    {detail.name}
                  </>
                )}
          </DialogTitle>
          <DialogDescription>
            {detail === "new"
              ? "Create a skill for this preview. Refreshing the page clears your skills."
              : detail?.description}
          </DialogDescription>
          {detail === "new" ? (
            <NewSkill
              items={items}
              close={() => open(null)}
              createSkill={(skill) => {
                useLibrary.setState({ custom: [skill, ...custom] })
                saveAccess(skill, { enabled: true, agents: [] })
                reset()
                open(skill)
              }}
            />
          ) : (
            detail && (
              <EditSkill
                skill={detail}
                roster={roster}
                access={accessFor(detail, roster, access[detail.id])}
                close={() => open(null)}
              />
            )
          )}
        </DialogContent>
      </Dialog>
    </main>
  )
}
