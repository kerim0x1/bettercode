/** Both the add menu and command suggestions follow the actual input form.
 * A draft can grow, a pane can resize, and a new chat may have more room
 * below the editor. Keep the menu inside the viewport in each case. */
export function composerMenuPosition(box: DOMRect) {
  const above = box.top - 16
  const below = window.innerHeight - box.bottom - 16
  const top = above >= 156 || above >= below
  const width = Math.min(box.width, window.innerWidth - 16)
  const left = Math.max(8, Math.min(box.left, window.innerWidth - 8 - width))
  return {
    top,
    width,
    left,
    height: Math.max(64, top ? above : below),
  }
}

export function observeComposerPosition(
  form: HTMLFormElement,
  measure: () => void
) {
  const observer = new ResizeObserver(measure)
  observer.observe(form)
  const scroll = (e: Event) => {
    if (e.target instanceof Node && e.target.contains(form)) measure()
  }
  window.addEventListener("resize", measure)
  window.addEventListener("scroll", scroll, true)
  return () => {
    observer.disconnect()
    window.removeEventListener("resize", measure)
    window.removeEventListener("scroll", scroll, true)
  }
}
