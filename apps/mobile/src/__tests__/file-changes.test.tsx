import { describe, expect, it } from "@jest/globals"
import { fireEvent, render, screen } from "@testing-library/react-native"
import { FileChanges } from "@/components/message-item/file-changes"

const newFile = (newText: string) => ({
  path: "src/notes.ts",
  additions: newText.split("\n").length - 1,
  deletions: 0,
  isNew: true,
  oldText: "",
  newText,
})

describe("a reply's file changes", () => {
  it("show blank lines", async () => {
    await render(<FileChanges diffs={[newFile("one\n\nthree\n")]} />)
    await fireEvent.press(screen.getByLabelText("Changes in notes.ts"))
    expect(screen.getAllByText("+")).toHaveLength(3)
  })

  it("say how many lines they leave out", async () => {
    const lines = Array.from({ length: 300 }, (_, index) => `line ${index}\n`)
    await render(<FileChanges diffs={[newFile(lines.join(""))]} />)
    await fireEvent.press(screen.getByLabelText("Changes in notes.ts"))
    expect(screen.getByText("line 79")).toBeTruthy()
    expect(screen.queryByText("line 80")).toBeNull()
    expect(screen.getByText("220 more lines")).toBeTruthy()
  })
})
