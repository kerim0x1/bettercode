import { useMemo, useRef } from "react"
import type { NativeScrollEvent, NativeSyntheticEvent } from "react-native"

type ScrollEvent = NativeSyntheticEvent<NativeScrollEvent>

/** Closer to the end than this counts as being there. */
const END_MARGIN = 80

function isAtEnd({ nativeEvent }: ScrollEvent): boolean {
  const { contentOffset, contentSize, layoutMeasurement } = nativeEvent
  return (
    contentOffset.y + layoutMeasurement.height >=
    contentSize.height - END_MARGIN
  )
}

/**
 * Whether a list that grows should stay at its end: until the reader scrolls
 * up, and again once they are back there. `current` can be set by the screen
 * too; `handlers` go on the list.
 */
export function useFollowEnd() {
  const following = useRef(true)
  const dragging = useRef(false)
  const lastOffset = useRef(0)
  const handlers = useMemo(
    () => ({
      // At once: a slow drag starts within the margin, and the next piece of
      // the reply would pull the list out of the reader's hand.
      onScrollBeginDrag: () => {
        dragging.current = true
        following.current = false
      },
      onScrollEndDrag: (event: ScrollEvent) => {
        dragging.current = false
        following.current = isAtEnd(event)
      },
      // The list's own scrolling to the end only moves down, so moving up is
      // the reader: a fling, the iOS status bar, a screen reader.
      onScroll: (event: ScrollEvent) => {
        const offset = event.nativeEvent.contentOffset.y
        if (!dragging.current) {
          if (isAtEnd(event)) following.current = true
          else if (offset < lastOffset.current) following.current = false
        }
        lastOffset.current = offset
      },
    }),
    []
  )
  return { following, handlers }
}
