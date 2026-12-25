import { useEffect, useRef } from "react"

/**
 * Keeps the highlighted option of a listbox visible while the arrow keys move
 * it and the focus stays in a search field. Put the ref on the scrolling list
 * and highlight on mouse *move*: a row that scrolls under a resting pointer
 * also fires `mouseenter` and would take the highlight back.
 */
export function useSelectedOptionInView<T extends HTMLElement>(
  selectedIndex: number
) {
  const listRef = useRef<T>(null)
  useEffect(() => {
    listRef.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest" })
  }, [selectedIndex])
  return listRef
}
