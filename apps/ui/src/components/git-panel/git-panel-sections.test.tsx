import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { BranchesSection } from "./branches-section"
import { ChangesSection } from "./changes-section"
import { CommitBox } from "./commit-box"
import { HistorySection } from "./history-section"
import { RemoteSyncSection } from "./remote-sync-section"

const noop = () => {}

function renderChanges(
  overrides: Partial<Parameters<typeof ChangesSection>[0]> = {}
) {
  return renderToStaticMarkup(
    <ChangesSection
      staged={["src/staged.ts"]}
      modified={["src/modified.ts"]}
      untracked={[]}
      stagedTotal={1}
      totalChanges={2}
      visibleCount={2}
      diffStats={{ "src/modified.ts": { additions: 3, deletions: 1 } }}
      editorMode={false}
      showFilterEmptyState={false}
      stagedOpen
      onStagedOpenChange={noop}
      changesOpen
      onChangesOpenChange={noop}
      untrackedOpen
      onUntrackedOpenChange={noop}
      onOpenFile={noop}
      onStageAll={noop}
      onUnstageAll={noop}
      onStashPop={noop}
      onStageFile={noop}
      onUnstageFile={noop}
      onDiscard={noop}
      {...overrides}
    />
  )
}

describe("git panel sections", () => {
  it("makes staging explicit on each editor row and omits unavailable bulk actions", () => {
    const html = renderChanges({ editorMode: true, quickStage: true })
    expect(html).toContain('aria-label="Stage src/modified.ts"')
    expect(html).toContain('aria-label="Unstage src/staged.ts"')
    expect(html).toContain('aria-label="Actions for src/staged.ts"')
    const stagedOnly = renderChanges({ modified: [], canStage: false })
    expect(stagedOnly).not.toContain(">Stage All<")
    expect(stagedOnly).toContain("Unstage All")
  })

  it("names the editor commit action according to what would be committed", () => {
    const render = (stagedCount: number, totalChanges = 2) =>
      renderToStaticMarkup(
        <CommitBox
          compact
          stagedCount={stagedCount}
          totalChanges={totalChanges}
          commitMsg="Fix"
          commitError={null}
          isCommitting={false}
          isGeneratingCommit={false}
          wrapActions
          onCommitMsgChange={noop}
          onCommitErrorChange={noop}
          onCommit={noop}
          onGenerateCommitMessage={noop}
          onStash={noop}
          onStashPop={noop}
        />
      )
    expect(render(0)).toContain("Commit all")
    expect(render(1)).toContain("Commit staged")
    const clean = render(0, 0)
    expect(clean).toContain("Edit draft")
    expect(clean).toContain('aria-expanded="false"')
    expect(clean).toContain("Pop stash")
    expect(render(1)).not.toContain("Edit draft")
  })
  it("lists the visible file groups with their bulk actions and stats", () => {
    const html = renderChanges()
    expect(html).toContain("Staged Changes")
    expect(html).toContain(">Changes<")
    expect(html).not.toContain("Untracked")
    expect(html).toContain("Stage All")
    expect(html).toContain("Unstage All")
    expect(html).toContain("Pop Stash")
    expect(html).toContain("modified.ts")
    expect(html).toContain("+3")
    expect(html).toContain("−1")
  })

  it("says when the filter hides every file and when the tree is clean", () => {
    const filtered = renderChanges({
      staged: [],
      modified: [],
      visibleCount: 0,
      showFilterEmptyState: true,
    })
    expect(filtered).toContain("No changed files match this filter.")

    const clean = renderChanges({
      staged: [],
      modified: [],
      stagedTotal: 0,
      totalChanges: 0,
      visibleCount: 0,
    })
    expect(clean).toContain("No changes — working tree is clean.")
    expect(clean).not.toContain("Stage All")
  })

  it("offers Publish for a branch without an upstream", () => {
    const html = renderToStaticMarkup(
      <RemoteSyncSection
        status={{
          branch: "feature",
          is_clean: true,
          staged: [],
          modified: [],
          untracked: [],
          ahead: 0,
          behind: 0,
          upstream: null,
        }}
        isPushing={false}
        isPulling={false}
        isCommitting={false}
        isFetching={false}
        lastFetchedAt={null}
        onFetch={noop}
        onPush={noop}
        onPull={noop}
      />
    )
    expect(html).toContain("Branch not published")
    expect(html).toContain("Publish")
    expect(html).toContain("Fetch to check for incoming commits")
  })

  it("only offers other branches for checkout and flags duplicate names", () => {
    const branches = renderToStaticMarkup(
      <BranchesSection
        branches={["main", "feature"]}
        currentBranch="main"
        newBranchName=" feature "
        onNewBranchNameChange={noop}
        onCreateBranch={noop}
        onCheckout={noop}
      />
    )
    expect(branches).not.toContain('title="Switch to main"')
    expect(branches).toContain('title="Switch to feature"')
    expect(branches).toContain('aria-label="New branch name"')
    expect(branches).toContain('aria-invalid="true"')
    expect(branches).toContain("This branch already exists.")
    expect(branches).toMatch(/type="submit"[^>]+disabled/)
  })

  it("lists commits with short hashes", () => {
    const history = renderToStaticMarkup(
      <HistorySection
        logEntries={[
          {
            hash: "0123456789abcdef",
            message: "Fix it",
            author: "Ada",
            date: "",
          },
        ]}
      />
    )
    expect(history).toContain("Fix it")
    expect(history).toContain("0123456")
    expect(history).not.toContain("0123456789")
    expect(renderToStaticMarkup(<HistorySection logEntries={[]} />)).toContain(
      "No commits"
    )
  })
})
