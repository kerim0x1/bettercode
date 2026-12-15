// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { DriversCard } from "./usage-drivers"

function render(notes: string[]) {
  const host = document.createElement("div")
  host.innerHTML = renderToStaticMarkup(
    <DriversCard provider="claude" notes={notes} style={{}} />
  )
  return host
}

describe("usage drivers", () => {
  it("compares matching observations across periods without adding overlapping shares", () => {
    const host = render([
      "Approximate · sessions on this machine only · shares overlap",
      "Last 24h · 390 requests · 8 sessions",
      "  65% Start fresh when you switch tasks · run /clear",
      "  31% See what fills your context · run /context",
      "Last 7d · 11401 requests · 101 sessions",
      "  83% Review sessions active over many hours",
      "  80% Start fresh when you switch tasks · run /clear",
      "  15% See what fills your context · run /context",
      "  11% Save workflows for big tasks · 21 agents ran",
    ])
    const headers = host.querySelectorAll("th[scope=col]")
    expect(headers).toHaveLength(3)
    expect(headers[1].textContent).toContain("390 requests")
    expect(headers[2].textContent).toContain("101 sessions")
    const rows = host.querySelectorAll("tbody tr")
    expect(rows).toHaveLength(4)
    expect(rows[0].querySelector("th[scope=row]")?.textContent).toContain(
      "Task switching"
    )
    expect(rows[0].querySelector("code")?.textContent).toBe("/clear")
    expect(
      Array.from(
        rows[0].querySelectorAll(".driver-share"),
        (cell) => cell.textContent
      )
    ).toEqual(["65%", "80%"])
    expect(rows[2].querySelector("td:first-of-type")?.textContent).toContain(
      "Not reported"
    )
    expect(rows[2].querySelector(".driver-share")?.textContent).toBe("83%")
    expect(rows[3].textContent).toContain("21 agents ran")
    expect(host.textContent).toContain("shares overlap")
  })

  it("distinguishes missing data, zero and repeated labels even with a third window", () => {
    const host = render([
      "Last 24h",
      "  0% context in one thread",
      "  15.5% context in a second thread",
      "Last 7d",
      "  1% context in another thread",
      "Last 30d",
      "  8% context in one thread",
    ])
    const rows = host.querySelectorAll("tbody tr")
    expect(rows).toHaveLength(3)
    const cells = rows[0].querySelectorAll("td")
    expect(cells[0].querySelector(".driver-share")?.textContent).toBe("0%")
    expect(cells[1].querySelector(".driver-track")).toBeNull()
    expect(cells[2].querySelector(".driver-share")?.textContent).toBe("8%")
    expect(rows[1].querySelector(".driver-share")?.textContent).toBe("15.5%")
  })

  it("keeps rankings, plain details and sign-in instructions outside the measured shares", () => {
    const host = render([
      "Last 24h · 1 session",
      "  Top MCP servers: ccd_turn 3%, Claude Browser 3%",
      "Last 7d · 10 sessions",
      "  Top subagents: general-purpose 22%, fork 4%",
      "  Top plugins: frontend-design 1%",
      "  Some requests were excluded",
      "Warning: this sign-in expires soon. Run claude auth login before then.",
    ])
    const details = host.querySelectorAll(".driver-details > li")
    expect(details).toHaveLength(4)
    expect(details[0].textContent).toContain("Last 24h")
    expect(details[0].querySelectorAll("li")).toHaveLength(2)
    expect(details[1].textContent).toContain("Last 7d")
    expect(details[2].textContent).toContain("frontend-design")
    expect(details[3].textContent).toContain("Some requests were excluded")
    expect(host.querySelectorAll(".driver-track")).toHaveLength(0)
    expect(host.querySelector("code")?.textContent).toBe("claude auth login")
    expect(host.textContent).toContain("Warning: this sign-in expires soon.")
  })

  it("renders standalone notices and omits the card for empty reports", () => {
    expect(render(["  "]).querySelector("section")).toBeNull()
    const host = render(["Warning: Sign in again"])
    expect(host.textContent).toContain("Sign in again")
    expect(host.querySelector("table")).toBeNull()
  })
})
