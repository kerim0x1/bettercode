// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CreatePullRequestDialog } from "./create-pull-request-dialog"

/** One folder's working tree: what Git and GitHub would report and change. */
const repo = vi.hoisted(() => ({
  branch: "feat/usage",
  staged: [] as string[],
  modified: [] as string[],
  ahead: 0,
  behind: 0,
  upstream: null as string | null,
  commits: [] as string[][],
  pushed: 0,
  pushFails: 0,
  commitFails: 0,
  created: 0,
}))

vi.mock("@/lib/chat-store", () => ({
  useChatStore: { getState: () => ({ threads: [] }) },
}))
vi.mock("@/lib/git-commit-message", () => ({
  generateWorkspaceCommitMessage: async () => "feat: generated",
}))
vi.mock("@/lib/pull-requests-page", () => ({ openPullRequestsPage: vi.fn() }))
vi.mock("@/lib/source-opener", () => ({ openSourceReference: vi.fn() }))
vi.mock("@/components/pull-requests/pull-request-wake-switch", () => ({
  PullRequestWakeSwitch: () => null,
}))
const generatePrContent = vi.hoisted(() => vi.fn())
vi.mock("@/services/backend/chatApi", () => ({
  generatePrContent,
  generateBranchName: vi.fn(),
}))
vi.mock("@/services/backend/github-api", () => ({
  githubRepository: async () => ({
    status: "ok",
    message: null,
    slug: "studio/dashboard",
    remote: "origin",
    defaultBranch: "main",
  }),
  githubCompareBranch: async () => ({ commits: "", diffStat: "", patch: "" }),
  githubCreatePullRequest: async () => {
    repo.created += 1
    return {
      created: true,
      pullRequest: {
        number: 7,
        state: "open",
        title: "Weekly usage",
        url: "https://github.com/studio/dashboard/pull/7",
      },
    }
  },
}))
vi.mock("@/services/backend/gitApi", () => ({
  gitStatus: async () => ({
    branch: repo.branch,
    staged: [...repo.staged],
    modified: [...repo.modified],
    untracked: [],
    is_clean: repo.staged.length + repo.modified.length === 0,
    ahead: repo.ahead,
    behind: repo.behind,
    upstream: repo.upstream,
  }),
  gitListBranches: async () => ({ branches: ["main"], current: repo.branch }),
  gitListPullRequests: async () => ({ available: true, pullRequests: [] }),
  gitCheckoutBranch: vi.fn(),
  gitStageAll: async () => {
    repo.staged = [...new Set([...repo.staged, ...repo.modified])]
    repo.modified = []
  },
  gitCommit: async () => {
    if (repo.commitFails > 0) {
      repo.commitFails -= 1
      throw new Error("the pre-commit hook failed")
    }
    if (repo.staged.length === 0) throw new Error("Nothing to commit")
    repo.commits.push(repo.staged)
    repo.staged = []
    if (repo.upstream) repo.ahead += 1
  },
  gitPush: async () => {
    if (repo.pushFails > 0) {
      repo.pushFails -= 1
      throw new Error("the remote rejected the push")
    }
    repo.pushed += 1
    repo.upstream = `origin/${repo.branch}`
    repo.ahead = 0
  },
}))

describe("commit, push and create a pull request", () => {
  let host: HTMLElement
  let root: Root
  let cwd = ""
  let folder = 0

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    )
    generatePrContent.mockResolvedValue({ title: "Weekly usage", body: "" })
    Object.assign(repo, {
      staged: [],
      modified: [],
      ahead: 0,
      behind: 0,
      upstream: null,
      commits: [],
      pushed: 0,
      pushFails: 0,
      commitFails: 0,
      created: 0,
    })
    cwd = `/project-${folder++}`
    host = document.body.appendChild(document.createElement("section"))
    root = createRoot(host)
  })
  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  })

  const settle = () =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  const open = async () => {
    await act(async () =>
      root.render(
        <CreatePullRequestDialog
          key={Math.random()}
          open
          onOpenChange={vi.fn()}
          cwd={cwd}
          commitFirst
          commitMessage="feat: weekly usage"
        />
      )
    )
    await settle()
  }
  const close = () => act(async () => root.render(null))
  const submitButton = () =>
    [...document.querySelectorAll("button")].find((item) =>
      ["Commit, push & create", "Create pull request"].includes(
        item.textContent!.trim()
      )
    )!
  const submit = async () => {
    expect(submitButton().disabled).toBe(false)
    await act(async () => submitButton().click())
    await settle()
  }
  const text = () => document.body.textContent!

  it("pushes only the finished commit when the push is tried again", async () => {
    Object.assign(repo, {
      staged: ["a.ts"],
      modified: ["b.ts", "c.ts", "d.ts", "e.ts"],
      pushFails: 1,
    })
    await open()
    expect(text()).toContain("Commit message (1 changed file)")
    await submit()
    expect(text()).toContain("the remote rejected the push")
    expect(repo.commits).toEqual([["a.ts"]])
    expect(text()).toContain("4 changed files stay uncommitted.")

    await submit()
    expect(repo.commits).toEqual([["a.ts"]])
    expect(repo.modified).toHaveLength(4)
    expect(repo).toMatchObject({ pushed: 1, created: 1 })
  })

  it("leaves a file alone that changed after everything was committed", async () => {
    Object.assign(repo, { modified: ["a.ts", "b.ts"], pushFails: 2 })
    await open()
    expect(text()).toContain("Commit message (2 changed files)")
    await submit()
    repo.modified = ["later.ts"]
    await submit()
    await submit()
    expect(repo.commits).toEqual([["a.ts", "b.ts"]])
    expect(repo.modified).toEqual(["later.ts"])
    expect(repo).toMatchObject({ pushed: 1, created: 1 })
  })

  it("leaves a file alone that is changed or staged before the failure is shown", async () => {
    Object.assign(repo, { staged: ["a.ts"], pushFails: 1 })
    await open()
    repo.modified = ["later.ts"]
    await submit()
    repo.staged = ["staged-later.ts"]
    await submit()
    expect(repo.commits).toEqual([["a.ts"]])
    expect(repo.created).toBe(1)
  })

  it("still leaves the other files out when the dialog is opened again", async () => {
    Object.assign(repo, {
      staged: ["a.ts"],
      modified: ["b.ts", "c.ts"],
      pushFails: 1,
    })
    await open()
    await submit()
    await close()
    await open()
    expect(text()).not.toContain("Commit message")
    await submit()
    expect(repo.commits).toEqual([["a.ts"]])
    expect(repo.modified).toEqual(["b.ts", "c.ts"])
    expect(repo).toMatchObject({ pushed: 1, created: 1 })

    // The pull request exists: the next one starts from the working tree.
    await close()
    await open()
    expect(text()).toContain("Commit message (2 changed files)")
  })

  it("commits files that were staged for the second attempt after reopening", async () => {
    Object.assign(repo, {
      staged: ["a.ts"],
      modified: ["b.ts", "c.ts"],
      pushFails: 1,
    })
    await open()
    await submit()
    await close()
    Object.assign(repo, { staged: ["b.ts"], modified: ["c.ts"] })
    await open()
    expect(text()).toContain("Commit message (1 changed file)")
    await submit()
    expect(repo.commits).toEqual([["a.ts"], ["b.ts"]])
    expect(repo.modified).toEqual(["c.ts"])
  })

  it("commits on the retry when the commit itself failed", async () => {
    Object.assign(repo, {
      staged: ["a.ts"],
      modified: ["b.ts"],
      commitFails: 1,
    })
    await open()
    await submit()
    expect(text()).toContain("the pre-commit hook failed")
    await submit()
    expect(repo.commits).toEqual([["a.ts"]])
    expect(repo.modified).toEqual(["b.ts"])
    expect(repo).toMatchObject({ pushed: 1, created: 1 })
  })

  it("reads the branch again on the retry, for example after a pull", async () => {
    Object.assign(repo, {
      staged: ["a.ts"],
      modified: ["b.ts"],
      upstream: "origin/feat/usage",
      behind: 1,
    })
    await open()
    await submit()
    expect(text()).toContain("1 commit behind its upstream")
    repo.behind = 0
    await submit()
    expect(repo.commits).toEqual([["a.ts"]])
    expect(repo).toMatchObject({ pushed: 1, created: 1 })
  })

  it("counts a partly staged file once", async () => {
    Object.assign(repo, { staged: ["a.ts"], modified: ["a.ts"] })
    await open()
    expect(text()).toContain("Commit message (1 changed file)")
  })

  it("lets the user edit again when the submit failed during a generation", async () => {
    Object.assign(repo, { staged: ["a.ts"], pushFails: 1 })
    await open()
    generatePrContent.mockReturnValue(new Promise(() => {}))
    const generate = document.querySelector<HTMLButtonElement>(
      'button[aria-label="Generate title and description"]'
    )!
    await act(async () => generate.click())
    expect(text()).toContain("Writing…")
    await submit()
    expect(text()).toContain("the remote rejected the push")
    expect(text()).not.toContain("Writing…")
  })
})
