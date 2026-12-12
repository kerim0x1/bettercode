export function formatDuration(ms: number): string {
  const safeMs = Number.isFinite(ms) ? Math.max(0, ms) : 0
  if (safeMs < 1000) return `${Math.round(safeMs)}ms`
  const seconds = safeMs / 1000
  if (seconds < 10) return `${seconds.toFixed(1)}s`
  const wholeSeconds = Math.round(seconds)
  if (wholeSeconds < 60) return `${wholeSeconds}s`
  const totalMinutes = Math.floor(wholeSeconds / 60)
  const restSeconds = wholeSeconds % 60
  if (totalMinutes < 60) {
    return restSeconds === 0
      ? `${totalMinutes}m`
      : `${totalMinutes}m ${restSeconds}s`
  }
  const hours = Math.floor(totalMinutes / 60)
  const restMinutes = totalMinutes % 60
  return restMinutes === 0 ? `${hours}h` : `${hours}h ${restMinutes}m`
}
