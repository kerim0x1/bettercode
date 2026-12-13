/** Keep display paths untouched. Windows drive paths are case insensitive. */
export function normalizeWorkspaceGitKey(
  cwd: string | null | undefined
): string | null {
  const trimmed = cwd?.trim()
  if (!trimmed) return null
  const withoutTrailing = trimmed.replace(/[\\/]+$/, "")
  const normalized = (withoutTrailing || trimmed).replace(/\\/g, "/")
  if (/^[A-Za-z]:/.test(normalized)) {
    return normalized.toLowerCase()
  }
  return normalized
}

/** For grouping display records, keep chats without a folder in one section. */
export function checkoutKey(path: string | null | undefined) {
  return normalizeWorkspaceGitKey(path) ?? ""
}
