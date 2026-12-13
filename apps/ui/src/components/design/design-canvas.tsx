import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { ContextMenu } from "radix-ui"
import {
  ClipboardPasteIcon,
  HandIcon,
  MagnetIcon,
  MaximizeIcon,
  MinusIcon,
  MousePointer2Icon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  PlusIcon,
  Redo2Icon,
  SparklesIcon,
  SquareDashedMousePointerIcon,
  StickyNoteIcon,
  FrameIcon,
  GlobeIcon,
  ImageIcon,
  SquareCheckBigIcon,
  SquareIcon,
  TypeIcon,
  Undo2Icon,
} from "lucide-react"
import { normalizeBrowserElement } from "@betterc0de/schema"
import {
  isEditingInside,
  useCanvasTransform,
} from "@/hooks/use-canvas-transform"
import { useCanvasProjectDrag } from "@/hooks/use-canvas-project-drag"
import {
  CanvasGuestStatesContext,
  useCanvasLiveGuests,
} from "@/hooks/use-canvas-live-guests"
import {
  canvasObjectGuestId,
  type CanvasGuestCandidate,
} from "@/lib/canvas-live-guests"
import { useChatStore } from "@/lib/chat-store"
import type { UiProvider } from "@/lib/provider-types"
import {
  MAX_BROWSER_ELEMENTS,
  useBrowserContextStore,
} from "@/lib/browser-context-store"
import {
  canvasBounds,
  canvasDeviceSlots,
  canvasProjectSize,
  nextCanvasPosition,
  PROJECT_CANVAS_STORAGE_KEY,
  readCanvasPlacements,
  screenToCanvas,
  type CanvasPlacement,
  type CanvasPoint,
} from "@/lib/project-canvas"
import type { SelectedElement } from "@/components/browser-preview/types"
import { SelectBrowseToggle } from "@/components/browser-preview/select-browse-toggle"
import { cssChangesPrompt } from "@/components/browser-preview/inspector-state"
import { dispatchComposerDraftRestoreAfterSubmit } from "@/lib/composer-draft-events"
import {
  CANVAS_NOTES_STORAGE_KEY,
  createCanvasNote,
  duplicateNote,
  moveNote,
  noteConnectors,
  NOTE_DEFAULT_HEIGHT,
  NOTE_DEFAULT_WIDTH,
  pinNote,
  readCanvasNotes,
  resolveNotePosition,
  unpinNote,
  type CanvasNote,
} from "@/lib/canvas-notes"
import {
  addConnection,
  anchorKey,
  CANVAS_CONNECTIONS_STORAGE_KEY,
  connectionGeometries,
  pairKey,
  readCanvasConnections,
  removeAnchor,
  removeConnection,
  type CanvasAnchorRef,
  type CanvasConnection,
  type CanvasItemRect,
} from "@/lib/canvas-connections"
import { useCanvasConnectDrag } from "@/hooks/use-canvas-connect-drag"
import { CanvasConnectionLayer } from "./canvas-connection-layer"
import {
  CANVAS_OBJECTS_STORAGE_KEY,
  createCanvasObject,
  fitFrame,
  frameContents,
  moveObject,
  OBJECT_SIZES,
  paintOrder,
  readCanvasObjects,
  rectInside,
  referencedAssets,
  restack,
  type CanvasObject,
  type CanvasObjectKind,
} from "@/lib/canvas-objects"
import { useCanvasHistory } from "@/hooks/use-canvas-history"
import { useCanvasMarquee } from "@/hooks/use-canvas-marquee"
import {
  alignRects,
  boundsOf,
  CANVAS_CLIPBOARD_TYPE,
  clipboardKeys,
  clipboardText,
  cloneClipboard,
  distributeRects,
  itemsInMarquee,
  movingGroup,
  noteKey,
  objectKey,
  parseSelectionKey,
  readClipboard,
  rectsTouch,
  selectedIds,
  snapRect,
  toggleSelection,
  writeClipboard,
  type AlignMode,
  type CanvasClipboard,
  type SelectionKind,
} from "@/lib/canvas-selection"
import {
  basename,
  canvasDropSpecs,
  describeUrl,
  relativeToProject,
  type CanvasDropSpec,
} from "@/lib/canvas-paste"
import {
  MAX_ASSET_BYTES,
  pruneCanvasAssets,
  putCanvasAsset,
  readImageRatio,
} from "@/lib/canvas-assets"
import { resolveThreadRuntimePath } from "@/lib/thread-context"
import { CanvasObjectCard } from "./canvas-object-card"
import { CanvasFormatBar } from "./canvas-format-bar"
import { CanvasSelectionBar } from "./canvas-selection-bar"
import { KEEPS_SELECTION } from "./canvas-object-style"
import {
  canvasViewportKey,
  useCanvasPreviewStore,
} from "./canvas-preview-store"
import { toast } from "@/lib/toast"
import { cn } from "@/lib/utils"
import {
  MENU_ITEM,
  MENU_PANEL,
  MENU_SEPARATOR,
} from "@/components/ui/menu-chrome"
import { CanvasNoteCard } from "./canvas-note-card"
import { CanvasProjectFrame } from "./canvas-project-frame"
import { CanvasProjectPicker } from "./canvas-project-picker"
import { ToolButton, ToolbarDivider } from "./design-preview-controls"
import { hasElectronApi } from "@/services/ipc-facade"

/** Shortcuts named in tooltips, in the platform's own words. */
const MOD_KEY =
  typeof navigator !== "undefined" && /Mac/i.test(navigator.platform)
    ? "\u2318"
    : "Ctrl+"

/** Whether dragged things snap to the edges and centres of the others. */
const CANVAS_SNAP_KEY = "betterc0de-canvas-snap"
/** How close, in screen pixels, an edge has to come before it snaps. */
const SNAP_DISTANCE = 6

/** One camera and one dot grid. Project frames share its coordinate space. */
export function DesignCanvas({
  activeThreadId,
  providers,
}: {
  activeThreadId: string | null
  providers?: UiProvider[]
}) {
  const canvasRef = useRef<HTMLDivElement>(null)
  const threads = useChatStore((state) => state.threads)
  const settings = useChatStore((state) => state.settingsByThread)
  const [placements, setPlacements] = useState<CanvasPlacement[]>(() => {
    try {
      return readCanvasPlacements(
        localStorage.getItem(PROJECT_CANVAS_STORAGE_KEY)
      )
    } catch {
      return []
    }
  })
  const [notes, setNotes] = useState<CanvasNote[]>(() => {
    try {
      return readCanvasNotes(localStorage.getItem(CANVAS_NOTES_STORAGE_KEY))
    } catch {
      return []
    }
  })
  const [connections, setConnections] = useState<CanvasConnection[]>(() => {
    try {
      return readCanvasConnections(
        localStorage.getItem(CANVAS_CONNECTIONS_STORAGE_KEY)
      )
    } catch {
      return []
    }
  })
  const [objects, setObjects] = useState<CanvasObject[]>(() => {
    try {
      return readCanvasObjects(localStorage.getItem(CANVAS_OBJECTS_STORAGE_KEY))
    } catch {
      return []
    }
  })
  /** What is picked, as `object:id` and `note:id` keys, in picking order. */
  const [selection, setSelection] = useState<string[]>([])
  const selectionRef = useRef(selection)
  selectionRef.current = selection
  const selectedKeys = useMemo(() => new Set(selection), [selection])
  /** The one object the format bar and Enter act on, when it is alone. */
  const selectedObject = useMemo(() => {
    if (selection.length !== 1) return null
    const picked = parseSelectionKey(selection[0])
    return picked?.kind === "object" ? picked.id : null
  }, [selection])
  /**
   * A plain press on one of several picked things keeps them all, so they
   * can be dragged together; if it ends without moving, it picks that one
   * alone.
   */
  const collapseOnClick = useRef<string | null>(null)
  const [editingObject, setEditingObject] = useState<string | null>(null)
  const [snapping, setSnapping] = useState(() => {
    try {
      return localStorage.getItem(CANVAS_SNAP_KEY) !== "0"
    } catch {
      return true
    }
  })
  /** Set once something is copied here, for the menu's Paste here. */
  const [clipboardReady, setClipboardReady] = useState(false)
  /** The note just added, which opens ready to type. */
  const [freshNote, setFreshNote] = useState<string | null>(null)
  const objectsRef = useRef(objects)
  objectsRef.current = objects
  const notesRef = useRef(notes)
  notesRef.current = notes
  const connectionsRef = useRef(connections)
  connectionsRef.current = connections
  // Notes, objects and the lines between them undo together; project cards
  // follow the chats they belong to and stay out of it.
  const boardSnapshot = useMemo(
    () => ({ notes, objects, connections }),
    [notes, objects, connections]
  )
  const applySnapshot = useCallback(
    (snapshot: {
      notes: CanvasNote[]
      objects: CanvasObject[]
      connections: CanvasConnection[]
    }) => {
      setNotes(snapshot.notes)
      setObjects(snapshot.objects)
      setConnections(snapshot.connections)
      setEditingObject(null)
      setSelection((current) =>
        current.filter((key) => {
          const picked = parseSelectionKey(key)
          if (picked?.kind === "object")
            return snapshot.objects.some((item) => item.id === picked.id)
          return snapshot.notes.some((item) => item.id === picked?.id)
        })
      )
    },
    []
  )
  const boardHistory = useCanvasHistory(boardSnapshot, applySnapshot)
  const [hoveredItem, setHoveredItem] = useState<string | null>(null)
  const [tool, setTool] = useState<"select" | "hand">("select")
  const filePicker = useRef<HTMLInputElement>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const selectionMode = useCanvasPreviewStore((state) => state.selectionMode)
  const setSelectionMode = useCanvasPreviewStore(
    (state) => state.setSelectionMode
  )
  const inspectorOpen = useCanvasPreviewStore((state) => state.inspectorOpen)
  const setInspectorOpen = useCanvasPreviewStore(
    (state) => state.setInspectorOpen
  )
  const pendingCssChanges = useCanvasPreviewStore(
    (state) => state.inspector.cssChanges.length
  )
  const focusedViewport = useCanvasPreviewStore(
    (state) => state.focus?.key ?? null
  )
  const insertionPoint = useRef<CanvasPoint | null>(null)
  const lastActive = useRef<string | null>(null)
  const visible = useMemo(
    () =>
      placements.filter(
        (placement) =>
          !placement.hidden &&
          threads.some((thread) => thread.id === placement.threadId)
      ),
    [placements, threads]
  )
  const rectangles = useMemo(
    () =>
      visible.map((placement) => ({
        ...placement,
        ...canvasProjectSize(settings[placement.threadId]),
      })),
    [visible, settings]
  )
  const bounds = useMemo(() => canvasBounds(rectangles), [rectangles])
  const {
    zoom,
    pan,
    stageStyle,
    gridStyle,
    isPanning,
    spaceHeld,
    altHeld,
    zoomHeld,
    beginZoomGesture,
    beginPanGesture,
    zoomIn,
    zoomOut,
    zoomTo,
    fit,
    fitBounds,
    panHandlers,
  } = useCanvasTransform(canvasRef, bounds, false)
  // Guests re-render at the settled zoom, not at every frame of a gesture.
  const panActive = tool === "hand" || spaceHeld || altHeld

  useEffect(() => {
    try {
      localStorage.setItem(
        PROJECT_CANVAS_STORAGE_KEY,
        JSON.stringify(placements)
      )
    } catch {
      /* The board still works without storage. */
    }
  }, [placements])
  useEffect(() => {
    try {
      localStorage.setItem(CANVAS_NOTES_STORAGE_KEY, JSON.stringify(notes))
    } catch {
      /* The board still works without storage. */
    }
  }, [notes])
  useEffect(() => {
    try {
      localStorage.setItem(
        CANVAS_CONNECTIONS_STORAGE_KEY,
        JSON.stringify(connections)
      )
    } catch {
      /* The board still works without storage. */
    }
  }, [connections])
  useEffect(() => {
    try {
      localStorage.setItem(CANVAS_SNAP_KEY, snapping ? "1" : "0")
    } catch {
      /* Snapping simply starts on again next time. */
    }
  }, [snapping])
  useEffect(() => {
    try {
      localStorage.setItem(CANVAS_OBJECTS_STORAGE_KEY, JSON.stringify(objects))
    } catch {
      /* The board still works without storage. */
    }
  }, [objects])
  // Pasted pictures are dropped once the board has settled, so a delete that
  // is undone a moment later still finds its bytes.
  // Pictures an undo or redo could bring back are kept as well.
  const historySnapshots = boardHistory.snapshots
  useEffect(() => {
    const timer = setTimeout(() => {
      void pruneCanvasAssets(
        referencedAssets(
          historySnapshots().flatMap((snapshot) => snapshot.objects)
        )
      )
    }, 30_000)
    return () => clearTimeout(timer)
  }, [objects, historySnapshots])
  useEffect(() => {
    if (
      !activeThreadId ||
      !threads.some((thread) => thread.id === activeThreadId) ||
      lastActive.current === activeThreadId
    )
      return
    const initialSelection = lastActive.current === null
    lastActive.current = activeThreadId
    const existing = placements.find(
      (placement) => placement.threadId === activeThreadId
    )
    if (existing) {
      if (initialSelection) fitBounds(canvasBounds(rectangles))
      return
    }
    const point = nextCanvasPosition(rectangles)
    setPlacements((previous) => [
      ...previous,
      { threadId: activeThreadId, ...point },
    ])
    fitBounds(
      canvasBounds([
        ...rectangles,
        { ...point, ...canvasProjectSize(settings[activeThreadId]) },
      ])
    )
  }, [activeThreadId, threads, placements, rectangles, settings, fitBounds])

  const openChat = useCallback((threadId: string) => {
    const store = useChatStore.getState()
    const thread = store.threads.find((item) => item.id === threadId)
    if (!thread) return
    store.setActiveThread(threadId)
    window.dispatchEvent(
      new CustomEvent("betterc0de:open-thread", {
        detail: { threadId, label: thread.title || "Chat" },
      })
    )
  }, [])
  const attach = (threadId: string) => {
    const existing = placements.find((item) => item.threadId === threadId)
    if (existing && !existing.hidden) {
      openChat(threadId)
      return
    }
    const point =
      insertionPoint.current ??
      (existing
        ? { x: existing.x, y: existing.y }
        : nextCanvasPosition(rectangles))
    insertionPoint.current = null
    setPlacements((previous) => [
      ...previous.filter((item) => item.threadId !== threadId),
      { threadId, ...point },
    ])
    lastActive.current = threadId
    openChat(threadId)
    fitBounds(
      canvasBounds([
        ...rectangles,
        {
          ...point,
          ...canvasProjectSize(
            useChatStore.getState().settingsByThread[threadId]
          ),
        },
      ])
    )
  }
  const move = useCallback((threadId: string, point: CanvasPoint) => {
    setPlacements((previous) =>
      previous.map((item) =>
        item.threadId === threadId ? { threadId, ...point } : item
      )
    )
  }, [])
  const drag = useCanvasProjectDrag(zoom, move)
  // Card geometry with the in-flight drag applied, so a pinned note and its
  // connector track the card while it is being moved, not after the drop.
  const cardRects = useMemo(() => {
    const entries = rectangles.map((rectangle) => {
      const live =
        drag.preview?.threadId === rectangle.threadId ? drag.preview : rectangle
      return [
        rectangle.threadId,
        {
          x: live.x,
          y: live.y,
          width: rectangle.width,
          height: rectangle.height,
        },
      ] as const
    })
    return new Map(entries)
  }, [rectangles, drag.preview])
  const cardPoints = useMemo(
    () =>
      new Map(
        [...cardRects].map(([id, rect]) => [id, { x: rect.x, y: rect.y }])
      ),
    [cardRects]
  )
  /** Where a picked item sits now; a pinned note sits beside its card. */
  const placedAt = useCallback(
    (picked: { kind: SelectionKind; id: string }) => {
      if (picked.kind === "object")
        return objectsRef.current.find((item) => item.id === picked.id)
      const note = notesRef.current.find((item) => item.id === picked.id)
      return note
        ? {
            ...resolveNotePosition(note, cardPoints),
            width: note.width,
            height: note.height,
          }
        : undefined
    },
    [cardPoints]
  )
  /**
   * Moves the item under the pointer to `point` and everything travelling
   * with it by as much: the rest of the selection and what any moving frame
   * holds.
   */
  const commitMove = useCallback(
    (lead: { kind: SelectionKind; id: string }, point: CanvasPoint) => {
      const from = placedAt(lead)
      if (!from) return
      const dx = Math.round(point.x) - from.x
      const dy = Math.round(point.y) - from.y
      const leadKey = `${lead.kind}:${lead.id}`
      if (!dx && !dy) {
        if (collapseOnClick.current === leadKey) setSelection([leadKey])
        collapseOnClick.current = null
        return
      }
      collapseOnClick.current = null
      const group = movingGroup(
        lead,
        selectionRef.current,
        objectsRef.current,
        notesRef.current
      )
      if (lead.kind === "object" || group.objects.size)
        setObjects((previous) =>
          previous.map((item) =>
            lead.kind === "object" && item.id === lead.id
              ? moveObject(item, point)
              : group.objects.has(item.id)
                ? moveObject(item, { x: item.x + dx, y: item.y + dy })
                : item
          )
        )
      if (lead.kind === "note" || group.notes.size)
        setNotes((previous) =>
          previous.map((note) => {
            if (lead.kind === "note" && note.id === lead.id)
              return moveNote(note, point, cardPoints)
            if (!group.notes.has(note.id)) return note
            const at = resolveNotePosition(note, cardPoints)
            return moveNote(note, { x: at.x + dx, y: at.y + dy }, cardPoints)
          })
        )
    },
    [placedAt, cardPoints]
  )
  /** Every edge-addressable rectangle, live; read while snapping. */
  const itemsRef = useRef<Map<string, CanvasItemRect>>(new Map())
  /**
   * Pulls a drag onto the edges and centres of everything that is not
   * moving with it. The whole moving set snaps as one box.
   */
  const snapPoint = useCallback(
    (lead: { kind: SelectionKind; id: string }, point: CanvasPoint) => {
      if (!snapping) return point
      const from = placedAt(lead)
      if (!from) return point
      const dx = point.x - from.x
      const dy = point.y - from.y
      // A press that has not moved yet stays put, or a click would jump.
      if (!dx && !dy) return point
      const group = movingGroup(
        lead,
        selectionRef.current,
        objectsRef.current,
        notesRef.current
      )
      const moving = new Set([
        `${lead.kind}:${lead.id}`,
        ...[...group.objects].map(objectKey),
        ...[...group.notes].map(noteKey),
      ])
      const movingRects = [...moving].flatMap((key) => {
        const picked = parseSelectionKey(key)
        const rect = picked ? placedAt(picked) : undefined
        return rect ? [rect] : []
      })
      const bounds = boundsOf(movingRects)
      if (!bounds) return point
      const others = [...itemsRef.current]
        .filter(([key]) => !moving.has(key))
        .map(([, rect]) => rect)
      const snap = snapRect(
        { ...bounds, x: bounds.x + dx, y: bounds.y + dy },
        others,
        SNAP_DISTANCE / zoom
      )
      return { x: point.x + snap.dx, y: point.y + snap.dy }
    },
    [snapping, placedAt, zoom]
  )
  const noteDrag = useCanvasProjectDrag(
    zoom,
    (id, point) => commitMove({ kind: "note", id }, point),
    (id, point) => snapPoint({ kind: "note", id }, point)
  )
  const objectDrag = useCanvasProjectDrag(
    zoom,
    (id, point) => commitMove({ kind: "object", id }, point),
    (id, point) => snapPoint({ kind: "object", id }, point)
  )
  /** The item under the pointer while one is dragged. */
  const dragLead = objectDrag.preview
    ? objectKey(objectDrag.preview.threadId)
    : noteDrag.preview
      ? noteKey(noteDrag.preview.threadId)
      : null
  /** What travels with it, fixed for the length of the drag. */
  const dragMembers = useMemo(() => {
    const lead = dragLead ? parseSelectionKey(dragLead) : null
    return lead ? movingGroup(lead, selection, objects, notes) : null
  }, [dragLead, selection, objects, notes])
  /** How far the drag has carried the lead, and so everything with it. */
  const dragDelta = useMemo(() => {
    const objectPreview = objectDrag.preview
    if (objectPreview) {
      const lead = objects.find((item) => item.id === objectPreview.threadId)
      return lead
        ? {
            dx: Math.round(objectPreview.x) - lead.x,
            dy: Math.round(objectPreview.y) - lead.y,
          }
        : null
    }
    const notePreview = noteDrag.preview
    if (notePreview) {
      const lead = notes.find((item) => item.id === notePreview.threadId)
      if (!lead) return null
      const at = resolveNotePosition(lead, cardPoints)
      return {
        dx: Math.round(notePreview.x) - at.x,
        dy: Math.round(notePreview.y) - at.y,
      }
    }
    return null
  }, [objectDrag.preview, noteDrag.preview, objects, notes, cardPoints])
  // Dragged things are resolved through the same pure moves the drop makes,
  // so a pinned note's stored offset and every connector agree with what is
  // on screen.
  const liveNotes = useMemo(() => {
    const preview = noteDrag.preview
    const carried = dragDelta && dragMembers?.notes.size ? dragMembers : null
    if (!preview && !carried) return notes
    return notes.map((item) => {
      if (preview?.threadId === item.id)
        return moveNote(item, { x: preview.x, y: preview.y }, cardPoints)
      if (!carried?.notes.has(item.id) || !dragDelta) return item
      const at = resolveNotePosition(item, cardPoints)
      return moveNote(
        item,
        { x: at.x + dragDelta.dx, y: at.y + dragDelta.dy },
        cardPoints
      )
    })
  }, [notes, noteDrag.preview, dragDelta, dragMembers, cardPoints])
  const liveObjects = useMemo(() => {
    const preview = objectDrag.preview
    const carried = dragDelta && dragMembers?.objects.size ? dragMembers : null
    if (!preview && !carried) return objects
    return objects.map((item) =>
      preview?.threadId === item.id
        ? moveObject(item, { x: preview.x, y: preview.y })
        : carried?.objects.has(item.id) && dragDelta
          ? moveObject(item, {
              x: item.x + dragDelta.dx,
              y: item.y + dragDelta.dy,
            })
          : item
    )
  }, [objects, objectDrag.preview, dragDelta, dragMembers])
  // Every page the board could host. Only the ones in view, readable and
  // within the live-guest cap get a real guest process; the rest pause.
  const guestCandidates = useMemo(() => {
    const candidates: CanvasGuestCandidate[] = []
    for (const placement of visible) {
      const origin = cardPoints.get(placement.threadId) ?? placement
      for (const slot of canvasDeviceSlots(
        settings[placement.threadId],
        origin
      )) {
        const id = canvasViewportKey(placement.threadId, slot.deviceId)
        candidates.push({
          id,
          rect: slot,
          pinned: id === focusedViewport,
          preferred: placement.threadId === activeThreadId,
        })
      }
    }
    for (const object of liveObjects) {
      if (object.kind !== "embed") continue
      candidates.push({
        id: canvasObjectGuestId(object.id),
        rect: object,
        pinned: selectedKeys.has(objectKey(object.id)),
      })
    }
    return candidates
  }, [
    visible,
    settings,
    cardPoints,
    liveObjects,
    focusedViewport,
    selectedKeys,
    activeThreadId,
  ])
  const liveGuests = useCanvasLiveGuests(
    canvasRef,
    { zoom, pan },
    guestCandidates
  )
  const touchGuest = (target: EventTarget) => {
    if (!(target instanceof Element)) return
    const device = target.closest("[data-canvas-device]")
    const project = device?.closest("[data-canvas-project]")
    if (device && project) {
      liveGuests.touch(
        canvasViewportKey(
          project.getAttribute("data-canvas-project") ?? "",
          device.getAttribute("data-canvas-device") ?? ""
        )
      )
      return
    }
    const embed = target.closest(
      '[data-canvas-object][data-object-kind="embed"]'
    )
    const id = embed?.getAttribute("data-canvas-object")
    if (id) liveGuests.touch(canvasObjectGuestId(id))
  }
  // Everything an edge can attach to, in one addressable set.
  const items = useMemo(() => {
    const map = new Map<string, CanvasItemRect>()
    for (const [threadId, rect] of cardRects) {
      const card: CanvasItemRect = { ...rect, kind: "card", id: threadId }
      map.set(anchorKey(card), card)
    }
    for (const object of liveObjects) {
      const entry: CanvasItemRect = {
        x: object.x,
        y: object.y,
        width: object.width,
        height: object.height,
        kind: "object",
        id: object.id,
      }
      map.set(anchorKey(entry), entry)
    }
    for (const note of liveNotes) {
      const entry: CanvasItemRect = {
        ...resolveNotePosition(note, cardPoints),
        width: note.width,
        height: note.height,
        kind: "note",
        id: note.id,
      }
      map.set(anchorKey(entry), entry)
    }
    return map
  }, [cardRects, cardPoints, liveNotes, liveObjects])
  itemsRef.current = items
  const geometries = useMemo(
    () => connectionGeometries(connections, items),
    [connections, items]
  )
  // A pinned note that is also wired to its card would otherwise carry two
  // lines; the drawn edge is the one the user made, so it wins.
  const connectors = useMemo(() => {
    const wired = new Set(
      connections.map((edge) => pairKey(edge.from, edge.to))
    )
    const tethered = liveNotes.filter(
      (note) =>
        !note.pinnedTo ||
        !wired.has(
          pairKey(
            { kind: "note", id: note.id },
            { kind: "card", id: note.pinnedTo }
          )
        )
    )
    return noteConnectors(tethered, cardRects)
  }, [liveNotes, cardRects, connections])
  const toCanvas = useCallback(
    (client: CanvasPoint) => {
      const rect = canvasRef.current?.getBoundingClientRect()
      if (!rect) return client
      return screenToCanvas(client, { x: rect.left, y: rect.top }, pan, zoom)
    },
    [pan, zoom]
  )
  /** What a selection rectangle can pick: objects that are free, and notes. */
  const selectable = useMemo(
    () => [
      ...liveObjects
        .filter((item) => !item.locked)
        .map((item) => ({
          key: objectKey(item.id),
          x: item.x,
          y: item.y,
          width: item.width,
          height: item.height,
          frame: item.kind === "frame",
        })),
      ...liveNotes.map((note) => ({
        key: noteKey(note.id),
        ...resolveNotePosition(note, cardPoints),
        width: note.width,
        height: note.height,
      })),
    ],
    [liveObjects, liveNotes, cardPoints]
  )
  /** What was picked before a Shift+sweep, which the sweep adds to. */
  const marqueeBase = useRef<string[]>([])
  const marquee = useCanvasMarquee({
    toCanvas,
    onChange: (rect) => {
      const swept = itemsInMarquee(rect, selectable)
      const next = [
        ...marqueeBase.current,
        ...swept.filter((key) => !marqueeBase.current.includes(key)),
      ]
      setSelection((current) =>
        current.length === next.length &&
        current.every((key, index) => key === next[index])
          ? current
          : next
      )
    },
    onEnd: (dragged) => {
      if (!dragged) setSelection(marqueeBase.current)
    },
  })
  /** Snap guides for the drag in progress, in board coordinates. */
  const snapGuides = useMemo(() => {
    if (!snapping || !dragLead || !dragMembers || !dragDelta) return []
    const moving = new Set([
      dragLead,
      ...[...dragMembers.objects].map(objectKey),
      ...[...dragMembers.notes].map(noteKey),
    ])
    const movingRects: CanvasItemRect[] = []
    const others: CanvasItemRect[] = []
    for (const [key, rect] of items)
      (moving.has(key) ? movingRects : others).push(rect)
    const bounds = boundsOf(movingRects)
    return bounds ? snapRect(bounds, others, 1).guides : []
  }, [snapping, dragLead, dragMembers, dragDelta, items])
  const canConnect = useCallback(
    (from: CanvasAnchorRef, to: CanvasAnchorRef) => {
      const key = pairKey(from, to)
      return !connections.some((edge) => pairKey(edge.from, edge.to) === key)
    },
    [connections]
  )
  const connect = useCallback((from: CanvasAnchorRef, to: CanvasAnchorRef) => {
    setConnections((previous) =>
      addConnection(previous, from, to, `edge-${crypto.randomUUID()}`)
    )
  }, [])
  const connectDrag = useCanvasConnectDrag({
    toCanvas,
    items,
    canConnect,
    onConnect: connect,
  })
  const disconnect = useCallback((id: string) => {
    setConnections((previous) => removeConnection(previous, id))
  }, [])
  /** Project folders on the board, used to grant a local file to an embed. */
  const projectRoots = useMemo(() => {
    const roots = new Set<string>()
    for (const placement of visible) {
      const path = resolveThreadRuntimePath(
        threads.find((thread) => thread.id === placement.threadId)
      )
      if (path) roots.add(path)
    }
    return [...roots]
  }, [visible, threads])
  /** Where something new lands: the spot right-clicked, else the view centre. */
  const placeAt = useCallback(
    (size: { width: number; height: number }) => {
      const taken = insertionPoint.current
      insertionPoint.current = null
      if (taken) return taken
      const rect = canvasRef.current?.getBoundingClientRect()
      if (!rect) return { x: 0, y: 0 }
      const centre = screenToCanvas(
        { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 },
        { x: rect.left, y: rect.top },
        pan,
        zoom
      )
      return { x: centre.x - size.width / 2, y: centre.y - size.height / 2 }
    },
    [pan, zoom]
  )
  const addObject = useCallback(
    (kind: CanvasObjectKind, patch: Partial<CanvasObject> = {}) => {
      const made = createCanvasObject(kind, placeAt(OBJECT_SIZES[kind]), patch)
      setObjects((previous) => [...previous, made])
      setSelection([objectKey(made.id)])
      // Anything whose point is its words opens ready to type.
      if (kind === "text" || kind === "shape" || kind === "task")
        setEditingObject(made.id)
      return made
    },
    [placeAt]
  )
  const changeObject = useCallback((next: CanvasObject) => {
    setObjects((previous) =>
      previous.map((item) => (item.id === next.id ? next : item))
    )
  }, [])
  const removeObject = useCallback((id: string) => {
    setObjects((previous) => previous.filter((item) => item.id !== id))
    setConnections((previous) => removeAnchor(previous, { kind: "object", id }))
    setSelection((current) => current.filter((key) => key !== objectKey(id)))
    setEditingObject((current) => (current === id ? null : current))
  }, [])
  const restackObject = useCallback((id: string, where: "front" | "back") => {
    setObjects((previous) => restack(previous, id, where))
  }, [])
  /** The notes and objects lying wholly inside a frame. */
  const frameHolds = useCallback(
    (id: string) => {
      const frame = objects.find((item) => item.id === id)
      if (frame?.kind !== "frame") return []
      return [
        ...frameContents(frame, objects),
        ...notes.filter((note) => !note.pinnedTo && rectInside(note, frame)),
      ]
    },
    [objects, notes]
  )
  const fitFrameToContents = useCallback(
    (id: string) => {
      const frame = objects.find((item) => item.id === id)
      if (frame?.kind !== "frame") return
      const fitted = fitFrame(frame, frameHolds(id))
      if (fitted) changeObject(fitted)
    },
    [objects, frameHolds, changeObject]
  )
  /**
   * The picked part of the board as the clipboard carries it. A frame comes
   * with what it holds, as it does when dragged; a note is taken from where
   * it is shown.
   */
  const clipOf = useCallback(
    (keys: readonly string[]): CanvasClipboard | null => {
      const objectIds = selectedIds(keys, "object")
      const noteIds = selectedIds(keys, "note")
      for (const object of objectsRef.current) {
        if (object.kind !== "frame" || !objectIds.has(object.id)) continue
        for (const inside of frameContents(object, objectsRef.current))
          objectIds.add(inside.id)
        for (const note of notesRef.current)
          if (!note.pinnedTo && rectInside(note, object)) noteIds.add(note.id)
      }
      if (!objectIds.size && !noteIds.size) return null
      return writeClipboard(
        objectsRef.current.filter((item) => objectIds.has(item.id)),
        notesRef.current
          .filter((note) => noteIds.has(note.id))
          .map((note) => ({
            ...note,
            ...resolveNotePosition(note, cardPoints),
          })),
        connectionsRef.current
      )
    },
    [cardPoints]
  )
  /** Puts fresh copies on the board, shifted by `offset`, and picks them. */
  const insertClipboard = useCallback(
    (clip: CanvasClipboard, offset: CanvasPoint) => {
      const copy = cloneClipboard(clip, offset, () => crypto.randomUUID())
      if (copy.objects.length)
        setObjects((previous) => [...previous, ...copy.objects])
      if (copy.notes.length)
        setNotes((previous) => [...previous, ...copy.notes])
      if (copy.connections.length)
        setConnections((previous) => [...previous, ...copy.connections])
      setSelection(clipboardKeys(copy))
      setEditingObject(null)
    },
    []
  )
  const duplicateKeys = useCallback(
    (keys: readonly string[]) => {
      const clip = clipOf(keys)
      if (clip) insertClipboard(clip, { x: 24, y: 24 })
    },
    [clipOf, insertClipboard]
  )
  const duplicateObject = useCallback(
    (id: string) => duplicateKeys([objectKey(id)]),
    [duplicateKeys]
  )
  const removeSelection = useCallback(() => {
    const keys = new Set(selectionRef.current)
    if (!keys.size) return
    const objectIds = selectedIds([...keys], "object")
    const noteIds = selectedIds([...keys], "note")
    setObjects((previous) => previous.filter((item) => !objectIds.has(item.id)))
    setNotes((previous) => previous.filter((item) => !noteIds.has(item.id)))
    setConnections((previous) =>
      previous.filter(
        (edge) =>
          !keys.has(anchorKey(edge.from)) && !keys.has(anchorKey(edge.to))
      )
    )
    setSelection([])
    setEditingObject(null)
  }, [])
  /** Picked objects to the front or the back, keeping their own order. */
  const restackSelection = useCallback((where: "front" | "back") => {
    const ids = selectedIds(selectionRef.current, "object")
    if (!ids.size) return
    setObjects((previous) => {
      const picked = previous.filter((item) => ids.has(item.id))
      const rest = previous.filter((item) => !ids.has(item.id))
      return where === "front" ? [...rest, ...picked] : [...picked, ...rest]
    })
  }, [])
  /** The arrows: the selection moves as a drag would move it. */
  const nudgeSelection = useCallback(
    (dx: number, dy: number) => {
      for (const key of selectionRef.current) {
        const picked = parseSelectionKey(key)
        if (!picked) continue
        if (picked.kind === "object") {
          const object = objectsRef.current.find(
            (item) => item.id === picked.id
          )
          if (!object || object.locked) continue
        }
        const at = placedAt(picked)
        if (!at) continue
        commitMove(picked, { x: at.x + dx, y: at.y + dy })
        return
      }
    },
    [placedAt, commitMove]
  )
  /**
   * Moves picked items so their top-left corners land where `placed` says.
   * A frame takes what it holds along, unless that was placed too.
   */
  const placeItems = useCallback(
    (placed: Map<string, CanvasPoint>) => {
      const deltas = new Map<string, CanvasPoint>()
      for (const [key, to] of placed) {
        const picked = parseSelectionKey(key)
        const from = picked ? placedAt(picked) : undefined
        if (!picked || !from) continue
        const shift = { x: to.x - from.x, y: to.y - from.y }
        if (!shift.x && !shift.y) continue
        deltas.set(key, shift)
        const frame =
          picked.kind === "object"
            ? objectsRef.current.find((item) => item.id === picked.id)
            : undefined
        if (frame?.kind !== "frame") continue
        for (const inside of frameContents(frame, objectsRef.current))
          if (!placed.has(objectKey(inside.id)))
            deltas.set(objectKey(inside.id), shift)
        for (const note of notesRef.current)
          if (
            !note.pinnedTo &&
            rectInside(note, frame) &&
            !placed.has(noteKey(note.id))
          )
            deltas.set(noteKey(note.id), shift)
      }
      if (!deltas.size) return
      setObjects((previous) =>
        previous.map((item) => {
          const shift = deltas.get(objectKey(item.id))
          return shift
            ? moveObject(item, { x: item.x + shift.x, y: item.y + shift.y })
            : item
        })
      )
      setNotes((previous) =>
        previous.map((note) => {
          const shift = deltas.get(noteKey(note.id))
          if (!shift) return note
          const at = resolveNotePosition(note, cardPoints)
          return moveNote(
            note,
            { x: at.x + shift.x, y: at.y + shift.y },
            cardPoints
          )
        })
      )
    },
    [placedAt, cardPoints]
  )
  /** The picked things that can move, with where they are now. */
  const movableRects = useMemo(
    () =>
      selection.flatMap((key) => {
        const rect = items.get(key)
        if (!rect) return []
        if (
          rect.kind === "object" &&
          objects.some((item) => item.id === rect.id && item.locked)
        )
          return []
        return [
          { key, x: rect.x, y: rect.y, width: rect.width, height: rect.height },
        ]
      }),
    [selection, items, objects]
  )
  const alignSelection = useCallback(
    (mode: AlignMode) => placeItems(alignRects(movableRects, mode)),
    [placeItems, movableRects]
  )
  const distributeSelection = useCallback(
    (axis: "horizontal" | "vertical") =>
      placeItems(distributeRects(movableRects, axis)),
    [placeItems, movableRects]
  )
  /** The selection's outer box, when more than one thing is picked. */
  const selectionBounds = useMemo(() => {
    if (selection.length < 2) return null
    return boundsOf(
      selection.flatMap((key) => {
        const rect = items.get(key)
        return rect ? [rect] : []
      })
    )
  }, [selection, items])
  /** Wraps the picked things in a new frame, sized to them. */
  const frameSelection = useCallback(() => {
    const rects = selectionRef.current.flatMap((key) => {
      const rect = itemsRef.current.get(key)
      return rect ? [rect] : []
    })
    if (!rects.length) return
    const blank = createCanvasObject("frame", { x: 0, y: 0 })
    const made = blank.kind === "frame" ? fitFrame(blank, rects) : null
    if (!made) return
    setObjects((previous) => [...previous, made])
    setSelection([objectKey(made.id)])
    setEditingObject(null)
  }, [])
  const selectAll = useCallback(() => {
    setSelection([
      ...objectsRef.current
        .filter((item) => !item.locked)
        .map((item) => objectKey(item.id)),
      ...notesRef.current.map((note) => noteKey(note.id)),
    ])
    setEditingObject(null)
  }, [])
  /** Any press on a note picks it; Shift adds it or takes it away. */
  const selectNote = useCallback((id: string, additive: boolean) => {
    const key = noteKey(id)
    collapseOnClick.current = null
    setEditingObject(null)
    if (additive) setSelection((current) => toggleSelection(current, key))
    else if (
      selectionRef.current.length > 1 &&
      selectionRef.current.includes(key)
    )
      collapseOnClick.current = key
    else
      setSelection((current) =>
        current.length === 1 && current[0] === key ? current : [key]
      )
  }, [])

  /**
   * Turns a paste or a drop into objects. Pictures are read and measured
   * first, so each one lands at its own proportions instead of a default box
   * that snaps a moment later.
   */
  const applyDropSpecs = useCallback(
    async (specs: CanvasDropSpec[], origin: CanvasPoint) => {
      const made: CanvasObject[] = []
      let step = 0
      const imageBox = (ratio: number | null) => {
        const width = OBJECT_SIZES.image.width
        return ratio && ratio > 0
          ? { width, height: Math.round(width / ratio), ratio }
          : {}
      }
      for (const spec of specs) {
        const point = { x: origin.x + step, y: origin.y + step }
        step += 28
        if (spec.kind === "image-file") {
          if (spec.file.size > MAX_ASSET_BYTES) {
            toast.error(
              `${spec.file.name} is larger than ${Math.round(MAX_ASSET_BYTES / 1024 / 1024)} MB.`
            )
            continue
          }
          const assetId = await putCanvasAsset(spec.file, spec.file.name)
          if (!assetId) {
            toast.error("This browser cannot store pictures for the canvas.")
            continue
          }
          const ratio = await readImageRatio(spec.file)
          made.push(
            createCanvasObject("image", point, {
              assetId,
              alt: spec.file.name,
              ...imageBox(ratio),
            })
          )
        } else if (spec.kind === "image-url") {
          const ratio = await readImageRatio(spec.url)
          made.push(
            createCanvasObject("image", point, {
              src: spec.url,
              alt: describeUrl(spec.url),
              ...imageBox(ratio),
            })
          )
        } else if (spec.kind === "embed-web") {
          made.push(
            createCanvasObject("embed", point, {
              source: "web",
              url: spec.url,
              title: describeUrl(spec.url),
            })
          )
        } else if (spec.kind === "embed-local") {
          const match = projectRoots
            .map((root) => ({ root, rel: relativeToProject(root, spec.path) }))
            .find((candidate) => candidate.rel)
          if (!match?.rel) {
            toast.info(
              `Add ${basename(spec.path)}'s project to the canvas first — local files are served out of an open project.`
            )
            continue
          }
          made.push(
            createCanvasObject("embed", point, {
              source: "local",
              projectPath: match.root,
              relativePath: match.rel,
              title: basename(spec.path),
            })
          )
        } else if (spec.kind === "local-file") {
          toast.info(
            `Drop ${basename(spec.path)} onto the board — a path on its own cannot be read from here.`
          )
        } else {
          made.push(createCanvasObject("text", point, { text: spec.text }))
        }
      }
      if (!made.length) return
      setObjects((previous) => [...previous, ...made])
      setSelection(made.map((item) => objectKey(item.id)))
    },
    [projectRoots]
  )
  const formatTarget = useMemo(
    () => liveObjects.find((item) => item.id === selectedObject) ?? null,
    [liveObjects, selectedObject]
  )
  const readTransfer = useCallback(
    (data: DataTransfer | null) =>
      data
        ? canvasDropSpecs({
            files: [...data.files],
            text: data.getData("text/plain"),
            uriList: data.getData("text/uri-list"),
          })
        : [],
    []
  )
  /** The board area on screen, in board coordinates. */
  const viewRect = useCallback(() => {
    const rect = canvasRef.current?.getBoundingClientRect()
    if (!rect) return null
    return {
      x: -pan.x / zoom,
      y: -pan.y / zoom,
      width: rect.width / zoom,
      height: rect.height / zoom,
    }
  }, [pan, zoom])
  /** The last copy made here, for a paste whose own format did not survive. */
  const lastCopy = useRef<{ text: string; clip: CanvasClipboard } | null>(null)
  /** Pastes of one copy step down and right, so each lands in view. */
  const pasteStep = useRef(0)
  const pasteClip = useCallback(
    (clip: CanvasClipboard, at?: CanvasPoint) => {
      const bounds = boundsOf([...clip.objects, ...clip.notes])
      if (!bounds) return
      if (at) {
        insertClipboard(clip, { x: at.x - bounds.x, y: at.y - bounds.y })
        return
      }
      pasteStep.current += 1
      const view = viewRect()
      if (view && !rectsTouch(bounds, view)) {
        // Copied somewhere out of sight: bring it to the middle of the view.
        insertClipboard(clip, {
          x: view.x + view.width / 2 - (bounds.x + bounds.width / 2),
          y: view.y + view.height / 2 - (bounds.y + bounds.height / 2),
        })
        return
      }
      const step = 24 * pasteStep.current
      insertClipboard(clip, { x: step, y: step })
    },
    [insertClipboard, viewRect]
  )
  /**
   * Copy, cut and paste on the board. The listeners are on the window
   * because the canvas is a div, not a field: without them the keys would
   * only ever reach whatever text input happened to have the caret.
   */
  useEffect(() => {
    /** Whether the keys are the board's: it has focus and nothing types. */
    const boardHasKeys = () => {
      const viewport = canvasRef.current
      if (!viewport) return false
      const active = document.activeElement
      if (isEditingInside(viewport, active)) return false
      return !active || active === document.body || viewport.contains(active)
    }
    /** Selected words in a note still copy as words. */
    const copyable = () =>
      boardHasKeys() &&
      selectionRef.current.length > 0 &&
      !window.getSelection()?.toString()
    // Chromium only runs Copy and Cut without selected text when this is
    // cancelled first.
    const allow = (event: Event) => {
      if (copyable()) event.preventDefault()
    }
    const onCopy = (event: ClipboardEvent) => {
      if (!copyable() || !event.clipboardData) return
      const clip = clipOf(selectionRef.current)
      if (!clip) return
      event.preventDefault()
      const count = clip.objects.length + clip.notes.length
      const text =
        clipboardText(clip.objects, clip.notes) ||
        `${count} canvas ${count === 1 ? "item" : "items"}`
      event.clipboardData.setData(CANVAS_CLIPBOARD_TYPE, JSON.stringify(clip))
      event.clipboardData.setData("text/plain", text)
      lastCopy.current = { text, clip }
      setClipboardReady(true)
      // A cut pastes back where it was; a copy steps aside from itself.
      pasteStep.current = event.type === "cut" ? -1 : 0
      if (event.type === "cut") removeSelection()
    }
    const onPaste = (event: ClipboardEvent) => {
      if (!boardHasKeys()) return
      const data = event.clipboardData
      const own = data?.getData(CANVAS_CLIPBOARD_TYPE)
      let clip: CanvasClipboard | null = own ? readClipboard(own) : null
      // Some paths drop the board's own format and keep only the words;
      // words matching the last copy made here still paste as the board.
      const last = lastCopy.current
      if (
        !own &&
        last &&
        data &&
        !data.files.length &&
        data.getData("text/plain") === last.text
      )
        clip = last.clip
      if (clip) {
        event.preventDefault()
        pasteClip(clip)
        return
      }
      const specs = readTransfer(data)
      if (!specs.length) return
      event.preventDefault()
      void applyDropSpecs(specs, placeAt(OBJECT_SIZES.image))
    }
    window.addEventListener("beforecopy", allow)
    window.addEventListener("beforecut", allow)
    window.addEventListener("copy", onCopy)
    window.addEventListener("cut", onCopy)
    window.addEventListener("paste", onPaste)
    return () => {
      window.removeEventListener("beforecopy", allow)
      window.removeEventListener("beforecut", allow)
      window.removeEventListener("copy", onCopy)
      window.removeEventListener("cut", onCopy)
      window.removeEventListener("paste", onPaste)
    }
  }, [
    applyDropSpecs,
    placeAt,
    readTransfer,
    clipOf,
    removeSelection,
    pasteClip,
  ])
  const noteTargets = useMemo(
    () =>
      visible.map((placement) => ({
        threadId: placement.threadId,
        label:
          threads.find((thread) => thread.id === placement.threadId)?.title ||
          "Chat",
      })),
    [visible, threads]
  )
  const addNote = useCallback(() => {
    const point = placeAt({
      width: NOTE_DEFAULT_WIDTH,
      height: NOTE_DEFAULT_HEIGHT,
    })
    const made = createCanvasNote(point)
    setNotes((previous) => [...previous, made])
    setFreshNote(made.id)
    setSelection([])
  }, [placeAt])
  const duplicateNoteById = useCallback((id: string) => {
    setNotes((previous) => {
      const source = previous.find((item) => item.id === id)
      return source ? [...previous, duplicateNote(source)] : previous
    })
  }, [])
  const changeNote = useCallback((next: CanvasNote) => {
    setNotes((previous) =>
      previous.map((item) => (item.id === next.id ? next : item))
    )
  }, [])
  const removeNote = useCallback((id: string) => {
    setNotes((previous) => previous.filter((item) => item.id !== id))
    setConnections((previous) => removeAnchor(previous, { kind: "note", id }))
    setSelection((current) => current.filter((key) => key !== noteKey(id)))
  }, [])
  const attachNote = useCallback(
    (id: string, threadId: string) => {
      const card = cardPoints.get(threadId)
      if (!card) return
      setNotes((previous) =>
        previous.map((item) =>
          item.id === id ? pinNote(item, card, threadId, cardPoints) : item
        )
      )
    },
    [cardPoints]
  )
  const detachNote = useCallback(
    (id: string) => {
      setNotes((previous) =>
        previous.map((item) =>
          item.id === id ? unpinNote(item, cardPoints) : item
        )
      )
    },
    [cardPoints]
  )
  const remove = useCallback((threadId: string) => {
    setPlacements((previous) =>
      previous.map((item) =>
        item.threadId === threadId ? { ...item, hidden: true } : item
      )
    )
    setConnections((previous) =>
      removeAnchor(previous, { kind: "card", id: threadId })
    )
  }, [])
  const pickElement = useCallback(
    (threadId: string, picked: SelectedElement) => {
      const element = normalizeBrowserElement(picked)
      if (!element) return
      if (!useBrowserContextStore.getState().add(threadId, element))
        toast.info(
          `You can select up to ${MAX_BROWSER_ELEMENTS} elements per message`
        )
      openChat(threadId)
    },
    [openChat]
  )
  const shortcut = useCallback(
    (key: string) => {
      if (key === "canvas-zoom-start") beginZoomGesture()
      else if (key === "canvas-pan-start") beginPanGesture()
      else if (key === "zoom-in") zoomIn()
      else if (key === "zoom-out") zoomOut()
      else if (key === "zoom-reset") fit()
    },
    [zoomIn, zoomOut, fit, beginZoomGesture, beginPanGesture]
  )

  const addProject = () => {
    insertionPoint.current = null
    setPickerOpen(true)
  }
  // Same batch the editor's preview sends: the buffered style edits become a
  // change request in the inspected card's own chat.
  const sendCssToAI = () => {
    const store = useCanvasPreviewStore.getState()
    const focus = store.focus
    if (!focus) return
    const changes = store.takeCssChanges()
    if (changes.length === 0) return
    const chat = useChatStore.getState()
    dispatchComposerDraftRestoreAfterSubmit({
      threadId: focus.threadId,
      text: [
        chat.getDraft(focus.threadId),
        cssChangesPrompt(changes, focus.pageUrl),
      ]
        .filter(Boolean)
        .join("\n\n"),
    })
    openChat(focus.threadId)
  }
  return (
    <section
      data-project-canvas
      className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background"
    >
      <ContextMenu.Root modal={false}>
        <ContextMenu.Trigger asChild>
          <div
            ref={canvasRef}
            data-canvas-viewport
            tabIndex={0}
            aria-label="Project canvas"
            className="relative min-h-0 flex-1 overflow-hidden outline-none"
            style={gridStyle}
            onPointerDown={(event) => {
              if (event.target === event.currentTarget) {
                event.currentTarget.focus()
                // Bare canvas under the select tool sweeps a selection
                // rectangle; with Shift it adds to what is picked.
                if (
                  event.button === 0 &&
                  tool === "select" &&
                  !panActive &&
                  !zoomHeld
                ) {
                  marqueeBase.current = event.shiftKey
                    ? selectionRef.current
                    : []
                  marquee.begin(event)
                }
              }
              // A press on bare canvas drops the selection, as it does in
              // every other board.
              if (
                !event.shiftKey &&
                event.target instanceof Element &&
                !event.target.closest(KEEPS_SELECTION)
              ) {
                setSelection([])
                setEditingObject(null)
              }
            }}
            onDragOver={(event) => {
              if (
                !event.dataTransfer?.types.some((type) =>
                  ["Files", "text/uri-list", "text/plain"].includes(type)
                )
              )
                return
              event.preventDefault()
              event.dataTransfer.dropEffect = "copy"
            }}
            onDrop={(event) => {
              const specs = readTransfer(event.dataTransfer)
              if (!specs.length) return
              event.preventDefault()
              const rect = event.currentTarget.getBoundingClientRect()
              void applyDropSpecs(
                specs,
                screenToCanvas(
                  { x: event.clientX, y: event.clientY },
                  { x: rect.left, y: rect.top },
                  pan,
                  zoom
                )
              )
            }}
            onPointerDownCapture={(event) => {
              if (!event.ctrlKey && !event.metaKey && !event.altKey) return
              if (!(event.target as Element).closest("[data-canvas-project]"))
                return
              event.preventDefault()
              event.stopPropagation()
              if (event.ctrlKey || event.metaKey) beginZoomGesture()
              else beginPanGesture()
            }}
            onContextMenu={(event) => {
              if (
                zoomHeld ||
                panActive ||
                (event.target as Element).closest(
                  "[data-canvas-project],[data-canvas-controls],[data-canvas-note]"
                )
              ) {
                event.preventDefault()
                return
              }
              const rect = event.currentTarget.getBoundingClientRect()
              insertionPoint.current = screenToCanvas(
                { x: event.clientX, y: event.clientY },
                { x: rect.left, y: rect.top },
                pan,
                zoom
              )
            }}
            onClickCapture={(event) => {
              if (!event.ctrlKey && !event.metaKey && !event.altKey) return
              if (!(event.target as Element).closest("[data-canvas-project]"))
                return
              event.preventDefault()
              event.stopPropagation()
            }}
            onKeyDown={(event) => {
              if (
                event.nativeEvent.isComposing ||
                (event.target as Element).closest(
                  "input,textarea,select,[contenteditable]:not([contenteditable=false]),[role=textbox],[role=dialog]"
                )
              )
                return
              if (event.ctrlKey || event.metaKey) {
                const lower = event.key.toLowerCase()
                if (lower === "z" || lower === "y") {
                  event.preventDefault()
                  if (lower === "y" || event.shiftKey) boardHistory.redo()
                  else boardHistory.undo()
                  return
                }
                if (lower === "d" && selection.length) {
                  event.preventDefault()
                  duplicateKeys(selection)
                  return
                }
                if (
                  event.shiftKey &&
                  selection.length &&
                  (event.code === "BracketRight" ||
                    event.code === "BracketLeft")
                ) {
                  event.preventDefault()
                  restackSelection(
                    event.code === "BracketRight" ? "front" : "back"
                  )
                  return
                }
                if (event.key === "+" || event.key === "=") {
                  event.preventDefault()
                  zoomIn()
                } else if (event.key === "-") {
                  event.preventDefault()
                  zoomOut()
                } else if (event.key === "0") {
                  event.preventDefault()
                  fit()
                } else if (event.key.toLowerCase() === "a") {
                  // Nothing out here is text, so a select-all picks what is
                  // on the board instead of lighting up the app chrome.
                  event.preventDefault()
                  selectAll()
                }
              } else if (!event.altKey) {
                const key = event.key.toLowerCase()
                const nudge = event.shiftKey ? 10 : 1
                const arrows: Record<string, [number, number]> = {
                  arrowleft: [-nudge, 0],
                  arrowright: [nudge, 0],
                  arrowup: [0, -nudge],
                  arrowdown: [0, nudge],
                }
                if (arrows[key]) {
                  if (!selection.length) return
                  event.preventDefault()
                  nudgeSelection(...arrows[key])
                } else if (key === "escape") {
                  if (!selection.length) return
                  event.preventDefault()
                  setSelection([])
                  setEditingObject(null)
                } else if (key === "enter") {
                  const target = objectsRef.current.find(
                    (item) => item.id === selectedObject
                  )
                  if (!target || target.locked) return
                  event.preventDefault()
                  setEditingObject(target.id)
                } else if (key === "delete" || key === "backspace") {
                  if (!selection.length) return
                  event.preventDefault()
                  removeSelection()
                } else if (key === "v") {
                  event.preventDefault()
                  setTool("select")
                  canvasRef.current?.focus({ preventScroll: true })
                } else if (key === "h") {
                  event.preventDefault()
                  setTool("hand")
                  canvasRef.current?.focus({ preventScroll: true })
                } else if (key === "t") {
                  event.preventDefault()
                  addObject(event.shiftKey ? "task" : "text")
                } else if (key === "r") {
                  event.preventDefault()
                  addObject("shape")
                } else if (key === "f") {
                  event.preventDefault()
                  // With something picked, F wraps it in a frame.
                  if (selection.length) frameSelection()
                  else addObject("frame")
                } else if (key === "n") {
                  event.preventDefault()
                  addNote()
                } else if (key === "e") {
                  event.preventDefault()
                  addObject("embed")
                } else if (key === "i") {
                  event.preventDefault()
                  filePicker.current?.click()
                }
              }
            }}
          >
            <div
              data-canvas-stage
              inert={zoomHeld || panActive}
              className="absolute top-0 left-0"
              style={stageStyle}
              onPointerOver={(event) => {
                // Whatever the pointer is over decides whose pull handles
                // show. The order matches the painting order, innermost
                // first, so a note lying on a card wins.
                const target = event.target as Element
                const handle = target.closest("[data-connect-handle]")
                if (handle) {
                  setHoveredItem(handle.getAttribute("data-connect-handle"))
                  return
                }
                const note = target.closest("[data-canvas-note]")
                if (note) {
                  setHoveredItem(
                    `note:${note.getAttribute("data-canvas-note")}`
                  )
                  return
                }
                const object = target.closest("[data-canvas-object]")
                if (object) {
                  setHoveredItem(
                    `object:${object.getAttribute("data-canvas-object")}`
                  )
                  return
                }
                const card = target.closest("[data-canvas-project]")
                setHoveredItem(
                  card
                    ? `card:${card.getAttribute("data-canvas-project")}`
                    : null
                )
              }}
              onPointerLeave={() => setHoveredItem(null)}
              onPointerDownCapture={(event) => touchGuest(event.target)}
              onFocusCapture={(event) => touchGuest(event.target)}
            >
              <CanvasConnectionLayer
                geometries={geometries}
                tethers={connectors}
                items={items}
                hovered={
                  panActive || drag.preview || noteDrag.preview
                    ? null
                    : hoveredItem
                }
                selected={
                  selection.length === 1 && !dragLead ? selection[0] : null
                }
                draft={connectDrag.draft}
                onBeginConnect={connectDrag.begin}
                onRemove={disconnect}
              />
              <CanvasGuestStatesContext.Provider value={liveGuests.states}>
                {visible.map((placement) => {
                  const point =
                    drag.preview?.threadId === placement.threadId
                      ? drag.preview
                      : placement
                  return (
                    <div
                      key={placement.threadId}
                      data-canvas-position={placement.threadId}
                      className="absolute top-0 left-0"
                      style={{
                        transform: `translate(${point.x}px, ${point.y}px)`,
                        width: canvasProjectSize(settings[placement.threadId])
                          .width,
                      }}
                    >
                      <CanvasProjectFrame
                        providers={providers}
                        placement={placement}
                        active={placement.threadId === activeThreadId}
                        panActive={tool === "hand" || Boolean(drag.preview)}
                        onOpenChat={openChat}
                        onRemove={remove}
                        onMoveStart={drag.begin}
                        onMove={move}
                        onElementSelected={pickElement}
                        onShortcut={shortcut}
                        zoom={zoom}
                      />
                    </div>
                  )
                })}
                {paintOrder(liveObjects).map((object) => (
                  <div
                    key={object.id}
                    data-canvas-object-position={object.id}
                    className="absolute top-0 left-0"
                    style={{
                      transform: `translate(${object.x}px, ${object.y}px)`,
                    }}
                  >
                    <CanvasObjectCard
                      object={object}
                      selected={selectedKeys.has(objectKey(object.id))}
                      grouped={
                        selection.length > 1 &&
                        selectedKeys.has(objectKey(object.id))
                      }
                      editing={editingObject === object.id}
                      panActive={tool === "hand" || Boolean(objectDrag.preview)}
                      zoom={zoom}
                      onSelect={(id, additive) => {
                        const key = objectKey(id)
                        collapseOnClick.current = null
                        if (additive) {
                          setSelection((current) =>
                            toggleSelection(current, key)
                          )
                          setEditingObject(null)
                        } else if (
                          selection.length > 1 &&
                          selectedKeys.has(key)
                        ) {
                          // Kept for a drag of the lot; a click without
                          // one picks this alone when it lets go.
                          collapseOnClick.current = key
                        } else {
                          setSelection((current) =>
                            current.length === 1 && current[0] === key
                              ? current
                              : [key]
                          )
                          setEditingObject((current) =>
                            current === id ? current : null
                          )
                        }
                        // Keys go to the board, so Delete, the arrows and
                        // the shortcuts act on what was just picked.
                        if (editingObject !== id)
                          canvasRef.current?.focus({ preventScroll: true })
                      }}
                      onEdit={(id) => {
                        setEditingObject(id)
                        if (id) setSelection([objectKey(id)])
                      }}
                      onChange={changeObject}
                      onMoveStart={(event, origin) =>
                        objectDrag.begin(event, {
                          threadId: object.id,
                          ...origin,
                        })
                      }
                    />
                  </div>
                ))}
              </CanvasGuestStatesContext.Provider>
              {liveNotes.map((note) => {
                const point = resolveNotePosition(note, cardPoints)
                return (
                  <div
                    key={note.id}
                    data-canvas-note-position={note.id}
                    className="absolute top-0 left-0"
                    style={{
                      transform: `translate(${point.x}px, ${point.y}px)`,
                    }}
                  >
                    <CanvasNoteCard
                      note={note}
                      origin={point}
                      targets={noteTargets}
                      panActive={tool === "hand" || Boolean(noteDrag.preview)}
                      zoom={zoom}
                      autoFocus={note.id === freshNote}
                      selected={selectedKeys.has(noteKey(note.id))}
                      onSelect={selectNote}
                      onChange={changeNote}
                      onRemove={removeNote}
                      onDuplicate={duplicateNoteById}
                      onMoveStart={(event, origin) =>
                        noteDrag.begin(event, { threadId: note.id, ...origin })
                      }
                      onPin={attachNote}
                      onUnpin={detachNote}
                    />
                  </div>
                )
              })}
              {selectionBounds && !marquee.rect && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute rounded-lg border border-primary/45"
                  style={{
                    left: selectionBounds.x - 6 / zoom,
                    top: selectionBounds.y - 6 / zoom,
                    width: selectionBounds.width + 12 / zoom,
                    height: selectionBounds.height + 12 / zoom,
                    borderWidth: 1 / zoom,
                  }}
                />
              )}
              {snapGuides.map((guide) => (
                <div
                  key={`${guide.axis}:${guide.at}`}
                  data-canvas-snap-guide={guide.axis}
                  aria-hidden="true"
                  className="pointer-events-none absolute bg-primary"
                  style={
                    guide.axis === "x"
                      ? {
                          left: guide.at - 0.5 / zoom,
                          top: guide.from,
                          width: 1 / zoom,
                          height: guide.to - guide.from,
                        }
                      : {
                          left: guide.from,
                          top: guide.at - 0.5 / zoom,
                          width: guide.to - guide.from,
                          height: 1 / zoom,
                        }
                  }
                />
              ))}
              {marquee.rect && (
                <div
                  data-canvas-marquee
                  aria-hidden="true"
                  className="pointer-events-none absolute rounded-[2px] border border-primary/70 bg-primary/[0.06]"
                  style={{
                    left: marquee.rect.x,
                    top: marquee.rect.y,
                    width: marquee.rect.width,
                    height: marquee.rect.height,
                    borderWidth: 1 / zoom,
                  }}
                />
              )}
            </div>
            {/* Only a truly empty board, not one holding notes or objects. */}
            {!visible.length && !notes.length && !objects.length && (
              <div className="pointer-events-none absolute inset-0 grid place-items-center">
                <div
                  className="pointer-events-auto max-w-xs space-y-3 text-center"
                  data-canvas-controls
                  data-empty-canvas=""
                >
                  <p className="text-sm font-medium">Your project canvas</p>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    Bring a repo or chat onto the canvas to connect its live
                    preview.
                  </p>
                  <button
                    type="button"
                    onClick={addProject}
                    className="rounded-lg border border-border bg-card px-3 py-2 text-xs hover:bg-muted"
                  >
                    Add your first project
                  </button>
                </div>
              </div>
            )}
            {(panActive || zoomHeld) && (
              <div
                data-canvas-navigation={zoomHeld ? "zoom" : "pan"}
                aria-hidden="true"
                className={cn(
                  "absolute inset-0 z-30 touch-none",
                  zoomHeld
                    ? "cursor-zoom-in"
                    : isPanning
                      ? "cursor-grabbing"
                      : "cursor-grab"
                )}
                {...(zoomHeld
                  ? {
                      onPointerDown: (
                        event: React.PointerEvent<HTMLDivElement>
                      ) => {
                        event.preventDefault()
                        canvasRef.current?.focus({ preventScroll: true })
                      },
                    }
                  : panHandlers)}
              />
            )}
            {drag.preview && (
              <div
                data-canvas-drag-overlay
                aria-hidden="true"
                className="fixed inset-0 z-50 cursor-grabbing touch-none"
                {...drag.overlayProps}
              />
            )}
            {noteDrag.preview && (
              <div
                data-canvas-drag-overlay="note"
                aria-hidden="true"
                className="fixed inset-0 z-50 cursor-grabbing touch-none"
                {...noteDrag.overlayProps}
              />
            )}
            {objectDrag.preview && (
              <div
                data-canvas-drag-overlay="object"
                aria-hidden="true"
                className="fixed inset-0 z-50 cursor-grabbing touch-none"
                {...objectDrag.overlayProps}
              />
            )}
            {marquee.rect && (
              <div
                data-canvas-drag-overlay="marquee"
                aria-hidden="true"
                className="fixed inset-0 z-50 cursor-crosshair touch-none"
                {...marquee.overlayProps}
              />
            )}
            {connectDrag.draft && (
              <div
                data-canvas-drag-overlay="connection"
                aria-hidden="true"
                className="fixed inset-0 z-50 cursor-crosshair touch-none"
                {...connectDrag.overlayProps}
              />
            )}
            {selectionBounds && !dragLead && !marquee.rect && (
              <CanvasSelectionBar
                count={selection.length}
                left={Math.max(12, pan.x + selectionBounds.x * zoom)}
                top={Math.max(46, pan.y + selectionBounds.y * zoom - 14)}
                canArrange={movableRects.length > 1}
                canDistribute={movableRects.length > 2}
                onAlign={alignSelection}
                onDistribute={distributeSelection}
                onFrame={frameSelection}
                onDuplicate={() => duplicateKeys(selection)}
                onRemove={removeSelection}
                onClear={() => {
                  setSelection([])
                  canvasRef.current?.focus({ preventScroll: true })
                }}
              />
            )}
            {formatTarget && !objectDrag.preview && !marquee.rect && (
              <CanvasFormatBar
                object={formatTarget}
                left={Math.max(12, pan.x + formatTarget.x * zoom)}
                top={Math.max(46, pan.y + formatTarget.y * zoom - 8)}
                canFit={frameHolds(formatTarget.id).length > 0}
                onChange={changeObject}
                onDuplicate={duplicateObject}
                onRemove={removeObject}
                onRestack={restackObject}
                onFit={fitFrameToContents}
              />
            )}
            <div
              data-canvas-controls
              className="absolute top-3 left-3 z-40 flex max-w-[calc(100%-24px)] flex-wrap items-center gap-1 rounded-xl border border-border/60 bg-card/95 px-1.5 py-1 shadow-xl backdrop-blur-sm"
            >
              <ToolButton
                active={!panActive}
                title="Select (V)"
                onClick={() => {
                  setTool("select")
                  canvasRef.current?.focus({ preventScroll: true })
                }}
              >
                <MousePointer2Icon className="size-3.5" />
              </ToolButton>
              <ToolButton
                active={panActive}
                title="Hand — pan the canvas (H, or hold Alt / Space)"
                onClick={() => {
                  setTool("hand")
                  canvasRef.current?.focus({ preventScroll: true })
                }}
              >
                <HandIcon className="size-3.5" />
              </ToolButton>
              <ToolbarDivider />
              <ToolButton
                title={`Undo (${MOD_KEY}Z)`}
                disabled={!boardHistory.canUndo}
                onClick={() => {
                  boardHistory.undo()
                  canvasRef.current?.focus({ preventScroll: true })
                }}
              >
                <Undo2Icon className="size-3.5" />
              </ToolButton>
              <ToolButton
                title={`Redo (${MOD_KEY}Shift+Z)`}
                disabled={!boardHistory.canRedo}
                onClick={() => {
                  boardHistory.redo()
                  canvasRef.current?.focus({ preventScroll: true })
                }}
              >
                <Redo2Icon className="size-3.5" />
              </ToolButton>
              <ToolButton
                active={snapping}
                title="Snap to other things while dragging"
                onClick={() => setSnapping((on) => !on)}
              >
                <MagnetIcon className="size-3.5" />
              </ToolButton>
              <ToolbarDivider />
              <button
                type="button"
                onClick={addProject}
                className="flex h-7 items-center gap-1.5 rounded-md px-2 text-[11px] font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
              >
                <PlusIcon className="size-3.5" />
                Add project
              </button>
              <ToolbarDivider />
              <ToolButton title="Sticky note (N)" onClick={addNote}>
                <StickyNoteIcon className="size-3.5" />
              </ToolButton>
              <ToolButton title="Text (T)" onClick={() => addObject("text")}>
                <TypeIcon className="size-3.5" />
              </ToolButton>
              <ToolButton title="Shape (R)" onClick={() => addObject("shape")}>
                <SquareIcon className="size-3.5" />
              </ToolButton>
              <ToolButton
                title="Task card (Shift T)"
                onClick={() => addObject("task")}
              >
                <SquareCheckBigIcon className="size-3.5" />
              </ToolButton>
              <ToolButton title="Frame (F)" onClick={() => addObject("frame")}>
                <FrameIcon className="size-3.5" />
              </ToolButton>
              <ToolButton
                title="Image (I) — or just paste one"
                onClick={() => filePicker.current?.click()}
              >
                <ImageIcon className="size-3.5" />
              </ToolButton>
              <ToolButton
                title="Embed a page (E) — or paste a link"
                onClick={() => addObject("embed")}
              >
                <GlobeIcon className="size-3.5" />
              </ToolButton>
              <span className="px-2 text-[10px] text-muted-foreground tabular-nums">
                {visible.length} {visible.length === 1 ? "project" : "projects"}
              </span>
              <ToolbarDivider />
              <SelectBrowseToggle
                selectionMode={selectionMode}
                onToggle={() => setSelectionMode(!selectionMode)}
                available={hasElectronApi()}
              />
              <ToolButton
                active={inspectorOpen}
                title="Elements — inspect and edit the focused preview"
                onClick={() => setInspectorOpen(!inspectorOpen)}
              >
                {inspectorOpen ? (
                  <PanelLeftCloseIcon className="size-3.5" />
                ) : (
                  <PanelLeftOpenIcon className="size-3.5" />
                )}
              </ToolButton>
              {pendingCssChanges > 0 && (
                <button
                  type="button"
                  onClick={sendCssToAI}
                  className="flex h-7 items-center gap-1.5 rounded-md bg-primary px-2 text-[11px] font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <SparklesIcon className="size-3.5" />
                  Send to AI
                  <span className="rounded bg-primary-foreground/20 px-1 text-[10px] tabular-nums">
                    {pendingCssChanges}
                  </span>
                </button>
              )}
            </div>
            <div
              data-canvas-controls
              className="absolute right-3 bottom-3 z-40 flex items-center gap-0.5 rounded-lg border border-border/60 bg-card/95 px-1 py-0.5 shadow-lg backdrop-blur-sm"
            >
              <ToolButton title="Fit all projects (Ctrl 0)" onClick={fit}>
                <MaximizeIcon className="size-3.5" />
              </ToolButton>
              <ToolbarDivider />
              <ToolButton title="Zoom out (Ctrl -)" onClick={zoomOut}>
                <MinusIcon className="size-3.5" />
              </ToolButton>
              <button
                type="button"
                onClick={() => zoomTo(1)}
                title="Reset to 100%"
                className="h-6 min-w-12 rounded-md font-mono text-[11px] hover:bg-muted"
              >
                {Math.round(zoom * 100)}%
              </button>
              <ToolButton title="Zoom in (Ctrl +)" onClick={zoomIn}>
                <PlusIcon className="size-3.5" />
              </ToolButton>
            </div>
          </div>
        </ContextMenu.Trigger>
        <ContextMenu.Portal>
          <ContextMenu.Content
            className={cn(MENU_PANEL, "z-50 min-w-48 text-foreground")}
          >
            <ContextMenu.Item
              className={cn(
                MENU_ITEM,
                "flex cursor-default items-center outline-none data-highlighted:bg-accent"
              )}
              onSelect={() => setPickerOpen(true)}
            >
              <PlusIcon />
              Add repo or chat here
            </ContextMenu.Item>
            <ContextMenu.Item
              className={cn(
                MENU_ITEM,
                "flex cursor-default items-center outline-none data-highlighted:bg-accent"
              )}
              onSelect={addNote}
            >
              <StickyNoteIcon />
              Add note here
            </ContextMenu.Item>
            <ContextMenu.Item
              className={cn(
                MENU_ITEM,
                "flex cursor-default items-center outline-none data-highlighted:bg-accent"
              )}
              onSelect={() => addObject("text")}
            >
              <TypeIcon />
              Add text here
            </ContextMenu.Item>
            <ContextMenu.Item
              className={cn(
                MENU_ITEM,
                "flex cursor-default items-center outline-none data-highlighted:bg-accent"
              )}
              onSelect={() => addObject("shape")}
            >
              <SquareIcon />
              Add shape here
            </ContextMenu.Item>
            <ContextMenu.Item
              className={cn(
                MENU_ITEM,
                "flex cursor-default items-center outline-none data-highlighted:bg-accent"
              )}
              onSelect={() => addObject("task")}
            >
              <SquareCheckBigIcon />
              Add task here
            </ContextMenu.Item>
            <ContextMenu.Item
              className={cn(
                MENU_ITEM,
                "flex cursor-default items-center outline-none data-highlighted:bg-accent"
              )}
              onSelect={() => addObject("frame")}
            >
              <FrameIcon />
              Add frame here
            </ContextMenu.Item>
            <ContextMenu.Item
              className={cn(
                MENU_ITEM,
                "flex cursor-default items-center outline-none data-highlighted:bg-accent"
              )}
              onSelect={() => {
                // The picker has to open from the click, not from the menu's
                // unmount, or the browser treats it as an unprompted dialog.
                const point = insertionPoint.current
                queueMicrotask(() => {
                  insertionPoint.current = point
                  filePicker.current?.click()
                })
              }}
            >
              <ImageIcon />
              Add image here…
            </ContextMenu.Item>
            <ContextMenu.Item
              className={cn(
                MENU_ITEM,
                "flex cursor-default items-center outline-none data-highlighted:bg-accent"
              )}
              onSelect={() => addObject("embed")}
            >
              <GlobeIcon />
              Embed a page here
            </ContextMenu.Item>
            <ContextMenu.Item
              className={cn(
                MENU_ITEM,
                "flex cursor-default items-center outline-none data-highlighted:bg-accent"
              )}
              onSelect={fit}
            >
              <MaximizeIcon />
              Fit all projects
            </ContextMenu.Item>
            <ContextMenu.Separator className={MENU_SEPARATOR} />
            {clipboardReady && (
              <ContextMenu.Item
                className={cn(
                  MENU_ITEM,
                  "flex cursor-default items-center outline-none data-highlighted:bg-accent"
                )}
                onSelect={() => {
                  const copied = lastCopy.current
                  const point = insertionPoint.current
                  insertionPoint.current = null
                  if (copied) pasteClip(copied.clip, point ?? undefined)
                }}
              >
                <ClipboardPasteIcon />
                Paste here
              </ContextMenu.Item>
            )}
            <ContextMenu.Item
              className={cn(
                MENU_ITEM,
                "flex cursor-default items-center outline-none data-highlighted:bg-accent"
              )}
              onSelect={selectAll}
            >
              <SquareDashedMousePointerIcon />
              Select all
            </ContextMenu.Item>
          </ContextMenu.Content>
        </ContextMenu.Portal>
      </ContextMenu.Root>
      <input
        ref={filePicker}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(event) => {
          const files = [...(event.target.files ?? [])]
          event.target.value = ""
          if (!files.length) return
          void applyDropSpecs(
            canvasDropSpecs({ files }),
            placeAt(OBJECT_SIZES.image)
          )
        }}
      />
      <CanvasProjectPicker
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        attachedIds={visible.map((item) => item.threadId)}
        onAttach={attach}
      />
    </section>
  )
}
