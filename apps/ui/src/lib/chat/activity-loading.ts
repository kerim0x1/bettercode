import type { ThreadActivity } from "@betterc0de/schema"
import { loadThreadActivities } from "@/services/backend/chatApi"

const PAGE_SIZE = 200
/** As many activities as a chat keeps in memory (chat-store.ts). */
const MAX_ACTIVITIES = 1_000

export interface OpeningActivities {
  /**
   * What a chat opens with: its newest activities whole, the older ones as
   * their state. Requests, plans, tasks and sub-agent calls are complete
   * there, other tool calls are outlines.
   */
  readonly rows: ThreadActivity[]
  /**
   * Reads the older ones whole, page by page while `wanted` holds. Missing
   * when `rows` has everything.
   */
  readonly loadOlder?: (wanted: () => boolean) => Promise<ThreadActivity[]>
}

export async function loadOpeningActivities(
  threadId: string
): Promise<OpeningActivities> {
  const newest = await readPage(threadId, { limit: PAGE_SIZE })
  const cursor = newest.next
  if (!cursor) return { rows: newest.rows }

  const loadOlder = (wanted: () => boolean) =>
    loadOlderActivities(threadId, cursor, wanted)
  const state = await readPage(threadId, {
    limit: MAX_ACTIVITIES - PAGE_SIZE,
    cursor,
    kinds: "state",
  }).catch(() => null)
  // Without the state an open approval could be missing: wait for all rows.
  if (!state) {
    return { rows: [...(await loadOlder(() => true)), ...newest.rows] }
  }
  const rows = [...state.rows, ...newest.rows]
  // An older backend ignores `kinds` and has sent the whole rows. Only the
  // state itself leaves the cursor where it was.
  return state.next === cursor ? { rows, loadOlder } : { rows }
}

async function loadOlderActivities(
  threadId: string,
  from: string,
  wanted: () => boolean
): Promise<ThreadActivity[]> {
  const pages: ThreadActivity[][] = []
  let cursor: string | null = from
  for (
    let left = MAX_ACTIVITIES - PAGE_SIZE;
    cursor && left > 0 && wanted();
  ) {
    const page = await readPage(threadId, {
      limit: Math.min(PAGE_SIZE, left),
      cursor,
    })
    if (page.rows.length === 0) break
    pages.unshift(page.rows)
    left -= page.rows.length
    cursor = page.next
  }
  return pages.flat()
}

async function readPage(
  threadId: string,
  page: { limit: number; cursor?: string; kinds?: "state" }
): Promise<{ rows: ThreadActivity[]; next: string | null }> {
  const cursor: { next: string | null } = { next: null }
  const rows = await loadThreadActivities(threadId, {
    ...page,
    onNextCursor: (value) => {
      cursor.next = value
    },
  })
  return { rows, next: cursor.next }
}

/** Whether the chat still shows any of the activities it was opened with. */
export function showsOpeningActivities(
  current: readonly ThreadActivity[] | undefined,
  opening: ReadonlySet<ThreadActivity>
): boolean {
  return current?.some((activity) => opening.has(activity)) ?? false
}

/**
 * Puts the whole older rows in the place of what the chat was opened with. An
 * activity that was replaced since is newer than both and stays.
 */
export function withOlderActivities(
  current: readonly ThreadActivity[],
  opening: ReadonlySet<ThreadActivity>,
  older: readonly ThreadActivity[]
): ThreadActivity[] {
  const missing = new Map(older.map((activity) => [activity.id, activity]))
  const rows = current.map((activity) => {
    const whole = missing.get(activity.id)
    if (!whole) return activity
    missing.delete(activity.id)
    return opening.has(activity) ? whole : activity
  })
  return [...missing.values(), ...rows]
}
