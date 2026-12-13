import { cn } from "@/lib/utils"
import { resolveAppMark } from "./app-mark"
import "./app-badge.css"

type MarkProps = { name: string; size?: number; className?: string }

/** Unframed mark for rows or inline chips that already name the app. */
export function AppMark({ name, size, className }: MarkProps) {
  const mark = resolveAppMark(name)
  const style = size === undefined ? undefined : { width: size, height: size }
  if (mark) {
    return (
      <img
        className={cn("app-mark", className)}
        data-app={mark.id}
        data-mono={mark.monochrome || undefined}
        src={mark.src}
        alt=""
        aria-hidden="true"
        draggable={false}
        style={style}
      />
    )
  }

  const words = name.match(/[\p{L}\p{N}]+/gu) ?? []
  const initials = words
    .slice(0, 2)
    .map((word) => Array.from(word)[0])
    .join("")
    .toUpperCase()
  let tone = 0
  for (const char of name.toLowerCase())
    tone = (tone * 31 + char.charCodeAt(0)) % 5
  return (
    <span
      className={cn("app-mark app-initials", className)}
      data-tone={tone}
      aria-hidden="true"
      style={style}
    >
      <span>{initials || "?"}</span>
    </span>
  )
}

export function AppBadge({ name }: { name: string }) {
  return (
    <span className="app-badge" data-name={name} aria-hidden="true">
      <AppMark name={name} />
    </span>
  )
}
