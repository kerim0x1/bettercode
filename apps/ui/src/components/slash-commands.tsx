/**
 * The slash command menu. The catalog and the pure query helpers live in
 * `lib/`; they are re-exported here so callers keep one import. The menu's
 * open/query state lives in `lib/composer-menu-store.ts`.
 */

import { useState, useEffect, useMemo, useCallback, useRef } from "react"
import { cn } from "@/lib/utils"
import {
  ComposerSuggestionItem,
  ComposerSuggestionPanel,
} from "@/components/chat/composer-suggestion-panel"
import {
  slashCommandIcon,
  splitSlashCommandDescription,
} from "@/lib/slash-command-display"
import type { UiProvider } from "@/lib/provider-types"
import { searchProviderSkills } from "@/lib/provider-skill-search"
import {
  betterC0deShareModeFromProjectSettings,
  type BetterC0deShareMode,
} from "@/lib/betterc0de-share-policy"
import {
  listProjectCommands,
  listProjectConfigSettings,
  listProjectSkills,
  type WorkspaceProjectCommand,
  type WorkspaceProjectSkill,
} from "@/services/backend/workspaceApi"
import {
  BUILTIN_COMMANDS,
  filterBuiltinCommandsForBetterC0deShareMode,
  type SlashCommand,
} from "@/lib/slash-command-catalog"
import {
  filterComposerCommands,
  slashCommandEmptyStateText,
  slashCommandSelectionReplacement,
  providerSlashCommands,
  projectCommandSlashCommands,
  projectSkillSlashCommands,
  providerSkillCommands,
  type SlashCommandFilter,
} from "@/lib/slash-command-query"

export {
  type SlashCommand,
  BUILTIN_COMMANDS,
  filterBuiltinCommandsForBetterC0deShareMode,
  isReservedBuiltinSlashCommandName,
} from "@/lib/slash-command-catalog"
export {
  type SlashCommandTrigger,
  type SlashCommandReplacementRange,
  detectSlashCommandTrigger,
  filterSlashCommandsForQuery,
  type SlashCommandFilter,
  filterComposerCommands,
  slashCommandEmptyStateText,
  slashCommandSelectionReplacement,
  replaceSlashCommandTriggerRange,
  projectCommandSlashCommands,
  projectSkillSlashCommands,
  providerSkillCommands,
} from "@/lib/slash-command-query"

interface SlashCommandMenuProps {
  query: string // the text after "/" or "$"
  trigger?: "/" | "$"
  selectedProvider?: UiProvider
  projectPath?: string | null
  onSelect: (command: SlashCommand, replacement: string) => void
  onClose: () => void
  visible: boolean
  /** Write text into the chat input textarea */
  setInputText?: (text: string) => void
}

export function SlashCommandMenu({
  query,
  trigger = "/",
  selectedProvider,
  projectPath,
  onSelect,
  onClose,
  visible,
  setInputText,
}: SlashCommandMenuProps) {
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [categoryFilter, setCategoryFilter] =
    useState<SlashCommandFilter>("all")
  const [projectCommands, setProjectCommands] = useState<
    WorkspaceProjectCommand[]
  >([])
  const [projectSkills, setProjectSkills] = useState<WorkspaceProjectSkill[]>(
    []
  )
  const [projectShareMode, setProjectShareMode] =
    useState<BetterC0deShareMode | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!visible || trigger !== "/" || !projectPath) {
      setProjectCommands([])
      setProjectSkills([])
      setProjectShareMode(null)
      return
    }
    let cancelled = false
    Promise.all([
      listProjectCommands(projectPath),
      listProjectSkills(projectPath),
      listProjectConfigSettings(projectPath),
    ])
      .then(([commands, skills, settings]) => {
        if (!cancelled) {
          setProjectCommands(commands)
          setProjectSkills(skills)
          setProjectShareMode(betterC0deShareModeFromProjectSettings(settings))
        }
      })
      .catch(() => {
        if (!cancelled) {
          setProjectCommands([])
          setProjectSkills([])
          setProjectShareMode(null)
        }
      })
    return () => {
      cancelled = true
    }
  }, [projectPath, trigger, visible])

  const allCommands = useMemo(() => {
    if (trigger === "$") return []
    return [
      ...filterBuiltinCommandsForBetterC0deShareMode(
        BUILTIN_COMMANDS,
        projectShareMode
      ),
      ...projectCommandSlashCommands(projectCommands),
      ...projectSkillSlashCommands(projectSkills, projectCommands),
      ...providerSlashCommands(selectedProvider?.slashCommands ?? []),
      ...providerSkillCommands(selectedProvider?.skills ?? [], "/"),
    ]
  }, [
    projectCommands,
    projectShareMode,
    projectSkills,
    selectedProvider?.slashCommands,
    selectedProvider?.skills,
    trigger,
  ])

  const filtered = useMemo(() => {
    if (trigger === "$") {
      return providerSkillCommands(
        searchProviderSkills(selectedProvider?.skills ?? [], query, 12)
      )
    }
    return filterComposerCommands(allCommands, query, categoryFilter)
  }, [allCommands, categoryFilter, query, selectedProvider?.skills, trigger])

  useEffect(() => {
    setSelectedIndex(0)
  }, [query, categoryFilter, selectedProvider?.id, trigger, visible])

  useEffect(() => {
    if (!visible) setCategoryFilter("all")
  }, [visible])

  const activeIndex = Math.min(selectedIndex, filtered.length - 1)

  const handleSelect = useCallback(
    (cmd: SlashCommand) => {
      const replacement = slashCommandSelectionReplacement(cmd)
      if (setInputText) {
        setInputText(replacement)
      }
      onSelect(cmd, replacement)
    },
    [onSelect, setInputText]
  )

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (!visible) return
      if (
        e.target instanceof Element &&
        e.target.closest("[data-slash-command-filter]")
      )
        return
      if (e.key === "ArrowDown") {
        e.preventDefault()
        if (filtered.length > 0) {
          setSelectedIndex(Math.min(activeIndex + 1, filtered.length - 1))
        }
      } else if (e.key === "ArrowUp") {
        e.preventDefault()
        if (filtered.length > 0) {
          setSelectedIndex(Math.max(activeIndex - 1, 0))
        }
      } else if (
        (e.key === "Enter" || e.key === "Tab") &&
        filtered[activeIndex]
      ) {
        e.preventDefault()
        handleSelect(filtered[activeIndex])
      } else if (e.key === "Escape") {
        onClose()
      }
    },
    [activeIndex, filtered, handleSelect, onClose, visible]
  )

  useEffect(() => {
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [handleKeyDown])

  useEffect(() => {
    menuRef.current
      ?.querySelector(`[data-command-index="${activeIndex}"]`)
      ?.scrollIntoView({ block: "nearest" })
  }, [activeIndex])

  if (!visible) return null

  // Every row is a skill under "$" or the Skills filter; the label only
  // tells skills apart where both kinds share the list.
  const showSkillLabel = trigger === "/" && categoryFilter === "all"

  return (
    <div ref={menuRef} className="z-50 mb-2 min-w-0" data-slash-command-menu>
      <ComposerSuggestionPanel
        title={trigger === "$" ? "Skills" : "Commands"}
        detail={`${filtered.length} ${filtered.length === 1 ? "result" : "results"}`}
        toolbar={
          trigger === "/" && (
            <div
              className="flex items-center gap-0.5"
              role="group"
              aria-label="Show commands or skills"
              data-slash-command-filter
            >
              {(
                [
                  ["all", "All"],
                  ["commands", "Commands"],
                  ["skills", "Skills"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={categoryFilter === value}
                  className={cn(
                    "h-6 rounded-md px-2.5 text-[11px] font-medium transition-colors duration-100 focus-visible:outline-2 focus-visible:outline-foreground/40",
                    categoryFilter === value
                      ? "bg-foreground/[0.08] text-foreground"
                      : "text-muted-foreground hover:bg-foreground/[0.04] hover:text-foreground"
                  )}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => setCategoryFilter(value)}
                >
                  {label}
                </button>
              ))}
            </div>
          )
        }
      >
        {filtered.length === 0 ? (
          <div
            role="status"
            className="px-2.5 py-5 text-xs text-muted-foreground"
          >
            {slashCommandEmptyStateText(trigger, categoryFilter)}
          </div>
        ) : null}
        {filtered.map((cmd, i) => {
          const Icon = slashCommandIcon(cmd)
          const { summary, usage } = splitSlashCommandDescription(
            cmd.description
          )
          const active = i === activeIndex
          return (
            <ComposerSuggestionItem
              key={cmd.id}
              selected={active}
              title={`${cmd.name}: ${cmd.description}`}
              onClick={() => handleSelect(cmd)}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setSelectedIndex(i)}
              data-command-id={cmd.id}
              data-command-index={i}
              aria-label={`${cmd.name}${cmd.category === "skill" ? " skill" : ""}: ${cmd.description}`}
            >
              <Icon
                aria-hidden="true"
                strokeWidth={1.75}
                className="size-4 shrink-0 text-muted-foreground transition-colors duration-100 group-data-[selected]:text-foreground"
              />
              <span className="max-w-[60%] min-w-[min(11rem,40%)] shrink-0 truncate text-[13px] font-medium tracking-[-0.01em] text-foreground">
                {cmd.name}
              </span>
              <span className="min-w-0 flex-1 truncate text-[12.5px] text-muted-foreground">
                {summary}
              </span>
              {usage && active && (
                <span className="shrink-0 font-mono text-[11px] text-muted-foreground/70">
                  {usage}
                </span>
              )}
              {showSkillLabel && cmd.category === "skill" && (
                <span className="shrink-0 text-[11px] text-muted-foreground/70">
                  Skill
                </span>
              )}
            </ComposerSuggestionItem>
          )
        })}
      </ComposerSuggestionPanel>
    </div>
  )
}
