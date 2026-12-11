import { useCallback, useEffect, useRef, useState } from "react"
import { getElectronApi } from "@/services/ipc-facade"

/** A web page served on this computer's localhost (desktop app only). */
export interface RunningDevServer {
  /** `http://localhost:<port>/` */
  url: string
  port: number
  /** The page's `<title>`, when it has one. */
  title: string | null
  processName: string | null
  /** Its process runs in the project folder or names a path in it. */
  inProject: boolean
}

/** The port a localhost URL points at, or null for any other address. */
export function localhostPort(url: string | null | undefined): number | null {
  if (!url) return null
  try {
    const parsed = new URL(url)
    if (!/^(?:localhost|127\.0\.0\.1|\[::1\])$/i.test(parsed.hostname)) {
      return null
    }
    return Number(parsed.port || (parsed.protocol === "https:" ? 443 : 80))
  } catch {
    return null
  }
}

/** The server the project's own process serves, lowest port first. */
export function projectDevServer(
  servers: readonly RunningDevServer[]
): RunningDevServer | null {
  return (
    servers
      .filter((server) => server.inProject)
      .sort((a, b) => a.port - b.port)[0] ?? null
  )
}

export interface RunningDevServersState {
  /** Null until the first scan answers. */
  servers: RunningDevServer[] | null
  scanning: boolean
  /** The desktop bridge can scan (not in the browser or remote mode). */
  supported: boolean
  refresh: () => void
}

/**
 * Running web servers, scanned now and then every `intervalMs` while the
 * window is visible (`null` scans only on `refresh`). The desktop shell
 * shares one scan between all callers for a few seconds.
 */
export function useRunningDevServers(
  projectPath: string | null,
  intervalMs: number | null
): RunningDevServersState {
  const supported = Boolean(getElectronApi()?.listDevServers)
  const [state, setState] = useState<{
    key: string | null
    servers: RunningDevServer[] | null
  }>({ key: projectPath, servers: null })
  const [scanning, setScanning] = useState(false)
  const generation = useRef(0)

  const scan = useCallback(() => {
    const api = getElectronApi()
    if (!api?.listDevServers) return
    const current = ++generation.current
    setScanning(true)
    void api
      .listDevServers({ projectPath })
      .then((servers) => {
        if (generation.current === current) {
          setState({ key: projectPath, servers })
        }
      })
      .catch(() => {
        // A failed scan keeps the last list; the next one tries again.
      })
      .finally(() => {
        if (generation.current === current) setScanning(false)
      })
  }, [projectPath])

  useEffect(() => {
    if (!supported) return
    scan()
    if (intervalMs === null) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") scan()
    }, intervalMs)
    return () => window.clearInterval(timer)
  }, [supported, scan, intervalMs])

  return {
    servers: state.key === projectPath ? state.servers : null,
    scanning,
    supported,
    refresh: scan,
  }
}
