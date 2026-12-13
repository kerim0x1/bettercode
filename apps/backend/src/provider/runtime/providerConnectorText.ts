import { redactSensitiveText } from "../../observability/redact"

export function containsCredential(value: string) {
  return (
    /\b(?:sk-|github_pat_|gh[pousr]_|xox[a-z]-)[a-z0-9_-]+/i.test(value) ||
    redactSensitiveText(value) !== value
  )
}

export function connectorText(value: unknown, limit: number) {
  if (
    typeof value !== "string" ||
    value.length > limit ||
    /[\p{C}\p{Zl}\p{Zp}]/u.test(value)
  )
    return
  const name = value.trim()
  const normalized = name.normalize("NFKC")
  if (
    !/[\p{L}\p{N}]/u.test(name) ||
    /[<>@\\]|\/\/|\b(?:www\.|(?:https?|file|javascript|mailto|data):)/i.test(
      normalized
    ) ||
    containsCredential(normalized)
  )
    return
  return name
}

/** Keep the same label before and after consent. App names commonly include
 * punctuation and non-Latin characters. Never forward a local command, path
 * or credential as part of a name. Local server keys are more restricted. */
export function connectorDisplayName(
  value: unknown,
  source: "mcp" | "codex-app" | "claude-ai"
) {
  const name = connectorText(value, 100)
  if (!name) return
  if (source === "mcp")
    return /^[\p{L}\p{N} _.+&'()–-]+$/u.test(name) ? name : undefined
  if (
    /[|;`=]|(?:^|\s)(?:[a-z]:|~|\.\.?)?\/\S|\S+\/\S+\/\S+|(?:^|\s)--[a-z]/i.test(
      name.normalize("NFKC")
    )
  )
    return
  return name
}
