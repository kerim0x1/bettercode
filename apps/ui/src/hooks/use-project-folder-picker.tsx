import { lazy, Suspense, useLayoutEffect, useRef, useState } from "react"
import { toast } from "@/lib/toast"
import {
  hasNativeFolderPicker,
  openWorkspace,
  pickFolder,
} from "@/services/backend/runtime"

const SystemBrowserDialog = lazy(() =>
  import("@/components/dialogs/system-browser-dialog").then((module) => ({
    default: module.SystemBrowserDialog,
  }))
)

/** The native picker registers the folder itself. The paired browser needs
 * the same registration after a path is chosen in the desktop file browser. */
export function useProjectFolderPicker(
  onPicked: (path: string) => void,
  scope: string | null | undefined | boolean,
  initialPath?: string
) {
  const [browsing, setBrowsing] = useState(false)
  const [picking, setPicking] = useState(false)
  const pending = useRef<symbol | null>(null)

  function close() {
    pending.current = null
    setBrowsing(false)
    setPicking(false)
  }
  useLayoutEffect(() => {
    close()
    return () => {
      // Ignore a late OS dialog or workspace request after switching chats.
      pending.current = null
    }
  }, [scope])

  async function pick(path?: string) {
    if (pending.current) return
    const id = Symbol()
    pending.current = id
    setPicking(true)
    try {
      const folder = path ? await openWorkspace(path) : await pickFolder()
      if (pending.current !== id || !folder) return
      setBrowsing(false)
      onPicked(folder)
    } catch (error) {
      if (pending.current === id)
        toast.error(
          error instanceof Error ? error.message : "Could not open the folder."
        )
    } finally {
      if (pending.current === id) {
        pending.current = null
        setPicking(false)
      }
    }
  }

  return {
    picking,
    browse: () => {
      if (hasNativeFolderPicker()) void pick()
      else setBrowsing(true)
    },
    browser: browsing && (
      <Suspense
        fallback={
          <span className="sr-only" role="status">
            Loading folders…
          </span>
        }
      >
        <SystemBrowserDialog
          open
          initialPath={initialPath}
          onOpenChange={(open) => {
            if (!open) close()
          }}
          onPathPicked={(path) => void pick(path)}
        />
      </Suspense>
    ),
  }
}
