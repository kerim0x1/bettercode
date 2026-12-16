const MAX_RETAINED_TEXT_CHARS = 2_000

/** Keep a short preview in a provider's in-memory turn history. */
export function boundedRetainedText(text: string): string {
  if (text.length <= MAX_RETAINED_TEXT_CHARS) return text
  // V8 can keep the whole prompt or reply behind a slice, even after
  // appending the ellipsis. Copy just the prefix for the session snapshot.
  const prefix = structuredClone(text.slice(0, MAX_RETAINED_TEXT_CHARS))
  return `${prefix}…`
}
