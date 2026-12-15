import { useMemo, useState, type ReactNode } from "react"
import { Columns2, Rows2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DiffHunkLines, useDiffSyntax } from "@/components/diff-code"
import "@/components/diff-panel.css"
import "@/preview/live-changes.css"
import { Delta, FileGlyph } from "@/preview/patch-ui"
import {
  previewEdit,
  previewEdits,
  previewUnified,
  type PreviewPatch,
} from "@/lib/patch-preview"
import type { EditPart } from "@/lib/structured-tool-diff"

function PatchRows({
  file,
  showTitle,
  allowSplit,
}: {
  file: PreviewPatch
  showTitle: boolean
  allowSplit: boolean
}) {
  const syntax = useDiffSyntax(file)
  const [split, setSplit] = useState(false)
  const label = split ? "Unified diff" : "Side-by-side diff"
  return (
    <div className="live-review inline-patch" data-snippet={file.snippet}>
      {showTitle && (
        <div className="inline-patch-title">
          {file.name && <FileGlyph name={file.name} />}
          <span className="truncate" title={file.name}>
            {file.name.split(/[\\/]/).at(-1) || "Changes"}
          </span>
          {(file.isNew || file.isDeleted) && (
            <small className="text-muted-foreground">
              {file.isNew ? "Added" : "Deleted"}
            </small>
          )}
          {file.lines.length > 0 && (
            <Delta added={file.additions} removed={file.deletions} />
          )}
          {allowSplit && file.lines.length > 0 && (
            <Button
              variant="ghost"
              size="icon-xs"
              type="button"
              aria-label={label}
              title={label}
              onClick={() => setSplit((v) => !v)}
            >
              {split ? <Rows2 /> : <Columns2 />}
            </Button>
          )}
        </div>
      )}
      {file.hunks.map((hunk, index) => (
        <div key={index}>
          {hunk.header && (
            <div className="inline-patch-location">{hunk.header}</div>
          )}
          {hunk.lines.length > 0 && (
            <DiffHunkLines
              hunk={hunk}
              mode={split ? "split" : "unified"}
              wrap
              syntax={syntax}
            />
          )}
        </div>
      ))}
      {file.eof && <div className="inline-patch-location">{file.eof}</div>}
    </div>
  )
}

export function InlineEdit({
  filePath,
  oldText,
  newText,
  showTitle = true,
  allowSplit = false,
  children,
}: {
  filePath: string
  oldText: string
  newText: string
  showTitle?: boolean
  allowSplit?: boolean
  children: ReactNode
}) {
  const file = useMemo(
    () => previewEdit(filePath, oldText, newText),
    [filePath, oldText, newText]
  )
  return file ? (
    <PatchRows file={file} showTitle={showTitle} allowSplit={allowSplit} />
  ) : (
    children
  )
}

export function InlineUnified({
  filePath,
  text,
  full,
  children,
  parts,
}: {
  filePath: string
  text: string
  full: boolean
  children: ReactNode
  parts?: EditPart[]
}) {
  const files = useMemo(
    () =>
      parts ? previewEdits(filePath, parts) : previewUnified(filePath, text),
    [filePath, text, parts]
  )
  const [raw, setRaw] = useState(false)
  if (!files) return children
  const count = new Set(files.map((item) => item.name)).size
  return (
    <>
      <div className="inline-patch-mode">
        <span>
          {count} {count === 1 ? "file" : "files"}
          {count !== files.length && " · " + files.length + " edits"}
        </span>
        <Button
          size="xs"
          type="button"
          variant="ghost"
          onClick={() => setRaw(!raw)}
        >
          {raw ? "Show changes" : parts ? "Original text" : "Raw patch"}
        </Button>
      </div>
      {raw
        ? children
        : files.map((file, i) => (
            <PatchRows
              key={file.name + i}
              file={file}
              showTitle
              allowSplit={full}
            />
          ))}
    </>
  )
}
