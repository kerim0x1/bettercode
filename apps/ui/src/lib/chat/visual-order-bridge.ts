let visualThreadOrderReader: (() => ReadonlyArray<string>) | null = null

/** Registers the visible sidebar thread order so neighbor prefetch matches what the user sees. */
export function registerVisualThreadOrderReader(
  reader: () => ReadonlyArray<string>
): void {
  visualThreadOrderReader = reader
}

export function readVisualThreadOrder(): ReadonlyArray<string> | null {
  return visualThreadOrderReader?.() ?? null
}
