import {
  ArrowUpRightIcon,
  BlocksIcon,
  BugIcon,
  FolderIcon,
  LayoutTemplateIcon,
  ListChecksIcon,
  PanelsTopLeftIcon,
  SparklesIcon,
  TelescopeIcon,
  WandSparklesIcon,
  type LucideIcon,
} from "lucide-react"
import { useChatStore } from "@/lib/chat-store"
import { cn } from "@/lib/utils"
import { assetUrl } from "@/lib/asset-url"
import { affectUI } from "@/lib/ui-preview"
import { FileGlyph } from "@/preview/patch-ui"

export type StartSurfaceVariant = "agent" | "editor" | "design"

export interface StartSuggestion {
  label: string
  shortLabel?: string
  description: string
  icon: LucideIcon
  prompt: string
}

export interface StartSurface {
  headline: string
  /** Project label shown separately so long names never crowd the headline. */
  projectSuffix: string | null
  lede: string
  suggestions: readonly StartSuggestion[]
}

const AGENT_SUGGESTIONS: readonly StartSuggestion[] = [
  {
    label: "Explore and understand code",
    shortLabel: "Explore the codebase",
    description: "Map the architecture, modules, and important data flows.",
    icon: TelescopeIcon,
    prompt:
      "Explore the codebase and explain the architecture, the key modules, and how they fit together.",
  },
  {
    label: "Create a feature or tool",
    shortLabel: "Build a feature",
    description: "Turn an idea into a scoped, working implementation.",
    icon: WandSparklesIcon,
    prompt: "Build a new feature: ",
  },
  {
    label: "Review the code",
    shortLabel: "Review changes",
    description: "Find concrete issues and recommend focused improvements.",
    icon: ListChecksIcon,
    prompt: "Review my uncommitted changes and suggest improvements.",
  },
  {
    label: "Find and fix a bug",
    shortLabel: "Fix a bug",
    description: "Trace the cause, apply a fix, and verify the behavior.",
    icon: BugIcon,
    prompt: "Find and fix this bug: ",
  },
]

const DESIGN_SUGGESTIONS: readonly StartSuggestion[] = [
  {
    label: "Build a landing page",
    description: "Hero, sections, and a call to action from your brief.",
    icon: LayoutTemplateIcon,
    prompt:
      "Design and build a landing page for this project: a hero, the key sections, and one clear call to action. Use the brief as the source of truth and keep it responsive.",
  },
  {
    label: "Design a screen or flow",
    description: "A dashboard, a settings page, or a multi-step flow.",
    icon: PanelsTopLeftIcon,
    prompt: "Design a new screen: ",
  },
  {
    label: "Polish what's in the preview",
    shortLabel: "Polish the preview",
    description: "Spacing, hierarchy, states, and responsive behavior.",
    icon: SparklesIcon,
    prompt:
      "Polish the page currently in the preview: tighten spacing and hierarchy, add hover and focus states, and make sure it works at phone width.",
  },
  {
    label: "Build a component",
    description: "A reusable piece that matches the existing style.",
    icon: BlocksIcon,
    prompt: "Build a reusable component that matches the existing style: ",
  },
]

/**
 * What the empty thread offers, per app mode. Pure so the copy and the
 * prompts can be asserted without rendering; the component only lays it out.
 */
export function resolveStartSurface(
  variant: StartSurfaceVariant,
  projectName: string | null | undefined
): StartSurface {
  const projectSuffix = projectName?.trim() ? projectName.trim() : null
  if (variant === "design") {
    return {
      headline: "What should we design",
      projectSuffix,
      lede: "Pick a starting point. The brief and the live preview travel with every prompt.",
      suggestions: DESIGN_SUGGESTIONS,
    }
  }
  return {
    headline: "What should we build",
    projectSuffix,
    lede: "Choose a starting point, or describe your task below.",
    suggestions: AGENT_SUGGESTIONS,
  }
}

function insertPrompt(text: string, threadId: string | null) {
  window.dispatchEvent(
    new CustomEvent("betterc0de:insert-prompt", { detail: { text, threadId } })
  )
}

/**
 * Empty-thread start surface. Cards drop a prompt into the composer through
 * the `betterc0de:insert-prompt` event (handled by `ComposerInsertPromptSync`
 * in chat-composer.tsx).
 *
 * The layout responds to the *column* it sits in, not the window: the same
 * component renders in the wide agent transcript and in the 350–390px design
 * side panel, and a viewport breakpoint would put two columns into the narrow
 * one. `@container` decides — one column and a smaller headline under 520px, which keeps the default 480px design column single-column with roomy cards.
 * The editor variant is a compact chip row because that side panel has no
 * room for a start surface at all.
 */
export function EmptyStateHero({
  variant,
  threadId,
}: {
  variant: StartSurfaceVariant
  threadId: string | null
}) {
  const projectName = useChatStore(
    (s) => s.threads.find((t) => t.id === threadId)?.projectName
  )
  const surface = resolveStartSurface(variant, projectName)

  if (affectUI && variant !== "editor") {
    return (
      <section data-welcome={variant}>
        <div data-art="layers" aria-hidden="true">
          <span />
          <span />
          <span>
            <img src={assetUrl("favicon.svg")} alt="" draggable={false} />
          </span>
        </div>
        <h1>
          {variant === "design"
            ? "What should we design?"
            : "Where should we start?"}
        </h1>
        {surface.projectSuffix && (
          <p>
            <FileGlyph name={surface.projectSuffix} root expanded size={16} />
            <span className="truncate">{surface.projectSuffix}</span>
          </p>
        )}
        <div data-starters="" aria-label="Suggested prompts" role="group">
          {surface.suggestions.map(
            ({ label, shortLabel, description, prompt, icon: Icon }) => (
              <button
                key={label}
                type="button"
                title={description}
                onClick={() => insertPrompt(prompt, threadId)}
              >
                <Icon aria-hidden="true" size={16} strokeWidth={1.65} />
                <span>{shortLabel ?? label}</span>
                <ArrowUpRightIcon
                  aria-hidden="true"
                  size={14}
                  strokeWidth={1.6}
                />
              </button>
            )
          )}
        </div>
      </section>
    )
  }

  if (variant === "editor") {
    return (
      <div className="m-auto flex w-full max-w-sm flex-col items-center justify-center px-4 py-3 text-center">
        <h2 className="text-sm font-semibold tracking-tight">
          Work with your code
        </h2>
        <p className="mt-1 max-w-64 text-[11px] leading-[18px] text-muted-foreground">
          Ask a question, describe a change, or add a selection from the editor.
        </p>
        <div className="mt-3 flex flex-wrap justify-center gap-2">
          {surface.suggestions.slice(2).map(({ label, prompt }) => (
            <button
              key={label}
              type="button"
              onClick={() => insertPrompt(prompt, threadId)}
              className="rounded-lg border border-border/50 px-2.5 py-1.5 text-[11px] text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:outline-none"
            >
              {label}
            </button>
          ))}
        </div>
      </div>
    )
  }

  return (
    <section
      data-start-surface={variant}
      className="@container flex w-full flex-1 flex-col justify-center py-8"
    >
      <div className="w-full min-w-0">
        <header className="mb-6 @min-[520px]:mb-8">
          {surface.projectSuffix && (
            <p
              title={surface.projectSuffix}
              className="!mt-0 !mb-3 flex max-w-full min-w-0 items-center gap-1.5 text-[12px] text-muted-foreground"
            >
              <FolderIcon
                aria-hidden="true"
                className="size-3.5 shrink-0"
                strokeWidth={1.6}
              />
              <span className="truncate">{surface.projectSuffix}</span>
            </p>
          )}
          <h2 className="!m-0 !text-[28px] !leading-[1.08] !font-semibold !tracking-[-0.045em] text-balance text-foreground @min-[520px]:!text-[44px]">
            {surface.headline}?
          </h2>
          <p className="!mt-2.5 !mb-0 max-w-[560px] text-[13px] leading-5 text-pretty text-muted-foreground @min-[520px]:text-sm">
            {surface.lede}
          </p>
        </header>

        {/* One flat tile per starting point: icon, label, one line of
            context. Two columns in a side panel, four in the wide chat. */}
        <div className="grid w-full grid-cols-1 gap-2 @min-[520px]:grid-cols-2 @min-[860px]:grid-cols-4">
          {surface.suggestions.map(
            ({ label, description, icon: Icon, prompt }) => (
              <button
                key={label}
                type="button"
                onClick={() => insertPrompt(prompt, threadId)}
                className={cn(
                  "group flex min-w-0 items-start gap-3 rounded-xl border border-border/60 bg-card/40 p-3 text-left",
                  "@min-[520px]:flex-col @min-[520px]:gap-2.5 @min-[520px]:p-3.5",
                  "transition-[background-color,border-color,transform] duration-150 ease-out hover:border-border hover:bg-muted/50",
                  "active:scale-[0.98] motion-reduce:transform-none motion-reduce:transition-none",
                  "focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:outline-none"
                )}
              >
                <Icon
                  aria-hidden="true"
                  className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-colors duration-150 group-hover:text-primary motion-reduce:transition-none @min-[520px]:mt-0"
                  strokeWidth={1.75}
                />
                <span className="block min-w-0 flex-1">
                  <span className="block text-[13px] leading-5 font-medium text-foreground">
                    {label}
                  </span>
                  <span className="mt-0.5 block text-[12px] leading-[1.45] text-pretty text-muted-foreground">
                    {description}
                  </span>
                </span>
              </button>
            )
          )}
        </div>
      </div>
    </section>
  )
}
