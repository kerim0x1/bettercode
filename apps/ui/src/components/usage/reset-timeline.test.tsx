// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { ResetTimelineCard } from "./reset-timeline"

const now = new Date(2026, 11, 14, 13, 0).getTime()
const hour = 3_600_000

function render(offsets: number[]) {
  const host = document.createElement("div")
  const windows = offsets.map((offset, index) => ({
    provider: index % 2 ? ("claude" as const) : ("codex" as const),
    limit: { id: String(index), label: `Window ${index}` },
    tone: "normal" as const,
    resetAt: now + offset,
  }))
  host.innerHTML = renderToStaticMarkup(
    <ResetTimelineCard windows={windows} now={now} style={{}} />
  )
  return host
}

describe("Resets ahead", () => {
  it("keeps simultaneous and nearby windows in separate rows in time order", () => {
    const host = render([2 * hour, hour, hour, hour, hour + 60000])
    const rows = [...host.querySelectorAll("li")]
    expect(
      rows.map((row) => row.querySelector(".reset-name div span")?.textContent)
    ).toEqual(["Window 1", "Window 2", "Window 3", "Window 4", "Window 0"])
    expect(
      rows.every((row) => row.querySelectorAll(".reset-point").length === 1)
    ).toBe(true)
    expect(rows[0].textContent).toContain("Claude Code")
    expect(rows[1].textContent).toContain("Codex")
    expect(rows[0].querySelector("time")?.dateTime).toBe(
      new Date(now + hour).toISOString()
    )
    expect(rows[0].textContent).toContain("Resets in 1 hour")
  })

  it("positions every provider against the same scale and keeps the full date beyond one week", () => {
    const host = render([84 * hour, 168 * hour, 192 * hour])
    const tracks = [...host.querySelectorAll<HTMLElement>(".reset-duration")]
    expect(tracks.map((bar) => bar.style.width)).toEqual([
      "50%",
      "100%",
      "100%",
    ])
    expect(tracks[1].querySelector(".reset-point")).not.toBeNull()
    expect(tracks[2].querySelector(".reset-beyond")).not.toBeNull()
    expect(
      host.querySelector("li:last-child time")?.getAttribute("datetime")
    ).toBe(new Date(now + 192 * hour).toISOString())
  })

  it("omits an empty schedule", () => {
    expect(render([]).childElementCount).toBe(0)
  })
})
