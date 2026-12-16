import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ProviderInstanceSnapshot } from "@betterc0de/schema"
import { AppError, HttpError, TimeoutError } from "@/lib/errors"
import { usePreferencesStore } from "@/lib/preferences-store"
import {
  providerCatalogKey,
  providerInstancesStore,
  resetProviderCatalogStoresForTests,
} from "@/lib/provider-catalog-store"
import { generateCommitMessage } from "@/services/backend/chatApi"
import { gitDiff, gitDiffStaged, gitStatus } from "@/services/backend/gitApi"
import { readFile } from "@/services/backend/workspaceApi"
import {
  formatCommitMessageError,
  generateWorkspaceCommitMessage,
  isCommitGenerationAbortError,
  resolveDesktopCommitMessageCandidates,
} from "./git-commit-message"

vi.mock("@/services/backend/chatApi", () => ({
  generateCommitMessage: vi.fn(),
}))
vi.mock("@/services/backend/gitApi", () => ({
  gitDiff: vi.fn(),
  gitDiffStaged: vi.fn(),
  gitStatus: vi.fn(),
}))
vi.mock("@/services/backend/workspaceApi", () => ({
  readFile: vi.fn(),
}))

function snapshotFor(
  overrides: Partial<ProviderInstanceSnapshot> & {
    instanceId: string
    driver: string
  }
): ProviderInstanceSnapshot {
  return {
    displayName: overrides.instanceId,
    enabled: true,
    configured: true,
    availability: "available",
    status: "ready",
    auth: { status: "authenticated", type: "cli" },
    models: [],
    ...overrides,
  } as ProviderInstanceSnapshot
}

beforeEach(() => {
  vi.resetAllMocks()
  resetProviderCatalogStoresForTests()
  usePreferencesStore.setState({ selectedProviderId: "claude" })
  vi.mocked(gitStatus).mockResolvedValue({
    branch: "main",
    is_clean: false,
    staged: [],
    modified: ["src/app.ts"],
    untracked: ["src/new.ts"],
    ahead: 0,
    behind: 0,
    upstream: null,
  })
  const diff = {
    diff: "",
    diffText: "",
    diff_text: "diff --git a/src/app.ts b/src/app.ts\n+fixSelection()",
    truncated: false,
    totalBytes: 60,
  }
  vi.mocked(gitDiff).mockResolvedValue(diff)
  vi.mocked(gitDiffStaged).mockResolvedValue(diff)
  vi.mocked(readFile).mockResolvedValue({
    content: "export const newFeature = true",
    path: "/repo/src/new.ts",
  })
  vi.mocked(generateCommitMessage).mockResolvedValue({
    subject: "Improve browser selection",
    body: "- Fix selection alignment\n- Add element details",
  })
})

afterEach(() => {
  resetProviderCatalogStoresForTests()
})

describe("shared Git commit generation for Agent, Editor and Canvas", () => {
  it("uses a fresh status and includes new file contents without staging", async () => {
    expect(await generateWorkspaceCommitMessage("/repo")).toBe(
      "Improve browser selection\n\n- Fix selection alignment\n- Add element details"
    )
    expect(readFile).toHaveBeenCalledWith("/repo/src/new.ts")
    expect(generateCommitMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        stagedSummary: expect.stringContaining("New: src/new.ts"),
        stagedPatch: expect.stringContaining("export const newFeature = true"),
      })
    )
    expect(gitDiffStaged).not.toHaveBeenCalled()
  })

  it("summarizes only the index when staged changes exist", async () => {
    vi.mocked(gitStatus).mockResolvedValueOnce({
      branch: "main",
      is_clean: false,
      staged: ["src/app.ts"],
      modified: ["unrelated.ts"],
      untracked: ["new.ts"],
      ahead: 0,
      behind: 0,
      upstream: null,
    })
    await generateWorkspaceCommitMessage("/repo")
    expect(gitDiffStaged).toHaveBeenCalledWith("/repo")
    expect(gitDiff).not.toHaveBeenCalled()
    expect(readFile).not.toHaveBeenCalled()
    expect(
      vi.mocked(generateCommitMessage).mock.calls[0][0].stagedSummary
    ).not.toContain("unrelated")
  })

  it("rejects filename-only responses from an older backend", async () => {
    vi.mocked(generateCommitMessage).mockResolvedValueOnce({
      subject: "- src/app.ts",
      body: "",
    })
    await expect(generateWorkspaceCommitMessage("/repo")).rejects.toThrow(
      "existing message has been kept"
    )
  })

  it("rejects filename-only subjects even when a body is returned", async () => {
    vi.mocked(generateCommitMessage).mockResolvedValueOnce({
      subject: "src/app.ts",
      body: "- Changed something",
    })
    await expect(generateWorkspaceCommitMessage("/repo")).rejects.toThrow(
      "existing message has been kept"
    )
  })

  it("marks unreadable new files instead of inventing their contents", async () => {
    vi.mocked(readFile).mockRejectedValueOnce(new Error("Binary file"))
    await generateWorkspaceCommitMessage("/repo")
    expect(
      vi.mocked(generateCommitMessage).mock.calls[0][0].stagedPatch
    ).toContain("contents unavailable")
  })

  it("keeps large diffs below the API limit while preserving later files", async () => {
    vi.mocked(gitDiff).mockResolvedValueOnce({
      diff: "",
      diffText: "",
      diff_text:
        "diff --git a/big b/big\n" +
        "+entry\n".repeat(200_000) +
        "diff --git a/last b/last\n+lastChange()",
      truncated: true,
      totalBytes: 2_000_000,
    })
    await generateWorkspaceCommitMessage("/repo")
    const patch = vi.mocked(generateCommitMessage).mock.calls[0][0].stagedPatch
    expect(patch.length).toBeLessThan(1024 * 1024)
    expect(patch).toContain("lastChange()")
    expect(patch).toContain("Git diff was truncated")
  })

  it("picks current fast CLI models from the live provider catalog", () => {
    const snapshots = [
      snapshotFor({
        instanceId: "codex",
        driver: "codex",
        models: [
          {
            slug: "gpt-6.3-astra",
            name: "GPT-6.3 Astra",
            isCustom: false,
            capabilities: null,
          },
          {
            slug: "gpt-6-luna",
            name: "GPT-6 Luna",
            isCustom: false,
            capabilities: null,
          },
        ],
      }),
      snapshotFor({
        instanceId: "claude",
        driver: "claude",
        models: [
          {
            slug: "claude-opus-5-5",
            name: "Opus 5.5",
            isCustom: false,
            capabilities: null,
          },
          {
            slug: "claude-haiku-5-5",
            name: "Haiku 5.5",
            isCustom: false,
            capabilities: null,
          },
        ],
      }),
      snapshotFor({
        instanceId: "antigravity",
        driver: "antigravity",
        models: [
          {
            slug: "gemini-3.8-flash",
            name: "Gemini 3.8 Flash",
            isCustom: false,
            capabilities: {
              optionDescriptors: [
                {
                  id: "reasoning",
                  label: "Thinking Level",
                  type: "select",
                  options: [
                    { id: "low", label: "Low" },
                    { id: "high", label: "High", isDefault: true },
                  ],
                },
              ],
            },
          },
        ],
      }),
      snapshotFor({
        instanceId: "cursor",
        driver: "cursor",
        configured: false,
        models: [
          {
            slug: "composer-2",
            name: "Composer 2",
            isCustom: false,
            capabilities: null,
          },
        ],
      }),
    ]

    expect(
      resolveDesktopCommitMessageCandidates("/repo", snapshots, "codex")
    ).toEqual([
      {
        kind: "codex",
        selection: {
          instanceId: "codex",
          model: "gpt-6-luna",
          options: [{ id: "reasoningEffort", value: "low" }],
        },
      },
      {
        kind: "claude",
        selection: {
          instanceId: "claude",
          model: "claude-haiku-5-5",
        },
      },
      {
        kind: "antigravity",
        selection: {
          instanceId: "antigravity",
          model: "gemini-3.8-flash",
          options: [{ id: "reasoning", value: "low" }],
        },
      },
    ])
  })

  it("uses the selected CLI once and never resends a rejected patch from the renderer", async () => {
    usePreferencesStore.setState({ selectedProviderId: "antigravity" })
    providerInstancesStore.get(providerCatalogKey("/repo")).set([
      snapshotFor({
        instanceId: "codex",
        driver: "codex",
        models: [
          {
            slug: "gpt-6-luna",
            name: "Luna",
            isCustom: false,
            capabilities: null,
          },
        ],
      }),
      snapshotFor({
        instanceId: "antigravity",
        driver: "antigravity",
        models: [
          {
            slug: "gemini-3.8-flash",
            name: "Flash",
            isCustom: false,
            capabilities: null,
          },
        ],
      }),
    ])
    vi.mocked(generateCommitMessage).mockRejectedValueOnce(
      new HttpError("Sign in again", 422, "/commit", {
        code: "commit_generation_unavailable",
      })
    )
    await expect(generateWorkspaceCommitMessage("/repo")).rejects.toThrow(
      "Sign in again"
    )
    expect(generateCommitMessage).toHaveBeenCalledTimes(1)
    expect(
      vi.mocked(generateCommitMessage).mock.calls[0][0].modelSelection
    ).toEqual({ instanceId: "antigravity", model: "gemini-3.8-flash" })
  })

  it("aborts cleanly when the caller cancels generation", async () => {
    const controller = new AbortController()
    controller.abort()
    const error = await generateWorkspaceCommitMessage("/repo", {
      signal: controller.signal,
    }).catch((err: unknown) => err)
    expect(isCommitGenerationAbortError(error)).toBe(true)
    expect(gitStatus).not.toHaveBeenCalled()
    expect(generateCommitMessage).not.toHaveBeenCalled()
  })

  it("formats transport, timeout, and backend errors into actionable messages", () => {
    expect(
      formatCommitMessageError(
        new TimeoutError(
          "Backend request timed out after 250000ms: /chat/text-generation/commit-message",
          250_000
        )
      )
    ).toContain("timed out")
    expect(
      formatCommitMessageError(
        new HttpError(
          "chat text-generation commit-message failed",
          500,
          "/chat/text-generation/commit-message"
        )
      )
    ).toContain("failed on the backend")
    expect(
      formatCommitMessageError(
        new AppError("Local backend unavailable", {
          code: "BACKEND_UNAVAILABLE",
        })
      )
    ).toContain("local BetterC0de backend is unavailable")
    expect(
      formatCommitMessageError(new TypeError("Failed to fetch"))
    ).toContain("Could not reach the BetterC0de backend")
  })
})
