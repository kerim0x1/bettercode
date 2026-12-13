import { useEffect, useState } from "react"
import {
  listProviderApps,
  type AppDirectoryPage,
} from "@/services/backend/providersApi"

type Page = NonNullable<AppDirectoryPage>
type Result = {
  key: string
  page: Page | null
  failed?: boolean
  offset: number
}

/** Search the already synchronized directory. Changing a filter must never
 * launch a fresh CLI process or show results from an earlier account. */
export function useProviderApps(
  id: string | null,
  snapshot: string,
  query: string,
  cwd?: string | null
) {
  const needle = query.trim().slice(0, 160)
  const key = JSON.stringify([id, snapshot, cwd, needle])
  const [next, setNext] = useState({ key, offset: 0 })
  if (next.key !== key) setNext({ key, offset: 0 })
  const [result, setResult] = useState<Result>()
  const offset = next.key === key ? next.offset : 0
  useEffect(() => {
    if (!id) return
    const controller = new AbortController()
    const { signal } = controller
    const fetchPage = () => {
      void listProviderApps(id, needle, offset, cwd, signal).then(
        (page) => {
          if (signal.aborted) return
          setResult((previous) => {
            if (!offset || !page || previous?.key !== key || !previous.page)
              return { key, page, offset }
            const unique = new Map(
              previous.page.items.map((row) => [row.id, row])
            )
            for (const app of page.items) unique.set(app.id, app)
            const items = [...unique.values()]
            // If a concurrently refreshed index shrank, do not request the
            // same empty page repeatedly.
            const total = items.length > offset ? page.total : items.length
            return { key, page: { items, total }, offset }
          })
        },
        () => {
          if (!signal.aborted)
            setResult((previous) => ({
              key,
              offset,
              failed: true,
              page: previous?.key === key && offset ? previous.page : null,
            }))
        }
      )
    }
    const timer = window.setTimeout(fetchPage, needle && !offset ? 160 : 0)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [key, id, needle, offset, cwd, next])
  const current = id && result?.key === key ? result : null
  const page = current?.page
  const count = page?.items.length ?? 0
  const loading = !!id && (!current || current.offset !== offset)
  return {
    page,
    loading,
    failed: current?.failed,
    more: !!page && count < page.total,
    loadMore: () => setNext({ key, offset: count }),
  }
}
