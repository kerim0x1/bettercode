import { describe, expect, it, vi } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { SlashCommandMenu } from "@/components/slash-commands"

// The project fetch runs in an effect that static rendering skips; mocked so
// the import does not pull in the backend runtime.
vi.mock("@/services/backend/workspaceApi", () => ({
  listProjectCommands: vi.fn(async () => []),
  listProjectSkills: vi.fn(async () => []),
  listProjectConfigSettings: vi.fn(async () => ({})),
}))

function renderMenu(props: { query?: string; trigger?: "/" | "$" } = {}) {
  return renderToStaticMarkup(
    <SlashCommandMenu
      query={props.query ?? ""}
      trigger={props.trigger}
      visible
      onSelect={() => {}}
      onClose={() => {}}
    />
  )
}

describe("SlashCommandMenu", () => {
  it("puts the filter and the count in one header row, with no key legend", () => {
    const html = renderMenu()
    expect(html).toContain('aria-label="Commands"')
    expect(html).toContain('aria-label="Show commands or skills"')
    expect(html).toMatch(/aria-pressed="true"[^>]*>All</)
    expect(html).toContain(" results<")
    expect(html).not.toContain("Navigate")
  })

  it("shows the summary on every row and the usage on the active one only", () => {
    const html = renderMenu({ query: "goal" })
    expect(html).toContain(">Start a goal with the selected model<")
    expect(html).toContain(">/goal &lt;goal text&gt;<")
    expect(html).not.toContain(">/goal set &lt;goal text&gt;<")
    expect(html.match(/data-selected="true"/g)).toHaveLength(1)
  })

  it("draws an svg icon on each row", () => {
    const html = renderMenu({ query: "model" })
    const rows = html.match(/data-command-index="\d+"/g) ?? []
    expect(rows.length).toBeGreaterThan(0)
    expect(html.match(/<svg/g)).toHaveLength(rows.length)
  })

  it("titles the skill list and drops the filter under $", () => {
    const html = renderMenu({ trigger: "$" })
    expect(html).toContain('aria-label="Skills"')
    expect(html).not.toContain("data-slash-command-filter")
  })
})
