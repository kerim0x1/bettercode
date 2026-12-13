// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import { addTurn, openFleetChat, setFleetLayout, useDemo } from "./demo"
import FleetPage from "./fleet"
import { sampleFleet, summarizeFleet, useFleet } from "./fleet-data"
import FleetSidebar from "./fleet-sidebar"
import FleetThread from "./fleet-task"

describe("Fleet preview", () => {
  let host: HTMLDivElement
  let root: Root
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    host = document.createElement("div")
    document.body.append(host)
    root = createRoot(host)
    act(() => root.render(<FleetPage />))
  })
  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    useFleet.setState(useFleet.getInitialState(), true)
    useDemo.setState(useDemo.getInitialState(), true)
    vi.unstubAllGlobals()
  })

  const click = (name: string) => {
    const button = [...document.querySelectorAll("button")].find(
      (el) =>
        el.textContent?.trim() === name ||
        el.querySelector("strong")?.textContent === name
    )
    expect(button, name).toBeDefined()
    act(() => button!.click())
  }
  const expanded = () =>
    [...host.querySelectorAll('[aria-expanded="true"] strong')].map(
      (el) => el.textContent
    )
  const state = () => summarizeFleet(useFleet.getState().agents)

  it("keeps Fleet local to the preview and leaves narrow navigation open while choosing a task", () => {
    useDemo.setState({ enabled: true, mobile: "left" })
    setFleetLayout(true)
    expect(useDemo.getState()).toMatchObject({
      fleetList: true,
      directory: "fleet",
      mobile: "left",
    })
    act(() =>
      root.render(
        <TooltipProvider>
          <FleetSidebar />
        </TooltipProvider>
      )
    )
    const subAgent = host.querySelector<HTMLButtonElement>(
      '[title="Reply to 19 invoice questions"]'
    )!
    act(() => subAgent.click())
    expect(subAgent.getAttribute("aria-current")).toBe("page")
    const { id, examples } = useDemo.getState()
    expect(examples[id!]?.fleetTask).toBe("billing")
    expect(useDemo.getState()).toMatchObject({
      fleetList: true,
      directory: null,
      mobile: "main",
    })
    act(() => setFleetLayout(false))
    expect(useDemo.getState()).toMatchObject({ fleetList: false, id })
  })

  it("separates the orchestrator chat from the disclosure and child chats", () => {
    useDemo.setState({ enabled: true })
    setFleetLayout(true)
    act(() =>
      root.render(
        <TooltipProvider>
          <FleetSidebar />
        </TooltipProvider>
      )
    )
    const release = host.querySelectorAll(".fleet-team")[2]!
    const toggle = release.querySelector<HTMLButtonElement>(".fleet-toggle")!
    const main = release.querySelector<HTMLButtonElement>(
      ".fleet-main-row > button"
    )!
    act(() => toggle.click())
    expect(useDemo.getState().directory).toBe("fleet")
    act(() => main.click())
    const id = useDemo.getState().id!
    expect(useDemo.getState().examples[id]?.fleetTask).toBe("release")
    expect(main.getAttribute("aria-current")).toBe("page")
    act(() => toggle.click())
    expect(toggle.getAttribute("aria-expanded")).toBe("false")
    expect(useDemo.getState().id).toBe(id)
    act(() => root.render(<FleetThread taskId="release" />))
    expect(host.textContent).toContain("Orchestrator")
    expect(host.querySelectorAll(".fleet-delegations button")).toHaveLength(3)
    act(() => addTurn("Check the release"))
    expect(useDemo.getState().turns[id]?.[0]?.answer).toContain(
      "Build checks failed"
    )
    click("Build checks")
    const child = useDemo.getState().id!
    expect(child).not.toBe(id)
    expect(useDemo.getState().examples[child]?.fleetTask).toBe("build")
    expect(useDemo.getState().turns[child]).toBeUndefined()
    act(() => root.render(<FleetThread taskId="build" />))
    expect(host.textContent).toContain("Sub-agent")
    click("Retry")
    act(() => root.render(<FleetThread taskId="release" />))
    expect(
      host.querySelectorAll('.fleet-delegations [data-status="running"]')
    ).toHaveLength(2)
    expect(host.textContent).not.toContain("Build checks failed")
  })

  it("shares approvals between the orchestrator, child and overview", () => {
    useDemo.setState({ enabled: true })
    act(() =>
      host
        .querySelector<HTMLButtonElement>(
          '[aria-label="Open Launch lead chat"]'
        )!
        .click()
    )
    const id = useDemo.getState().id!
    expect(useDemo.getState().examples[id]?.fleetTask).toBe("launch")
    act(() => root.render(<FleetThread taskId="launch" />))
    click("Approve")
    expect(state().waiting).toHaveLength(0)
    act(() => root.render(<FleetThread taskId="copy" />))
    expect(host.querySelector(".fleet-status")?.textContent).toBe("Done")
    expect(host.textContent).toContain("3/3 done")
  })

  it("shares the same task chat between the dialog, sidebar and split panes", () => {
    useDemo.setState({ enabled: true })
    const count = useDemo.getState().examples.length
    click("Triage")
    click("Open chat")
    const triage = useDemo.getState().id!
    expect(useDemo.getState().examples[triage]?.fleetTask).toBe("triage")
    addTurn("Summarize the queue")
    act(() => openFleetChat("billing", "right"))
    const billing = useDemo.getState().id!
    expect(billing).not.toBe(triage)
    expect(useDemo.getState().grid.columns).toHaveLength(2)
    addTurn("Any progress?")
    act(() => openFleetChat("triage"))
    const demo = useDemo.getState()
    expect(demo.id).toBe(triage)
    expect(demo.turns[triage]?.[0]?.question).toBe("Summarize the queue")
    expect(demo.turns[billing]?.[0]?.question).toBe("Any progress?")
    expect(demo.examples).toHaveLength(count + 2)
  })

  it("ignores unknown tasks and drops when demo data is disabled", () => {
    const grid = useDemo.getState().grid
    useDemo.setState({ enabled: false })
    openFleetChat("billing")
    useDemo.setState({ enabled: true })
    openFleetChat("missing")
    expect(useDemo.getState().grid).toBe(grid)
  })

  it("counts each lead and child once, including collapsed tasks", () => {
    expect(state()).toMatchObject({ count: 14, cents: 434, running: 7 })
    expect(state().branches.map((branch) => branch.cents)).toEqual([
      191, 101, 60, 82,
    ])
    click("Support lead")
    expect(expanded()).toEqual([])
    expect(host.querySelector(".fleet-heading")?.textContent).toContain("$4.34")
    expect(host.querySelectorAll(".fleet-child")).toHaveLength(0)
  })

  it("switches the open tree and shows the selected task's steps", () => {
    expect(expanded()).toEqual(["Support lead"])
    click("Market analyst")
    expect(expanded()).toEqual(["Market analyst"])
    expect(host.querySelectorAll(".fleet-wires path")).toHaveLength(3)
    click("Report writer")
    const dialog = document.querySelector('[role="dialog"]')
    expect(dialog?.querySelectorAll('li[data-status="done"]')).toHaveLength(2)
    expect(dialog?.textContent).toContain("Share a summary in Slack")
  })

  it("opens blocked tasks from the summary and resolves them without changing costs", () => {
    click("1 needs you")
    expect(expanded()).toEqual(["Launch lead"])
    click("Approve")
    expect(state().waiting).toHaveLength(0)
    expect(state().branches[0]?.children[1]).toMatchObject({
      status: "done",
      completed: 3,
    })
    click("1 failed")
    expect(expanded()).toEqual(["Release manager"])
    click("Retry")
    expect(state().failed).toHaveLength(0)
    expect(state()).toMatchObject({ running: 8, cents: 434 })
    expect(summarizeFleet(sampleFleet).failed).toHaveLength(1)
  })

  it("stops a rejected or dismissed task without marking it as complete", () => {
    click("Launch lead")
    click("Pricing copy")
    click("Reject")
    click("Release manager")
    click("Build checks")
    click("Dismiss")
    const tasks = state().branches.flatMap((branch) => branch.children)
    expect(
      tasks.filter((task) => task.status === "stopped").map((task) => task.id)
    ).toEqual(["copy", "build"])
    expect(state()).toMatchObject({ waiting: [], failed: [], running: 7 })
  })
})
