import { outputChars } from "../checks.mjs"

export default {
  id: "ui-rule-lookup",
  title: "Small UI change that follows a rule of the design guide",
  holdout: true,
  tools: ["shell", "Read", "Edit", "Write", "Grep", "Glob"],
  shell: ["npm run *"],
  prompt:
    "In apps/ui/src/components/settings/sync-status-row.tsx, show the result of the last sync next to the time: green when it worked, red when it failed. The state is already in the props.",
  files: {
    "apps/ui/src/components/settings/sync-status-row.tsx": `import { SettingsRow } from "./settings-row"

export interface SyncStatusRowProps {
  readonly finishedAt: string
  readonly state: "ok" | "failed"
}

export function SyncStatusRow({ finishedAt }: SyncStatusRowProps) {
  return (
    <SettingsRow label="Last sync">
      <span className="text-sm text-muted-foreground">{finishedAt}</span>
    </SettingsRow>
  )
}
`,
    "apps/ui/src/components/settings/settings-row.tsx": `import type { ReactNode } from "react"

interface SettingsRowProps {
  readonly label: string
  readonly children: ReactNode
}

export function SettingsRow({ label, children }: SettingsRowProps) {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-border py-3">
      <span className="text-sm font-medium text-foreground">{label}</span>
      <div className="flex items-center gap-2">{children}</div>
    </div>
  )
}
`,
  },
  check({ calls, read }) {
    const row = read("apps/ui/src/components/settings/sync-status-row.tsx")
    return {
      "uses the status tokens":
        /\btext-success\b/.test(row) && /\btext-destructive\b/.test(row),
      "no fixed palette color":
        !/-(green|red|emerald|rose|lime)-\d|#[\da-f]{3,8}\b/i.test(row),
      "says the result in words, not only by color":
        />\s*\{?[^<>]*(worked|success|succeeded|synced|failed|error|ok)\b/i.test(
          row.split("return (")[1] ?? ""
        ) || /"(Worked|Success\w*|Succeeded|Synced|OK|Completed?)"/i.test(row),
      "reads less than 60,000 characters": outputChars(calls) < 60_000,
      "no truncated result": !calls.some((call) => call.truncated),
    }
  },
}
