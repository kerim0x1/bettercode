import { describe, expect, it } from "vitest"
import {
  BoxIcon,
  GitPullRequestIcon,
  SparklesIcon,
  SquarePenIcon,
  SquareSlashIcon,
  SquareTerminalIcon,
  TargetIcon,
  Trash2Icon,
} from "lucide-react"
import { BUILTIN_COMMANDS } from "@/lib/slash-command-catalog"
import {
  slashCommandIcon,
  splitSlashCommandDescription,
} from "@/lib/slash-command-display"

const builtin = (id: string) => ({
  id,
  name: `/${id}`,
  category: "builtin" as const,
})
const provider = (name: string) => ({
  id: `provider-${name.slice(1)}`,
  name,
  category: "provider" as const,
})

describe("slashCommandIcon", () => {
  it("matches whole words, so previous is not a pull request", () => {
    expect(slashCommandIcon(builtin("model-previous"))).toBe(BoxIcon)
    expect(slashCommandIcon(builtin("model-next"))).toBe(BoxIcon)
    expect(slashCommandIcon(builtin("pr"))).toBe(GitPullRequestIcon)
    expect(slashCommandIcon(provider("/pr-comments"))).toBe(GitPullRequestIcon)
    expect(slashCommandIcon(provider("/preview"))).toBe(SquareSlashIcon)
  })

  it("keeps a command family on one icon and lets actions win over subjects", () => {
    for (const id of ["goal", "goal-pause", "goal-clear", "goal-edit"]) {
      expect(slashCommandIcon(builtin(id))).toBe(TargetIcon)
    }
    expect(slashCommandIcon(builtin("stash-delete"))).toBe(Trash2Icon)
    expect(slashCommandIcon(builtin("workspace-remove"))).toBe(Trash2Icon)
    expect(slashCommandIcon(builtin("betterc0de-workspace"))).toBe(
      SquareTerminalIcon
    )
  })

  it("reads provider and project commands by their name, not their prefixed id", () => {
    expect(slashCommandIcon(provider("/new"))).toBe(SquarePenIcon)
    expect(
      slashCommandIcon({
        id: "project-deploy-preview",
        name: "/totally-unknown",
        category: "project",
      })
    ).toBe(SquareSlashIcon)
  })

  it("gives skills the skill icon whatever their name", () => {
    expect(
      slashCommandIcon({ id: "skill-pr", name: "$pr", category: "skill" })
    ).toBe(SparklesIcon)
  })

  it("has an icon for every built-in command", () => {
    for (const command of BUILTIN_COMMANDS) {
      expect(slashCommandIcon(command), command.id).toBeTruthy()
    }
  })
})

describe("splitSlashCommandDescription", () => {
  it("splits a trailing usage hint off the summary", () => {
    expect(
      splitSlashCommandDescription(
        "Start a goal with the selected model · /goal <goal text>"
      )
    ).toEqual({
      summary: "Start a goal with the selected model",
      usage: "/goal <goal text>",
    })
  })

  it("keeps other middle dots and plain descriptions whole", () => {
    expect(splitSlashCommandDescription("Models · providers")).toEqual({
      summary: "Models · providers",
      usage: null,
    })
    expect(splitSlashCommandDescription("Open the model picker")).toEqual({
      summary: "Open the model picker",
      usage: null,
    })
  })
})
