// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { installDomStubs } from "@/test-utils/dom"
import { PullRequestsPage } from "./pull-requests-page"

const api = vi.hoisted(() => ({
  overview: vi.fn(),
  detail: vi.fn(),
  diff: vi.fn(),
  merge: vi.fn(),
  confirm: vi.fn(),
  refresh: vi.fn(),
}))

vi.mock("@/lib/ui-preview", () => ({ affectUI: true, demoAvailable: false }))
vi.mock("@/lib/chat-store", () => ({
  useChatStore: (select: (state: unknown) => unknown) =>
    select({ threads: [{ projectPath: "/example" }] }),
}))
vi.mock("@/lib/pull-requests-store", () => ({
  usePullRequestsStore: (select?: (state: unknown) => unknown) => {
    const state = {
      overview: api.overview(),
      loading: false,
      load: api.refresh,
      loadedAt: null,
    }
    return select ? select(state) : state
  },
}))
vi.mock("@/services/backend/github-api", () => ({
  githubPullRequestDetail: api.detail,
  githubPullRequestDiff: api.diff,
  githubMergePullRequest: api.merge,
}))
vi.mock("@/components/dialogs/confirm-provider", () => ({
  useConfirm: () => api.confirm,
}))
vi.mock("@/components/ai-elements/message", () => ({
  MessageResponse: () => null,
}))
vi.mock("@/lib/pull-request-work", () => ({}))
vi.mock("@/lib/thread-pull-request", () => ({}))

const repository = {
  slug: "studio/dashboard",
  cwd: "/example",
  status: "ok",
  mergeMethods: { squash: true, merge: true, rebase: false },
  deleteBranchOnMerge: false,
  viewerPermission: "WRITE",
}
const request = {
  number: 42,
  state: "open",
  title: "Show weekly usage",
  author: "sam",
  labels: ["report"],
  reviewRequested: false,
  headBranch: "feat/overview",
  baseBranch: "main",
  additions: 6,
  deletions: 2,
  changedFiles: 1,
  headSha: "abc123",
  checks: { total: 1, passed: 1, pending: 0, skipped: 0, failed: 0 },
  checkRuns: [{ name: "TypeScript", status: "pass" }],
  conversation: [],
  body: "Weekly chart",
  repository,
}
const target = { cwd: repository.cwd, number: request.number }

describe("pull request views", () => {
  let host: HTMLElement
  let root: Root
  const change = vi.fn()
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    installDomStubs()
    api.detail.mockResolvedValue(request)
    api.confirm.mockResolvedValue(false)
    api.diff.mockResolvedValue({ diff: "", truncated: false })
    api.overview.mockReturnValue({
      viewerLogin: "sam",
      repositories: [
        {
          ...repository,
          pullRequests: [
            request,
            {
              ...request,
              number: 43,
              author: "alex",
              title: "Fix sorting",
              reviewRequested: true,
            },
          ],
        },
      ],
    })
    host = document.createElement("section")
    document.body.appendChild(host)
    root = createRoot(host)
  })
  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    vi.clearAllMocks()
    vi.unstubAllGlobals()
  })
  const render = (details = true) =>
    act(async () => {
      root.render(
        <PullRequestsPage
          onClose={vi.fn()}
          target={details ? target : null}
          onTargetChange={change}
        />
      )
    })
  function button(label: string) {
    return [...host.querySelectorAll("button")].find(
      (item) =>
        item.textContent?.trim() === label ||
        item.getAttribute("aria-label") === label
    )!
  }
  async function tab(label: string) {
    const trigger = [
      ...host.querySelectorAll<HTMLElement>('[role="tab"]'),
    ].find((item) => item.textContent?.startsWith(label))!
    await act(async () => {
      trigger.focus()
      trigger.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true })
      )
    })
    expect(trigger.getAttribute("aria-selected")).toBe("true")
  }

  it("filters projects with keyboard tabs and opens the corresponding pull request", async () => {
    await render(false)
    expect(host.querySelectorAll(".pr-row")).toHaveLength(2)
    await tab("Mine")
    expect(host.querySelectorAll(".pr-row")).toHaveLength(1)
    expect(host.querySelector(".pr-row")?.textContent).toContain(request.title)
    await tab("Review requested")
    expect(host.querySelector(".pr-row")?.textContent).toContain("Fix sorting")
    act(() => host.querySelector<HTMLButtonElement>(".pr-row")!.click())
    expect(change).toHaveBeenCalledWith({ ...target, number: 43 })
  })

  it("keeps a failed GitHub setup actionable and handles an empty response", async () => {
    api.overview.mockReturnValue({
      repositories: [
        { ...repository, status: "gh_signed_out", pullRequests: [] },
      ],
    })
    await render(false)
    expect(host.textContent).toContain("GitHub CLI isn't signed in")
    expect(host.querySelector(".pr-empty")).not.toBeNull()
    act(() => button("Check again").click())
    expect(api.refresh).toHaveBeenLastCalledWith([repository.cwd], {
      refresh: true,
    })
  })

  it("loads the read-only comparison only when Files changed is activated", async () => {
    await render()
    expect(host.textContent).toContain("Add to the conversation")
    await tab("Checks")
    expect(host.textContent).toContain("TypeScript")
    expect(api.diff).not.toHaveBeenCalled()
    await tab("Files changed")
    expect(api.diff).toHaveBeenCalledWith(target.cwd, target.number)
    expect(host.textContent).toContain("No file changes.")
    await tab("Conversation")
    expect(host.textContent).toContain("Add to the conversation")
  })

  it("keeps a half-written review and the loaded diff while tabs change", async () => {
    await render()
    const review = () => host.querySelector("textarea")!
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value"
      )!.set!.call(review(), "The second hunk")
      review().dispatchEvent(new Event("input", { bubbles: true }))
    })
    await tab("Files changed")
    const shown = () =>
      [...host.querySelectorAll<HTMLElement>('[role="tabpanel"]')].filter(
        (panel) => !panel.hidden && !panel.classList.contains("hidden")
      )
    expect(shown()).toHaveLength(1)
    expect(shown()[0]!.textContent).toContain("No file changes.")

    await tab("Conversation")
    expect(shown()).toHaveLength(1)
    expect(shown()[0]!.contains(review())).toBe(true)
    expect(review().value).toBe("The second hunk")
    await tab("Files changed")
    expect(api.diff).toHaveBeenCalledTimes(1)
  })

  it.each([
    { state: "draft" },
    { mergeable: "conflicting" },
    { repository: { ...repository, viewerPermission: "READ" } },
    {
      repository: {
        ...repository,
        mergeMethods: { squash: false, merge: false, rebase: false },
      },
    },
  ])("keeps unavailable merges disabled for %o", async (changes) => {
    api.detail.mockResolvedValue({ ...request, ...changes })
    await render()
    expect(button("Merge").disabled).toBe(true)
    expect(api.merge).not.toHaveBeenCalled()
  })

  it("uses the current allowed method after a refresh, honoring a cancelled confirmation", async () => {
    await render()
    api.detail.mockResolvedValue({
      ...request,
      repository: {
        ...repository,
        mergeMethods: { merge: false, squash: false, rebase: true },
      },
    })
    await act(async () => button("Reload the pull request").click())
    await act(async () => button("Merge").click())
    expect(api.confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        description: expect.stringContaining("Rebase and merge into main"),
      })
    )
    expect(api.merge).not.toHaveBeenCalled()
  })

  it("keeps closed discussions read-only for approval and hides merge controls", async () => {
    api.detail.mockResolvedValue({ ...request, state: "merged" })
    await render()
    expect(button("Approve").disabled).toBe(true)
    expect(host.querySelector(".pr-merge")).toBeNull()
    expect(button("Work on this PR").disabled).toBe(true)
  })
})
