import { expect, it, vi } from "vitest"
import { usePullRequestsStore } from "./pull-requests-store"
import { refreshPullRequests } from "./thread-pull-request"

const overview = vi.hoisted(() => vi.fn())
vi.mock("@/services/backend/github-api", () => ({
  githubPullRequestOverview: overview,
}))

it("reads the list again after a pull request was merged here", async () => {
  overview.mockResolvedValue({ viewerLogin: "dev", repositories: [] })
  const { load } = usePullRequestsStore.getState()
  await load(["C:/work/app"])
  await load(["C:/work/app"])
  expect(overview).toHaveBeenCalledTimes(1)

  refreshPullRequests()
  // The last list stays on screen until the new one is here.
  expect(usePullRequestsStore.getState().overview).not.toBeNull()
  await load(["C:/work/app"])
  expect(overview).toHaveBeenCalledTimes(2)
})
