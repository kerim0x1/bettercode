import { useEffect, useState } from "react"
import type {
  OpenEditorContentSearch,
  OpenEditorContentSearchInput,
} from "@/lib/editor-content-search"
import { searchOpenEditorsByRegex } from "@/lib/editor-regex-search"

const SEARCH_DEBOUNCE_MS = 180

export interface OpenEditorSearchState {
  readonly data: OpenEditorContentSearch
  readonly error: string | null
  /** The pattern still runs; `data` is empty until it is done. */
  readonly pending: boolean
}

export const NO_OPEN_EDITOR_SEARCH: OpenEditorSearchState = {
  data: { results: [], searchedPathKeys: new Set() },
  error: null,
  pending: false,
}
const PENDING: OpenEditorSearchState = {
  ...NO_OPEN_EDITOR_SEARCH,
  pending: true,
}

/**
 * The open editors' matches of a regular expression, searched off the UI
 * thread once typing pauses. An edit in an open file keeps the current matches
 * until the new ones are there; another pattern does not.
 */
export function useOpenEditorRegexSearch({
  enabled,
  projectPath,
  tabs,
  query,
  options,
}: OpenEditorContentSearchInput & { enabled: boolean }): OpenEditorSearchState {
  const [done, setDone] = useState<
    | (OpenEditorSearchState &
        Pick<OpenEditorContentSearchInput, "projectPath" | "query" | "options">)
    | null
  >(null)

  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    const finish = (result: Partial<OpenEditorSearchState>) => {
      if (controller.signal.aborted) return
      setDone({
        ...NO_OPEN_EDITOR_SEARCH,
        ...result,
        projectPath,
        query,
        options,
      })
    }
    const timer = setTimeout(() => {
      searchOpenEditorsByRegex(
        { projectPath, tabs, query, options },
        controller.signal
      ).then(
        (data) => finish({ data }),
        (error: unknown) =>
          finish({
            error: error instanceof Error ? error.message : String(error),
          })
      )
    }, SEARCH_DEBOUNCE_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [enabled, options, projectPath, query, tabs])

  if (!enabled) return NO_OPEN_EDITOR_SEARCH
  return done?.query === query &&
    done.options === options &&
    done.projectPath === projectPath
    ? done
    : PENDING
}
