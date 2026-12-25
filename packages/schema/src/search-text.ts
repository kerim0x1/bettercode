/**
 * Matching for text search. The editor's find, find-references, workspace
 * replace and the backend workspace search must agree on it, or "match whole
 * word" finds different hits in an open file than on disk, and a replace
 * changes other text than the search listed.
 */

/** Characters that continue an identifier-like word (`$` and `-` included). */
export function isSearchWordChar(value: string | undefined): boolean {
  return Boolean(value && /[A-Za-z0-9_$-]/.test(value))
}

/** Whether `text[index, index + length)` is not glued to a word on either side. */
export function isWholeWordMatch(
  text: string,
  index: number,
  length: number
): boolean {
  return (
    !isSearchWordChar(text[index - 1]) &&
    !isSearchWordChar(text[index + length])
  )
}

/**
 * The pattern for literal text. Matching without case is left to the regular
 * expression: in lowered text the positions shift, "İ" becomes two characters.
 */
export function literalSearchRegex(text: string, caseSensitive: boolean) {
  return new RegExp(
    text.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&"),
    caseSensitive ? "g" : "gi"
  )
}

/** The matches of a global `regex` in one line, at most `limit`. */
export function findLineMatches(
  line: string,
  regex: RegExp,
  options: { wholeWord?: boolean; limit?: number } = {}
): RegExpExecArray[] {
  const limit = options.limit ?? Infinity
  const matches: RegExpExecArray[] = []
  regex.lastIndex = 0
  let match: RegExpExecArray | null
  while (matches.length < limit && (match = regex.exec(line)) !== null) {
    const length = match[0].length
    if (!options.wholeWord || isWholeWordMatch(line, match.index, length))
      matches.push(match)
    if (length === 0) regex.lastIndex = match.index + 1
  }
  return matches
}
