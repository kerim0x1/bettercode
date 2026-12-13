import {
  lazy,
  Suspense,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import {
  Check,
  ChevronRight,
  FolderOpen,
  Lightbulb,
  Paperclip,
  PenLine,
  Plus,
  Target,
} from "lucide-react"
import {
  ORCHESTRATOR_PROVIDER_LABELS,
  type OrchestratorProvider,
} from "@betterc0de/schema"
import {
  PromptInputButton,
  usePromptInputAttachments,
  usePromptInputController,
} from "@/components/ai-elements/prompt-input"
import { ProviderIcon } from "@/components/provider-icon"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useChatStore } from "@/lib/chat-store"
import { togglePlanForThread } from "@/lib/plan-mode-toggle"
import { subagentModelChoices } from "@/lib/orchestration-models"
import type { ComposerFooterProps } from "./chat-composer-types"
import { ComposerProjectPicker } from "./composer-context-chips"
import { resolveStartSurface } from "./empty-state-hero"
import "./composer-add-menu.css"

const ComposerSketch = lazy(() => import("./composer-sketch"))

type AddProps = Pick<
  ComposerFooterProps,
  | "chatMode"
  | "setChatMode"
  | "providers"
  | "currentProvider"
  | "threadId"
  | "isStreaming"
> & {
  newChat?: boolean
  activatePane?: () => void
  onDelegate?: (kind: OrchestratorProvider) => void
}

// Anchor to this editor's form, including when a long draft wraps or the
// user resizes a split pane. A centered new chat may have more space below.
function useAddPosition() {
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState<{
    side: "top" | "bottom"
    sideOffset: number
    alignOffset: number
    width: number
    height: number
  } | null>(null)
  const measure = useCallback(() => {
    const button = trigger.current
    if (!button) return
    const box = (button.form ?? button).getBoundingClientRect()
    const anchor = button.getBoundingClientRect()
    const above = box.top - 16
    const below = window.innerHeight - box.bottom - 16
    const top = above >= 156 || above >= below
    const width = Math.min(box.width, window.innerWidth - 16)
    const left = Math.max(8, Math.min(box.left, window.innerWidth - 8 - width))
    setPosition({
      side: top ? "top" : "bottom",
      sideOffset: 6 + (top ? anchor.top - box.top : box.bottom - anchor.bottom),
      alignOffset: left - anchor.left,
      width,
      height: Math.max(64, top ? above : below),
    })
  }, [])
  useLayoutEffect(() => {
    const form = trigger.current?.form
    if (!open || !form) return
    const observer = new ResizeObserver(measure)
    observer.observe(form)
    const scroll = (e: Event) => {
      if (e.target instanceof Node && e.target.contains(form)) measure()
    }
    window.addEventListener("resize", measure)
    window.addEventListener("scroll", scroll, true)
    return () => {
      observer.disconnect()
      window.removeEventListener("resize", measure)
      window.removeEventListener("scroll", scroll, true)
    }
  }, [measure, open])
  // Keep the last dimensions during the menu's close animation.
  return {
    trigger,
    position,
    open,
    onOpenChange: (next: boolean) => {
      if (next) measure()
      setOpen(next)
    },
  }
}

function AttachDelegate({
  currentProvider,
  threadId,
  providers,
  isStreaming,
  onDelegate,
}: Pick<
  AddProps,
  "currentProvider" | "threadId" | "providers" | "isStreaming" | "onDelegate"
>) {
  const worker = useChatStore(
    (s) => threadId && s.settingsByThread[threadId]?.orchestrationWorker
  )
  const main = currentProvider?.providerKind
  if (
    worker ||
    !onDelegate ||
    !(main === "claude" || main === "codex" || main === "grok_cli")
  )
    return null
  const choices = subagentModelChoices(providers, main)
  const choice =
    choices.find((item) => item.value.providerKind === "claude") ?? choices[0]
  if (!choice) return null
  const kind = choice.value.providerKind
  return (
    <DropdownMenuItem disabled={isStreaming} onSelect={() => onDelegate(kind)}>
      <ProviderIcon provider={choice.provider} className="size-4" />
      <span>Attach {ORCHESTRATOR_PROVIDER_LABELS[kind]}</span>
      <small>
        {isStreaming ? "Available after this turn" : "Choose a sub-agent model"}
      </small>
      <ChevronRight className="ml-auto" />
    </DropdownMenuItem>
  )
}

export function ComposerAddMenu({
  newChat,
  activatePane,
  onDelegate,
  ...props
}: AddProps) {
  const { textInput } = usePromptInputController()
  const attachments = usePromptInputAttachments()
  const count = attachments.files.length
  const { trigger, position, open, onOpenChange } = useAddPosition()
  const next = useRef<(() => void) | null>(null)
  const [sketch, setSketch] = useState(false)
  const plan = props.chatMode === "plan"
  function focusEditor() {
    trigger.current?.form
      ?.querySelector("textarea")
      ?.focus({ preventScroll: true })
  }
  function insert(value: string) {
    textInput.setInput(value)
    next.current = focusEditor
  }

  return (
    <ComposerProjectPicker
      threadId={props.threadId}
      activatePane={activatePane}
      startNew={newChat}
    >
      {(openProjects) => (
        <div className="order-1">
          <DropdownMenu
            modal={false}
            open={open}
            onOpenChange={(open) => {
              if (open) activatePane?.()
              onOpenChange(open)
            }}
          >
            <DropdownMenuTrigger asChild>
              <PromptInputButton
                ref={trigger}
                tooltip="Add"
                aria-label="Add"
                data-composer-add=""
                size="icon-sm"
                className="relative rounded-lg text-muted-foreground"
              >
                <Plus className="size-[18px]" />
                {count > 0 && (
                  <span className="composer-add-count">{count}</span>
                )}
              </PromptInputButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              aria-label="Add to chat"
              className="composer-add-menu"
              align="start"
              side={position?.side ?? "top"}
              sideOffset={position?.sideOffset}
              alignOffset={position?.alignOffset}
              avoidCollisions={false}
              style={{
                width: position?.width,
                maxHeight: position
                  ? "min(17.75rem, " + position.height + "px)"
                  : undefined,
              }}
              onCloseAutoFocus={(event) => {
                const action = next.current
                if (!action) return
                next.current = null
                event.preventDefault()
                action()
              }}
            >
              <DropdownMenuLabel>Add</DropdownMenuLabel>
              <DropdownMenuGroup>
                <DropdownMenuItem onSelect={() => attachments.openFileDialog()}>
                  <Paperclip /> Files and folders
                  {count > 0 && <small>{count} attached</small>}
                </DropdownMenuItem>
                <AttachDelegate
                  {...props}
                  onDelegate={
                    onDelegate &&
                    ((kind) => {
                      next.current = () => onDelegate(kind)
                    })
                  }
                />
                <DropdownMenuItem
                  onSelect={() => {
                    next.current = openProjects
                  }}
                >
                  <FolderOpen />{" "}
                  {newChat ? "Work in a folder" : "Switch project"}
                  <small>
                    {newChat
                      ? "Choose a project folder"
                      : "Open another workspace"}
                  </small>
                  <ChevronRight className="ml-auto" />
                </DropdownMenuItem>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>Actions</DropdownMenuLabel>
              <DropdownMenuGroup>
                <DropdownMenuItem
                  onSelect={() => {
                    const draft = textInput.value.trimStart()
                    insert(
                      /^\/goal(?:\s|$)/i.test(draft) ? draft : "/goal " + draft
                    )
                  }}
                >
                  <Target /> Goal{" "}
                  <small>Set a goal to keep working toward</small>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => {
                    props.setChatMode(
                      togglePlanForThread(props.threadId, props.chatMode)
                    )
                    next.current = focusEditor
                  }}
                >
                  <Lightbulb /> Plan mode
                  <small>
                    {plan ? "Exit plan mode" : "Plan before making changes"}
                  </small>
                  {plan && <Check className="ml-auto" aria-label="Enabled" />}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => {
                    next.current = () => setSketch(true)
                  }}
                >
                  <PenLine /> Draw <small>Attach a sketch</small>
                </DropdownMenuItem>
              </DropdownMenuGroup>
              {newChat && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel>Suggested prompts</DropdownMenuLabel>
                  <DropdownMenuGroup>
                    {resolveStartSurface("agent", null).suggestions.map(
                      ({ label, shortLabel, prompt, icon: Icon }) => (
                        <DropdownMenuItem
                          key={label}
                          onSelect={() => insert(prompt)}
                        >
                          <Icon /> {shortLabel ?? label}
                        </DropdownMenuItem>
                      )
                    )}
                  </DropdownMenuGroup>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          {sketch && (
            <Suspense fallback={<span role="status">Opening sketch…</span>}>
              <ComposerSketch
                onClose={() => {
                  setSketch(false)
                  requestAnimationFrame(() =>
                    trigger.current?.focus({ preventScroll: true })
                  )
                }}
                onAttach={(file) => attachments.add([file])}
              />
            </Suspense>
          )}
        </div>
      )}
    </ComposerProjectPicker>
  )
}
