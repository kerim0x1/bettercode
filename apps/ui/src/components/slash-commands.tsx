/**
 * The slash command menu. The catalog and the pure query helpers live in
 * `lib/`; they are re-exported here so callers keep one import. The menu's
 * open/query state lives in `lib/composer-menu-store.ts`.
 */

import {
  useState,
  useEffect,
  useMemo,
  useCallback,
  useRef,
  useLayoutEffect,
} from "react"
import {
  composerMenuPosition,
  observeComposerPosition,
} from "./chat/composer-menu-position"
import "./chat/composer-command-menu.css"
import {
  ComposerSuggestionItem,
  ComposerSuggestionPanel,
} from "@/components/chat/composer-suggestion-panel"
import {
  slashCommandIcon,
  splitSlashCommandDescription,
} from "@/lib/slash-command-display"
import { FrameIcon, SquareSlashIcon } from "lucide-react"
import { useCanvasAgentBridge } from "@/lib/canvas-agent-bridge"
import { ProviderIcon } from "@/components/provider-icon"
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

/** Keep the same glyph family for next/previous. Native commands without
 * a specific action glyph can use the installed provider's own artwork. */
function CommandGlyph({
  command,
  provider,
}: {
  command: SlashCommand
  provider?: UiProvider
}) {
  const [unavailable, setUnavailable] = useState<string>()
  const Icon = command.id === "canvas" ? FrameIcon : slashCommandIcon(command)
  const direction =
    command.category === "builtin"
      ? /^(?:favorite|model)-(previous|next)$/.exec(command.id)?.[1]
      : undefined
  const brand =
    command.category === "provider" &&
    Icon === SquareSlashIcon &&
    provider?.logo &&
    provider.logo !== unavailable
  return (
    <span
      aria-hidden="true"
      className="command-glyph"
      data-direction={direction}
    >
      {brand ? (
        <ProviderIcon
          provider={provider}
          onError={() => setUnavailable(provider.logo)}
        />
      ) : (
        <Icon size={16} strokeWidth={1.4} absoluteStrokeWidth />
      )}
    </span>
  )
}

const canvasCommand: SlashCommand = {
  id: "canvas",
  name: "/canvas",
  description: "Draw on the canvas or edit selected items · /canvas <request>",
  category: "builtin",
  action: "insert",
}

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
  const hasCanvas = useCanvasAgentBridge((state) => state !== null)

  useLayoutEffect(() => {
    const menu = menuRef.current
    const form = menu
      ?.closest("[data-composer-thread]")
      ?.querySelector<HTMLTextAreaElement>('textarea[name="message"]')?.form
    if (!visible || !menu || !form) return
    const measure = () => {
      const box = form.getBoundingClientRect()
      const { top, left, height, width } = composerMenuPosition(box)
      menu.style.width = `${width}px`
      menu.style.left = `${left}px`
      menu.style.top = top ? "auto" : `${box.bottom + 6}px`
      menu.style.bottom = top ? `${window.innerHeight - box.top + 6}px` : "auto"
      menu.style.setProperty("--command-space", `${height}px`)
    }
    measure()
    menu.showPopover?.()
    const unobserve = observeComposerPosition(form, measure)
    return () => {
      unobserve()
      menu.hidePopover?.()
    }
  }, [visible])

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
    const commands = [
      ...filterBuiltinCommandsForBetterC0deShareMode(
        BUILTIN_COMMANDS,
        projectShareMode
      ),
      ...projectCommandSlashCommands(projectCommands),
      ...projectSkillSlashCommands(projectSkills, projectCommands),
      ...providerSlashCommands(selectedProvider?.slashCommands ?? []),
      ...providerSkillCommands(selectedProvider?.skills ?? [], "/"),
    ]
    return hasCanvas
      ? [
          canvasCommand,
          ...commands.filter(
            (command) =>
              (command.insertText ?? command.name).toLowerCase() !==
              canvasCommand.name
          ),
        ]
      : commands
  }, [
    hasCanvas,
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

  useEffect(() => {
    const menu = menuRef.current
    const scope = menu?.closest<HTMLElement>("[data-composer-thread]")
    const input = scope?.querySelector<HTMLTextAreaElement>(
      'textarea[name="message"]'
    )
    if (!visible || !scope || !input || !menu) return

    // Resolve the selection before the prompt handles Enter as a form
    // submission. The listener only belongs to the originating split pane.
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        e.isComposing ||
        e.defaultPrevented ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        e.shiftKey
      )
        return
      if (
        !(e.target instanceof Element) ||
        (e.target !== input && !menu.contains(e.target))
      )
        return
      if (e.key === "Escape") {
        onClose()
        input.focus({ preventScroll: true })
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        menu.dataset.navigation = "keyboard"
        const direction = e.key === "ArrowDown" ? 1 : -1
        setSelectedIndex(
          Math.max(0, Math.min(activeIndex + direction, filtered.length - 1))
        )
        input.focus({ preventScroll: true })
      } else if (
        e.target === input &&
        (e.key === "Enter" || e.key === "Tab") &&
        filtered[activeIndex]
      ) {
        handleSelect(filtered[activeIndex])
      } else {
        return
      }
      e.preventDefault()
      e.stopPropagation()
    }
    const dismissOutside = (event: Event) => {
      const target = event.target
      if (target instanceof Node && target !== input && !menu.contains(target))
        onClose()
    }
    scope.addEventListener("keydown", handleKeyDown, true)
    document.addEventListener("pointerdown", dismissOutside, true)
    document.addEventListener("focusin", dismissOutside, true)
    return () => {
      scope.removeEventListener("keydown", handleKeyDown, true)
      document.removeEventListener("pointerdown", dismissOutside, true)
      document.removeEventListener("focusin", dismissOutside, true)
    }
  }, [activeIndex, filtered, handleSelect, onClose, visible])

  useLayoutEffect(() => {
    const row = menuRef.current?.querySelector<HTMLElement>(
      `[data-command-index="${activeIndex}"]`
    )
    const list = row?.parentElement
    if (!row || !list) return
    const item = row.getBoundingClientRect()
    const box = list.getBoundingClientRect()
    if (item.top < box.top) list.scrollTop -= box.top - item.top
    else if (item.bottom > box.bottom)
      list.scrollTop += item.bottom - box.bottom
  }, [activeIndex, visible, query, categoryFilter])

  if (!visible) return null

  // Every row is a skill under "$" or the Skills filter; the label only
  // tells skills apart where both kinds share the list.
  const showSkillLabel = trigger === "/" && categoryFilter === "all"
  const activeCommand = filtered[activeIndex]

  return (
    <div ref={menuRef} popover="manual" data-slash-command-menu>
      {/* Arrow navigation leaves focus and the insertion point in the editor. */}
      {activeCommand && (
        <span className="sr-only" role="status" aria-atomic="true">
          {activeCommand.name}, {activeIndex + 1} of {filtered.length}.{" "}
          {activeCommand.description}
        </span>
      )}
      <ComposerSuggestionPanel
        className="preview-menu command-suggestions"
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
                  className="rounded-lg transition-colors duration-100 focus-visible:outline-2"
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
              onPointerMove={(event) => {
                if (event.pointerType === "touch") return
                if (menuRef.current)
                  menuRef.current.dataset.navigation = "pointer"
                if (!active) setSelectedIndex(i)
              }}
              aria-current={active ? "true" : undefined}
              data-command-id={cmd.id}
              data-command-index={i}
              aria-label={`${cmd.name}${cmd.category === "skill" ? " skill" : ""}: ${cmd.description}`}
            >
              <CommandGlyph command={cmd} provider={selectedProvider} />
              <span className="command-title max-w-[55%] shrink-0 truncate">
                {cmd.name}
              </span>
              <small className="command-summary min-w-0 flex-1 truncate">
                {summary}
              </small>
              {usage && active && (
                <code className="shrink-0 truncate">{usage}</code>
              )}
              {showSkillLabel && cmd.category === "skill" && (
                <small className="command-kind shrink-0">Skill</small>
              )}
            </ComposerSuggestionItem>
          )
        })}
      </ComposerSuggestionPanel>
    </div>
  )
}
