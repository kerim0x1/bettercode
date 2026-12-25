import type { KeyboardEvent } from "react"
import {
  ChevronDownIcon,
  FolderPlusIcon,
  FrameIcon,
  GlobeIcon,
  HandIcon,
  ImageIcon,
  MagnetIcon,
  MessageSquareTextIcon,
  MousePointer2Icon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  PlusIcon,
  Redo2Icon,
  SendIcon,
  SquareCheckBigIcon,
  SquareIcon,
  StickyNoteIcon,
  TypeIcon,
  Undo2Icon,
  XIcon,
} from "lucide-react"
import { SelectBrowseToggle } from "@/components/browser-preview/select-browse-toggle"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { CANVAS_COMMAND } from "@/lib/canvas-agent-bridge"
import type { CanvasObjectKind } from "@/lib/canvas-objects"
import { findComposerTextarea, setComposerInput } from "@/lib/composer-input"
import { toast } from "@/lib/toast"
import { hasElectronApi } from "@/services/ipc-facade"
import { useCanvasPreviewStore } from "./canvas-preview-store"
import "./canvas-toolbar.css"

const MOD =
  typeof navigator !== "undefined" && /Mac/i.test(navigator.platform)
    ? "⌘"
    : "Ctrl+"

interface ToolbarProps {
  threadId: string | null
  projectCount: number
  hand: boolean
  setTool: (tool: "select" | "hand") => void
  history: {
    canUndo: boolean
    canRedo: boolean
    undo: () => void
    redo: () => void
  }
  snapping: boolean
  toggleSnapping: () => void
  addProject: () => void
  addNote: () => void
  addObject: (kind: CanvasObjectKind) => void
  sendChanges: () => void
  cancelEdits: (() => void) | null
}

function Action({
  icon: Icon,
  label,
  keys,
  onClick,
  active,
  disabled,
}: {
  icon: typeof HandIcon
  label: string
  keys?: string
  onClick: () => void
  active?: boolean
  disabled?: boolean
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          aria-pressed={active}
          disabled={disabled}
          onClick={onClick}
        >
          <Icon aria-hidden="true" />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={7}>
        {label}
        {keys && <kbd className="ml-1 font-sans opacity-70">{keys}</kbd>}
      </TooltipContent>
    </Tooltip>
  )
}

function PreviewTools({ sendChanges }: Pick<ToolbarProps, "sendChanges">) {
  const selectionMode = useCanvasPreviewStore((state) => state.selectionMode)
  const inspector = useCanvasPreviewStore((state) => state.inspectorOpen)
  const changes = useCanvasPreviewStore((state) =>
    Object.values(state.pendingCss).reduce(
      (total, page) => total + page.changes.length,
      0
    )
  )
  return (
    <div
      className="canvas-preview-tools"
      role="group"
      aria-label="Preview tools"
    >
      <SelectBrowseToggle
        selectionMode={selectionMode}
        available={hasElectronApi()}
        onToggle={() =>
          useCanvasPreviewStore.getState().setSelectionMode(!selectionMode)
        }
      />
      <Action
        icon={inspector ? PanelLeftCloseIcon : PanelLeftOpenIcon}
        active={inspector}
        label="Elements — inspect and edit the focused preview"
        onClick={() =>
          useCanvasPreviewStore.getState().setInspectorOpen(!inspector)
        }
      />
      {changes > 0 && (
        <Button
          variant="secondary"
          size="xs"
          type="button"
          title="Send style changes to chat"
          onClick={sendChanges}
        >
          <SendIcon />
          <span className="canvas-tool-label">Send to AI</span>
          {changes}
        </Button>
      )}
    </div>
  )
}

function askAgent(threadId: string | null) {
  const input = findComposerTextarea(threadId)
  if (!input) {
    toast.info("Open a chat to ask the agent to edit the canvas.")
    return
  }
  const draft = input.value
  setComposerInput(
    input,
    CANVAS_COMMAND.test(draft.trimStart()) ? draft : `/canvas ${draft}`,
    true
  )
}

function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return
  const buttons = [
    ...event.currentTarget.querySelectorAll<HTMLButtonElement>(
      "button:not(:disabled)"
    ),
  ].filter((button) => button.getClientRects().length)
  const index = buttons.indexOf(event.target as HTMLButtonElement)
  if (index < 0) return
  event.preventDefault()
  event.stopPropagation()
  const delta = event.key === "ArrowRight" ? 1 : -1
  buttons[
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? buttons.length - 1
        : (index + delta + buttons.length) % buttons.length
  ]?.focus()
}

export function CanvasToolbar(props: ToolbarProps) {
  const {
    history,
    hand,
    setTool,
    addProject,
    addNote,
    addObject,
    cancelEdits,
  } = props
  const tools = [
    { icon: StickyNoteIcon, label: "Sticky note", keys: "N", onClick: addNote },
    {
      icon: TypeIcon,
      label: "Text",
      keys: "T",
      onClick: () => addObject("text"),
    },
    {
      icon: SquareIcon,
      label: "Shape",
      keys: "R",
      onClick: () => addObject("shape"),
    },
    {
      icon: FrameIcon,
      label: "Frame",
      keys: "F",
      onClick: () => addObject("frame"),
    },
    {
      icon: SquareCheckBigIcon,
      label: "Task card",
      keys: "Shift+T",
      onClick: () => addObject("task"),
    },
    {
      icon: ImageIcon,
      label: "Image",
      keys: "I",
      onClick: () => addObject("image"),
    },
    {
      icon: GlobeIcon,
      label: "Embed a page",
      keys: "E",
      onClick: () => addObject("embed"),
    },
  ]
  return (
    <TooltipProvider delayDuration={350}>
      <div
        data-canvas-controls
        className="canvas-toolbar"
        role="toolbar"
        aria-label="Canvas tools"
        onKeyDown={moveFocus}
      >
        <div className="canvas-mode-tools" role="group" aria-label="Navigation">
          <Action
            icon={MousePointer2Icon}
            label="Select"
            keys="V"
            active={!hand}
            onClick={() => setTool("select")}
          />
          <Action
            icon={HandIcon}
            label="Hand"
            keys="H · Alt · Space"
            active={hand}
            onClick={() => setTool("hand")}
          />
        </div>
        <div role="group" aria-label="Edit">
          <Action
            icon={Undo2Icon}
            label="Undo"
            keys={`${MOD}Z`}
            disabled={!history.canUndo}
            onClick={history.undo}
          />
          <Action
            icon={Redo2Icon}
            label="Redo"
            keys={`${MOD}Shift+Z`}
            disabled={!history.canRedo}
            onClick={history.redo}
          />
          <Action
            icon={MagnetIcon}
            label="Snap while dragging"
            active={props.snapping}
            onClick={props.toggleSnapping}
          />
        </div>
        <div role="group" aria-label="Insert">
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                aria-label="Add to canvas"
              >
                <PlusIcon />
                <span className="canvas-tool-label">Add</span>
                <ChevronDownIcon className="size-3" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              collisionPadding={8}
              sideOffset={6}
              className="min-w-48"
            >
              <DropdownMenuItem onSelect={addProject}>
                <FolderPlusIcon />
                Add project
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              {tools.map(({ icon: Icon, label, keys, onClick }) => (
                <DropdownMenuItem key={label} onSelect={onClick}>
                  <Icon />
                  {label}
                  <DropdownMenuShortcut>{keys}</DropdownMenuShortcut>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <div className="canvas-quick-tools">
            {tools.map((tool) => (
              <Action key={tool.label} {...tool} />
            ))}
          </div>
        </div>
        <span className="canvas-project-count">
          {props.projectCount}{" "}
          {props.projectCount === 1 ? "project" : "projects"}
        </span>
        <PreviewTools sendChanges={props.sendChanges} />
        <Button
          type="button"
          variant="default"
          size="xs"
          className="canvas-ask"
          onClick={cancelEdits ?? (() => askAgent(props.threadId))}
          aria-label={
            cancelEdits ? "Cancel canvas edits" : "Ask agent to edit canvas"
          }
          title={
            cancelEdits
              ? "Cancel canvas edits and keep the chat running"
              : "Use /canvas in chat to create items or edit the selection"
          }
        >
          {cancelEdits ? <XIcon /> : <MessageSquareTextIcon />}
          <span className="canvas-ask-label">
            {cancelEdits ? "Cancel edits" : "Ask agent"}
          </span>
        </Button>
      </div>
    </TooltipProvider>
  )
}
