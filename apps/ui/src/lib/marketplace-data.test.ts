import { describe, expect, it } from "vitest"
import { MARKETPLACE_CATALOG } from "@/lib/marketplace-data"

describe("marketplace MCP servers", () => {
  // Before adding a name: it exists on npm, the product's vendor publishes it
  // and the vendor's repository names it. A free name can be taken by anyone.
  it("installs only packages their vendor publishes", () => {
    const commands = MARKETPLACE_CATALOG.filter(
      (item) => item.category === "mcp" && item.command
    ).map((item) => [item.command, ...(item.args ?? [])].join(" "))
    expect(commands).toEqual([
      "npx -y @upstash/context7-mcp",
      "npx -y @notionhq/notion-mcp-server",
    ])
  })
})
