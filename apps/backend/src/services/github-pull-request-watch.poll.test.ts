import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { AppState } from "../appState"

const runGh = vi.hoisted(() => vi.fn())
vi.mock("./github-cli", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./github-cli")>()),
  runGh,
}))
vi.mock("./github-pull-request-actions", () => ({
  viewerLogin: async () => "me",
}))
vi.mock("./github-pull-requests", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./github-pull-requests")>()),
  githubRemote: async () => ({ name: "origin", slug: "o/r" }),
  listPullRequests: async () => ({
    available: true,
    pullRequests: [
      { number: 7, title: "Seven", url: "u", state: "open", branch: "feat" },
    ],
  }),
}))
vi.mock("./workspace/authorization", () => ({
  resolveApprovedWorkspaceRoot: async (_state: unknown, folder: string) =>
    folder,
}))
vi.mock("../ws/threadActivityBroadcast", () => ({
  broadcastThreadSettings: vi.fn(),
}))

import {
  PullRequestWatcher,
  pullRequestWatchStore,
  setPullRequestWatch,
} from "./github-pull-request-watch"

let dataDir: string
let state: AppState

beforeEach(() => {
  runGh.mockReset()
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pr-watch-poll-"))
  const settings: Record<string, unknown> = {}
  state = {
    config: { dataDir },
    taintedRef: () => false,
    drainingRef: () => false,
    db: {
      prepare: () => ({
        all: () => [
          {
            thread_id: "t1",
            project_path: dataDir,
            worktree_path: null,
            branch: "feat",
          },
        ],
      }),
    },
    threads: {
      hasThread: () => true,
      getThreadSettings: () => settings,
      updateThreadSettings: (_id: string, patch: Record<string, unknown>) =>
        Object.assign(settings, patch),
    },
  } as unknown as AppState
})

afterEach(() => {
  fs.rmSync(dataDir, { recursive: true, force: true })
})

/** Starts a check that waits for GitHub, and returns what lets it answer. */
async function checkWaitingForGitHub(): Promise<() => Promise<void>> {
  let answer!: () => void
  const view = new Promise<{ stdout: string }>((resolve) => {
    answer = () =>
      resolve({
        stdout: JSON.stringify({
          title: "Seven",
          url: "u",
          state: "OPEN",
          headRefName: "feat",
          baseRefName: "main",
          headRefOid: "abc",
          comments: [
            {
              id: "c1",
              author: { login: "owner" },
              authorAssociation: "OWNER",
              body: "Please rename this.",
              createdAt: new Date(Date.now() + 1_000).toISOString(),
            },
          ],
        }),
      })
  })
  runGh.mockImplementation((args: string[]) =>
    args[1] === "view" ? view : Promise.resolve({ stdout: "[]" })
  )
  const poll = new PullRequestWatcher(state).poll()
  await vi.waitFor(() => expect(runGh).toHaveBeenCalled())
  return async () => {
    answer()
    await poll
  }
}

it("leaves a message for a watched chat", async () => {
  setPullRequestWatch(state, "t1", true)
  const finish = await checkWaitingForGitHub()
  await finish()
  expect(pullRequestWatchStore(state).notices(Date.now())).toHaveLength(1)
})

it("leaves no message when wake-ups went off during the check", async () => {
  setPullRequestWatch(state, "t1", true)
  const finish = await checkWaitingForGitHub()
  setPullRequestWatch(state, "t1", false)
  await finish()
  expect(pullRequestWatchStore(state).notices(Date.now())).toEqual([])
})
