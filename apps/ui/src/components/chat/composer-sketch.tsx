import { useRef, useState, type PointerEvent } from "react"
import { Eraser, Paperclip, Undo2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

const width = 1280
const height = 800
const pen = 5

function point(event: PointerEvent<SVGSVGElement>) {
  const box = event.currentTarget.getBoundingClientRect()
  const x = Math.round(((event.clientX - box.left) * width) / box.width)
  const y = Math.round(((event.clientY - box.top) * height) / box.height)
  return x + " " + y
}

async function sketchFile(strokes: string[]) {
  const canvas = document.createElement("canvas")
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext("2d")
  if (!context) return null
  // Only the exported artwork uses fixed ink and paper. This keeps it
  // readable independently of the sender's and recipient's themes.
  context.fillStyle = "white"
  context.fillRect(0, 0, width, height)
  context.lineWidth = pen
  context.lineCap = context.lineJoin = "round"
  context.stroke(new Path2D(strokes.join(" ")))
  const png = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/png")
  )
  return (
    png && new File([png], `sketch-${Date.now()}.png`, { type: "image/png" })
  )
}

export default function ComposerSketch({
  onClose,
  onAttach,
}: {
  onClose: () => void
  onAttach: (file: File) => void
}) {
  const title = useRef<HTMLHeadingElement>(null)
  const previous = useRef<HTMLElement | null>(null)
  const pointer = useRef<number | null>(null)
  const ink = useRef<SVGPathElement>(null)
  const [strokes, setStrokes] = useState<string[]>([])
  const [pending, setPending] = useState(false)
  const [error, setError] = useState(false)

  // Only the active path changes on pointer movement. Commit one undo
  // step on release, including a single tap for a dot.
  function start(event: PointerEvent<SVGSVGElement>) {
    if (pending || event.button !== 0 || pointer.current !== null) return
    event.currentTarget.setPointerCapture(event.pointerId)
    pointer.current = event.pointerId
    ink.current?.setAttribute("d", "M" + point(event) + "h0.01")
  }
  function move(event: PointerEvent<SVGSVGElement>) {
    if (pointer.current !== event.pointerId || !ink.current) return
    const path = ink.current
    path.setAttribute("d", path.getAttribute("d") + "L" + point(event))
  }
  function finish(event: PointerEvent<SVGSVGElement>) {
    if (pointer.current !== event.pointerId) return
    pointer.current = null
    const path = ink.current?.getAttribute("d")
    if (path) setStrokes((old) => [...old, path])
    ink.current?.removeAttribute("d")
  }
  function undo() {
    if (!pending) setStrokes((old) => old.slice(0, -1))
  }
  async function attach() {
    if (pending || !strokes.length) return
    setPending(true)
    setError(false)
    const file = await sketchFile(strokes).catch(() => null)
    if (!ink.current) return // Cancelled while encoding.
    if (!file) {
      setPending(false)
      setError(true)
      return
    }
    onAttach(file)
    onClose()
  }
  const disabled = pending || !strokes.length
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent
        className="max-h-[calc(100dvh-1.5rem)] gap-4 overflow-y-auto bg-popover p-4 sm:max-w-2xl"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          if (document.activeElement instanceof HTMLElement)
            previous.current = document.activeElement
          title.current?.focus({ preventScroll: true })
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          if (previous.current?.isConnected)
            previous.current.focus({ preventScroll: true })
        }}
        onKeyDown={(event) => {
          if (
            (event.ctrlKey || event.metaKey) &&
            event.key.toLowerCase() === "z"
          ) {
            event.preventDefault()
            event.stopPropagation()
            undo()
          }
        }}
      >
        <DialogHeader className="pr-10">
          <DialogTitle ref={title} tabIndex={-1} className="outline-none">
            Draw a sketch
          </DialogTitle>
          <DialogDescription>
            Draw with a mouse, pen or finger. Attach the sketch as a PNG.
          </DialogDescription>
        </DialogHeader>
        <svg
          role="img"
          aria-label="Sketch area"
          className="w-full cursor-crosshair touch-none rounded-xl border border-border bg-background text-foreground select-none"
          viewBox={`0 0 ${width} ${height}`}
          fill="none"
          stroke="currentColor"
          strokeWidth={pen}
          strokeLinecap="round"
          strokeLinejoin="round"
          onPointerDown={start}
          onPointerMove={move}
          onPointerUp={finish}
          onPointerCancel={finish}
          onLostPointerCapture={finish}
        >
          <path d={strokes.join(" ")} />
          <path ref={ink} />
        </svg>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            Couldn’t create the PNG. Try again.
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex gap-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={undo}
              disabled={disabled}
            >
              <Undo2 /> Undo
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setStrokes([])}
              disabled={disabled}
            >
              <Eraser /> Clear
            </Button>
          </div>
          <div className="ml-auto flex gap-2">
            <Button type="button" variant="outline" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={attach}
              disabled={disabled}
            >
              <Paperclip /> {pending ? "Attaching…" : "Attach sketch"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
