import {
  findLineMatches,
  literalSearchRegex,
} from "@betterc0de/schema/search-text"

export interface WorkspaceReplaceTextResult {
  content: string
  count: number
}

export function replaceLiteralInContent(
  content: string,
  query: string,
  replacement: string,
  options: {
    caseSensitive?: boolean
    wholeWord?: boolean
    regex?: boolean
    preserveCase?: boolean
  } = {}
): WorkspaceReplaceTextResult {
  if (!query) return { content, count: 0 }
  const caseSensitive = options.caseSensitive === true
  const regex = options.regex
    ? compileReplaceRegex(query, caseSensitive)
    : literalSearchRegex(query, caseSensitive)
  let count = 0
  // Line by line and with the matches of the search, so that a replace
  // changes what the result list shows. Every second part is a line break.
  const parts = content.split(/(\r\n|\r|\n)/)
  for (let part = 0; part < parts.length; part += 2) {
    const line = parts[part]!
    let next = ""
    let end = 0
    for (const match of findLineMatches(line, regex, options)) {
      next += line.slice(end, match.index)
      next += replacementForMatch(
        options.regex
          ? expandRegexReplacement(replacement, match)
          : replacement,
        match[0],
        options.preserveCase === true
      )
      end = match.index + match[0].length
      count += 1
    }
    parts[part] = next + line.slice(end)
  }
  return { content: parts.join(""), count }
}

function replacementForMatch(
  replacement: string,
  match: string,
  preserveCase: boolean
): string {
  if (!preserveCase || !replacement || !match) return replacement
  if (!/[A-Z]/i.test(match)) return replacement
  if (match.toUpperCase() === match) {
    return replacement.toUpperCase()
  }
  if (match.toLowerCase() === match) {
    return replacement.toLowerCase()
  }
  if (
    match[0]?.toUpperCase() === match[0] &&
    match.slice(1).toLowerCase() === match.slice(1)
  ) {
    return `${replacement[0]?.toUpperCase() ?? ""}${replacement
      .slice(1)
      .toLowerCase()}`
  }
  return replacement
}

function compileReplaceRegex(query: string, caseSensitive: boolean): RegExp {
  try {
    return new RegExp(query, caseSensitive ? "g" : "gi")
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    throw new Error(`Invalid replace regex: ${message}`)
  }
}

/** Fills in `$1`, `$&` and the rest like `String.replace` does. */
function expandRegexReplacement(
  replacement: string,
  match: RegExpExecArray
): string {
  return replacement.replace(
    /\$(?:([$&`'])|(\d{1,2})|<([^>]*)>)/g,
    (token, symbol?: string, digits?: string, name?: string) => {
      if (symbol === "$") return "$"
      if (symbol === "&") return match[0]
      if (symbol === "`") return match.input.slice(0, match.index)
      if (symbol) return match.input.slice(match.index + match[0].length)
      if (name !== undefined)
        return match.groups ? (match.groups[name] ?? "") : token
      // "$12" is group 12, or with fewer groups group 1 followed by a "2".
      for (const length of [digits!.length, 1]) {
        const group = Number(digits!.slice(0, length))
        if (group >= 1 && group < match.length)
          return (match[group] ?? "") + digits!.slice(length)
      }
      return token
    }
  )
}
