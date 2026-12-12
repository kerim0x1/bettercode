import type { PortableMcpServer } from "../../provider/runtime/acp/AcpMcpServers"
import { CHAT_BRIDGE_SERVER, type ChatBridgeServerResolver } from "./contracts"

/**
 * Prepend the internal `betterc0de_chats` loopback MCP server ahead of
 * user/project MCP servers and strip any external server trying to shadow its
 * reserved name.
 */
export function withChatBridgeServer(
  resolveConfigured: (
    cwd: string,
    threadId?: string
  ) => Promise<ReadonlyArray<PortableMcpServer>>,
  resolveBridge: ChatBridgeServerResolver
): (
  cwd: string,
  threadId?: string
) => Promise<ReadonlyArray<PortableMcpServer>> {
  return async (cwd: string, threadId?: string) => {
    const [configured, bridge] = await Promise.all([
      resolveConfigured(cwd, threadId),
      threadId ? resolveBridge(cwd, threadId) : Promise.resolve(null),
    ])
    const withoutShadow = configured.filter(
      (server) =>
        server.name.toLowerCase() !== CHAT_BRIDGE_SERVER &&
        server.id.toLowerCase() !== CHAT_BRIDGE_SERVER
    )
    if (!bridge) return withoutShadow
    return [
      {
        id: CHAT_BRIDGE_SERVER,
        name: CHAT_BRIDGE_SERVER,
        transport: "http",
        url: bridge.url,
        headers: bridge.headers,
      },
      ...withoutShadow,
    ]
  }
}
