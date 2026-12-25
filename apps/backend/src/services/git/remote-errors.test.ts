import { beforeEach, describe, expect, it, vi } from "vitest"

const gitRun = vi.hoisted(() => vi.fn())
vi.mock("./process", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./process")>()),
  gitRun,
}))

import { pull, push } from "./commands"

beforeEach(() => {
  gitRun.mockReset()
})

/** Output git prints for each failure, in the order gitRun reports it. */
const CASES = [
  {
    name: "a rejected push of a branch with 404 in its name",
    run: push,
    output: [
      "To https://example.com/x/y.git",
      " ! [rejected]        fix-404 -> fix-404 (non-fast-forward)",
      "error: failed to push some refs to 'https://example.com/x/y.git'",
      "hint: Updates were rejected because the tip of your current branch is behind",
    ],
    status: 409,
    message: "Remote has new commits",
  },
  {
    name: "a push to a repository the host does not know",
    run: push,
    output: [
      "fatal: unable to access 'https://example.com/x/y.git/': The requested URL returned error: 404",
    ],
    status: 404,
    message: "Remote repository not found",
  },
  {
    name: "a repository that answers 404 over HTTPS",
    run: pull,
    output: ["fatal: repository 'https://example.com/x/y.git/' not found"],
    status: 404,
    message: "Remote repository not found",
  },
  {
    name: "a missing HTTPS sign-in",
    run: push,
    output: [
      "fatal: could not read Username for 'https://example.com': terminal prompts disabled",
    ],
    status: 401,
    message: "Remote authentication failed",
  },
  {
    name: "a refused SSH key",
    run: pull,
    output: [
      "git@example.com: Permission denied (publickey).",
      "fatal: Could not read from remote repository.",
    ],
    status: 401,
    message: "Remote authentication failed",
  },
  {
    name: "no network over SSH",
    run: push,
    output: [
      "ssh: Could not resolve hostname example.com: Name or service not known",
      "fatal: Could not read from remote repository.",
    ],
    status: 502,
    message: "Could not reach the remote",
  },
  {
    name: "no network over HTTPS",
    run: pull,
    output: [
      "fatal: unable to access 'https://example.com/x/y.git/': Failed to connect to example.com port 443 after 21058 ms: Could not connect to server",
    ],
    status: 502,
    message: "Could not reach the remote",
  },
  {
    name: "a pull into a diverged branch",
    run: pull,
    output: [
      "hint: You have divergent branches and need to specify how to reconcile them.",
      "fatal: Need to specify how to reconcile divergent branches.",
    ],
    status: 409,
    message: "diverged",
  },
  {
    name: "a pull that ends in a merge conflict",
    run: pull,
    output: [
      "Auto-merging note.txt",
      "CONFLICT (content): Merge conflict in note.txt",
      "Automatic merge failed; fix conflicts and then commit the result.",
    ],
    status: 409,
    message: "conflict",
  },
  {
    name: "a pull over local changes",
    run: pull,
    output: [
      "error: Your local changes to the following files would be overwritten by merge:",
      "\tnote.txt",
      "Aborting",
    ],
    status: 409,
    message: "Local changes would be overwritten",
  },
  {
    name: "a push without an upstream",
    run: push,
    output: ["fatal: The current branch main has no upstream branch."],
    status: 400,
    message: "use Publish instead",
  },
] as const

describe("remote git errors name their cause", () => {
  for (const { name, run, output, status, message } of CASES) {
    it(name, async () => {
      gitRun.mockRejectedValue(new Error(output.join("\n")))
      await expect(run("/repo")).rejects.toMatchObject({
        statusCode: status,
        code: "git_remote_error",
        message: expect.stringContaining(message),
      })
    })
  }
})
