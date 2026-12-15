import type { ToolActivityDescription } from "@betterc0de/schema/tool-activity"
import { builtinProviders } from "@/lib/builtin-providers"
import "./command-cli.css"

const claude = builtinProviders.find((provider) => provider.id === "claude")
const claudeExecutable = /(?:^|[\\/])claude(?:\.(?:exe|cmd|bat|ps1))?$/i

function startsClaude(statement: string) {
  const head =
    /^\s*(?:(?:env|\w+=\S+)\s+)*(?:"([^"]+)"|'([^']+)'|(\S+))(?=\s|$)/.exec(
      statement
    )
  const program = head?.[1] ?? head?.[2] ?? head?.[3]
  return !!program && !program.includes("=") && claudeExecutable.test(program)
}

// The schema already unwraps provider shell arguments. Look only at the
// executable of each statement, never at the prompt, file arguments or output.
export function invokesClaudeCli({ action, command }: ToolActivityDescription) {
  if (action !== "command" || !command || !/claude/i.test(command)) return false
  let start = 0
  let quote = ""
  for (let i = 0; i < command.length; i++) {
    const c = command[i]
    if (quote) {
      if (c === quote) quote = ""
      else if (quote === '"' && (c === "\\" || c === "`")) i++
    } else if (c === "'" || c === '"') {
      quote = c
    } else if (c === "\\" || c === "`") {
      i++
    } else if (c === "#" && (i === start || /\s/.test(command[i - 1]!))) {
      if (startsClaude(command.slice(start, i))) return true
      i = command.indexOf("\n", i)
      if (i < 0) return false
      start = i + 1
    } else if (c === ";" || c === "&" || c === "|" || c === "\n") {
      if (startsClaude(command.slice(start, i))) return true
      start = i + 1
    }
  }
  return startsClaude(command.slice(start))
}

export function ClaudeCliBadge() {
  return (
    <span
      className="not-prose"
      data-command-cli="claude"
      title="Claude CLI command"
    >
      <img src={claude?.logo} aria-hidden="true" alt="" draggable={false} />
      <span className="sr-only">Command uses </span>
      {claude?.name ?? "Claude CLI"}
    </span>
  )
}
