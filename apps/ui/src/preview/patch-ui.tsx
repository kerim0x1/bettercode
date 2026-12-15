import { useId, useState, type CSSProperties, type ReactNode } from "react"
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  Copy,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { copyText } from "@/lib/clipboard"
import { getFileIconUrl, getFolderIconUrl } from "@/lib/file-icons"
import { Button as AffectButton } from "./affect/button"
import { Checkbox } from "./affect/checkbox"

export function Delta({ added, removed }: { added: number; removed: number }) {
  return (
    <span className="patch-delta">
      <span>+{added}</span>
      <span>−{removed}</span>
    </span>
  )
}

/** Pass the full path for directory-specific Material associations.
 * Git also reports untracked directories with a trailing slash. */
export function FileGlyph({
  name,
  folder,
  expanded = false,
  root = false,
  size = 17,
}: {
  name: string
  folder?: boolean
  expanded?: boolean
  root?: boolean
  size?: number
}) {
  const directory = folder || root || expanded
  return (
    <img
      className="patch-glyph"
      src={
        directory
          ? getFolderIconUrl(expanded, name, root)
          : getFileIconUrl(name)
      }
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      draggable={false}
    />
  )
}

export function ReviewMeter({
  added,
  removed,
}: {
  added: number
  removed: number
}) {
  return (
    <span
      className="review-meter"
      aria-hidden="true"
      hidden={!added && !removed}
      style={
        {
          "--patch-ratio": (added / (added + removed || 1)) * 100 + "%",
        } as CSSProperties
      }
    />
  )
}

export function ReviewProgress({
  done,
  total,
  onChange,
}: {
  done: number
  total: number
  onChange: (reviewed: boolean) => void
}) {
  if (!total) return null
  const complete = done === total
  return (
    <div className="review-progress">
      <span role="status">
        {!complete && (
          <span
            className="review-circle"
            aria-hidden
            style={{ "--done": (done / total) * 100 + "%" } as CSSProperties}
          />
        )}
        {complete ? (
          <>
            <CircleCheck /> All files reviewed
          </>
        ) : (
          done + " of " + total + " reviewed"
        )}
      </span>
      <AffectButton
        variant="secondary"
        size="sm"
        icon={!complete ? <Check /> : undefined}
        onClick={() => onChange(!complete)}
      >
        {complete ? "Reset review" : "Mark all reviewed"}
      </AffectButton>
    </div>
  )
}

export function PatchCard({
  path,
  name,
  added,
  removed,
  expanded,
  toggle,
  reviewed,
  markReviewed,
  openFile,
  actions,
  note,
  children,
}: {
  path: string
  name: string
  added: number
  removed: number
  expanded: boolean
  toggle: () => void
  reviewed: boolean
  markReviewed: (value: boolean) => void
  openFile?: () => void
  actions?: ReactNode
  note?: string
  children: ReactNode
}) {
  const id = useId()
  const [copied, confirm] = useState(false)
  return (
    <section className="patch-card" data-patch={path}>
      <div className="patch-actions">
        <button
          type="button"
          className="patch-toggle"
          aria-expanded={expanded}
          aria-controls={id}
          onClick={toggle}
        >
          {expanded ? <ChevronDown /> : <ChevronRight />}
          <FileGlyph name={path} />
          <span className="patch-name" title={path}>
            {name}
          </span>
          <Delta added={added} removed={removed} />
        </button>
        <Checkbox
          checked={reviewed}
          aria-label={"Reviewed " + name}
          title="Mark as reviewed"
          onChange={(e) => markReviewed(e.currentTarget.checked)}
        />
      </div>
      <div hidden={!expanded} id={id}>
        <div className="patch-location">
          {openFile ? (
            <button
              type="button"
              title="Open file preview"
              aria-label="Open file in editor"
              onClick={openFile}
            >
              <span className="truncate" title={path}>
                {path}
              </span>
              <ArrowUpRight />
            </button>
          ) : (
            <span className="mr-auto truncate font-mono" title={path}>
              {path}
            </span>
          )}
          {note && <small>{note}</small>}
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={"Copy path for " + name}
            title={copied ? "Copied" : "Copy path"}
            onClick={async () => {
              if (await copyText(path)) {
                confirm(true)
                setTimeout(() => confirm(false), 1300)
              }
            }}
          >
            {copied ? <Check /> : <Copy />}
          </Button>
          {actions}
        </div>
        {expanded && children}
      </div>
    </section>
  )
}
