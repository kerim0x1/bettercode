/** Searches the open editors for a regular expression (editor-regex-search.ts). */

import {
  buildOpenEditorContentSearch,
  type OpenEditorContentSearchInput,
} from "./editor-content-search"
import type { EditorRegexSearchReply } from "./editor-regex-search"

interface WorkerScope {
  postMessage(message: EditorRegexSearchReply): void
  onmessage:
    | ((event: MessageEvent<OpenEditorContentSearchInput>) => void)
    | null
}
const scope = self as unknown as WorkerScope

scope.onmessage = (event) => {
  try {
    scope.postMessage({ data: buildOpenEditorContentSearch(event.data) })
  } catch (error) {
    scope.postMessage({
      error: error instanceof Error ? error.message : String(error),
    })
  }
}
