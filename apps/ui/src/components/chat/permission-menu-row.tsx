import { useId, useState } from "react"
import {
  CheckIcon,
  CircleCheckIcon,
  EyeIcon,
  HandIcon,
  PencilIcon,
  ShieldAlertIcon,
} from "lucide-react"
import { PromptInputButton } from "@/components/ai-elements/prompt-input"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"
import {
  PERMISSION_LEVELS,
  type PermissionLevelOption,
} from "@/components/chat/composer-mode-tables"
import "./approval-picker.css"

type Permission = PermissionLevelOption["id"]

// Display names only. In particular, "default" delegates decisions to the
// provider. It does not promise that any specific command will be approved.
const APPROVAL_OPTIONS = PERMISSION_LEVELS.map((option) => {
  switch (option.id) {
    case "ask-on-edit":
      return {
        ...option,
        label: "Request approval",
        desc: "Ask before editing files or running commands",
      }
    case "default":
      return {
        ...option,
        label: "Approve for me",
        desc: "Let the provider decide which actions need approval",
      }
    case "bypass":
      return {
        ...option,
        label: "Full access",
        desc: "Allow file changes and commands without asking",
      }
    default:
      return option
  }
})

export function permissionIcon(id: Permission) {
  switch (id) {
    case "ask-on-edit":
      return HandIcon
    case "allow-edits":
      return PencilIcon
    case "read-only":
      return EyeIcon
    case "bypass":
      return ShieldAlertIcon
    case "default":
      return CircleCheckIcon
  }
}

export function PermissionMenuRow({
  option,
  active,
}: {
  option: PermissionLevelOption
  active: boolean
}) {
  const Icon = permissionIcon(option.id)
  const danger = option.danger

  return (
    <>
      <Icon
        aria-hidden="true"
        className={cn("size-4 shrink-0", danger && "text-destructive")}
        strokeWidth={1.75}
      />

      <span className="min-w-0 flex-1">
        <span
          data-approval-name=""
          className={cn(danger && "text-destructive")}
        >
          {option.label}
        </span>
        <span data-approval-description="">{option.desc}</span>
      </span>

      <CheckIcon
        aria-hidden="true"
        className={cn("size-4 shrink-0", active ? "opacity-100" : "opacity-0")}
        strokeWidth={2}
      />
    </>
  )
}

function additional(id: Permission) {
  return id === "allow-edits" || id === "read-only"
}

/** Both footers keep their existing provider checks and bypass confirmation. */
export function PermissionPicker({
  value,
  onChoose,
  compact,
  minimal,
}: {
  value: Permission
  onChoose: (id: Permission) => void
  compact?: boolean
  minimal?: boolean
}) {
  const [expanded, setExpanded] = useState(false)
  const titleId = useId()
  const helpId = useId()
  const current =
    APPROVAL_OPTIONS.find((option) => option.id === value) ??
    APPROVAL_OPTIONS[0]
  const Icon = permissionIcon(current.id)
  return (
    <DropdownMenu
      onOpenChange={(open) => {
        if (open) setExpanded(false)
      }}
    >
      <DropdownMenuTrigger asChild>
        <PromptInputButton
          data-approval-trigger={current.id}
          tooltip={`Permissions · ${current.label}`}
          aria-label={current.label}
          size={minimal ? "xs" : "sm"}
          className={cn(
            "gap-1.5 rounded-md text-muted-foreground",
            minimal && "px-1.5 text-[12.5px]"
          )}
        >
          <Icon aria-hidden="true" className="size-4" strokeWidth={1.75} />
          {!compact && (
            <span className="text-[12.5px] @max-[496px]:hidden">
              {current.label}
            </span>
          )}
        </PromptInputButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        data-approval-picker=""
        aria-labelledby={titleId}
        side="top"
        align="start"
        sideOffset={6}
        collisionPadding={8}
      >
        <div data-approval-heading="">
          <span id={titleId}>How should actions be approved?</span>
          <DropdownMenuItem
            aria-expanded={expanded}
            aria-controls={expanded ? helpId : undefined}
            onSelect={(event) => {
              event.preventDefault()
              setExpanded(!expanded)
            }}
          >
            {expanded ? "Show less" : "Learn more"}
          </DropdownMenuItem>
        </div>
        {expanded && (
          <p id={helpId} data-approval-help="">
            Your provider and workspace rules still apply. Auto-edit and
            Read-only give you more control over file changes. Full access uses
            Bypass Permission. Only enable it in a trusted workspace.
          </p>
        )}
        <div role="presentation">
          {APPROVAL_OPTIONS.map((option) => {
            if (additional(option.id) && !expanded && !additional(current.id))
              return null
            const active = current.id === option.id
            return (
              <DropdownMenuItem
                key={option.id}
                role="menuitemradio"
                aria-checked={active}
                data-approval-option={option.id}
                textValue={option.label}
                onSelect={() => onChoose(option.id)}
              >
                <PermissionMenuRow option={option} active={active} />
              </DropdownMenuItem>
            )
          })}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
