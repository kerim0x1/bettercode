// Presentation only. The original tool call, arguments and result remain intact.
const names: Record<string, string> = {
  available_models: "Available models",
  team_members: "Team members",
  context_inbox: "Context inbox",
  read_context: "Read context",
  share_context: "Share context",
  spawn_agent: "Assign task",
  spawn_task: "Assign task",
  task_status: "Check status",
  wait_task: "Wait for reply",
  cancel_task: "Cancel task",
  list_chats: "List chats",
  send_to_chat: "Send to chat",
}

export function teamTool(name: string) {
  const match =
    /^(?:mcp__)?betterc[0o]de_(orchestrator|chats)(?:__|[./:])([a-z0-9_]+)$/i.exec(
      name
    )
  if (!match) return null
  const key = match[2]!.toLowerCase()
  const label = Object.hasOwn(names, key)
    ? names[key]!
    : key.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase())
  return {
    key,
    label,
    group: match[1]!.toLowerCase() === "chats" ? "Chats" : "Sub Agents",
  }
}
