/**
 * Let a panel be resized across embedded pages: a page takes the mouse events
 * over it, so the window misses the release and the drag never ends. Capturing
 * the pointer or a transparent layer on top does not help for a page of another
 * site, which runs in its own process. Returns a function that undoes it.
 */
export function ignoreEmbeddedPages(): () => void {
  const pages = [
    ...document.querySelectorAll<HTMLElement>("iframe, webview"),
  ].map((page) => ({ page, before: page.style.pointerEvents }))
  for (const { page } of pages) page.style.pointerEvents = "none"
  return () => {
    for (const { page, before } of pages) page.style.pointerEvents = before
  }
}
